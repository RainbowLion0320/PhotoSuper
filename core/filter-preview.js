// Smart-filter bitmaps can be stored either with the mask already applied
// or as a complete effect plus a separate FEid mask. Use the imported merged
// image as independent evidence. Never overwrite the stored layer channels.
import { filterSource, maskSamples } from './filter-resources.js'
import { straightData, attachData } from './precision.js'
import { surface } from './surface.js'

const rawOutputs = new WeakMap()
export const storedFilterOutput = canvas => rawOutputs.get(canvas) || canvas
const read = c => straightData(c)?.data ?? c.getContext('2d').getImageData(0,0,c.width,c.height).data

export function maskedFilterPreview(input, output, mask, whiteOutside) {
  if (!mask || mask.depth !== 8 || input.left !== output.left || input.top !== output.top) return
  const {width,height} = output.canvas
  if (input.canvas.width !== width || input.canvas.height !== height) return
  const original = read(input.canvas), effect = read(output.canvas)
  if (original.BYTES_PER_ELEMENT !== 1 || effect.BYTES_PER_ELEMENT !== 1) return
  const samples = maskSamples(mask), pitch = mask.right - mask.left
  const canvas = surface(width,height), ctx = canvas.getContext('2d')
  const image = ctx.createImageData(width,height), p = image.data
  for (let j=0,i=0;j<height;j++) {
    const y = output.top + j
    for (let k=0;k<width;k++,i+=4) {
      const x = output.left + k
      const m = x<mask.left || x>=mask.right || y<mask.top || y>=mask.bottom
        ? (whiteOutside ? 255 : 0) : samples[(y-mask.top)*pitch+x-mask.left]
      // At translucent edges the covered effect alpha, total alpha and
      // normalized color weight are separate 8-bit rounding steps.
      const covered = m*effect[i+3]
      const alpha = Math.round((covered + (255-m)*original[i+3])/255)
      const t = alpha ? Math.round(255*Math.round(covered/255)/alpha) : m
      p[i+3] = alpha
      for (let q=i;q<i+3;q++) p[q] = Math.round((original[q]*(255-t)+effect[q]*t)/255)
    }
  }
  ctx.putImageData(image,0,0)
  attachData(canvas,image)
  rawOutputs.set(canvas,output.canvas)
  return {...output,canvas}
}

function agrees(doc, layer, preview, area, renderRegion) {
  const target=doc.composite.getContext('2d').getImageData(area.x,area.y,area.width,area.height).data
  const old=read(renderRegion(doc,area))
  const trial={...doc,layers:doc.layers.map(l => l===layer ? {...l,canvas:preview.canvas} : l)}
  const next=read(renderRegion(trial,area))
  let previousError=0, nextError=0, changes=0
  for(let i=0;i<target.length;i++) {
    const delta=Math.abs(target[i]-next[i])
    if(delta>1) return false
    if(Math.abs(old[i]-target[i])>2) changes++
    previousError+=Math.abs(old[i]-target[i])
    nextError+=delta
  }
  return changes>=8 && previousError>nextError*8
}

export function resolveFilterPreviews(doc,renderRegion) {
  if (!doc.filterStore || doc.recompose || doc.depth!==8 || doc.mode!=='RGB' ||
      !doc.composite || doc.filterStoreProtected || doc.missingLayers) return
  // Bound optional import work. Ambiguous, incomplete, unusually large or
  // clipped samples retain the existing layer preview and original records.
  let budget=4_000_000
  for (const layer of doc.layers) {
    const r=layer.filterRecord, mask=r?.mask, filter=r?.output?.filter
    if (!mask || !filter?.enabled || filter.maskEnabled===false || filter.protected ||
        filter.validAtPosition===false || layer.hidden || layer.clipping || layer.filterEffectsMasks?.length ||
        !layer.canvas || !r.input?.channels || mask.depth!==8 || layer.opacity===0) continue
    const {width,height}=layer.canvas, {left:x,top:y}=layer
    const left=Math.max(x,0), top=Math.max(y,0)
    const w=Math.min(doc.width,x+width)-left, h=Math.min(doc.height,y+height)-top
    if (w<=0 || h<=0 || x!==r.input.left || y!==r.input.top || x+width!==r.input.right || y+height!==r.input.bottom ||
        (mask.right-mask.left)*(mask.bottom-mask.top)>budget || width*height>budget) continue
    budget-=width*height
    try {
      if (filter.maskExtendWithWhite!==false && maskSamples(mask).every(v=>v===255)) continue
      const preview=maskedFilterPreview(filterSource(doc,r.input),r.output,mask,filter.maskExtendWithWhite!==false)
      if (preview && agrees(doc,layer,preview,{x:left,y:top,width:w,height:h},renderRegion)) {
        layer.filterRecord={...r,separateMask:true}
        layer.canvas=preview.canvas
      }
    } catch {
      // A damaged cache cannot establish that a second mask is required.
    }
  }
}
