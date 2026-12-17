import { check, dimensions, number } from './surface.js'
import { headerText } from './light-text.js'
import { sceneMatrix, scenePrimaries, multiplyRGB } from './scene-color.js'
import { concatBytes } from './channel-bytes.js'

export function radianceInfo(bytes) {
  const { line, position } = headerText(bytes)
  check(/^#\?(RADIANCE|RGBE)$/.test(line()), '缺少 Radiance 标识')
  let coding,
    exposure = 1,
    primaries,
    pixelAspectRatio = 1
  const correction = [1, 1, 1]
  for (let item = line(); item; item = line()) {
    const [key, value] = item.split(/\s*=\s*/)
    if (key === 'FORMAT') coding = value
    if (key === 'EXPOSURE') exposure *= Number(value)
    if (key === 'PIXASPECT') pixelAspectRatio *= Number(value)
    if (key === 'PRIMARIES') primaries = value?.split(/\s+/).map(Number)
    if (key === 'COLORCORR') {
      const c = value?.split(/\s+/).map(Number)
      check(c?.length === 3, 'HDR 色彩校正参数不完整')
      for (let i = 0; i < 3; i++) correction[i] *= c[i]
    }
  }
  check(['32-bit_rle_rgbe', '32-bit_rle_xyze'].includes(coding), '需要 RGBE 或 XYZE 编码的 Radiance 文件')
  check(
    [exposure, pixelAspectRatio, ...correction].every((n) => Number.isFinite(n) && n > 0),
    'Radiance 曝光或比例无效',
  )
  if (primaries) check(primaries.length === 8 && primaries.every(Number.isFinite), 'Radiance 色度信息无效')
  const m = /^([+-][XY])\s+(\d+)\s+([+-][XY])\s+(\d+)$/.exec(line())
  check(m && m[1][1] !== m[3][1], 'Radiance 扫描方向无效')
  const axes = [m[1], m[3]],
    rows = Number(m[2]),
    cols = Number(m[4])
  const [width, height] = axes[0][1] === 'X' ? [rows, cols] : [cols, rows]
  dimensions(width, height)
  return {
    format: 'HDR',
    coding,
    width,
    height,
    axes,
    rows,
    cols,
    exposure,
    correction,
    primaries,
    pixelAspectRatio,
    offset: position(),
  }
}
function readLine(bytes, pos, row, cols) {
  const ok = (n) => check(pos + n <= bytes.length, 'Radiance 扫描行不完整')
  ok(4)
  if (cols >= 8 && cols <= 32767 && bytes[pos] === 2 && bytes[pos + 1] === 2 && !(bytes[pos + 2] & 128)) {
    check(bytes[pos + 2] * 256 + bytes[pos + 3] === cols, 'Radiance 扫描行宽度与头部不符')
    pos += 4
    for (let c = 0; c < 4; c++)
      for (let x = 0; x < cols; ) {
        ok(1)
        const val = bytes[pos++],
          run = val > 128,
          n = run ? val - 128 : val
        check(n && x + n <= cols, 'Radiance 扫描行游程越界')
        ok(run ? 1 : n)
        const v = bytes[pos]
        if (run) pos++
        for (let j = 0; j < n; j++) row[x++ * 4 + c] = run ? v : bytes[pos++]
      }
  } else {
    let stride = 1
    for (let x = 0; x < cols; ) {
      ok(4)
      if (bytes[pos] === 1 && bytes[pos + 1] === 1 && bytes[pos + 2] === 1) {
        const n = bytes[pos + 3] * stride
        check(x > 0 && stride <= 65536 && n <= cols - x, 'Radiance 旧式游程无效')
        for (let i = 0; i < n; i++, x++) row.copyWithin(x * 4, (x - 1) * 4, x * 4)
        stride *= 256
      } else {
        row.set(bytes.subarray(pos, pos + 4), x++ * 4)
        stride = 1
      }
      pos += 4
    }
  }
  return pos
}
export function radianceImage(bytes, opts) {
  const a = radianceInfo(bytes),
    { width, height, rows, cols, axes } = a
  const data = new Float32Array(width * height * 4),
    row = new Uint8Array(cols * 4)
  let pos = a.offset
  const convert =
    opts.space === 'numbers'
      ? null
      : sceneMatrix(a.coding.endsWith('xyze') ? scenePrimaries.xyz : a.primaries)
  const rgb = [],
    gain = a.correction.map((n) => (opts.exposure ? 1 / (n * a.exposure) : 1))
  const stride = (ax) => ({ '+X': 1, '-X': -1, '-Y': width, '+Y': -width })[ax]
  const di = stride(axes[0]),
    dj = stride(axes[1])
  const start = (di < 0 ? (1 - rows) * di : 0) + (dj < 0 ? (1 - cols) * dj : 0)
  for (let y = 0; y < rows; y++) {
    pos = readLine(bytes, pos, row, cols)
    for (let x = 0, p = (start + y * di) * 4; x < cols; x++, p += dj * 4) {
      const e = row[x * 4 + 3],
        k = e ? 2 ** (e - 136) : 0
      const r = row[x * 4] * k * gain[0],
        g = row[x * 4 + 1] * k * gain[1],
        b = row[x * 4 + 2] * k * gain[2]
      if (convert) {
        multiplyRGB(convert, r, g, b, rgb)
        data[p] = rgb[0]
        data[p + 1] = rgb[1]
        data[p + 2] = rgb[2]
      } else {
        data[p] = r
        data[p + 1] = g
        data[p + 2] = b
      }
      data[p + 3] = 1
      check(
        Number.isFinite(data[p]) && Number.isFinite(data[p + 1]) && Number.isFinite(data[p + 2]),
        'Radiance 超出 32 位浮点范围',
      )
    }
  }
  return { width, height, data, name: 'Radiance · ' + a.coding.slice(-4).toUpperCase() }
}
function pack(row, width) {
  if (width < 8 || width > 32767) return row.slice()
  const out = new Uint8Array(8 + width * 8)
  out.set([2, 2, width >> 8, width])
  let p = 4
  for (let c = 0; c < 4; c++) {
    let x = 0
    const run = (i) => {
      let n = 1
      while (i + n < width && n < 127 && row[i * 4 + c] === row[(i + n) * 4 + c]) n++
      return n
    }
    while (x < width) {
      const n = run(x)
      if (n >= 4) {
        out[p++] = 128 + n
        out[p++] = row[x * 4 + c]
        x += n
      } else {
        const begin = x
        do x++
        while (x < width && run(x) < 4 && x - begin < 128)
        out[p++] = x - begin
        for (let j = begin; j < x; j++) out[p++] = row[j * 4 + c]
      }
    }
  }
  return out.slice(0, p)
}
export function writeRadiance({ width, height, data }, opts = {}, issues = {}) {
  const xyze = !!opts.xyze,
    convert = xyze ? sceneMatrix(undefined, scenePrimaries.xyz) : null
  const exposure = number(opts.exposure ?? 1, 1e-20, 1e20)
  const header = ['#?RADIANCE', 'FORMAT=32-bit_rle_' + (xyze ? 'xyze' : 'rgbe')]
  if (!xyze) header.push('PRIMARIES=' + scenePrimaries.srgb.join(' '))
  if (exposure !== 1) header.push('EXPOSURE=' + exposure)
  header.push('', '-Y ' + height + ' +X ' + width, '')
  const parts = [new TextEncoder().encode(header.join('\n'))],
    row = new Uint8Array(width * 4),
    rgb = []
  issues.negative = 0
  issues.underflow = 0
  for (let y = 0, p = 0; y < height; y++) {
    for (let x = 0, i = 0; x < width; x++, i += 4, p += 4) {
      let r = data[p],
        g = data[p + 1],
        b = data[p + 2]
      if (convert) {
        multiplyRGB(convert, r, g, b, rgb)
        ;[r, g, b] = rgb
      }
      if (Math.min(r, g, b) < 0) issues.negative++
      r = Math.max(0, r * exposure)
      g = Math.max(0, g * exposure)
      b = Math.max(0, b * exposure)
      const peak = Math.max(r, g, b)
      check(Number.isFinite(peak) && peak < 2 ** 127, 'Radiance 亮度超出编码范围，请降低曝光倍数')
      if (peak < 2 ** -128) {
        if (peak) issues.underflow++
        row.fill(0, i, i + 4)
      } else {
        let e = Math.floor(Math.log2(peak)) + 1
        if (peak < 2 ** (e - 1)) e--
        const k = 2 ** (8 - e)
        row[i] = r * k
        row[i + 1] = g * k
        row[i + 2] = b * k
        row[i + 3] = e + 128
      }
    }
    parts.push(pack(row, width))
  }
  return concatBytes(parts)
}
