import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace } from '../cli/files.js'
import { sceneFile, lightDot, lightDocument } from './light-fixture.js'
import { renderPrecise } from '../core/compositor.js'
import { applyOperation, saveDocument, openDocument, inspectDocument } from '../core/document.js'
import { nativeData } from '../core/precision.js'
import { lightInfo } from '../core/light-open.js'
import { lightFormat } from '../core/light-source.js'
import { exrIndex, exrMethods, le } from '../core/exr-index.js'
import { readExrPlanes } from '../core/exr-planes.js'
import { scenePrimaries, sceneMatrix, multiplyRGB } from '../core/scene-color.js'
import { halfBits, halfFloat } from '../core/exr-codec.js'
import { saveLight } from '../core/light-save.js'
import { verifySaved, verifyReopened } from '../core/audit.js'
import { concatBytes } from '../core/channel-bytes.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { modeCopy } from '../app/save-copy.js'
import { decodeMaterial, openContents } from '../core/smart-contents.js'
import { profileOf } from '../core/color-profile.js'
import { photoDocument } from '../core/photo-sources.js'
import { assembleExr } from '../core/exr-output.js'
const open = (b, light = {}) => openDocument(b, { light })
const text = (s) => new TextEncoder().encode(s)
const update = (d, r) => saveLight(d, { mode: 'update' }, r)
const pixels = (d) => renderPrecise(d).data
const ch = (a, p) => readExrPlanes(a, a.parts[p])
const orig = (d) => saveLight(d, { mode: 'original', format: d.lightSource.format })

test('float EXR views, unassociated RGB, 32-bit ID, offsets, data rays, alpha and optional PSD original', () => {
  const b = sceneFile(),
    a = exrIndex(b)
  const info = lightInfo(b)
  assert.equal(info.parts.length, 2)
  assert.equal(info.parts[1].name, '反射 · Left')
  assert.deepEqual(a.parts[0].display, { width: 185, height: 103, x: -27, y: -11 })
  assert.equal(info.parts[0].groups[0].alpha, true)
  const d = open(b)
  assert.equal(d.depth, 32)
  assert.deepEqual(
    d.layers.map((l) => [l.name, !!l.hidden]),
    [
      ['Beauty · ID', true],
      ['Beauty · Z', true],
      ['反射 · Left', true],
      ['Beauty', false],
    ],
  )
  assert.equal(inspectDocument(d).lightSource.issues.integer, 1)
  assert.equal(inspectDocument(d).format, 'EXR')
  const noOriginal = verifySaved(d, saveDocument(d))
  assert.ok(!noOriginal.lightSource)
  const separate = open(b, { alpha: 'channel', aux: 'skip', part: 0, embed: true })
  const straight = open(b, { alpha: 'straight', part: 0, prefix: '' })
  assert.equal(separate.layers.length, 1)
  assert.equal(pixels(straight)[0], pixels(d)[0] / 4)
  assert.equal(pixels(separate)[3], 1)
  assert.equal(pixels(separate)[0], pixels(d)[0])
  assert.equal(separate.plates[0].samples[0], 0.25)
  const psb = saveDocument(separate, { psb: true }),
    again = verifySaved(separate, psb)
  assert.ok(again.psb)
  assert.deepEqual(orig(again), b)
  assert.deepEqual(update(again), b)
  assert.throws(() => open(b, { part: 2 }), /部分/)
  assert.throws(() => open(b, { part: 1, level: [3, 4] }), /层级/)
  assert.throws(() => open(b, { prefix: 'lost' }), /通道组/)
  assert.throws(() => open(b, { part: 0, window: 'bad' }), /window/)
  const location = again.lightSource.bytes.byteOffset - psb.byteOffset
  const altered = psb.slice()
  altered[location + 63] ^= 1
  const broken = open(altered)
  assert.ok(!broken.lightSource)
  assert.ok(broken.compatibility.warnings.some((s) => s.includes('校验失败')))
  assert.deepEqual(saveDocument(broken), altered)
  assert.throws(() => verifyReopened(separate, broken), /HDR 原件/)
})
test('PSD white matte recovers exact signed translucent layers before selective EXR patching', () => {
  const b = sceneFile()
  const d = open(b, { embed: true })
  const p = pixels(d),
    clean = verifySaved(d, saveDocument(d))
  assert.ok(p[7 * 4] < 0 && p[3] < 1)
  assert.deepEqual(pixels(clean), p)
  assert.deepEqual(update(clean), b)
  lightDot(clean)
  const after = verifySaved(clean, saveDocument(clean)),
    r = {}
  const updated = update(after, r)
  assert.equal(r.pixels, 1)
  assert.equal(r.changedBlocks, 1)
  assert.deepEqual(orig(after), b)
  assert.deepEqual(pixels(after), pixels(clean))
  const a = exrIndex(b),
    e = exrIndex(updated)
  const prefix = a.parts[0].chunks[0].table
  assert.deepEqual(b.subarray(0, prefix), updated.subarray(0, prefix))
  for (const part of a.parts) {
    const old = ch(a, part.index),
      next = ch(e, part.index)
    for (const [i, c] of old.entries()) {
      const expected = c.samples.slice()
      if (!part.index && ['R', 'G', 'B'].includes(c.name))
        expected[15 * 185 + 37] = { R: 2.75, G: 0.25, B: -0.125 }[c.name]
      assert.deepEqual(next[i].samples, expected)
    }
    for (const [i, prev] of part.chunks.entries()) {
      if (!part.index && i === 1) continue
      const changed = e.parts[part.index].chunks[i]
      assert.deepEqual(updated.slice(changed.start, changed.end), b.slice(prev.start, prev.end))
    }
  }
  assert.throws(() => update({ ...after, width: 99 }), /画布尺寸/)
  assert.throws(() => update({ ...after, lightSource: null }), /原件/)
})
test('OpenEXR compression, scanline, edge tiles, HALF rounding and deterministic lossy-block raw fallback', () => {
  for (let i = 0; i < 65536; i++) {
    const f = halfFloat(i)
    if (!Number.isNaN(f)) assert.equal(halfBits(f), i)
  }
  const d = open(sceneFile({ width: 67, height: 45, aux: false, other: false }))
  const values = pixels(d)
  for (const compression of exrMethods.slice(0, 10))
    for (const tileSize of [undefined, 16]) {
      const b = saveLight(d, { precision: 'half', compression, tileSize }),
        opened = open(b)
      const a = exrIndex(b)
      assert.equal(exrMethods[a.parts[0].compression], compression)
      assert.equal(!!a.parts[0].tiles, !!tileSize)
      assert.deepEqual(update(opened), b)
      const before = pixels(opened)
      if (['none', 'rle', 'zips', 'zip', 'piz', 'pxr24'].includes(compression))
        for (let i = 0; i < values.length; i++) assert.equal(before[i], halfFloat(halfBits(values[i])))
      lightDot(opened)
      const r = {},
        patched = update(opened, r)
      assert.equal(r.pixels, 1)
      assert.equal(r.rawFallback, exrMethods.indexOf(compression) >= 5)
      const actual = pixels(open(patched))
      before.set([2.75, 0.25, -0.125, 1], 4 * (15 * 67 + 37))
      assert.deepEqual(actual, before)
    }
})
test('EXR rejects broken chunk offsets, excessive sizes, invalid samples and non-integral UINT edits', () => {
  const b = sceneFile(),
    a = exrIndex(b)
  const bad = b.slice()
  le(bad).setUint32(a.parts[0].chunks[0].table, 8, true)
  assert.throws(() => open(bad), /偏移/)
  const duplicate = b.slice()
  le(duplicate).setUint32(a.parts[0].chunks[1].table, a.parts[0].chunks[0].start, true)
  assert.throws(() => open(duplicate), /重复/)
  assert.throws(() => open(b.slice(0, -1)), /截断|偏移/)
  assert.throws(() => open(b, { alpha: 'opacity' }), /alpha/)
  assert.throws(() => saveLight(open(b), { precision: 'invalid' }), /精度/)
  const id = open(b, { prefix: 'ID' })
  lightDot(id)
  assert.throws(() => update(id), /单通道/)
  const file = assembleExr(
    [
      {
        name: 'Test',
        planes: ['R', 'G', 'B'].map((name) => ({
          type: 2,
          name,
          samples: Float32Array.of(-1, 1.1, 65520, NaN),
        })),
      },
    ],
    4,
    1,
    { primaries: scenePrimaries.srgb },
  )
  const f = open(file)
  assert.equal(f.lightSource.issues.invalid, 3)
  assert.deepEqual(update(f), file)
  assert.throws(() => saveLight(f, { precision: 'half' }), /半精度/)
  assert.throws(() => saveLight(open(b), { compression: 'broken' }), /压缩/)
  assert.throws(() => saveLight(open(b), { layout: 'layers', ids: [1, 1] }), /不重复/)
})
test('chromaticities preserve neutral and negative scene values across XYZ, P3, 2020 and both ACES spaces', () => {
  const b = sceneFile({ width: 42, height: 31, aux: false, other: false }),
    d = open(b),
    expected = pixels(d)
  for (const [space, primaries] of Object.entries(scenePrimaries)) {
    if (space === 'srgb') continue
    const m = sceneMatrix(undefined, primaries),
      n = sceneMatrix(primaries)
    const src = [-0.073, 0.18, 5.1]
    const out = multiplyRGB(n, ...multiplyRGB(m, ...src, []), [])
    out.forEach((v, i) => assert.ok(Math.abs(v - src[i]) < 1e-10))
    const bytes = saveLight(d, { space }),
      again = open(bytes),
      data = pixels(again)
    assert.ok(
      data.every((v, i) => Math.abs(v - expected[i]) < 0.00002),
      space,
    )
    assert.deepEqual(update(again), bytes)
  }
  const bad = sceneFile({ width: 100, height: 50 })
  const a = exrIndex(bad, { headers: true })
  a.parts[0].attributes.get('chromaticities').bytes.fill(0)
  assert.throws(() => open(bad), /色度/)
  assert.equal(open(bad, { space: 'numbers' }).layers.length, 4)
})
test('PFM scaled float rows and big endian grayscale, oriented Radiance, exposure, old and new run coding', () => {
  const pfm = concatBytes([text('Pf\n# unit\n1 2\n2.0\n'), Uint8Array.of(64, 128, 0, 0, 191, 128, 0, 0)])
  const gray = open(pfm, { embed: true })
  assert.equal(lightFormat(pfm), 'pfm')
  assert.deepEqual([...pixels(gray)], [-0.5, -0.5, -0.5, 1, 2, 2, 2, 1])
  assert.equal(pixels(open(pfm, { scale: false }))[0], -1)
  assert.deepEqual(orig(verifySaved(gray, saveDocument(gray))), pfm)
  for (const endian of ['little', 'big']) {
    const out = saveLight(gray, { format: 'pfm', gray: true, scale: 2, endian })
    assert.deepEqual(pixels(open(out)), pixels(gray))
  }
  assert.throws(() => open(pfm.slice(0, -1)), /像素长度/)
  const raw = concatBytes([
    text('#?RGBE\nFORMAT=32-bit_rle_rgbe\nEXPOSURE=2\nEXPOSURE=2\n\n-X 2 +Y 2\n'),
    Uint8Array.of(128, 64, 32, 129, 1, 1, 1, 1, 128, 0, 0, 128, 128, 0, 0, 127),
  ])
  const d = open(raw, { exposure: true })
  assert.deepEqual(
    [...pixels(d)],
    [0.0625, 0, 0, 1, 0.25, 0.125, 0.0625, 1, 0.125, 0, 0, 1, 0.25, 0.125, 0.0625, 1],
  )
  const doc = open(sceneFile({ width: 329, height: 42, aux: false, other: false }))
  const report = {},
    rgbe = saveLight(doc, { format: 'hdr', exposure: 2 }, report)
  assert.ok(report.negative > 0 && report.lostAlpha > 0)
  const ref = pixels(doc),
    v = pixels(open(rgbe, { exposure: true }))
  for (let i = 0; i < v.length; i += 4)
    for (let j = 0; j < 3; j++)
      assert.ok(Math.abs(v[i + j] - Math.max(0, ref[i + j])) <= Math.max(...ref.slice(i, i + 3)) / 128)
  const xyze = saveLight(d, { format: 'hdr', xyze: true })
  assert.ok(pixels(open(xyze)).every((x, i) => Math.abs(x - pixels(d)[i]) < 0.005))
  const truncated = rgbe.slice(0, -2)
  assert.throws(() => open(truncated), /扫描行/)
  assert.throws(
    () =>
      open(
        concatBytes([
          text('#?RGBE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 20\n'),
          Uint8Array.of(2, 2, 0, 20, 255, 42),
        ]),
      ),
    /游程/,
  )
})
test('smart EXR material has native PSB contents, flattened preview settings never change a worker save', async () => {
  const d = lightDocument()
  const { payload } = await packDocument(d)
  const fresh = unpackDocument(structuredClone(payload)),
    settings = { layout: 'multipart', compression: 'piz', tileSize: 32 }
  const result = modeCopy(fresh, { op: 'lightWrite', settings })
  assert.deepEqual(result.bytes, saveLight(d, settings))
  assert.equal(result.info.parts.length, d.layers.length + 1)
  const { doc } = modeCopy({ bytes: result.bytes }, { op: 'lightRead', settings: { part: 0 } }).product
  assert.equal(doc.layers.length, 1)
  assert.deepEqual(pixels(doc), pixels(d))
  const material = await decodeMaterial(sceneFile({ width: 15, height: 10 }), 'sample.exr')
  const host = photoDocument(15, 10, 32, profileOf('srgb'), 72)
  applyOperation(host, { ...material, op: 'placeSmart', fit: false })
  const saved = verifySaved(host, saveDocument(host))
  const obj = await openContents(saved, saved.layers[0])
  assert.equal(obj.name, 'sample.psb')
  assert.equal(obj.doc.depth, 32)
  assert.equal(obj.doc.layers.length, 4)
})
test('AI HDR import/update/extraction has strict settings, path and stale-input checks', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'scene-test-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  const b = sceneFile({ width: 66, height: 50 })
  writeFileSync(join(dir, 'a.exr'), b)
  const workspace = new Workspace(dir)
  const run = async (p) => execute('hdr', validate('hdr', p), workspace)
  const { result: r } = await run({ input: 'a.exr', info: true })
  const p = { input: 'a.exr', expect: r.inputSha256, settings: { read: { embed: true } } }
  const dry = await run({ ...p, dryRun: true })
  assert.equal(dry.result.depth, 32)
  assert.equal(dry.preview[1], 80)
  await run({ ...p, output: 'doc.psb' })
  await run({ input: 'doc.psb', output: 'back.exr', settings: { write: { mode: 'original' } } })
  assert.deepEqual(new Uint8Array(readFileSync(join(dir, 'back.exr'))), b)
  await run({
    input: 'doc.psb',
    output: 'preview.png',
    settings: { preview: { mode: 'stops', exposure: -3 } },
  })
  await assert.rejects(run({ ...p, expect: '0'.repeat(64), output: 'bad.psd' }), /changed/)
  await assert.rejects(run({ ...p, output: 'doc.psb' }))
  await assert.rejects(
    run({ input: 'a.exr', output: 'bad.hdr', settings: { write: { format: 'pfm' } } }),
    /extension/,
  )
  await assert.rejects(
    run({ input: 'a.exr', output: 'bad.exr', settings: { write: { mode: 'update', compression: 'piz' } } }),
  )
  assert.ok(!existsSync(join(dir, 'bad.psd')))
})

test('EXR independent alpha follows its matched PSD channel, with an explicit source override', () => {
  const scene = sceneFile({ other: false })
  const d = open(scene, { alpha: 'channel', embed: true })
  const id = d.plates[0].id
  const data = pixels(d)
  applyOperation(d, { op: 'channel', action: 'add', name: 'Other' })
  applyOperation(d, { op: 'channel', action: 'update', index: 0, name: 'Coverage' })
  applyOperation(d, { op: 'channel', action: 'invert', index: 0 })
  const saved = verifySaved(d, saveDocument(d))
  assert.equal(saved.plates[0].id, id)
  const a = exrIndex(update(saved))
  const planes = ch(a, 0)
  assert.equal(planes.find((p) => p.name === 'A').samples[0], 0.75)
  assert.equal(planes.find((p) => p.name === 'R').samples[0], Math.fround(data[0] * 0.75))
  assert.deepEqual(saveLight(saved, { mode: 'update', plate: 'original' }), scene)
  applyOperation(saved, { op: 'channel', action: 'remove', index: 0 })
  assert.throws(() => update(saved), /Alpha/)
})

test('regular tiled mip levels are individually addressable, edits preserve the other levels', () => {
  const f = saveLight(open(sceneFile({ width: 4, height: 4, other: false, aux: false })), {
    tileSize: 16,
    compression: 'none',
  })
  const a = exrIndex(f),
    part = a.parts[0],
    header = f.slice(0, part.chunks[0].table)
  const mark = part.attributes.get('tiles').bytes.byteOffset - f.byteOffset
  header[mark + 8] = 1
  const blocks = [],
    table = new Uint8Array(8 * 3)
  let current = header.length + table.length
  for (let i = 0; i < 3; i++) {
    const w = 4 >> i,
      n = w * w
    const chunk = new Uint8Array(20 + n * 16)
    const v = le(chunk)
    v.setInt32(8, i, true)
    v.setInt32(12, i, true)
    v.setInt32(16, n * 16, true)
    for (let j = 0; j < n * 4; j++)
      v.setFloat32(20 + j * 4, Math.floor(j / w) % 4 === 0 ? 1 : 0.25 * (i + 1), true)
    le(table).setUint32(i * 8, current, true)
    current += chunk.length
    blocks.push(chunk)
  }
  const mip = concatBytes([header, table, ...blocks])
  const d = open(mip, { level: [1, 1] })
  assert.equal(d.width, 2)
  assert.equal(pixels(d)[0], 0.5)
  assert.deepEqual(update(d), mip)
  applyOperation(d, { op: 'rect', x: 0, y: 0, width: 1, height: 1, color: '#ff0000' })
  assert.throws(() => update(d), /其他层级/)
  const r = {}
  const b = saveLight(d, { mode: 'update', levelOnly: true }, r)
  assert.equal(r.changedBlocks, 1)
  assert.deepEqual(r.level, [1, 1])
  assert.equal(pixels(open(b, { level: [1, 1] }))[0], 1)
  for (const n of [0, 2])
    assert.deepEqual(pixels(open(mip, { level: [n, n] })), pixels(open(b, { level: [n, n] })))
})
