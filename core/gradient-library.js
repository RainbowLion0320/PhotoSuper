import { check, number } from './surface.js'
import { gradientFill, paintInfo } from './shape-edit.js'
import { readDescriptor, descriptorField } from './descriptor-bytes.js'
import { signature, be16, be32, unicode, view } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import {
  createReader,
  readColor,
  readUint16,
  readUint32,
  readUint8,
  readBytes,
} from 'ag-psd/dist/psdReader.js'
import { createWriter, getWriterBuffer } from 'ag-psd/dist/psdWriter.js'
import {
  readVersionAndDescriptor,
  writeDescriptorStructure,
  parseVectorContent,
  serializeVectorContent,
} from 'ag-psd/dist/descriptor.js'
import { hexColor, hueOf, wrap, hue, rgb } from './colors.js'
import { gradientTable } from './fills.js'

const maxEntries = 4096
export const ramp = (name, ...colors) => ({
  name,
  stops: colors.map((color, i) => ({ color, offset: i / (colors.length - 1) })),
})
export const gradients = [
  {
    name: '前景色到背景色',
    stops: [
      { type: 'foreground', color: '#000000', offset: 0 },
      { type: 'background', color: '#ffffff', offset: 1 },
    ],
  },
  {
    name: '前景色到透明',
    stops: [
      { type: 'foreground', color: '#000000', offset: 0 },
      { type: 'foreground', color: '#000000', offset: 1, opacity: 0 },
    ],
  },
  ramp('黑白', '#000000', '#ffffff'),
  ramp('薄荷', '#06363e', '#399a86', '#cbf8da'),
  ramp('冰川', '#142d4c', '#3e91b4', '#b6e0de', '#eff7db'),
  ramp('日暮', '#251f52', '#ac4978', '#ff894a', '#ffe0a1'),
  ramp('钴蓝', '#0f153a', '#335aed', '#57c8ff'),
  ramp('夜色', '#170b27', '#512767', '#c04d92'),
  ramp('蜜桃', '#a63452', '#f7826b', '#fee8cf'),
  ramp('彩虹', '#ff285c', '#ffbb22', '#d7ff5a', '#26dfb4', '#4d7ffe', '#a451ff', '#ff285c'),
  ramp('铬', '#1e3143', '#99bad2', '#e1f1f8', '#615956', '#b4a090', '#f2ebe3'),
  {
    name: '流纹',
    noise: {
      colorModel: 'hsb',
      roughness: 0.67,
      randomSeed: 340,
      min: [0.5, 0.4, 0.2, 0],
      max: [0.84, 1, 0.94, 1],
    },
  },
]
export function resolveGradient(g, fg, bg) {
  if (!g?.stops) return { ...g }
  return {
    ...g,
    stops: g.stops.map((s) => {
      const color = s.type === 'foreground' ? fg : s.type === 'background' ? bg : undefined
      if (color == null) return { ...s }
      const next = { ...s, color }
      delete next.nativeColor
      return next
    }),
  }
}
export function normalizeGradient(g, doc) {
  check(g && typeof g === 'object', '未知渐变数据')
  return paintInfo(gradientFill(g), doc).gradient
}
function preset(g) {
  const { name, stops, opacityStops, noise, smoothness } = normalizeGradient(g)
  return noise ? { name, noise } : { name, stops, opacityStops, smoothness }
}
export function gradientPreset(o, list = gradients) {
  const p = list[number(o.gradientPreset, 0, list.length - 1, true)]
  const { gradientPreset, gradientLibrary, foreground, background, ...rest } = o
  return { ...rest, gradient: { ...resolveGradient(p, foreground, background), ...o.gradient } }
}

export function writeGRD(list) {
  check(Array.isArray(list) && list.length && list.length <= maxEntries, '渐变数量无效')
  const items = []
  let length = 0
  for (const g of list) {
    const f = gradientFill(g)
    const {
      descriptor: { Grad },
    } = serializeVectorContent(f)
    const w = createWriter()
    writeDescriptorStructure(w, '', 'Grdn', { Grad }, '')
    const record = new Uint8Array(getWriterBuffer(w))
    length += record.length + 4
    check(length <= 32 * 1024 * 1024 - 64, '渐变库超过 32 MB')
    items.push(signature('Objc'), record)
  }
  const field = descriptorField('GrdL', 'VlLs', join([be32(list.length), ...items]))
  return join([signature('8BGR'), be16(5), be32(16), unicode(''), be32(0), signature('null'), be32(1), field])
}

function legacy(reader) {
  const n = number(readUint16(reader), 1, maxEntries, true),
    list = []
  const stop = () => ({
    offset: readUint32(reader) / 4096,
    midpoint: Math.max(0.01, Math.min(0.99, readUint32(reader) / 100)),
  })
  for (let i = 0; i < n; i++) {
    const name = new TextDecoder('macintosh').decode(readBytes(reader, readUint8(reader)))
    const stops = [],
      opacityStops = []
    const count = number(readUint16(reader), 2, 256, true)
    for (let j = 0; j < count; j++) {
      const loc = stop(),
        color = hexColor(readColor(reader))
      const type = ['user', 'foreground', 'background'][number(readUint16(reader), 0, 2, true)]
      stops.push({ ...loc, color, type })
    }
    const alphas = number(readUint16(reader), 0, 256, true)
    for (let j = 0; j < alphas; j++) opacityStops.push({ ...stop(), opacity: readUint16(reader) / 255 })
    readBytes(reader, 6)
    list.push(preset({ name, stops, opacityStops: alphas >= 2 ? opacityStops : undefined, smoothness: 1 }))
  }
  return list
}
function readGRD(bytes) {
  const v = view(bytes)
  check(v.getUint32(0) === 0x38424752, '无效的 GRD 文件头')
  const version = v.getUint16(4)
  const reader = createReader(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  reader.offset = 6
  if (version === 3) return { presets: legacy(reader), warnings: ['旧版颜色转换为 RGB'] }
  check(version === 5, '仅支持 GRD v3 和 v5')
  const tree = readDescriptor(bytes, 6)
  const rows = tree.at('GrdL')
  check(rows?.type === 'VlLs' && view(rows.payload).getUint32(0) <= maxEntries, '渐变库列表无效或过长')
  const data = readVersionAndDescriptor(reader)
  const warnings = []
  check(reader.offset === tree.end && data.GrdL.length, '渐变库为空或描述符损坏')
  if (tree.end < bytes.length && bytes.subarray(tree.end).some(Boolean))
    warnings.push('已读取渐变，未导入分组等尾部数据')
  const presets = data.GrdL.map((item, i) => {
    const grad = item.Grad || item
    check(['GrdF.CstS', 'GrdF.ClNs'].includes(grad.GrdF), '无法识别第 ' + (i + 1) + ' 组渐变')
    const f = parseVectorContent({ Type: 'GrdT.Lnr ', Grad: grad })
    if (f.type === 'solid') {
      if (!f.opacityStops?.length) f.opacityStops = undefined
      if (f.opacityStops?.length === 1)
        f.opacityStops = [
          { ...f.opacityStops[0], location: 0 },
          { ...f.opacityStops[0], location: 1 },
        ]
      if (!isFinite(f.smoothness)) f.smoothness = 1
      for (const s of [...f.colorStops, ...(f.opacityStops || [])])
        s.midpoint = Math.min(0.99, Math.max(0.01, s.midpoint ?? 0.5))
    }
    return preset(paintInfo(f).gradient)
  })
  return { presets, warnings }
}

function mix(a, b, t, model) {
  if (!model) return a.map((v, i) => v + (b[i] - v) * t)
  const va = Math.max(...a),
    vb = Math.max(...b)
  const ca = va - Math.min(...a),
    cb = vb - Math.min(...b)
  const sa = va ? ca / va : 0,
    sb = vb ? cb / vb : 0
  const ha = ca ? hueOf(...a) : hueOf(...b),
    hb = cb ? hueOf(...b) : ha
  const h = ha + (model === 1 ? wrap(hb - ha) : -wrap(ha - hb)) * t
  const s = sa + t * (sb - sa),
    v = va + t * (vb - va)
  return [h, h - 1 / 3, h + 1 / 3].map((x) => v * (1 - s + s * hue(x)))
}
const asHex = (c) => hexColor({ fr: c[0], fg: c[1], fb: c[2] })
function fromGGR(text, fg, bg) {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith('#'))
  check(lines.shift() === 'GIMP Gradient', '无效的 GGR 文件')
  const name = lines[0]?.startsWith('Name:') ? lines.shift().slice(5).trim() : 'GIMP'
  const count = number(+lines.shift(), 1, 4096, true)
  check(lines.length === count, 'GGR 段数与声明不符')
  let prev = 0,
    dynamic = false
  const segments = lines.map((line) => {
    const row = line.split(/\s+/).map(Number)
    check([13, 15].includes(row.length) && row.every(Number.isFinite), 'GGR 参数缺失')
    const [x, m, z, ...rest] = row
    check(Math.abs(x - prev) < 1e-6 && x <= m && m <= z && z <= 1, 'GGR 段范围不连续')
    prev = z
    const [mode, model, left = 0, right = 0] = rest.slice(8)
    number(mode, 0, 5, true)
    number(model, 0, 2, true)
    function endpoint(values, type) {
      number(type, 0, 4, true)
      if (type) dynamic = true
      const color = type ? rgb(type <= 2 ? fg : bg) : values.slice(0, 3).map((v) => number(v, 0, 1))
      const opacity = type === 2 || type === 4 ? 0 : number(values[3], 0, 1)
      return { color, opacity, type: type === 0 ? undefined : type < 3 ? 'foreground' : 'background' }
    }
    return { x, m, z, mode, model, a: endpoint(rest.slice(0, 4), left), b: endpoint(rest.slice(4, 8), right) }
  })
  check(Math.abs(prev - 1) < 1e-6, 'GGR 没有覆盖完整范围')
  let stops = []
  const warnings = []
  const simple = segments.every((s) => !s.mode && !s.model)
  if (simple && count <= 128) {
    for (const { x, m, z, a, b } of segments) {
      const midpoint = Math.max(0.01, Math.min(0.99, (m - x) / (z - x || 1)))
      stops.push(
        { offset: x, color: asHex(a.color), opacity: a.opacity, type: a.type },
        { offset: z, midpoint, color: asHex(b.color), opacity: b.opacity, type: b.type },
      )
    }
  } else {
    warnings.push(
      '非线性、HSV 或密集 GGR 在 RGB 空间重采样为 256 个色标' + (dynamic ? '，已固定动态颜色' : ''),
    )
    let p = 0
    for (let i = 0; i < 256; i++) {
      const x = i / 255
      while (p < count - 1 && segments[p].z < x) p++
      const { x: l, z, m, mode, model, a, b } = segments[p]
      const t = Math.max(0, Math.min(1, (x - l) / (z - l || 1))),
        mid = Math.min(1 - 1e-8, Math.max(1e-8, (m - l) / (z - l || 1)))
      const u = t <= mid ? (0.5 * t) / mid : 0.5 + (0.5 * (t - mid)) / (1 - mid)
      const weight = [
        u,
        t ** (Math.log(0.5) / Math.log(mid)),
        0.5 - 0.5 * Math.cos(Math.PI * u),
        Math.sqrt(u * (2 - u)),
        1 - Math.sqrt(1 - u * u),
        t >= mid ? 1 : 0,
      ][mode]
      stops.push({
        offset: x,
        color: asHex(mix(a.color, b.color, weight, model)),
        opacity: a.opacity + weight * (b.opacity - a.opacity),
      })
    }
  }
  return { presets: [preset({ name, stops })], warnings }
}
export function writeGGR(g, doc) {
  const f = gradientFill(g)
  const lut = gradientTable(f, f.interpolationMethod, doc)
  const sample = (i) =>
    Array.from(lut.subarray(i * 64, i * 64 + 4))
      .map((v) => Math.min(1, Math.max(0, v)).toFixed(7))
      .join(' ')
  const lines = ['GIMP Gradient', 'Name: ' + (f.name || 'PhotoSuper').replace(/[\r\n]/g, ' '), '256']
  for (let i = 0; i < 256; i++) {
    lines.push([i / 256, (i + 0.5) / 256, (i + 1) / 256, sample(i), sample(i + 1), 0, 0, 0, 0].join(' '))
  }
  return new TextEncoder().encode(lines.join('\n') + '\n')
}
export function readGradientLibrary(bytes, fg = '#000000', bg = '#ffffff') {
  check(bytes?.byteLength >= 6 && bytes.byteLength <= 32 * 1024 * 1024, '渐变库长度无效或超过 32 MB')
  if (view(bytes).getUint32(0) === 0x38424752) return readGRD(bytes)
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).trim()
  if (text.startsWith('GIMP Gradient')) return fromGGR(text, fg, bg)
  const list = JSON.parse(text)
  check(Array.isArray(list) && list.length && list.length <= maxEntries, '无效的渐变预设数组')
  return { presets: list.map(preset), warnings: [] }
}
