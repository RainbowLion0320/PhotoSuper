// Procedural row chart. Per-channel counts and long runs are assembled
// directly, avoiding any allocation proportional to the full canvas.
import { mkdirSync, writeFileSync, openSync, closeSync, writeSync, ftruncateSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join as pathJoin } from 'node:path'
import { be16, be32, signature, view } from '../core/resources.js'
import { concatBytes as join } from '../core/channel-bytes.js'
import { pixelRecord } from '../core/large-window.js'
import { fieldLength } from '../core/large-splice.js'

const length = (n) => fieldLength(n, true)
const header = (w, h, n = 3, depth = 8, mode = 3) =>
  join([
    signature('8BPS'),
    be16(2),
    new Uint8Array(6),
    be16(n),
    be32(h),
    be32(w),
    be16(depth),
    be16(mode),
    be32(0),
    be32(0),
  ])
export function panorama(width = 18001, height = 6107) {
  const counts = new Uint8Array(height * 3 * 4),
    table = view(counts)
  const channels = []
  const skyline = height * 0.52,
    radius = height * 0.235
  const mix = (a, b, k) => Math.round(a * (1 - k) + b * k)
  for (let i = 0; i < 3; i++) {
    const rows = []
    for (let y = 0; y < height; y++) {
      const data = []
      let start = 0
      function run(x, value) {
        let end = Math.min(width, Math.max(start, Math.round(x)))
        while (start < end) {
          const n = Math.min(end - start, 128)
          data.push(n === 1 ? 0 : 257 - n, value)
          start += n
        }
      }
      if (y < skyline) {
        const value = mix([16, 48, 80][i], [240, 152, 101][i], y / skyline)
        const w = Math.sqrt(Math.max(0, radius * radius - (y - 0.43 * height) ** 2))
        run(width * 0.64 - w, value)
        run(width * 0.64 + w, [255, 224, 153][i])
        run(width, value)
      } else {
        const t = (y - skyline) / (height - skyline)
        const value = mix([87, 117, 139][i], [5, 28, 50][i], t)
        const w = (Math.sin(t * 221) * 0.5 + 0.5) * radius * (1 - t) ** 2
        const center = width * 0.64 + radius * 0.23 * Math.sin(t * 632)
        run(center - w, value)
        run(center + w, mix(value, [255, 190, 116][i], 0.76 * (1 - t)))
        run(width, value)
      }
      table.setUint32((i * height + y) * 4, data.length)
      rows.push(new Uint8Array(data))
    }
    channels.push(join(rows))
  }
  const record = pixelRecord({
    width,
    height,
    name: '暮色 · 远海',
    id: 42,
    psb: true,
    planes: channels.map((c) => ({ length: c.length + 4 * height })),
  })
  const body = join([
    be16(1),
    record.header,
    ...channels.flatMap((p, i) => [be16(1), counts.subarray(i * height * 4, (i + 1) * height * 4), p]),
  ])
  const pad = new Uint8Array(body.length % 2)
  const layers = join([length(body.length + pad.length), body, pad, be32(0)])
  return join([header(width, height), length(layers.length), layers, be16(1), counts, ...channels])
}

// One 4,305,082,000-byte 16-bit plane and its independent merged copy.
// Only a handful of sample rows are materialized in the sparse test file.
export function sparseParts() {
  const width = 52501,
    height = 41000,
    bytes = 2 * width * height
  const r = pixelRecord({ width, height, psb: true, name: '宽通道', id: 71, planes: [{ length: bytes }] })
  const bodyLength = 2 + r.header.length + 2 + bytes
  const block = join([signature('8B64Lr16'), length(bodyLength)])
  const global = join([length(0), be32(0), block, be16(1), r.header, be16(0)])
  const pad = new Uint8Array((4 - (bodyLength % 4)) % 4)
  const prefix = join([header(width, height, 1, 16, 1), length(global.length + bytes + pad.length), global])
  const split = join([pad, be16(0)])
  const composite = prefix.length + bytes + split.length
  const total = composite + bytes
  return { width, height, bytes, prefix, split, composite, total }
}
export function sparse(path) {
  const { width, bytes, prefix, split, composite, total } = sparseParts()
  const fd = openSync(path, 'wx', 0o600)
  try {
    ftruncateSync(fd, total)
    const write = (data, offset) => writeSync(fd, data, 0, data.length, offset)
    write(prefix, 0)
    write(split, prefix.length + bytes)
    const line = new Uint8Array(128 * 2),
      v = view(line)
    for (let y = 0; y < 96; y++) {
      for (let x = 0; x < 128; x++) v.setUint16(x * 2, (x * 197 + y * 17 + 11200) % 63000)
      const at = 2 * ((40887 + y) * width + 52357)
      write(line, prefix.length + at)
      write(line, composite + at)
    }
  } finally {
    closeSync(fd)
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--sparse') sparse(process.argv[3])
  else {
    mkdirSync('output/playwright', { recursive: true })
    writeFileSync(pathJoin('output/playwright', 'panorama.psb'), panorama())
  }
}
