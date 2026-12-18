import { clamp01 } from './blend.js'
import { workingLevel16 } from './precision-word.js'
import { exposureLight, sample } from './working-light.js'

// Untagged gray files do not carry the creator's working-space preference.
// Only consider the other common dot gain if an independent merged preview
// strongly distinguishes them. A custom profile always takes precedence.
export function detectGrayExposure(doc, renderRegion) {
  if (doc.mode !== 'Grayscale' || ![8,16].includes(doc.depth) || !doc.composite ||
    doc.recompose || doc.profile?.bytes || doc.profileIssue || doc.missingLayers ||
    !doc.layers.some(l => l.adjustment?.type === 'exposure' && !l.hidden && l.opacity)) return
  const areas=[]
  if (doc.width * doc.height <= 65536) areas.push({ x:0, y:0, width:doc.width, height:doc.height })
  else {
    const width=Math.min(48,doc.width), height=Math.min(48,doc.height)
    const xs=[...new Set([0,Math.floor((doc.width-width)/2),doc.width-width])]
    const ys=[...new Set([0,Math.floor((doc.height-height)/2),doc.height-height])]
    for (const x of xs) for (const y of ys) areas.push({x,y,width,height})
  }
  try {
    const tests=areas.map(area=>({area,ref:doc.composite.getContext('2d')
      .getImageData(area.x,area.y,area.width,area.height).data}))
    function score(d) {
      let error=0, changed=0, peak=0
      for (const {area,ref} of tests) {
        const now=renderRegion(d,area).getContext('2d').getImageData(0,0,area.width,area.height).data
        for(let i=0;i<ref.length;i+=4) if(ref[i+3]===255 && now[i+3]===255) {
          const delta=Math.abs(ref[i]-now[i])
          if(delta>2) changed++
          error+=delta
          peak=Math.max(peak,delta)
        }
      }
      return {error,changed,peak}
    }
    const usual=score(doc)
    if (usual.changed<32) return
    const other=score({...doc,grayExposureGain:20})
    if (other.peak<=1 && other.error*8<usual.error) doc.grayExposureGain=20
  } catch {
    // Incomplete adjustment previews must not prevent opening the original.
  }
}

export function exposure(a, doc) {
  const factor = 2 ** (a.exposure ?? 0),
    offset = a.offset || 0,
    gamma = 1 / Math.max(0.01, Math.min(9.99, a.gamma ?? 1))
  let map
  if (factor === 1 && offset === 0 && gamma === 1) map = (v) => v
  else if (doc.depth === 32) {
    map = (x) => {
      const v = x * factor + offset
      return v < 0 ? -((-v) ** gamma) : v ** gamma
    }
  } else {
    const { decode, encode, gamma: power } = exposureLight(doc, doc.grayExposureGain)
    const max = doc.depth === 16 ? 32768 : 255
    const f = Math.fround
    const gain = f(2 ** f(a.exposure ?? 0))
    const lift = f(offset)
    const exponent = f(1 / f(Math.max(0.01, Math.min(9.99, a.gamma ?? 1))))
    const table = Float32Array.from({ length: max + 1 }, (_, i) => {
      const word = Math.round((i * 32768) / max)
      const x = word / 32768
      const decoded = f(power && word < 128 ? x ** power : sample(decode, x))
      const linear = f(f(decoded * gain) + lift)
      const light = f(clamp01(linear) ** exponent)
      return Math.round(32768 * f(sample(encode, light))) / 32768
    })
    map =
      doc.depth === 16 ? (v) => table[workingLevel16(clamp01(v))] : (v) => table[Math.round(clamp01(v) * max)]
  }
  return (out, r, g, b) => {
    out[0] = map(r)
    out[1] = map(g)
    out[2] = map(b)
  }
}
