// A browser AAC stream may contain whole encoder packets past the end of
// the video. Trim only the presentation window in files we have just muxed.
// Preserve media samples and decoder priming offsets. Fast-start files
// without an edit list require rebasing both tracks' chunk offsets.
export function matchVideoDuration(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const uint = (p) => v.getUint32(p)
  function boxes(start, end) {
    const list = []
    for (let i = start; i + 8 <= end; ) {
      const length = uint(i)
      const name = String.fromCharCode(...bytes.subarray(i + 4, i + 8))
      const size = length === 1 ? Number(v.getBigUint64(i + 8)) : length || end - i
      const data = i + (length === 1 ? 16 : 8)
      if (i + size <= i || i + size > end || i + size < data) break
      list.push({ name, pos: i, data, end: i + size })
      i += size
    }
    return list
  }
  const children = (b) => (b ? boxes(b.data, b.end) : [])
  const find = (b, k) => children(b).find((s) => s.name === k)
  const movie = boxes(0, bytes.length).find((b) => b.name === 'moov')
  const header = find(movie, 'mvhd')
  const tracks = children(movie).filter((b) => b.name === 'trak')
  if (!header || tracks.length !== 2) return bytes
  function duration(b, offset) {
    const wide = bytes[b.data] === 1
    const pos = b.data + offset + (wide && b.name !== 'elst' ? 8 : 0)
    return {
      read: () => (wide ? Number(v.getBigUint64(pos)) : uint(pos)),
      write: (n) => (wide ? v.setBigUint64(pos, BigInt(n)) : v.setUint32(pos, n)),
    }
  }
  const handler = (t) => find(find(t, 'mdia'), 'hdlr')
  const track = (code) => tracks.find((t) => handler(t) && uint(handler(t).data + 8) === code)
  const video = find(track(0x76696465), 'tkhd'),
    audio = track(0x736f756e)
  const audioHeader = find(audio, 'tkhd'),
    edit = find(find(audio, 'edts'), 'elst')
  if (!video || !audioHeader) return bytes
  const target = duration(video, 20).read(),
    previous = duration(audioHeader, 20)
  if (target <= 0 || previous.read() <= target) return bytes
  if (edit) {
    if (uint(edit.data + 4) !== 1 || duration(edit, 8).read() < target) return bytes
    duration(header, 16).write(target)
    previous.write(target)
    duration(edit, 8).write(target)
    return bytes
  }
  // An AAC encoder with no reported priming time can start exactly at
  // timestamp 0. In that case the muxer omits edts. Shortening tkhd alone
  // leaves the last, padded packet audible in decoders that use mdhd.
  const extra = 36,
    max = 0xffffffff
  if (find(audio, 'edts') || target > max || find(movie, 'mvex')) return bytes
  const containers = [movie, audio]
  if (containers.some((b) => uint(b.pos) < 8 || uint(b.pos) > max - extra)) return bytes
  const insert = audioHeader.end
  const tables = []
  for (const t of tracks) {
    const stbl = find(find(find(t, 'mdia'), 'minf'), 'stbl')
    const table = find(stbl, 'stco') || find(stbl, 'co64')
    if (!table || table.end < table.data + 8) return bytes
    const wide = table.name === 'co64',
      step = wide ? 8 : 4
    const count = uint(table.data + 4)
    if (table.data + 8 + step * count !== table.end) return bytes
    for (let p = table.data + 8; p < table.end; p += step) {
      const offset = wide ? Number(v.getBigUint64(p)) : uint(p)
      if (offset >= bytes.length || (!wide && offset > max - extra)) return bytes
    }
    tables.push({ table, wide, step })
  }
  const result = new Uint8Array(bytes.length + extra)
  for (const { table, wide, step } of tables) {
    for (let p = table.data + 8; p < table.end; p += step) {
      const offset = wide ? Number(v.getBigUint64(p)) : uint(p)
      if (offset < insert) continue
      if (wide) v.setBigUint64(p, BigInt(offset + extra))
      else v.setUint32(p, offset + extra)
    }
  }
  duration(header, 16).write(target)
  previous.write(target)
  for (const b of containers) v.setUint32(b.pos, uint(b.pos) + extra)
  result.set(bytes.subarray(0, insert))
  const list = new DataView(result.buffer, insert, extra)
  ;[extra, 0x65647473, 28, 0x656c7374, 0, 1, target, 0, 0x10000].forEach((n, i) => list.setUint32(i * 4, n))
  result.set(bytes.subarray(insert), insert + extra)
  return result
}

// WebM has no edit list. Mark the encoder's trailing silence on its final
// BlockGroup. See RFC 9559 `5.1.3.5.7. This handles our seekable two-track
// output only. Skip layouts that would require relocating cluster cues.
export function trimOpusPadding(bytes, duration) {
  const u = (i, len) => {
    let n = 0
    for (let j = 0; j < len; j++) n = n * 256 + bytes[i + j]
    return n
  }
  const number = (b) => (b ? u(b.data, b.end - b.data) : NaN)
  function rows(parent) {
    if (!parent) return []
    const out = []
    for (let pos = parent.data; pos < parent.end; ) {
      const idLen = Math.clz32(bytes[pos]) - 23
      const size = pos + idLen
      const width = Math.clz32(bytes[size]) - 23
      if (idLen > 4 || width > 6) return []
      const n = u(size, width) - 2 ** (width * 7),
        data = size + width,
        end = data + n
      if (end > parent.end || n < 0) return []
      out.push({ id: u(pos, idLen), pos, size, width, data, n, end })
      pos = end
    }
    return out
  }
  const get = (b, id) => rows(b).find((r) => r.id === id)
  const segment = get({ data: 0, end: bytes.length }, 0x18538067)
  const info = get(segment, 0x1549a966),
    scale = number(get(info, 0x2ad7b1))
  const total = get(info, 0x4489)
  const tracks = get(segment, 0x1654ae6b)
  const audio = rows(tracks).find((t) => t.id === 0xae && number(get(t, 0x83)) === 2)
  const delay = number(get(audio, 0x56aa)),
    track = number(get(audio, 0xd7))
  const cluster = rows(segment).findLast((b) => b.id === 0x1f43b675)
  const group = rows(cluster).at(-1)
  const cues = get(segment, 0x1c53bb6b)
  if (
    !cluster ||
    !cues ||
    cluster.end !== cues.pos ||
    group?.id !== 0xa0 ||
    total?.n !== 8 ||
    get(group, 0x75a2)
  )
    return bytes
  const block = get(group, 0xa1)
  if (!block || bytes[block.data] !== 128 + track || block.n < 4) return bytes
  const clock =
    number(get(cluster, 0xe7)) + new DataView(bytes.buffer, bytes.byteOffset).getInt16(block.data + 1)
  const pad = Math.round((clock + number(get(group, 0x9b))) * scale - delay - duration * 1e9)
  if (!Number.isFinite(pad) || pad < 1 || pad > 60000000) return bytes
  const index = rows(get(segment, 0x114d9b74))
    .map((s) => get(s, 0x53ac))
    .find((p) => number(p) === cues.pos - segment.data)
  if (!index || number(index) + 7 >= 2 ** (8 * index.n)) return bytes
  const updates = [group, cluster, segment]
  if (updates.some((b) => b.n + 7 >= 2 ** (7 * b.width) - 1)) return bytes
  const out = new Uint8Array(bytes.length + 7)
  out.set(bytes.subarray(0, group.end))
  out.set([0x75, 0xa2, 0x84], group.end)
  out.set(bytes.subarray(group.end), group.end + 7)
  const view = new DataView(out.buffer)
  view.setInt32(group.end + 3, pad)
  view.setFloat64(total.data, (duration * 1e9) / scale)
  const write = (i, len, value) => {
    for (let j = len - 1; j >= 0; j--) {
      out[i + j] = value % 256
      value = Math.floor(value / 256)
    }
  }
  write(index.data, index.n, number(index) + 7)
  for (const b of updates) write(b.size, b.width, 2 ** (b.width * 7) + b.n + 7)
  return out
}
