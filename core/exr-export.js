import { plateSamples } from './channels.js'
import { maxSample } from './channel-bytes.js'
import { nativeData } from './precision.js'
import { check } from './surface.js'
import { photoCanvas } from './photo-sources.js'
import { halfBits } from './exr-codec.js'
import { choosePrimaries, sceneMatrix, multiplyRGB } from './scene-color.js'
import { assembleExr } from './exr-output.js'

export function lightPixels(doc) {
  const p = nativeData(photoCanvas(doc, 32))
  check(p?.data instanceof Float32Array, '无法取得 32 位浮点图像')
  return p
}
export function finiteSample(x, type) {
  if (type === 1) {
    check(Number.isFinite(x) && Math.abs(x) < 65520, '颜色超出半精度范围，请使用 32 位浮点输出或降低曝光')
    return halfBits(x)
  }
  check(Number.isFinite(Math.fround(x)), '颜色超出 32 位浮点范围')
  return x
}
function colors(pixels, prefix, opts, convert, type) {
  const { data, width, height } = pixels
  const out = (opts.alpha === 'omit' ? ['R', 'G', 'B'] : ['R', 'G', 'B', 'A']).map((n) => ({
    name: prefix + n,
    type,
    samples: new (type === 1 ? Uint16Array : Float32Array)(width * height),
  }))
  const rgb = []
  for (let i = 0, p = 0; i < width * height; i++, p += 4) {
    let r = data[p],
      g = data[p + 1],
      b = data[p + 2]
    const a = data[p + 3],
      k = opts.alpha === 'straight' || opts.alpha === 'omit' ? 1 : a
    if (convert) {
      multiplyRGB(convert, r, g, b, rgb)
      ;[r, g, b] = rgb
    }
    out[0].samples[i] = finiteSample(r * k, type)
    out[1].samples[i] = finiteSample(g * k, type)
    out[2].samples[i] = finiteSample(b * k, type)
    if (out[3]) out[3].samples[i] = finiteSample(a, type)
  }
  return out
}
function uniqueNames() {
  const used = new Set(['Composite', 'R', 'G', 'B', 'A', 'Y', 'RY', 'BY'])
  return (value) => {
    let base = Array.from(value.trim().replaceAll('\0', '')).slice(0, 60).join('') || 'Layer'
    let n = 1,
      name = base
    while (used.has(name)) name = base + ' ' + ++n
    used.add(name)
    return name
  }
}
export function exportExr(doc, opts = {}, issues = {}) {
  const { layout = 'composite', precision = 'float', ids, alpha = 'premultiplied' } = opts
  check(
    ['float', 'half'].includes(precision) &&
      ['composite', 'layers', 'multipart'].includes(layout) &&
      ['premultiplied', 'straight', 'omit'].includes(alpha),
    'EXR 精度、布局或 Alpha 设置无效',
  )
  const type = precision === 'float' ? 2 : 1
  const primaries = choosePrimaries(opts.space),
    convert = sceneMatrix(undefined, primaries)
  const unique = uniqueNames()
  const parts = [],
    { width, height } = doc
  const separate = layout === 'multipart'
  let layers = []
  if (layout !== 'composite') {
    layers = ids ? ids.map((id) => doc.layers.find((l) => l.id === id)) : doc.layers.slice().reverse()
    check(
      layers.length && layers.every(Boolean) && new Set(layers).size === layers.length,
      '需要一个或多个不重复的顶层图层',
    )
  } else check(!ids && opts.composite !== false, '请先启用多通道或多部分输出')
  const count = layers.length + Number(opts.composite !== false)
  const extras = opts.channels ? doc.plates || [] : []
  const n = width * height * ((alpha === 'omit' ? 3 : 4) * count + extras.length)
  check(n * (type === 1 ? 2 : 4) <= 600 * 1024 * 1024, 'EXR 取样数据超过 600 MiB，请拆分图层')
  check(
    separate ? count <= 128 : count * (alpha === 'omit' ? 3 : 4) + extras.length <= 256,
    'EXR 部分或通道过多',
  )
  if (opts.composite !== false)
    parts.push({ name: 'Composite', planes: colors(lightPixels(doc), '', opts, convert, type) })
  for (const l of layers) {
    const name = unique(l.name)
    const image = {
      ...doc,
      layers: [{ ...l, hidden: false, clipping: false }],
      recompose: true,
      composite: undefined,
      baseCount: 0,
    }
    const planes = colors(lightPixels(image), separate ? '' : name + '.', opts, convert, type)
    if (!separate && parts.length) parts[0].planes.push(...planes)
    else parts.push({ name, planes })
  }
  if (layers.length) issues.isolated = layers.length
  for (let i = 0; i < extras.length; i++) {
    const a = plateSamples(doc, i),
      k = 1 / maxSample(doc.depth)
    const ArrayType = type === 1 ? Uint16Array : Float32Array
    const samples = ArrayType.from(a, (x) => finiteSample(x * k, type))
    parts[0].planes.push({ name: unique(extras[i].name), type, samples, linear: true })
  }
  return assembleExr(parts, width, height, { ...opts, primaries })
}
