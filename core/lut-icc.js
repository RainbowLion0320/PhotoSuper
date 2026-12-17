// ICC.1 v4 AToB0. The first axis varies slowest. Identity input and
// output curveType elements leave a 16-bit, n-dimensional CLUT between
// them. Lab uses the full v4 PCS range, never the v2 FF00 endpoint.
import { md5 } from '@noble/hashes/legacy.js'
import { check } from './surface.js'
import { maxProfileSize, profileTags } from './color-profile.js'
import { clamp01 } from './blend.js'

const align = (n) => Math.ceil(n / 4) * 4
function ascii(bytes, p, s) {
  for (let i = 0; i < s.length; i++) bytes[p + i] = s.charCodeAt(i)
}
const view = (b) => new DataView(b.buffer, b.byteOffset, b.length)
function tag(kind, n) {
  const a = new Uint8Array(n)
  ascii(a, 0, kind)
  return a
}
function text(s) {
  const a = tag('mluc', 28 + 2 * s.length),
    v = view(a)
  v.setUint32(8, 1)
  v.setUint32(12, 12)
  ascii(a, 16, /[\u3400-\u9fff]/.test(s) ? 'zhCN' : 'enUS')
  v.setUint32(20, 2 * s.length)
  v.setUint32(24, 28)
  for (let i = 0; i < s.length; i++) v.setUint16(28 + i * 2, s.charCodeAt(i))
  return a
}
function d50(a, p) {
  const v = view(a)
  for (const x of [0xf6d6, 0x10000, 0xd32d]) {
    v.setUint32(p, x)
    p += 4
  }
}
function setId(bytes) {
  const v = view(bytes),
    flags = v.getUint32(44),
    intent = v.getUint32(64)
  v.setUint32(44, 0)
  v.setUint32(64, 0)
  bytes.fill(0, 84, 100)
  bytes.set(md5(bytes.subarray(0, v.getUint32(0))), 84)
  v.setUint32(44, flags)
  v.setUint32(64, intent)
}
function sequence() {
  // Two unnamed endpoints. Keep both descriptions for each device,
  // including empty multiLocalizedUnicodeType records.
  const p = tag('pseq', 116),
    v = view(p)
  v.setUint32(8, 2)
  for (const offset of [32, 48, 84, 100]) {
    ascii(p, offset, 'mluc')
    v.setUint32(offset + 12, 12)
  }
  return p
}
function aToB(n, channels, each) {
  const bytes = n ** channels * channels * 2
  const curveSize = 12 * channels
  const matrix = channels === 3
  const start = 32 + curveSize + (matrix ? 48 + curveSize : 0)
  const aCurves = align(start + 20 + bytes)
  check(bytes + 16384 <= maxProfileSize, 'ICC 网格超出 16 MiB，请减少网格点')
  const a = tag('mAB ', aCurves + curveSize),
    v = view(a)
  a[8] = a[9] = channels
  v.setUint32(12, 32)
  v.setUint32(24, start)
  v.setUint32(28, aCurves)
  for (const p of [32, aCurves]) for (let i = 0; i < channels; i++) ascii(a, p + i * 12, 'curv')
  if (matrix) {
    v.setUint32(16, 68)
    v.setUint32(20, 116)
    for (let i = 0; i < 3; i++) {
      v.setUint32(68 + i * 16, 65536)
      ascii(a, 116 + 12 * i, 'curv')
    }
  }
  a.fill(n, start, start + channels)
  a[start + 16] = 2
  let p = start + 20
  each((rgb) => {
    for (let i = 0; i < rgb.length; i++) {
      v.setUint16(p, Math.round(65535 * clamp01(rgb[i])))
      p += 2
    }
  })
  check(p === start + 20 + bytes, 'ICC 网格数据长度错误')
  return a
}
export function lookupProfileBytes(mode, n, title, copyright, each) {
  const space = { RGB: 'RGB ', Lab: 'Lab ', CMYK: 'CMYK', Grayscale: 'GRAY' }[mode]
  check(space, 'ICC 查找表不支持该模式')
  const channels = mode === 'CMYK' ? 4 : mode === 'Grayscale' ? 1 : 3
  const tags = { desc: text(title), cprt: text(copyright) }
  if (mode === 'Lab') {
    tags.wtpt = tag('XYZ ', 20)
    d50(tags.wtpt, 8)
  } else tags.pseq = sequence()
  tags.A2B0 = aToB(n, channels, each)
  const records = Object.entries(tags)
  let start = 132 + records.length * 12
  const size = records.reduce((n, [, data]) => n + align(data.length), start)
  const a = new Uint8Array(size),
    v = view(a)
  v.setUint32(0, size)
  v.setUint32(8, 0x04400000)
  ascii(a, 12, mode === 'Lab' ? 'abst' : 'link')
  ascii(a, 16, space)
  ascii(a, 20, space)
  // A reproducible authoring epoch keeps identical grades byte-stable.
  v.setUint16(24, 2026)
  v.setUint16(26, 1)
  v.setUint16(28, 1)
  ascii(a, 36, 'acsp')
  v.setUint32(64, 1)
  d50(a, 68)
  ascii(a, 80, 'PhSu')
  v.setUint32(128, records.length)
  for (const [i, [key, body]] of records.entries()) {
    const p = 132 + 12 * i
    ascii(a, p, key)
    v.setUint32(p + 4, start)
    v.setUint32(p + 8, body.length)
    a.set(body, start)
    start += align(body.length)
  }
  setId(a)
  return a
}

// Adobe interpolates all four process axes together (16 surrounding
// corners). A tetrahedron on three axes followed by a linear step on the
// remaining axis gives visibly different separations. Only take this
// shortcut for validated CMYK device links with a bare, uniform CLUT.
export function processGrid(profile) {
  if (profile.device !== 'link' || profile.mode !== 'CMYK') return
  const tags = profileTags(profile.bytes)
  for (const k of tags.keys()) if (/^(D2B|A2B[1-9])/.test(k)) return
  const a = tags.get('A2B0')
  if (!a || a.length < 148) return
  const v = view(a)
  const u = (p) => v.getUint32(p)
  if (u(0) !== 0x6d414220 || u(8) !== 0x04040000 || u(16) || u(20)) return
  const clut = u(24),
    end = u(28)
  if (u(12) !== 32 || clut !== 80 || end + 48 > a.length) return
  const n = a[clut]
  if (n < 2 || a[clut + 16] !== 2 || end !== clut + 20 + 8 * n ** 4) return
  for (let i = 0; i < 4; i++) {
    if (a[clut + i] !== n) return
    for (const off of [32, end]) {
      const p = off + i * 12
      if (u(p) !== 0x63757276 || u(p + 8)) return
    }
  }
  const last = n - 1
  const offsets = Array.from(
    { length: 16 },
    (_, i) => 8 * (((n * (i >> 3) + ((i >> 2) & 1)) * n + ((i >> 1) & 1)) * n + (i & 1)),
  )
  return (out, c, m, y, k) => {
    c = clamp01(c) * last
    m = clamp01(m) * last
    y = clamp01(y) * last
    k = clamp01(k) * last
    const x0 = Math.min(c | 0, last - 1),
      x1 = Math.min(m | 0, last - 1)
    const x2 = Math.min(y | 0, last - 1),
      x3 = Math.min(k | 0, last - 1)
    const base = clut + 20 + 8 * (((x0 * n + x1) * n + x2) * n + x3)
    c -= x0
    m -= x1
    y -= x2
    k -= x3
    let cyan = 0,
      magenta = 0,
      yellow = 0,
      black = 0
    for (let i = 0; i < 16; i++) {
      const weight = (i & 8 ? c : 1 - c) * (i & 4 ? m : 1 - m) * (i & 2 ? y : 1 - y) * (i & 1 ? k : 1 - k)
      if (!weight) continue
      const p = base + offsets[i]
      cyan += weight * v.getUint16(p)
      magenta += weight * v.getUint16(p + 2)
      yellow += weight * v.getUint16(p + 4)
      black += weight * v.getUint16(p + 6)
    }
    out[0] = cyan / 65535
    out[1] = magenta / 65535
    out[2] = yellow / 65535
    out[3] = black / 65535
  }
}

// An order edit on an existing table is a pure permutation. Keep its
// original 16-bit rounding, descriptions, copyright and extra tags.
// Only the standard, identity-shaper layout can be patched this way.
export function permuteLookupProfile(bytes, swapInputs, swapOutputs) {
  if (!bytes || bytes.length < 144) return
  const v = view(bytes),
    u = (p) => v.getUint32(p)
  if (u(12) !== 0x6c696e6b || u(16) !== 0x52474220 || u(20) !== u(16) || u(36) !== 0x61637370) return
  const count = u(128),
    size = u(0)
  if (count > 4096 || size > bytes.length || 132 + count * 12 > size) return
  let start, length
  for (let i = 0; i < count; i++) {
    const p = 132 + i * 12
    if (u(p) === 0x41324230) {
      if (start) return
      start = u(p + 4)
      length = u(p + 8)
    }
  }
  if (
    !start ||
    start + length > size ||
    start < 132 + 12 * count ||
    length < 124 ||
    u(start) !== 0x6d414220 ||
    u(start + 8) !== 0x03030000
  )
    return
  const block = new DataView(bytes.buffer, bytes.byteOffset + start, length)
  const get = (p) => block.getUint32(p)
  const first = get(12),
    mat = get(16),
    middle = get(20),
    clut = get(24),
    last = get(28)
  if (first !== 32 || clut + 20 > length || last + 36 > length) return
  if (mat || middle) {
    if (mat !== 68 || middle !== 116 || clut !== 152) return
    for (let i = 0; i < 12; i++) if (get(mat + i * 4) !== ([0, 4, 8].includes(i) ? 65536 : 0)) return
  } else if (clut !== 68) return
  for (const p of [first, middle].filter(Boolean))
    for (let i = 0; i < 3; i++) {
      if (get(p + 12 * i) !== 0x63757276 || get(p + 12 * i + 8) !== 0) return
    }
  // Photoshop CS6 uses an identity parametric A curve (type 3)
  // instead of three zero-length curveType elements.
  if (get(last) === 0x70617261) {
    if (last + 96 > length) return
    for (let i = 0; i < 3; i++) {
      const p = last + 32 * i
      if (
        get(p) !== 0x70617261 ||
        get(p + 8) !== 0x30000 ||
        get(p + 12) !== 65536 ||
        get(p + 16) !== 65536 ||
        get(p + 20) ||
        get(p + 24) ||
        get(p + 28)
      )
        return
    }
  } else
    for (let i = 0; i < 3; i++) {
      if (get(last + 12 * i) !== 0x63757276 || get(last + 12 * i + 8) !== 0) return
    }
  const n = block.getUint8(clut)
  if (
    n < 2 ||
    block.getUint8(clut + 1) !== n ||
    block.getUint8(clut + 2) !== n ||
    block.getUint8(clut + 16) !== 2 ||
    last !== align(clut + 20 + 6 * n ** 3)
  )
    return
  const result = new Uint8Array(bytes),
    target = view(result)
  const base = start + clut + 20
  for (let i = 0; i < n ** 3; i++) {
    const j = swapInputs ? ((i % n) * n + (Math.floor(i / n) % n)) * n + Math.floor(i / (n * n)) : i
    for (let c = 0; c < 3; c++)
      target.setUint16(base + 6 * i + 2 * c, v.getUint16(base + 6 * j + 2 * (swapOutputs ? 2 - c : c)))
  }
  if (bytes[8] === 4 && bytes.subarray(84, 100).some((x) => x)) setId(result)
  return result
}
