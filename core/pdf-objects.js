// The editable document is made of private streams, not the drawing
// commands on the page. Resolve only dictionaries and explicitly requested
// streams. Do not search for object headers or endstream in binary images.
import { Inflate } from 'pako'
import { check } from './surface.js'
import { concatBytes as join } from './channel-bytes.js'
import { predictTiff } from './tiff-compression.js'

const mb = 1048576
const cap = 512 * mb
const integer = (n, max = cap) => Number.isSafeInteger(n) && n >= 0 && n <= max
const white = (n) => n === 0 || n === 9 || n === 10 || n === 12 || n === 13 || n === 32
const delim = (n) =>
  white(n) ||
  n === 37 ||
  n === 47 ||
  n === 40 ||
  n === 41 ||
  n === 60 ||
  n === 62 ||
  n === 91 ||
  n === 93 ||
  n === 123 ||
  n === 125
// PDF object strings can contain any byte. Latin-1 in TextDecoder maps
// bytes 0x80–0x9f to Windows-1252, which corrupts literal font data.
function text(a, i, j) {
  let out = ''
  for (; i < j; i += 16384) out += String.fromCharCode(...a.subarray(i, Math.min(j, i + 16384)))
  return out
}
const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)$/
class Reference {
  constructor(id, gen) {
    this.id = id
    this.gen = gen
  }
}
function parser(a, pos = 0, end = a.length) {
  const cursor = { pos, take, value, space }
  let count = 0
  function space() {
    while (cursor.pos < end) {
      if (white(a[cursor.pos])) {
        cursor.pos++
        continue
      }
      if (a[cursor.pos] !== 37) break
      while (cursor.pos < end && a[cursor.pos] !== 10 && a[cursor.pos] !== 13) cursor.pos++
    }
  }
  function take() {
    space()
    const i = cursor.pos
    check(i < end && ++count <= 1200000, 'PDF 对象越界或过大')
    const c = a[cursor.pos++]
    if (c === 40) {
      let nesting = 1
      while (cursor.pos < end && nesting) {
        const v = a[cursor.pos++]
        if (v === 40) nesting++
        if (v === 41) nesting--
        if (v === 92) cursor.pos++
        check(cursor.pos - i <= mb, 'PDF 字符串过长')
      }
      check(!nesting && cursor.pos <= end, 'PDF 字符串不完整')
    } else if ((c === 60 || c === 62) && a[cursor.pos] === c) cursor.pos++
    else if (c === 60) {
      const stop = a.indexOf(62, cursor.pos)
      check(stop >= cursor.pos && stop < end && stop - i <= 2 * mb, 'PDF 十六进制数据异常')
      cursor.pos = stop + 1
    } else if (c === 47 || !delim(c)) {
      while (cursor.pos < end && !delim(a[cursor.pos])) cursor.pos++
      check(cursor.pos - i <= 4096, 'PDF 字段过长')
    }
    const raw = text(a, i, cursor.pos)
    return c === 47 ? raw.replace(/#([0-9a-f]{2})/gi, (_, v) => String.fromCharCode(parseInt(v, 16))) : raw
  }
  function value(depth = 0, first) {
    check(depth < 50, 'PDF 内嵌字典过深')
    const key = first ?? take()
    if (key === '<<') {
      const o = Object.create(null)
      for (let i = 0; i < 65536; i++) {
        const token = take()
        if (token === '>>') return o
        check(token[0] === '/' && !Object.hasOwn(o, token.slice(1)), 'PDF 字典字段异常')
        o[token.slice(1)] = value(depth + 1)
      }
      throw Error('PDF 字典过大')
    }
    if (key === '[') {
      const list = []
      while (list.length < 262144) {
        const token = take()
        if (token === ']') return list
        list.push(value(depth + 1, token))
      }
      throw Error('PDF 数组过大')
    }
    if (key === 'null') return null
    if (key === 'true' || key === 'false') return key === 'true'
    if (numeric.test(key)) {
      const num = Number(key)
      check(Number.isFinite(num), 'PDF 数值无效')
      if (integer(num, 2147483647)) {
        const saved = cursor.pos
        space()
        if (cursor.pos < end && a[cursor.pos] >= 48 && a[cursor.pos] <= 57) {
          const gen = Number(take())
          space()
          if (integer(gen, 65535) && a[cursor.pos] === 82 && cursor.pos < end && take() === 'R')
            return new Reference(num, gen)
        }
        cursor.pos = saved
      }
      return num
    }
    check(['/', '(', '<'].includes(key[0]), 'PDF 值无法解析')
    return key
  }
  return cursor
}

function unzip(input, limit, shortTrailer) {
  const inflater = new Inflate({ chunkSize: 65536 })
  let size = 0
  const pieces = []
  inflater.onData = (b) => {
    size += b.length
    check(size <= limit, 'PDF 数据流超过解压上限')
    pieces.push(b)
  }
  const ok = inflater.push(input, true)
  // Photoshop 27.4 sometimes stops the private stream at the first NUL
  // in its Adler-32. Verify an independent DEFLATE end, the entire prefix
  // and the exact cut position. Object streams and xrefs remain strict.
  if (shortTrailer && ok && !inflater.ended && !inflater.err &&
      (input[0] & 15) === 8 && input[0] < 128 && !(input[1] & 32) &&
      (input[0] * 256 + input[1]) % 31 === 0) {
    pieces.length = 0
    size = 0
    const raw = new Inflate({ raw: true, chunkSize: 65536 })
    raw.onData = inflater.onData
    check(raw.push(input.subarray(2), true) && raw.ended && !raw.err &&
      size === inflater.strm.total_out, 'PDF ZIP 数据流损坏或截断')
    const prefix = raw.strm.avail_in
    const checksum = new Uint8Array(4)
    new DataView(checksum.buffer).setUint32(0, inflater.strm.adler)
    check(checksum.indexOf(0) === prefix &&
      input.subarray(input.length - prefix).every((v, i) => v === checksum[i]), 'PDF ZIP 校验码不匹配')
    shortTrailer()
    return pieces.length === 1 ? pieces[0] : join(pieces)
  }
  check(ok && inflater.ended && !inflater.err, 'PDF ZIP 数据流损坏或截断')
  return pieces.length === 1 ? pieces[0] : join(pieces)
}
function depredict(data, params, max) {
  const { Predictor: p = 1, Colors: n = 1, BitsPerComponent: b = 8, Columns: w = 1 } = params || {}
  if (p === 1) return data
  check(integer(n, 56) && n && integer(w, 65536) && w && [1, 2, 4, 8, 16].includes(b), 'PDF 预测参数异常')
  const row = Math.ceil((w * b * n) / 8)
  if (p === 2) {
    check(data.length % row === 0, 'PDF TIFF 预测行被截断')
    predictTiff(data, 2, b, n, w, false, true)
    return data
  }
  check(integer(p, 15) && p >= 10 && data.length % (row + 1) === 0, 'PDF 预测编码不受支持')
  const height = data.length / (row + 1),
    stride = Math.ceil((n * b) / 8)
  check(row * height <= max, '预测结果超出限制')
  const result = new Uint8Array(row * height)
  for (let i = 0, k = 0; i < data.length; ) {
    const kind = data[i++]
    check(kind <= 4, 'PDF PNG 预测行无效')
    for (let x = 0; x < row; x++, k++) {
      const left = x >= stride ? result[k - stride] : 0
      const top = k >= row ? result[k - row] : 0
      const prev = x >= stride && k >= row ? result[k - row - stride] : 0
      let v = data[i++]
      if (kind === 1) v += left
      if (kind === 2) v += top
      if (kind === 3) v += (left + top) >> 1
      if (kind === 4) {
        const a = Math.abs(top - prev),
          b = Math.abs(left - prev),
          c = Math.abs(left + top - 2 * prev)
        v += a <= b && a <= c ? left : b <= c ? top : prev
      }
      result[k] = v
    }
  }
  return result
}

const streamAt = Symbol('stream data')
export function isPdf(a) {
  return a?.length > 6 && a[0] === 37 && a[1] === 80 && a[2] === 68 && a[3] === 70 && a[4] === 45
}
export function pdfObjects(input) {
  check(isPdf(input) && input.length <= cap, 'PDF 文件头异常或大小超出限制')
  const xref = new Map(),
    cache = new Map(),
    packs = new Map(),
    seen = new Set(),
    pending = new Set()
  let total = 0,
    steps = 0,
    root
  function indirect(at) {
    check(integer(at, input.length - 1), 'PDF 对象位置异常')
    const p = parser(input, at)
    const id = Number(p.take()),
      gen = Number(p.take())
    check(integer(id, 2147483647) && integer(gen, 65535) && p.take() === 'obj', 'PDF 对象签名无效')
    const obj = p.value()
    const next = p.take()
    if (next === 'stream') {
      if (input[p.pos] === 13) p.pos++
      if (input[p.pos] === 10) p.pos++
      else check(input[p.pos - 1] === 13, 'PDF 数据流头无换行')
      check(obj && typeof obj === 'object' && !Array.isArray(obj), 'PDF 流字典无效')
      obj[streamAt] = p.pos
    } else check(next === 'endobj', 'PDF 对象尾不完整')
    return { id, gen, obj }
  }
  function get(ref) {
    if (!(ref instanceof Reference)) return ref
    const { id, gen } = ref,
      entry = xref.get(id)
    check(entry?.type && entry.gen === gen, 'PDF 对象引用无效 ' + id)
    if (cache.has(id)) return cache.get(id)
    check(pending.size < 40 && !pending.has(id) && cache.size < 32768, 'PDF 对象引用过多或存在循环')
    pending.add(id)
    let value
    if (entry.type === 1) {
      const row = indirect(entry.pos)
      check(row.id === id && row.gen === gen, 'PDF 对象与交叉引用表不一致')
      value = get(row.obj)
    } else {
      const key = entry.pos
      if (!packs.has(key)) {
        const o = get(new Reference(key, 0))
        check(o?.Type === '/ObjStm' && integer(o.N, 65535) && integer(o.First), 'PDF 压缩对象目录无效')
        const bytes = stream(o, 32 * mb)
        check(o.First <= bytes.length, 'PDF 压缩对象目录截断')
        const p = parser(bytes, 0, o.First),
          offsets = []
        for (let i = 0; i < o.N; i++) offsets.push({ id: Number(p.take()), pos: o.First + Number(p.take()) })
        packs.set(key, { bytes, offsets })
      }
      const { bytes, offsets } = packs.get(key)
      const row = offsets[entry.index]
      check(row?.id === id && integer(row.pos, bytes.length - 1), 'PDF 压缩对象偏移无效')
      value = parser(bytes, row.pos).value()
    }
    pending.delete(id)
    cache.set(id, value)
    return value
  }
  function stream(ref, max = cap, raw = false, shortTrailer) {
    const o = get(ref)
    const pos = o?.[streamAt],
      len = get(o?.Length)
    check(o && integer(pos) && integer(len) && pos + len <= input.length, 'PDF 数据流长度异常')
    check(parser(input, pos + len).take() === 'endstream', 'PDF 数据流尾异常')
    check(!o.F, '不加载 PDF 外部数据流')
    const a = input.subarray(pos, pos + len)
    const f = get(o.Filter),
      filter = Array.isArray(f) && f.length === 1 ? get(f[0]) : f
    let bytes = a
    max = Math.min(max, 800 * mb - total)
    check(max >= 0, '已达到 PDF 解压总量上限')
    if (filter && !raw) {
      check(['/FlateDecode', '/Fl'].includes(filter), 'PDF 流使用了暂不支持的压缩方式')
      const param = get(o.DecodeParms)
      const params = Array.isArray(param) ? get(param[0]) : param
      const overhead = params?.Predictor >= 10 ? Math.min(mb, max) : 0
      bytes = depredict(unzip(a, max + overhead, overhead ? null : shortTrailer), params, max)
    }
    check(bytes.length <= max, 'PDF 数据流超出长度上限')
    total += bytes.length
    return bytes
  }
  function add(id, type, pos, index) {
    check(
      ++steps <= 500000 &&
        integer(id, 2147483647) &&
        integer(type, 2) &&
        integer(pos, 2147483647) &&
        integer(index, 65535),
      'PDF 交叉引用表数值异常',
    )
    if (!xref.has(id)) xref.set(id, { type, pos, gen: type === 2 ? 0 : index, index })
  }
  function directory(offset) {
    check(
      integer(offset, input.length - 1) && !seen.has(offset) && seen.size < 128,
      'PDF 交叉引用表循环或越界',
    )
    seen.add(offset)
    const p = parser(input, offset)
    let d
    if (p.take() === 'xref') {
      for (;;) {
        const k = p.take()
        if (k === 'trailer') break
        const first = Number(k),
          n = Number(p.take())
        check(integer(first, 2147483647) && integer(n, 500000), 'PDF 交叉引用分段无效')
        for (let i = 0; i < n; i++) {
          const pos = Number(p.take()),
            gen = Number(p.take()),
            mode = p.take()
          check(mode === 'n' || mode === 'f', 'PDF 交叉引用标识无效')
          add(first + i, Number(mode === 'n'), pos, gen)
        }
      }
      d = p.value()
    } else {
      d = indirect(offset).obj
      check(
        d?.Type === '/XRef' && Array.isArray(d.W) && d.W.length === 3 && d.W.every((n) => integer(n, 8)),
        'PDF 交叉引用流无效',
      )
      const ranges = d.Index || [0, d.Size]
      check(Array.isArray(ranges) && ranges.length % 2 === 0, 'PDF 交叉引用范围无效')
      const bytes = stream(d, 16 * mb)
      let at = 0
      function read(n, fallback = 0) {
        if (!n) return fallback
        check(at + n <= bytes.length, 'PDF 交叉引用数据不完整')
        let v = 0
        for (let j = 0; j < n; j++) v = v * 256 + bytes[at++]
        return v
      }
      for (let j = 0; j < ranges.length; j += 2) {
        const first = ranges[j],
          n = ranges[j + 1]
        check(integer(first, 2147483647) && integer(n, 500000), 'PDF 交叉引用分段异常')
        for (let i = 0; i < n; i++) add(first + i, read(d.W[0], 1), read(d.W[1]), read(d.W[2]))
      }
    }
    check(d && !d.Encrypt, '加密 PDF 只能通过页面导入，请用密码打开')
    root ??= d.Root
    if (d.XRefStm != null && !seen.has(d.XRefStm)) directory(d.XRefStm)
    if (d.Prev != null && !seen.has(d.Prev)) directory(d.Prev)
  }
  const tail = text(input, Math.max(0, input.length - 4096), input.length)
  const index = tail.lastIndexOf('startxref')
  const end = index < 0 ? null : /^startxref\s+(\d+)\s+%%EOF/.exec(tail.slice(index))
  check(end, '找不到 PDF 尾部索引')
  directory(Number(end[1]))
  const catalog = get(root),
    pages = get(catalog?.Pages)
  check(catalog?.Type === '/Catalog' && integer(pages?.Count, 1000000) && pages.Count > 0, 'PDF 页面目录异常')
  function page(index) {
    check(integer(index, pages.Count - 1), 'PDF 页码越界')
    let node = pages,
      inherited = {}
    for (let n = 0; n < 60; n++) {
      if (node?.Type === '/Page') return { ...inherited, ...node }
      const kids = get(node?.Kids)
      check(Array.isArray(kids), 'PDF 页面树无效')
      for (const key of ['Resources', 'MediaBox', 'CropBox', 'Rotate'])
        if (node[key] != null) inherited[key] = node[key]
      let child
      for (const ref of kids) {
        const q = get(ref),
          count = q?.Type === '/Page' ? 1 : get(q?.Count)
        check(integer(count, pages.Count), 'PDF 子目录页面数无效')
        if (index < count) {
          child = q
          break
        }
        index -= count
      }
      check(child, 'PDF 未找到指定页面')
      node = child
    }
    throw Error('PDF 页面树层级过多')
  }
  return {
    catalog,
    pages: pages.Count,
    get,
    page,
    stream,
    isStream: (o) => o?.[streamAt] != null,
    reference: (o) => (o instanceof Reference ? o.id : null),
  }
}
