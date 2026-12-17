import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, appendFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join as pathJoin } from 'node:path'
import { deflate } from 'pako'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace } from '../cli/files.js'
import { sparseParts, panorama } from './large-fixture.js'
import { byteSource, assembledSource } from '../core/large-source.js'
import { flipLarge } from '../core/large-version.js'
import { convertVersion } from '../core/psd-version.js'
import { largeIndex, largeInfo } from '../core/large-index.js'
import { readWindow } from '../core/large-window.js'
import { renameLarge } from '../core/large-records.js'
import { replacePackBits } from '../core/large-splice.js'
import { returnWindow } from '../core/large-edit.js'
import { scanPSD } from '../core/preserve.js'
import { be16, be32, view } from '../core/resources.js'
import { concatBytes as join } from '../core/channel-bytes.js'
import { encodePlane, unpackRows } from '../core/merged.js'
import { createDocument, applyOperation as edit, saveDocument, openDocument } from '../core/document.js'
import { compareDocument, verifySaved } from '../core/audit.js'
import { originalPlane } from '../core/channels.js'

const getAll = (d) => d.output.read(0, d.output.size)
const op = { op: 'rect', x: 1, y: 2, width: 7, height: 6, color: '#aa34bb' }
const region = { x: 7, y: 6, width: 16, height: 15 }

test('Sparse 8 GiB PSB with a 64-bit channel length reads and updates only a small window', async () => {
  const { prefix, split, bytes, total } = sparseParts()
  let read = 0,
    position = 0
  const source = {
    size: total,
    read(p, n) {
      assert.ok(n <= 262144)
      read += n
      position = Math.max(position, p)
      const out = new Uint8Array(n)
      for (const [off, b] of [
        [0, prefix],
        [prefix.length + bytes, split],
      ]) {
        if (p < off + b.length && p + n > off)
          out.set(b.subarray(Math.max(0, p - off), Math.min(b.length, p + n - off)), Math.max(0, off - p))
      }
      return out
    },
  }
  const s = await largeIndex(source)
  assert.equal(s.records[0].channels[0].length, bytes + 2)
  await assert.rejects(flipLarge(s), /30,000/)
  assert.ok(bytes > 0xffffffff)
  const rect = { x: 52357, y: 40887, width: 128, height: 96 }
  const w = await readWindow(s, { region: rect })
  const doc = openDocument(w.bytes)
  assert.equal(doc.mode, 'Grayscale')
  assert.equal(doc.depth, 16)
  edit(doc, { ...op, color: '#ffffff' })
  const result = await returnWindow(s, w, doc)
  assert.equal(result.changed, 42)
  assert.equal(result.kind, 'smart')
  const outer = largeInfo(result.index)
  assert.equal(outer.layerCount, 2)
  assert.equal(outer.layers[0].left, rect.x)
  assert.equal(outer.layers[1].id, 71)
  assert.equal((await readWindow(result.index, { layer: 1, mask: 'user' })).sourceWidth, rect.width)
  assert.ok(position > 2 ** 33)
  assert.ok(read < 8 * 1024 * 1024, read)
  assert.equal(result.index.records[0].channels[0].length, bytes + 2)
  read = 0
  const plane = await readWindow(s, { layer: 0, region: rect })
  const native = openDocument(plane.bytes)
  edit(native, { ...op, color: '#ffffff' })
  const redraw = await returnWindow(s, plane, native)
  assert.equal(redraw.kind, 'layer')
  assert.equal(redraw.changed, 42)
  assert.equal(redraw.mergedPixels, 42)
  assert.equal(redraw.output.size, total)
  assert.equal(redraw.index.records[0].channels[0].length, bytes + 2)
  assert.ok(read < 12 * 1024 * 1024, read)
  for (const layer of [0, undefined]) {
    const area = await readWindow(redraw.index, { layer, region: rect })
    const values = originalPlane(area.bytes, scanPSD(area.bytes), 0)
    assert.equal(values.filter((v) => v === 65535).length, 42)
  }
  // Subsequent edits read the first patch and retain references to the
  // original file, including offsets above 4 GiB.
  const late = await readWindow(redraw.index, { layer: 0, region: rect })
  const updated = openDocument(late.bytes)
  edit(updated, { ...op, x: 4, y: 4, color: '#ffffff' })
  const combined = await returnWindow(redraw.index, late, updated)
  assert.equal(combined.changed, 26)
  assert.ok(combined.output.parts.some((p) => p.start > 2 ** 32))
  assert.ok(read < 22 * 1024 * 1024, read)
  for (const layer of [0, undefined]) {
    const area = await readWindow(combined.index, { layer, region: rect })
    assert.equal(originalPlane(area.bytes, scanPSD(area.bytes), 0).filter((n) => n === 65535).length, 68)
  }
  const again = await renameLarge(s, 0, '中央灰版')
  assert.equal(again.index.records[0].name, '中央灰版')
  assert.ok(again.output.size > 2 ** 33)
})

test('successive virtual sources unwrap to the original handle, even when slices straddle replacements', async () => {
  const original = Uint8Array.from({ length: 4096 }, (_, i) => i % 251)
  let expected = original,
    source = byteSource(original)
  for (let j = 1; j <= 48; j++) {
    const start = (213 * j) % 3000,
      n = 9 + ((j * 23) % 89)
    const patch = new Uint8Array(50 + (j % 9)).fill(j)
    source = assembledSource(source, [
      { start: 0, length: start },
      patch,
      { start: start + n, length: source.size - start - n },
    ])
    expected = join([expected.subarray(0, start), patch, expected.subarray(start + n)])
    const direct = join(
      source.parts.map((part) =>
        part instanceof Uint8Array ? part : original.subarray(part.start, part.start + part.length),
      ),
    )
    assert.deepEqual(direct, expected)
    assert.deepEqual(await source.read(start - 1, 70), expected.subarray(start - 1, start + 69))
  }
})
test('RLE splices split literal and repeated packets without touching samples outside a row interval', async () => {
  let seed = 13
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  for (let t = 0; t < 500; t++) {
    const n = 1 + Math.floor(rand() * 1200),
      a = new Uint8Array(n)
    for (let i = 0; i < n; i++) a[i] = rand() < 0.47 ? a[i - 1] || 1 : Math.floor(rand() * 256)
    const { payload } = encodePlane(a, n, 1, true, 1)
    const start = Math.floor(rand() * n),
      end = start + 1 + Math.floor(rand() * (n - start))
    const b = a.slice()
    for (let i = start; i < end; i++) b[i] = rand() * 256
    const parts = replacePackBits(payload, 0, start, end, b.subarray(start, end), n)
    const out = assembledSource(byteSource(payload), parts)
    assert.deepEqual(
      unpackRows({ payload: await out.read(0, out.size), counts: be32(out.size) }, n, 1, true),
      b,
    )
  }
})

test('RAW, ZIP and ZIP prediction support independent read windows including cropped bitmaps', async () => {
  const d = createDocument(33, 27, '#284477')
  const b = saveDocument(d),
    a = scanPSD(b)
  const data = new Uint8Array(33 * 27 * 3)
  for (let i = 0; i < data.length; i++) data[i] = i % 245
  for (const codec of [0, 2, 3]) {
    const samples = data.slice()
    if (codec === 3) for (let i = samples.length - 1; i > 0; i--) if (i % 33) samples[i] -= samples[i - 1]
    const bytes = join([
      b.subarray(0, 12),
      be16(3),
      b.subarray(14, a.layerMask),
      be32(0),
      be16(codec),
      codec ? deflate(samples) : samples,
    ])
    const s = await largeIndex(byteSource(bytes))
    const result = await readWindow(s, { region })
    const scan = scanPSD(result.bytes)
    const d = openDocument(result.bytes)
    const same = await returnWindow(s, result, d)
    assert.deepEqual(await getAll(same), bytes)
    edit(d, op)
    const edited = await returnWindow(s, result, d)
    const copy = await getAll(edited)
    const full = scanPSD(copy)
    assert.equal(edited.rows, 18)
    for (let k = 0; k < 3; k++) {
      const pixels = originalPlane(result.bytes, scan, k)
      const plane = originalPlane(copy, full, k)
      const target = data.slice(k * 33 * 27, (k + 1) * 33 * 27)
      for (let y = 0; y < op.height; y++) {
        const at = 33 * (region.y + op.y + y) + region.x + op.x
        target.fill([170, 52, 187][k], at, at + op.width)
      }
      assert.deepEqual(plane, target)
      for (let i = 0; i < pixels.length; i++) {
        const p = k * 33 * 27 + (Math.floor(i / 16) + region.y) * 33 + region.x + (i % 16)
        assert.equal(pixels[i], data[p])
      }
    }
  }
  const plain = join([
    b.subarray(0, 12),
    be16(1),
    be32(6),
    be32(31),
    be16(1),
    be16(0),
    be32(0),
    be32(0),
    be32(0),
    be16(0),
    new Uint8Array(24).fill(153),
  ])
  for (const codec of [0, 1, 2]) {
    const rle = encodePlane(plain.subarray(-24), 4, 6, false, 1)
    const input =
      codec === 2
        ? join([plain.subarray(0, -26), be16(2), deflate(plain.subarray(-24))])
        : codec
          ? join([plain.subarray(0, -26), be16(1), rle.counts, rle.payload])
          : plain
    const a = await largeIndex(byteSource(input))
    const win = await readWindow(a, { region: { x: 3, y: 1, width: 17, height: 3 } })
    const cut = openDocument(win.bytes)
    edit(cut, {
      op: 'fill',
      id: cut.layers[0].id,
      color: '#000000',
      selection: { x: 1, y: 0, width: 9, height: 1 },
    })
    const output = await getAll(await returnWindow(a, win, cut))
    const p = originalPlane(output, scanPSD(output), 0)
    const x = originalPlane(input, scanPSD(input), 0)
    x.fill(0, 35, 44)
    assert.deepEqual(p, x)
  }
})

test('Opaque patches preserve layer bytes and semi-transparent edits isolate the old artwork on request', async () => {
  for (const [mode, depth] of [
    ['RGB', 8],
    ['RGB', 16],
    ['RGB', 32],
    ['Grayscale', 16],
    ['CMYK', 8],
    ['Lab', 16],
  ]) {
    for (const psb of [true, false])
      for (const alpha of [false, true]) {
        const d = createDocument(33, 31, alpha ? null : '#2b4a69', { mode, depth, psb })
        const id = edit(d, { ...op, name: 'First', x: 5, y: 4, width: 8, height: 9, color: '#ffeecc' })
        if (alpha) edit(d, { op: 'set', id, opacity: 0.4 })
        const src = saveDocument(d)
        const s = await largeIndex(byteSource(src))
        const w = await readWindow(s, { region })
        const reg = openDocument(w.bytes)
        const layer = edit(reg, { ...op, name: 'Second' })
        if (alpha) {
          edit(reg, { op: 'set', id: layer, opacity: 0.3 })
          await assert.rejects(returnWindow(s, w, reg), /编组/)
        }
        const result = await returnWindow(s, w, reg, { wrap: true })
        const out = await getAll(result)
        const doc = openDocument(out),
          o = scanPSD(out)
        const top = doc.layers.at(-1)
        assert.equal(result.changed, 42)
        assert.equal(result.wrapped, alpha)
        assert.equal(top.type, 'smart')
        assert.equal(doc.assets.length, 1)
        assert.equal(doc.compatibility.editable, true)
        assert.equal(top.placedLayer.transform[0], region.x)
        assert.equal(top.placedLayer.transform[1], region.y)
        assert.equal(openDocument(doc.assets[0].data).layers.at(-1).name, 'Second')
        assert.ok(compareDocument(doc).metrics.max <= 2)
        for (const r of s.records) {
          const n = o.records[r.index + Number(alpha)]
          assert.deepEqual(out.subarray(n.start, n.end), src.subarray(r.fileStart, r.fileEnd))
          assert.deepEqual(out.subarray(n.dataStart, n.dataEnd), src.subarray(r.dataStart, r.dataEnd))
        }
        const changed = await renameLarge(result.index, o.records.length - 1, 'Test ⚬')
        assert.equal(changed.index.records.at(-1).name, 'Test ⚬')
        verifySaved(doc, saveDocument(doc))
      }
  }
})

test('Streamed and whole-buffer transcoders agree for opaque, layered, embedded and wide compressed PSBs', async () => {
  const data = ['embedded.psd', 'path-type.psb', 'layers.psd'].map((f) =>
    readFileSync('validation/photoshop/cases/' + f),
  )
  data.push(panorama(3197, 403))
  const noise = Uint8Array.from({ length: 72000 }, (_, i) => i % 253)
  const { counts, payload } = encodePlane(noise, noise.length, 1, true, 1)
  const header = data[1].subarray(0, 12)
  data.push(
    join([
      header,
      be16(1),
      be32(1),
      be32(18000),
      be16(32),
      be16(1),
      new Uint8Array(16),
      be16(1),
      counts,
      payload,
    ]),
  )
  for (const bytes of data) {
    const s = await largeIndex(byteSource(bytes))
    const other = await flipLarge(s)
    assert.equal(other.index.psb, !s.psb)
    assert.deepEqual(await getAll(other), convertVersion(bytes, !s.psb))
    if (bytes !== data.at(-1)) {
      const back = await getAll(await flipLarge(other.index))
      assert.deepEqual(back, convertVersion(convertVersion(bytes, !s.psb), s.psb))
    } else assert.equal(other.index.codec, 0)
  }
})
test('Malformed row counts, out-of-bounds and downsampled windows cannot be written back', async () => {
  const b = panorama(200, 151)
  const s = await largeIndex(byteSource(b))
  await assert.rejects(readWindow(s, { region: { x: 199, y: 0, width: 2, height: 3 } }))
  const thumb = await readWindow(s, { maxSize: 56 })
  const d = openDocument(thumb.bytes)
  await assert.rejects(returnWindow(s, thumb, d), /原分辨率/)
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(readWindow(s, { region }, abort.signal), { name: 'AbortError' })
  await assert.rejects(renameLarge(s, 0, '\u0000'))
  view(b).setUint32(s.composite + 2, 0xffffffff)
  await assert.rejects(readWindow(s, { region }), /压缩行/)
})

test('Large-document CLI and MCP use one model, a stable input handle and exclusive output', async (t) => {
  const root = mkdtempSync(pathJoin(tmpdir(), 'photosuper-large-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const workspace = new Workspace(root),
    input = 'start.psb',
    file = (k) => pathJoin(root, k)
  const run = async (p) => await execute('large', validate('large', { input, ...p }), workspace)
  const src = panorama(320, 223)
  writeFileSync(file(input), src)
  const inspect = await run({ checksum: true })
  assert.equal(inspect.result.layers[0].name, '暮色 · 远海')
  const expect = inspect.result.inputSha256
  const copy = await run({ convert: true, output: 'reduced.psd' })
  assert.equal(copy.result.format, 'PSD')
  assert.deepEqual(readFileSync(file('reduced.psd')), Buffer.from(convertVersion(src, false)))
  const preview = await run({ layer: 0, maxSize: 120, expect })
  assert.equal(preview.result.width, 120)
  assert.ok(preview.preview.length > 60)
  const config = { region: [7, 6, 16, 15], ops: [op], writeBack: true, expect, name: 'Region' }
  assert.equal((await run({ ...config, dryRun: true })).result.change.kind, 'smart')
  const selection = { ...config, layer: 0, name: undefined, dryRun: true }
  assert.equal((await run({ thumbnail: true, dryRun: true })).result.change.thumbnail, 'added')
  await assert.rejects(run({ ...selection, thumbnail: true }), { code: 'INVALID_ARGUMENT' })
  const layerEdit = (await run(selection)).result.change
  assert.equal(layerEdit.kind, 'layer')
  assert.equal(layerEdit.added, 0)
  assert.equal(layerEdit.changed, 42)
  assert.equal((await run({ ...selection, channel: 0 })).result.change.kind, 'layerChannel')
  await assert.rejects(run({ ...selection, wrap: true }), { code: 'INVALID_ARGUMENT' })
  const regions = [
    { region: [7, 6, 16, 15], layer: 0, ops: [op] },
    { region: [10, 8, 16, 15], layer: 0, ops: [{ ...op, color: '#00ffaa' }] },
    { region: [28, 10, 16, 15], name: 'Extra', ops: [op] },
  ]
  const batch = await run({ regions, output: 'combined.psb', expect })
  assert.equal(batch.result.change.kind, 'regions')
  assert.deepEqual(
    batch.result.change.regions.map((x) => x.kind),
    ['layer', 'layer', 'smart'],
  )
  assert.equal(batch.result.change.added, 1)
  const bytes = readFileSync(file('combined.psb'))
  const combined = openDocument(bytes)
  assert.equal(combined.layers.at(-1).name, 'Extra')
  const pixel = (x, y) => [...combined.composite.getContext('2d').getImageData(x, y, 1, 1).data]
  assert.deepEqual(pixel(8, 8), [170, 52, 187, 255])
  assert.deepEqual(pixel(11, 10), [0, 255, 170, 255])
  assert.deepEqual(pixel(29, 12), [170, 52, 187, 255])
  assert.ok((await run({ regions, dryRun: true })).preview.length > 0)
  await assert.rejects(run({ regions, layer: 0, dryRun: true }), { code: 'INVALID_ARGUMENT' })
  await assert.rejects(
    run({ regions: [regions[0], { ...regions[1], region: [319, 0, 99, 60] }], output: 'failed.psb' }),
  )
  assert.equal(existsSync(file('failed.psb')), false)
  await assert.rejects(run({ regions: [{ ...regions[1], ops: [{ ...op, typo: 0 }] }], dryRun: true }))
  const output = 'changed.psb'
  await run({ ...config, output })
  const d = openDocument(readFileSync(file(output)))
  assert.equal(d.layers.at(-1).name, 'Region')
  await assert.rejects(run({ ...config, output }), { code: 'OUTPUT_EXISTS' })
  await assert.rejects(run({ ...config, output: 'new.psd' }), { code: 'INVALID_ARGUMENT' })
  await assert.rejects(run({ ...config, expect: 'a'.repeat(64), output: 'stale.psb' }), {
    code: 'STALE_INPUT',
  })
  const source = 'renamed.psb'
  await run({ layer: 0, rename: '另一个', output: source })
  assert.equal(openDocument(readFileSync(file(source))).layers[0].name, '另一个')
  assert.deepEqual(readFileSync(file(input)), Buffer.from(src))
  await assert.rejects(
    workspace.withSource(input, ['.psb'], (handle) => {
      const plan = assembledSource(handle, [{ start: 0, length: src.length }])
      appendFileSync(file(input), Buffer.of(0))
      return workspace.writeParts('race.psb', ['.psb'], handle, plan)
    }),
    { code: 'STALE_INPUT' },
  )
  assert.ok(!existsSync(file('race.psb')))
})

test('ZIP write-back checks the entire stream, and rejects mixing different sources or scalar crops', async () => {
  const head = join([
    new TextEncoder().encode('8BPS'),
    be16(1),
    new Uint8Array(6),
    be16(1),
    be32(320),
    be32(620),
    be16(8),
    be16(1),
    new Uint8Array(12),
    be16(2),
  ])
  const raw = Uint8Array.from({ length: 320 * 620 }, (_, i) => i % 251)
  const packed = deflate(raw)
  const good = await largeIndex(byteSource(join([head, packed])))
  const win = await readWindow(good, { region })
  const doc = openDocument(win.bytes)
  edit(doc, op)
  await assert.rejects(returnWindow(good, await readWindow(good, { region, channel: 0 }), doc), /完整合成/)
  for (const data of [
    packed.subarray(0, -3),
    deflate(raw.subarray(0, -1)),
    join([packed, new Uint8Array([0, 0, 0])]),
  ]) {
    const s = await largeIndex(byteSource(join([head, data])))
    const tmp = await readWindow(s, { region })
    await assert.rejects(returnWindow(s, win, doc), /同一文件/)
    await assert.rejects(returnWindow(s, tmp, doc), /ZIP/)
  }
})
