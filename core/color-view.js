// Working RGB values remain in the document profile. Only presentation
// and explicit conversions pass through the display/proof transform.
import { check, surface, number } from './surface.js'
import { colorTransform, colorIntents } from './color-engine.js'
import { profileOf, iccFile, sameProfile } from './color-profile.js'
import { rawFrame, pixelsToCanvas } from './field-pixels.js'
import { tintCanvas } from './duotone.js'
import { parseHex } from './colors.js'
import { attachData, straightData } from './precision.js'

export function sourceProfile(doc) {
  if (doc.profile && !doc.profileIssue && ['RGB', 'Grayscale'].includes(doc.profile.mode)) return doc.profile
  if (['Grayscale', 'Duotone'].includes(doc.mode)) return profileOf('sgray')
  // CMYK and Lab use the sRGB working representation of their decoded plates.
  return profileOf('srgb')
}
export function selectedProfile(opts) {
  check(!(opts.profileData && opts.profile), '请选择一个内置或本地 ICC 配置文件')
  return opts.profileData ? iccFile(opts.profileData) : profileOf(opts.profile)
}
export function renderingOptions(o) {
  const intent = o.intent ?? 'relative'
  check(colorIntents.includes(intent), '不支持的渲染意图')
  for (const key of ['black', 'paper', 'gamut', 'preserveNumbers', 'flatten', 'dither'])
    if (o[key] != null) check(typeof o[key] === 'boolean', '开关参数应为布尔值')
  return { intent, black: o.black !== false, paper: !!o.paper }
}
export function proofSettings(o) {
  const profile = selectedProfile(o)
  check(profile.canOutput && profile.canInput, '校样配置需要同时支持输入和输出')
  const { r, g, b } = parseHex(o.warningColor ?? '#808080')
  return {
    ...renderingOptions(o),
    profile,
    enabled: o.enabled !== false,
    gamut: !!o.gamut,
    warning: [r, g, b],
    strength: number(o.strength ?? 1, 0, 1),
    preserveNumbers: !!o.preserveNumbers,
  }
}
function packedGray(a) {
  const b = new a.constructor(a.length / 2)
  for (let j = 0, i = 0; i < a.length; i += 4, j += 2) {
    b[j] = a[i]
    b[j + 1] = a[i + 3]
  }
  return b
}
function unpackGray(b, a) {
  for (let j = 0, i = 0; i < a.length; i += 4, j += 2) {
    a[i] = a[i + 1] = a[i + 2] = b[j]
    a[i + 3] = b[j + 1]
  }
  return a
}
function convertPixels(src, from, to, link, out) {
  const samples = from.channels === 1 ? packedGray(src) : src
  if (to.channels === 1) return unpackGray(link.apply(samples), out)
  return link.apply(samples, out)
}
export function transformCanvas(canvas, depth, from, to, opts = {}) {
  if (!canvas || sameProfile(from, to)) return canvas
  check(
    ['RGB', 'Grayscale'].includes(from.mode) && ['RGB', 'Grayscale'].includes(to.mode),
    '需要 RGB 或灰度工作空间',
  )
  const src = depth === 8 ? straightData(canvas) || rawFrame(canvas, 8) : rawFrame(canvas, depth)
  const bytes = depth / 8
  const link = colorTransform(from, to, {
    ...renderingOptions(opts),
    bytes,
    alpha: true,
    linearIn: depth === 32,
    linearOut: depth === 32,
  })
  const data = new src.data.constructor(src.data.length)
  for (let offset = 0; offset < data.length; offset += 262144) {
    const end = Math.min(data.length, offset + 262144)
    convertPixels(src.data.subarray(offset, end), from, to, link, data.subarray(offset, end))
  }
  const p = { width: src.width, height: src.height, data }
  return attachData(pixelsToCanvas(p), p)
}

function warningOverlay(from, proof, linearIn = false, bytes = 1) {
  if (!proof?.gamut) return
  const alarm = colorTransform(from, profileOf('srgb'), {
    bytes,
    alpha: true,
    linearIn,
    proof: proof.profile,
    gamut: true,
    intent: proof.intent,
    black: proof.black,
    paper: proof.paper,
  })
  return (input, converted) => {
    // Opaque cyan can also be a real image color. Run with both CMM
    // alarm colors and highlight only coordinates whose marker changed.
    const normal = alarm.apply(input),
      test = alarm.apply(input, undefined, true)
    for (let i = 0; i < converted.length; i += 4) {
      if (!converted[i + 3] || normal[i] === test[i]) continue
      for (let c = 0; c < 3; c++)
        converted[i + c] = Math.round(
          converted[i + c] * (1 - proof.strength) + proof.warning[c] * (bytes === 2 ? 257 : 1) * proof.strength,
        )
    }
  }
}
export function mapped(from, proof, bytes = 1) {
  let src = from,
    output = profileOf('srgb')
  const options = { alpha: true, bytes }
  if (proof?.enabled) {
    if (proof.preserveNumbers) {
      check(from.mode === proof.profile.mode, '保留色值要求源与校样配置使用相同的颜色模式')
      src = proof.profile
      options.intent = proof.paper ? 'absolute' : proof.intent
      options.black = proof.black
    } else
      Object.assign(options, {
        proof: proof.profile,
        intent: proof.intent,
        black: proof.black,
        paper: proof.paper,
      })
  }
  const tx = colorTransform(src, output, options)
  const alarm = warningOverlay(from, proof, false, bytes)
  return function draw(data) {
    const input = src.channels === 1 ? packedGray(data) : data
    const converted = tx.apply(input)
    alarm?.(input, converted)
    data.set(converted)
  }
}

// Tone curves in a floating-point Photoshop document are linear. The
// ordinary canvas already shows gamma-2.2 encoded samples, so decode these
// before the display transform. This path never writes back to the PSD.
export function mappedFloat(from, proof) {
  const dest = profileOf('srgb')
  const src = proof?.enabled && proof.preserveNumbers ? proof.profile : from
  check(!proof?.preserveNumbers || src.mode === from.mode, '保留色值要求源与校样配置使用相同的颜色模式')
  const tx = colorTransform(src, dest, {
    bytes: 4,
    alpha: true,
    linearIn: true,
    proof: !proof?.enabled || proof.preserveNumbers ? undefined : proof.profile,
    intent: proof?.intent,
    black: proof?.black,
    paper: proof?.paper,
  })
  const alarm = warningOverlay(from, proof, true)
  const linear = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** 2.2)
  return (data, native = false) => {
    const floats = native ? data : new Float32Array(data.length)
    if (!native)
      for (let i = 0; i < data.length; i++) floats[i] = i % 4 === 3 ? data[i] / 255 : linear[data[i]]
    const input = src.channels === 1 ? packedGray(floats) : floats
    const result = tx.apply(input)
    if (native) {
      if (alarm) {
        const preview = Uint8ClampedArray.from(result, (x) => x * 255)
        const unmarked = preview.slice()
        alarm(Uint8ClampedArray.from(input, (x) => x * 255), preview)
        for (let i = 0; i < result.length; i++) if (preview[i] !== unmarked[i]) result[i] = preview[i] / 255
      }
      return result
    }
    for (let i = 0; i < data.length; i++) data[i] = result[i] * 255
    if (alarm)
      alarm(
        Uint8ClampedArray.from(input, (x) => x * 255),
        data,
      )
  }
}
export function displayCanvas(doc, bitmap, proof = null) {
  if (doc.duotone) bitmap = tintCanvas(doc.duotone, bitmap)
  const from = doc.duotone ? profileOf('srgb') : sourceProfile(doc)
  if (!proof && sameProfile(from, profileOf('srgb')) && doc.depth !== 32) return bitmap
  const draw = doc.depth === 32 ? mappedFloat(from, proof) : mapped(from, proof)
  const { width, height } = bitmap,
    out = surface(width, height)
  const reader = bitmap.getContext('2d'),
    writer = out.getContext('2d')
  const rows = Math.max(1, Math.floor(131072 / width))
  for (let y = 0; y < height; y += rows) {
    const data = reader.getImageData(0, y, width, Math.min(rows, height - y))
    draw(data.data)
    writer.putImageData(data, 0, y)
  }
  return out
}
