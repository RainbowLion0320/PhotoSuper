import { check, number } from './surface.js'
import {
  axes,
  lutTable,
  preCurve,
  table1D,
  sampleCount,
  reorderGrid,
  unitRange,
  validRange,
  linearRow,
} from './lut-grid.js'

const lineLimit = 16 * 1024 * 1024
function* records(text) {
  let start = 0
  for (let i = 0; i <= text.length; i++) {
    if (i !== text.length && text.charCodeAt(i) !== 10 && text.charCodeAt(i) !== 13) continue
    check(i - start <= lineLimit, '查找表单行过长')
    const line = text.slice(start, i).trim()
    start = i + 1
    if (!line || line.startsWith('#')) continue
    const cleaned = line.startsWith('TITLE ') ? line : line.split('#', 1)[0].trim()
    if (cleaned) yield cleaned
  }
}
const rows = (text) => {
  const iter = records(text)
  return () => {
    const s = iter.next()
    check(!s.done, 'LUT 数据提前结束')
    return s.value
  }
}
const count = (s, min = 2, max = 1048576) => number(Number(s), min, max, true)
export function nums(line, n) {
  const values = line.trim().split(/\s+/)
  check(n === undefined || values.length === n, '查找表每行需要 ' + n + ' 个数值')
  for (let i = 0; i < values.length; i++) {
    const s = values[i]
    check(
      /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s) && Number.isFinite(+s) && Math.abs(+s) < 1e20,
      '查找表包含无效数值',
    )
    values[i] = +s
  }
  return values
}
function allocate(n, len) {
  check(n <= len + 1 && n <= 3 * 256 ** 3, 'LUT 声明的表格过大或文件不完整')
  return new Float32Array(n)
}
function range2(values) {
  const a = nums(values, 2)
  return validRange([axes(a[0]), axes(a[1])])
}
export function cubeTable(text, settings = {}) {
  try {
    let n = 0,
      m = 0,
      table,
      i = 0,
      title = '',
      range1,
      range3,
      domain
    for (const line of records(text)) {
      const split = line.search(/\s/)
      const key = line.slice(0, split),
        value = line.slice(split + 1).trim()
      if (/^[A-Z]/.test(line)) {
        check(!table, '数据开始后不应出现文件头')
        switch (key) {
          case 'TITLE':
            title = value.replace(/^"|"$/g, '')
            break
          case 'LUT_1D_SIZE':
            check(!n, '重复的一维尺寸')
            n = count(value)
            break
          case 'LUT_3D_SIZE':
            check(!m, '重复的三维尺寸')
            m = count(value, 2, 256)
            break
          case 'LUT_1D_INPUT_RANGE':
            range1 = range2(value)
            break
          case 'LUT_3D_INPUT_RANGE':
            range3 = range2(value)
            break
          case 'DOMAIN_MIN':
          case 'DOMAIN_MAX':
            domain ??= unitRange()
            domain[key === 'DOMAIN_MIN' ? 0 : 1] = nums(value, 3)
            break
          default:
            throw Error('未支持的字段 ' + key.slice(0, 60))
        }
      } else {
        if (!table) {
          check(n || m, '缺少 LUT_1D_SIZE 或 LUT_3D_SIZE')
          table = allocate(3 * (n + m ** 3), text.length)
        }
        check(i < table.length, 'LUT 数据过多')
        table.set(nums(line, 3), i)
        i += 3
      }
    }
    check(table && i === table.length, '查找表长度与声明尺寸不符')
    check((!range1 || n) && (!range3 || m), '查找表输入范围和尺寸不匹配')
    if (domain) {
      check(!range1 && !range3, '不能混用 DOMAIN 和 INPUT_RANGE')
      if (n) range1 = validRange(domain)
      else range3 = validRange(domain)
    }
    const pre = n ? table1D(table.subarray(0, n * 3), range1) : null
    return lutTable(
      {
        title,
        pre,
        shaper: n,
        inputRange: range1,
        shape: m ? axes(m) : null,
        data: table.subarray(n * 3),
        range: range3,
      },
      settings,
    )
  } catch (e) {
    throw Error('CUBE · ' + e.message)
  }
}
function bitDepth(peak) {
  return [8, 10, 12, 16].find((n) => peak < 2 ** (n + 1)) || 16
}
export function discreet(text, settings = {}) {
  let shaper,
    mesh,
    maximum = 0,
    pos = 0
  const buffer = allocate(Math.min(256 ** 3 * 3, Math.ceil((text.length + 1) / 2)), text.length)
  for (const line of records(text)) {
    if (/^mesh\s/i.test(line)) {
      const [, bits] = nums(line.slice(4), 2)
      mesh = number(bits, 8, 16, true)
      continue
    }
    if (/^(3DMESH|LUT[^\s]*|GAMMA|DYEFREE|FILM|LOG|END|Truelight)(?:\s|$)/i.test(line)) continue
    const row = nums(line)
    check(
      row.every((v) => Number.isInteger(v) && Math.abs(v) < 2 ** 25),
      '3DL 表仅支持整数',
    )
    if (row.length !== 3) {
      check(!pos && !shaper && row.length > 3 && row.length <= 65536, '3DL 曲线长度无效')
      shaper = row
      continue
    }
    check(pos + 3 <= buffer.length, '3DL 网格过大')
    for (const v of row) {
      maximum = Math.max(maximum, v)
      buffer[pos++] = v
    }
  }
  let pre
  if (shaper) {
    let high = 0
    for (const v of shaper) high = Math.max(high, v)
    const denom = 2 ** bitDepth(high) - 1
    if (shaper.some((v, i) => Math.abs(v - (i * denom) / (shaper.length - 1)) >= 2)) {
      const seq = shaper.map((x) => x / denom)
      pre = (v) => linearRow(seq, seq.length, 1, 0, v)
    }
  }
  const n = Math.round(Math.cbrt(pos / 3))
  check(n ** 3 * 3 === pos && (!pos || n >= 2), '3DL 需要完整的立方体网格')
  const bits = settings.bits ?? mesh ?? bitDepth(maximum)
  number(bits, 8, 16, true)
  const data = buffer.subarray(0, pos)
  for (let i = 0; i < pos; i++) data[i] /= 2 ** bits - 1
  return lutTable(
    {
      pre,
      shaper: shaper?.length,
      shape: n ? axes(n) : undefined,
      bits,
      data: n ? reorderGrid(data, n) : null,
    },
    settings,
  )
}
export function cineSpace(text, settings = {}) {
  const row = rows(text)
  check(row() === 'CSPLUTV100', 'CSP 文件头无效')
  const kind = row()
  check(kind === '1D' || kind === '3D', 'CSP 应为 1D 或 3D')
  let line = row(),
    title = ''
  if (line === 'BEGIN METADATA') {
    while ((line = row()) !== 'END METADATA') if (!title) title = line.slice(0, 256)
    line = row()
  }
  const pre = [],
    lengths = [],
    inputRange = [[], []]
  for (let i = 0; i < 3; i++) {
    const n = count(i ? row() : line, 0)
    lengths.push(n)
    if (n === 0) {
      pre.push((x) => x)
      inputRange[0].push(0)
      inputRange[1].push(1)
      continue
    }
    const x = nums(row(), n),
      y = nums(row(), n)
    inputRange[0].push(x[0])
    inputRange[1].push(x[n - 1])
    pre.push(preCurve(x, y))
  }
  const dim = nums(row(), kind === '3D' ? 3 : 1)
  const n = kind === '3D' ? sampleCount(dim) : count(dim[0])
  const data = allocate(3 * n, text.length)
  for (let i = 0; i < n; i++) data.set(nums(row(), 3), i * 3)
  const line1d = kind === '1D' && table1D(data)
  const f = (x, i) => (line1d ? line1d(pre[i](x), i) : pre[i](x))
  return lutTable(
    {
      title,
      shape: line1d ? null : dim,
      shaper: line1d ? n : Math.max(...lengths),
      pre: f,
      data,
      inputRange,
      preSizes: lengths,
    },
    settings,
  )
}
export function spi1d(text) {
  let n = 0,
    c = 0,
    range,
    table,
    pos = 0,
    done = false
  for (const line of records(text)) {
    if (line === '}') {
      done = true
      break
    }
    if (table) {
      const values = nums(line, c)
      check(pos < table.length, 'SPI1D 样本过多')
      table[pos++] = values[0]
      table[pos++] = values[1] ?? values[0]
      table[pos++] = values[2] ?? (c === 2 ? 0 : values[0])
    } else if (line === '{') {
      check(n && c, 'SPI1D 缺少尺寸或通道数')
      table = allocate(3 * n, text.length * 3)
    } else if (/^Version\s+1$/.test(line)) continue
    else if (/^From\s/.test(line)) range = range2(line.slice(4))
    else if (/^Length\s/.test(line)) n = count(line.slice(6))
    else if (/^Components\s/.test(line)) c = count(line.slice(10), 1, 3)
    else throw Error('未知的 SPI1D 记录')
  }
  check(done && table && pos === n * 3, 'SPI1D 数据被截断')
  return lutTable({ pre: table1D(table, range), shaper: n, inputRange: range })
}
export function spi3d(text, settings = {}) {
  const row = rows(text)
  check(/^SPILUT\s+1(?:\.0)?$/.test(row()) && /^3\s+3$/.test(row()), 'SPI3D 文件头无效')
  const shape = nums(row(), 3),
    n = sampleCount(shape)
  const data = allocate(3 * n, text.length)
  const seen = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    const entry = nums(row(), 6)
    for (let c = 0; c < 3; c++) number(entry[c], 0, shape[c] - 1, true)
    const pos = entry[0] + shape[0] * (entry[1] + shape[1] * entry[2])
    check(!seen[pos], 'SPI3D 输入索引重复')
    seen[pos] = 1
    data.set(entry.slice(3), pos * 3)
  }
  return lutTable({ shape, data }, settings)
}
export function spiMatrix(text) {
  const a = nums([...records(text)].join(' '), 12)
  return {
    kind: 'matrix',
    apply(out, r, g, b) {
      for (let c = 0, i = 0; c < 3; c++, i += 4)
        out[c] = a[i] * r + a[i + 1] * g + a[i + 2] * b + a[i + 3] / 65535
    },
  }
}
