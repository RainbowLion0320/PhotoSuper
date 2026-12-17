import { check, number } from './surface.js'
import { clamp01 } from './blend.js'
import { concatBytes } from './channel-bytes.js'
import { readLookup, lookupLimit } from './lut.js'
import { lookupProfileBytes } from './lut-icc.js'
import { unitRange, validRange, axes } from './lut-grid.js'

export const lookupOutputs = ['cube', '3dl', 'csp', 'look', 'icc', 'spi3d']
export function lutText(s, limit = 240) {
  return String(s ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069"]/g, ' ')
    .trim()
    .slice(0, limit)
}
const valueText = (x) => (x === 0 ? '0' : Number(x.toPrecision(9)).toString())
function textStream() {
  const chunks = [],
    encode = new TextEncoder()
  let part = '',
    size = 0
  function flush() {
    const bytes = encode.encode(part)
    size += bytes.length
    check(size <= lookupLimit, '导出的查找表过大，请减少网格点')
    chunks.push(bytes)
    part = ''
  }
  return {
    push(s) {
      part += s
      if (part.length > 65535) flush()
    },
    finish() {
      flush()
      return concatBytes(chunks)
    },
  }
}
export function mapLookup(transform, samples, channels = 3) {
  if (transform.batch) return transform.batch(samples, channels)
  const out = [0, 0, 0, 0]
  for (let i = 0; i < samples.length; i += channels) {
    transform.apply(out, samples[i], samples[i + 1], samples[i + 2], samples[i + 3])
    for (let j = 0; j < channels; j++) samples[i + j] = out[j]
  }
  return samples
}
const fastFirst = new Set(['cube', 'look', 'csp'])
function grid(transform, report, range) {
  const { grid: n, channels, format, nodes } = report
  const fast = fastFirst.has(format)
  return (consume) => {
    const step = 16384
    for (let i = 0; i < nodes; i += step) {
      const length = Math.min(step, nodes - i)
      const values = new Float32Array(length * channels)
      for (let j = 0; j < length; j++) {
        let q = i + j
        for (let dir = 0; dir < channels; dir++) {
          const c = fast ? dir : channels - 1 - dir,
            t = (q % n) / (n - 1)
          values[j * channels + c] = range ? range[0][c] + t * (range[1][c] - range[0][c]) : t
          q = Math.floor(q / n)
        }
      }
      const out = mapLookup(transform, values, channels)
      check(out.length === values.length, '查找表输出通道不符')
      for (let k = 0; k < out.length; k++) {
        const v = out[k]
        check(Number.isFinite(v) && Math.abs(v) < 1e20, '变换产生了不能保存的数值')
        report.min = Math.min(report.min, v)
        report.max = Math.max(report.max, v)
        if (v < 0 || v > 1) report.outOfRange++
      }
      consume(out, i)
    }
  }
}
const hex = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0').toUpperCase())
function writeLook(n, each) {
  const { push, finish } = textStream(),
    buf = new DataView(new ArrayBuffer(4))
  push(`<?xml version="1.0" encoding="UTF-8"?>\n<look>\n<shaders/>\n<LUT>\n<size>"${n}"</size>\n<data>"\n`)
  each((values) => {
    let line = ''
    for (let i = 0; i < values.length; i++) {
      buf.setFloat32(0, values[i], true)
      for (let j = 0; j < 4; j++) line += hex[buf.getUint8(j)]
      if (line.length >= 96) {
        push(line + '\n')
        line = ''
      }
    }
    if (line) push(line + '\n')
  })
  push('"</data>\n</LUT>\n</look>\n')
  return finish()
}
function tableText(report, each, range) {
  const { format, grid: n, title, copyright, bits } = report
  const { push, finish } = textStream()
  const meta = copyright ? '# ' + copyright + '\n' : ''
  switch (format) {
    case 'cube':
      push(`TITLE "${title}"\n${meta}LUT_3D_SIZE ${n}\n`)
      if (range) push('DOMAIN_MIN ' + range[0].join(' ') + '\nDOMAIN_MAX ' + range[1].join(' ') + '\n')
      break
    case 'csp':
      push(
        'CSPLUTV100\n3D\n\nBEGIN METADATA\n' +
          title +
          '\n' +
          (copyright ? copyright + '\n' : '') +
          'END METADATA\n\n',
      )
      for (let c = 0; c < 3; c++) push(`2\n${range?.[0][c] ?? 0} ${range?.[1][c] ?? 1}\n0 1\n`)
      push(axes(n).join(' ') + '\n')
      break
    case '3dl': {
      const power = Math.log2(n - 1)
      push('# ' + title + '\n' + meta)
      if (Number.isInteger(power)) push(`3DMESH\nMesh ${power} ${bits}\n`)
      // Three numbers are ambiguous with a sample triplet in a 3DL.
      if (n > 3) push(Array.from({ length: n }, (_, i) => Math.round((1023 * i) / (n - 1))).join(' ') + '\n')
      break
    }
    case 'spi3d':
      push('SPILUT 1.0\n3 3\n' + axes(n).join(' ') + '\n')
      break
  }
  const fmt = format === '3dl' ? (x) => String(Math.round(clamp01(x) * (2 ** bits - 1))) : valueText
  each((values, start) => {
    for (let j = 0; j < values.length; j += 3) {
      if (format === 'spi3d') {
        const q = start + j / 3
        push(Math.floor(q / (n * n)) + ' ' + (Math.floor(q / n) % n) + ' ' + (q % n) + ' ')
      }
      push(fmt(values[j]) + ' ' + fmt(values[j + 1]) + ' ' + fmt(values[j + 2]) + '\n')
    }
  })
  return finish()
}
export function writeLookup(transform, settings = {}) {
  const { format = 'cube', grid: n = transform.mode === 'CMYK' && format === 'icc' ? 17 : 33 } = settings
  check(lookupOutputs.includes(format), '查找表输出格式无效')
  const mode = transform.mode ?? 'RGB'
  const channels = mode === 'CMYK' ? 4 : mode === 'Grayscale' ? 1 : 3
  check(mode === 'RGB' || format === 'icc', '此查找表需要导出为 ICC，或先转换为 RGB')
  number(n, 2, 129, true)
  const title = lutText(settings.title || transform.title) || 'PhotoSuper'
  if (format === 'csp') check(!/^END METADATA$/i.test(title), 'CSP 标题与结构标记冲突')
  const copyright = lutText(settings.copyright, 512)
  const range = settings.range
  if (format === 'csp') check(!/^END METADATA$/i.test(copyright), 'CSP 版权信息与结构标记冲突')
  if (range) {
    check(
      ['cube', 'csp'].includes(format) && Array.isArray(range) && range.length === 2,
      '仅 CUBE 和 CSP 可指定输入范围',
    )
    validRange(range)
  }
  const report = {
    title,
    copyright,
    mode,
    channels,
    format,
    grid: n,
    nodes: n ** channels,
    min: Infinity,
    max: -Infinity,
    outOfRange: 0,
  }
  if (format === '3dl') {
    report.bits = settings.outputBits ?? 12
    check([8, 10, 12, 16].includes(report.bits), '3DL 输出位深无效')
  }
  const each = grid(transform, report, range)
  let bytes
  if (format === 'icc') bytes = lookupProfileBytes(mode, n, title, copyright, each)
  else if (format === 'look') bytes = writeLook(n, each)
  else bytes = tableText(report, each, range)
  report.bytes = bytes.length
  report.clipped = ['icc', '3dl'].includes(format) ? report.outOfRange : 0
  return { bytes, report }
}
// Compare off-node points in addition to checking the exported file
// structure. Interpolation, finite grid spacing and clipping are visible.
export function checkLookup(transform, product, settings = {}) {
  const { bytes, report: r } = product
  const copy = readLookup(bytes, r.format, { bits: r.bits }, { mode: r.mode })
  const count = 1024,
    c = r.channels,
    range = settings.range ?? unitRange()
  let seed = 739381
  const values = Float32Array.from({ length: count * c }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    const j = i % c,
      u = i < 2 * c ? Math.floor(i / c) : seed / 4294967296
    return (range[0][j] ?? 0) + u * ((range[1][j] ?? 1) - (range[0][j] ?? 0))
  })
  const left = mapLookup(transform, values.slice(), c),
    right = mapLookup(copy, values, c)
  let max = 0,
    total = 0
  for (let i = 0; i < left.length; i++) {
    const d = Math.abs(left[i] - right[i])
    check(Number.isFinite(d), '查找表读回得到无效颜色')
    max = Math.max(max, d)
    total += d
  }
  r.readback = { samples: left.length, mae: total / left.length, max }
  return product
}
