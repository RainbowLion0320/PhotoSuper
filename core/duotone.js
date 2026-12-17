// Adobe Duotone Options v1. Four 10-byte colors, four Pascal names,
// four transfer functions and eleven optional overprint swatches.
import { check, number, surface } from './surface.js'
import { view, resources, be16 } from './resources.js'
import { photoshopWord } from './precision-word.js'
import { clamp01 } from './blend.js'
import { hexColor, parseHex, labToRgb, rgbToLab, rgb } from './colors.js'
import { concatBytes as join, sampleType, maxSample } from './channel-bytes.js'
import { splineSecondDerivatives } from './adjustments.js'

export const inkSteps = [0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100]
export const inkIdentity = inkSteps.map((x, i) => (i === 0 || i === 12 ? x : null))
export const defaultInks = [
  {
    name: 'Black',
    color: '#191919',
    curve: [0, null, null, null, null, null, 36, null, null, null, null, null, 100],
  },
  {
    name: 'Warm Red',
    color: '#c65c38',
    curve: [0, null, null, 17, null, null, 52, null, null, 82, null, null, 100],
  },
  {
    name: 'Gold',
    color: '#d79f44',
    curve: [0, null, null, 25, null, null, 40, null, null, 58, null, null, 65],
  },
  {
    name: 'Blue',
    color: '#21476b',
    curve: [0, null, null, 5, null, null, 26, null, null, 63, null, null, 86],
  },
]
const nameDecoder = new TextDecoder('macintosh')
const charMap = new Map(Array.from({ length: 256 }, (_, i) => [nameDecoder.decode(Uint8Array.of(i)), i]))
const colorFromFloat = (a) => hexColor({ fr: a[0], fg: a[1], fb: a[2] })
export function overprintMasks(n) {
  const values = []
  for (let m = 3; m < 1 << n; m++) if (m & (m - 1)) values.push(m)
  return values
}
function readColor(bytes, offset) {
  const v = view(bytes)
  const mode = v.getInt16(offset)
  const word = (i) => v.getUint16(offset + 2 + 2 * i) / 65535
  const signed = (i) => v.getInt16(offset + 2 + 2 * i)
  if (mode === 0) return colorFromFloat([word(0), word(1), word(2)])
  if (mode === 1) return hexColor({ h: word(0), s: word(1), b: word(2) })
  if (mode === 2) return colorFromFloat([word(0) * word(3), word(1) * word(3), word(2) * word(3)])
  if (mode === 7) return colorFromFloat(labToRgb(signed(0) / 10000, signed(1) / 12800, signed(2) / 12800))
  if (mode === 8) return hexColor({ k: (255 * signed(0)) / 10000 })
  return null
}
function colorBytes(color, lab = false) {
  if (!color) return join([be16(65535), new Uint8Array(8)])
  const { r, g, b } = parseHex(color)
  if (!lab) return join([be16(0), ...[r, g, b].map((v) => be16(photoshopWord(v * 257))), be16(0)])
  const [l, u, v] = rgbToLab(r / 255, g / 255, b / 255)
  return join([
    be16(7),
    be16(Math.round(l * 10000)),
    be16(Math.round(u * 12800)),
    be16(Math.round(v * 12800)),
    be16(0),
  ])
}
function alternateData(bytes, n) {
  if (!bytes || bytes.length < 6) return
  const v = view(bytes)
  if (v.getUint16(0) !== 1 || v.getUint16(2) !== n || bytes.length < 6 + n * 10) return
  const inks = Array.from({ length: n }, (_, i) => readColor(bytes, 4 + 10 * i))
  const offset = 6 + n * 10
  if (v.getUint16(offset - 2) !== 256 || bytes.length < offset + 768) return { inks }
  return { inks, lab: bytes.subarray(offset, offset + 768) }
}
function validateCurve(data) {
  check(Array.isArray(data) && data.length === 13, '每条油墨曲线需要 13 个网调值')
  return data.map((v, i) =>
    v == null && i !== 0 && i !== 12 ? null : Math.round(number(v, 0, 100) * 10) / 10,
  )
}
export function readADO(bytes, alternate) {
  check(bytes instanceof Uint8Array && bytes.length === 524, 'ADO 文件必须为 524 字节')
  const v = view(bytes),
    n = v.getUint16(2)
  check(v.getUint16(0) === 1 && n >= 1 && n <= 4, '不支持此双色调记录版本或油墨数')
  const alternateTable = alternateData(alternate, n)
  const inks = Array.from({ length: n }, (_, i) => {
    const nameAt = 44 + 64 * i
    check(bytes[nameAt] <= 63, '油墨名称越界')
    const name = nameDecoder.decode(bytes.subarray(nameAt + 1, nameAt + 1 + bytes[nameAt]))
    const curve = validateCurve(
      inkSteps.map((_, j) => {
        const raw = v.getInt16(300 + 28 * i + 2 * j)
        return raw === -1 ? null : raw / 10
      }),
    )
    const color = readColor(bytes, 4 + 10 * i)
    return { name, color: color ?? alternateTable?.inks[i] ?? null, curve, space: v.getInt16(4 + 10 * i) }
  })
  const overprints = overprintMasks(n).map((_, i) => readColor(bytes, 414 + i * 10))
  return { inks, overprints, raw: bytes, alternate: alternateTable?.lab }
}
export function describeDuotone(duo) {
  if (!duo) return
  return {
    inks: duo.inks.map(({ name, color, curve }) => ({ name, color, curve: [...curve] })),
    overprints: [...duo.overprints],
    reference: !!duo.alternate,
  }
}
export function loadDuotone(doc, bytes, s, warn) {
  if (s?.mode !== 8) return
  try {
    const records = resources(bytes, s).filter((r) => r.standard && r.id === 1066)
    check(records.length <= 1, '发现多个替代色表')
    const alternate = records[0]?.payload
    doc.duotone = readADO(bytes.subarray(30, s.resources), alternate)
    if (alternate && !doc.duotone.alternate) {
      doc.duotoneProtected = true
      warn('原始替代色表无法识别，已禁止覆盖油墨记录。')
    }
    if (doc.duotone.inks.some((ink) => !ink.color)) {
      doc.duotoneProtected = true
      warn('专色库颜色缺少可用替代值，保留原始油墨定义。')
    }
    warn(
      doc.duotone.alternate
        ? '屏幕预览采用文件内的双色调 Lab 色表，印刷前请核对各版。'
        : '叠印预览为近似计算，请用实物印样核色。',
    )
  } catch (e) {
    doc.duotoneProtected = true
    warn('已保留双色调原始记录，按灰度预览。' + e.message)
  }
}

function writeName(data, offset, name) {
  const chars = Array.from(name, (c) => charMap.get(c))
  check(
    chars.length && chars.length <= 63 && chars.every((c) => c >= 32 && c !== 127),
    'ADO 油墨名请用不超过 63 个 Mac Roman 字符，例如 Black 或 Ink 2',
  )
  data.fill(0, offset, offset + 64)
  data[offset] = chars.length
  data.set(chars, offset + 1)
}
// Preserve legacy spot-book identifiers and unused data on a curve-only edit.
export function makeDuotone(o, prior) {
  const inks = o.inks ?? prior?.inks ?? defaultInks.slice(0, 2)
  check(Array.isArray(inks) && inks.length > 0 && inks.length <= 4, '请指定 1 至 4 种油墨')
  const combinations = overprintMasks(inks.length)
  const overlays =
    o.overprints ?? (prior?.inks.length === inks.length ? prior.overprints : combinations.map(() => null))
  check(Array.isArray(overlays) && overlays.length === combinations.length, '叠印色数量与油墨数不匹配')
  const data = prior ? new Uint8Array(prior.raw) : new Uint8Array(524)
  const v = view(data)
  v.setUint16(0, 1)
  v.setUint16(2, inks.length)
  if (!prior) v.setUint16(412, 20)
  let sameColor = prior?.inks.length === inks.length
  for (let i = 0; i < 4; i++) {
    const ink = inks[i],
      old = prior?.inks[i]
    if (!ink && prior && !old) continue
    const curve = ink ? validateCurve(ink.curve ?? inkIdentity) : inkIdentity
    const color = ink?.color?.toLowerCase()
    if (ink) {
      check(color, 'ADO 中的专色库缺少替代值，请提供对应油墨的色值')
      parseHex(color)
      check(typeof ink.name === 'string' && ink.name.trim(), '油墨名不能为空')
      if (ink.name !== old?.name) writeName(data, 44 + i * 64, ink.name)
      if (color !== old?.color) {
        data.set(colorBytes(color), 4 + i * 10)
        sameColor = false
      }
    } else {
      data.set(colorBytes(null), 4 + i * 10)
      data.fill(0, 44 + i * 64, 108 + i * 64)
    }
    for (let j = 0; j < 13; j++) {
      v.setInt16(300 + i * 28 + 2 * j, curve[j] == null ? -1 : Math.round(curve[j] * 10))
      if (curve[j] !== old?.curve[j] && ink) sameColor = false
    }
    if (!old || !ink) v.setUint16(326 + 28 * i, 0)
  }
  for (let i = 0; i < 11; i++) {
    const color = overlays[i]?.toLowerCase() ?? null
    if (
      prior &&
      color === (prior.overprints[i] ?? null) &&
      i < Math.min(overlays.length, prior.overprints.length)
    )
      continue
    if (prior && i >= overlays.length && i >= prior.overprints.length) continue
    data.set(colorBytes(color), 414 + i * 10)
    if (i < overlays.length) sameColor = false
  }
  const result = readADO(data)
  // Re-decode named inks using the source fallback before storing a
  // replacement Lab table. ADO on its own has no alternate color field.
  for (let i = 0; i < result.inks.length; i++) if (!result.inks[i].color) result.inks[i].color = inks[i].color
  if (sameColor) result.alternate = prior.alternate
  return result
}

export function inkTransfer(curve) {
  const points = curve.flatMap((value, j) => (value == null ? [] : [[inkSteps[j] / 100, value / 100]]))
  const deriv = splineSecondDerivatives(points)
  return (v) => {
    if (v <= 0) return points[0][1]
    if (v >= 1) return points.at(-1)[1]
    let j = 1
    while (points[j][0] < v) j++
    const [x0, y0] = points[j - 1],
      [x1, y1] = points[j]
    const width = x1 - x0,
      a = (x1 - v) / width,
      b = 1 - a
    return clamp01(
      a * y0 + b * y1 + (((a ** 3 - a) * deriv[j - 1] + (b ** 3 - b) * deriv[j]) * width ** 2) / 6,
    )
  }
}

const tables = new WeakMap()
export function inkPreview(duo) {
  if (tables.has(duo)) return tables.get(duo)
  const table = new Uint8Array(768)
  if (duo.alternate) {
    for (let i = 0; i < 768; i += 3) {
      const p = duo.alternate
      const sample = labToRgb(p[i] / 255, (p[i + 1] - 128) / 128, (p[i + 2] - 128) / 128)
      for (let c = 0; c < 3; c++) table[i + c] = Math.round(sample[c] * 255)
    }
  } else {
    const curves = duo.inks.map((q) => inkTransfer(q.curve)),
      colors = duo.inks.map((q) => rgb(q.color ?? '#000000'))
    const combinations = overprintMasks(curves.length)
    const fields = Array.from({ length: 1 << curves.length }, (_, mask) => {
      const manual = duo.overprints[combinations.indexOf(mask)]
      if (manual) return rgb(manual)
      return [0, 1, 2].map((c) => colors.reduce((v, color, k) => (mask & (1 << k) ? v * color[c] : v), 1))
    })
    for (let i = 0; i < 256; i++) {
      const amount = curves.map((c) => c(1 - i / 255)),
        result = [0, 0, 0]
      for (const [mask, shade] of fields.entries()) {
        let f = 1
        for (let k = 0; k < curves.length; k++) f *= mask & (1 << k) ? amount[k] : 1 - amount[k]
        for (let j = 0; j < 3; j++) result[j] += f * shade[j]
      }
      for (let j = 0; j < 3; j++) table[3 * i + j] = Math.round(clamp01(result[j]) * 255)
    }
  }
  tables.set(duo, table)
  return table
}
export function alternateInks(duo) {
  const table = inkPreview(duo)
  const lab = duo.alternate ?? new Uint8Array(768)
  if (!duo.alternate)
    for (let i = 0; i < 768; i += 3) {
      const [l, a, b] = rgbToLab(table[i] / 255, table[i + 1] / 255, table[i + 2] / 255)
      lab[i] = Math.round(l * 255)
      lab[i + 1] = Math.round(255 * clamp01((128 + a * 128) / 255))
      lab[i + 2] = Math.round(255 * clamp01((128 + b * 128) / 255))
    }
  return join([
    be16(1),
    be16(duo.inks.length),
    ...duo.inks.map((p) => colorBytes(p.color, true)),
    be16(256),
    lab,
  ])
}
export function tintCanvas(duo, bitmap) {
  const { width, height } = bitmap,
    table = inkPreview(duo)
  const out = surface(width, height),
    g = out.getContext('2d'),
    ctx = bitmap.getContext('2d')
  const rows = Math.max(1, Math.floor(131072 / width))
  for (let y = 0; y < height; y += rows) {
    const data = ctx.getImageData(0, y, width, Math.min(rows, height - y)),
      a = data.data
    for (let i = 0; i < a.length; i += 4) {
      const k = 3 * a[i]
      a[i] = table[k]
      a[i + 1] = table[k + 1]
      a[i + 2] = table[k + 2]
    }
    g.putImageData(data, 0, y)
  }
  return out
}
export function duoPlates(duo, gray, old, depth) {
  const scale = maxSample(depth),
    max = maxSample(old)
  return duo.inks.map((ink) => {
    const data = new (sampleType(depth))(gray.length)
    const curve = inkTransfer(ink.curve)
    for (let i = 0; i < gray.length; i++) data[i] = Math.round(scale * (1 - curve(1 - gray[i] / max)))
    return data
  })
}
