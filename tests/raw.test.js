import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace, sha256 } from '../cli/files.js'
import { rawFixture } from './raw-fixture.js'
import { rawSession, decodeCamera } from '../core/raw-decode.js'
import { rawSettings, rawChanges, isCameraFile } from '../core/raw-options.js'
import { developFrame } from '../core/raw-render.js'
import { neutralSettings, estimatedKelvin, pointMap, rgbTransfer } from '../core/raw-color.js'
import { cameraTemperature, customWhite } from '../core/raw-white.js'
import { rawSourceAt, developedDocument, updateDeveloped } from '../core/raw-record.js'
import { originalSource } from '../core/raw-source.js'
import { writeRawXmp, readRawXmp } from '../core/raw-xmp.js'
import {
  openDocument,
  inspectDocument,
  saveDocument,
  applyOperation,
  snapshot,
  locate,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { checkedTiff } from '../core/tiff-write.js'
import { scanPSD } from '../core/preserve.js'
import { resources } from '../core/resources.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { straightData } from '../core/precision.js'
import { rawEntry, turnCamera, remember, restore } from '../app/raw-state.js'
import { openContents, updateContents } from '../core/smart-contents.js'

const original = { filename: '灰卡.dng', bytes: rawFixture() }
const linear = { tone: 'linear', depth: 32 }
const pixel = (im, x, y) => Array.from(im.data.slice((im.width * y + x) * 4, (im.width * y + x) * 4 + 4))
const near = (actual, expected, tolerance = 0.0003) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + ' ≈ ' + expected)
const read = (bytes, id) => resources(bytes, scanPSD(bytes)).find((r) => r.id === id)?.payload
const put = async (settings, src = original) => {
  const frame = await decodeCamera(src.bytes, settings)
  const pixels = developFrame(frame, settings)
  const doc = developedDocument(pixels, settings, src)
  return { doc, pixels, frame }
}

test('Bayer linear target decodes actual samples, camera fields and full exposure stops', async () => {
  const session = await rawSession(original.bytes)
  const info = session.info
  assert.equal(info.bits, 16)
  assert.equal(info.white, 16383)
  assert.equal(info.black, 256)
  assert.equal(info.iso, 320)
  assert.equal(info.aperture, 2.8)
  assert.equal(info.model, 'Studio 1')
  assert.equal(info.hasLocation, false)
  assert.equal(estimatedKelvin(info), 6500)
  const frame = await session.decode()
  assert.equal(frame.source, 'sensor')
  const p = developFrame(frame, linear, { histogram: true })
  assert.ok(p.data instanceof Float32Array)
  for (const v of pixel(p, 111, 68).slice(0, 3)) near(v, 0.18)
  const red = pixel(p, 15, 24)
  near(red[0], 0.63)
  near(red[1], 0.061)
  near(red[2], 0.039)
  const bright = developFrame(frame, { ...linear, exposure: 2 })
  near(pixel(bright, 15, 24)[0], red[0] * 4)
  assert.ok(bright.max > 2 && bright.highlight > 0)
  assert.equal(
    p.histogram[3].reduce((x, y) => x + y),
    224 * 144,
  )
  const warm = developFrame(await session.decode({ kelvin: 8300 }), { ...linear, kelvin: 8300 })
  const cool = developFrame(await session.decode({ kelvin: 3100 }), { ...linear, kelvin: 3100 })
  assert.ok(pixel(warm, 111, 68)[0] > pixel(cool, 111, 68)[0])
  assert.ok(pixel(warm, 111, 68)[2] < pixel(cool, 111, 68)[2])
  assert.deepEqual(neutralSettings(0.18, 0.18, 0.18), { temperature: 0, tint: 0 })
  assert.throws(() => neutralSettings(0.1, 0, 0.2))
  session.close()
  session.close()
  await assert.rejects(session.decode(), /关闭/)
})

test('white point and transfer functions handle singular calibration, negative and HDR samples', () => {
  const camera = {
    colorMatrices: { color: [{ rows: 3, values: Array(9).fill(0) }] },
    whiteBalance: [1, 1, 1, 1],
  }
  assert.equal(cameraTemperature(camera), undefined)
  assert.equal(customWhite(camera, 5500), undefined)
  near(cameraTemperature({ dng: { asShotWhiteXY: [0.3127, 0.329] } }), 6504, 10)
  for (const k of ['srgb', 'display-p3', 'adobe-rgb', 'rec2020', 'prophoto']) {
    const [encode, decode] = rgbTransfer(k)
    for (const v of [-0.06, 0.01, 0.5, 0.75, 1, 1.5]) near(decode(encode(v)), v, 0.00004)
  }
  const fn = pointMap([
    [0, 255],
    [142, 128],
    [255, 0],
  ])
  near(fn(0), 1)
  near(fn(142 / 255), 128 / 255)
  near(fn(1), 0)
})

test('all eight EXIF orientations, quarter turns, perspective, bounds and transparent pixels', async () => {
  const frame = {
    data: Float32Array.from([1, 0, 0, 2, 0, 0, 3, 0, 0, 4, 0, 0, 5, 0, 0, 6, 0, 0]),
    width: 3,
    height: 2,
    profile: 'srgb',
  }
  const ids = ['123456', '321654', '654321', '456123', '142536', '415263', '635241', '362514']
  const sequence = (p) =>
    Array.from(p.data)
      .filter((_, i) => i % 4 === 0)
      .join('')
  for (let orientation = 1; orientation <= 8; orientation++) {
    const output = developFrame({ ...frame, orientation }, linear)
    assert.equal(sequence(output), ids[orientation - 1])
    assert.equal(output.width, orientation <= 4 ? 3 : 2)
  }
  assert.equal(sequence(developFrame(frame, { ...linear, rotation: 90 })), ids[5])
  const src = { filename: 'rotated.dng', bytes: rawFixture({ orientation: 6 }) }
  const { pixels, doc } = await put({ ...linear, angle: 9, embedOriginal: true }, src)
  assert.equal(pixels.width, 144)
  assert.equal(pixels.height, 224)
  assert.equal(pixel(pixels, 0, 0)[3], 0)
  const inner = openDocument(doc.assets[0].data)
  assert.equal(straightData(inner.layers[0].canvas).data[3], 0)
  assert.equal(rawSourceAt(doc, 1).modified, false)
  const cropped = developFrame(await decodeCamera(src.bytes), {
    ...linear,
    crop: [0, 0.25, 1, 0.75],
    maxSize: 72,
  })
  assert.deepEqual([cropped.width, cropped.height], [72, 56])
})

test('five local mask kinds, invert and brush erase affect selected pixels only', () => {
  const w = 96,
    h = 132
  const frame = { width: w, height: h, profile: 'srgb', data: new Float32Array(w * h * 3).fill(0.18) }
  const options = {
    ...linear,
    masks: [
      {
        type: 'brush',
        exposure: 1,
        strokes: [
          {
            radius: 0.16,
            points: [
              [0.3, 0.25],
              [0.3, 0.8],
            ],
          },
          { radius: 0.08, erase: true, points: [[0.3, 0.5]] },
        ],
      },
    ],
  }
  const p = developFrame(frame, options, { mask: 0 })
  near(pixel(p, 29, 40)[0], 0.36)
  near(pixel(p, 29, 66)[0], 0.18)
  near(pixel(p, 29, 100)[0], 0.36)
  assert.equal(p.mask[66 * w + 29], 0)
  const masks = [
    { type: 'linear', line: [0.2, 0.15, 0.2, 0.9] },
    { type: 'radial', ellipse: [0.5, 0.5, 0.4, 0.4] },
    { type: 'luminance', range: [0.42, 0.55] },
    { type: 'color', color: '#767676' },
  ]
  for (const m of masks) {
    const a = developFrame(frame, { ...linear, masks: [{ ...m, exposure: 1 }] }, { mask: 0 })
    const b = developFrame(frame, { ...linear, masks: [{ ...m, invert: true, exposure: 1 }] }, { mask: 0 })
    const x = 48,
      y = m.type === 'linear' ? 9 : 66
    near(pixel(a, x, y)[0], 0.36)
    near(pixel(b, x, y)[0], 0.18)
    assert.equal(a.mask[x + w * y] + b.mask[x + w * y], 255)
  }
})

test('working profiles, pixel-only XMP, embedded PSB and background save retain precise data', async () => {
  for (const [profile, depth] of [
    ['srgb', 8],
    ['display-p3', 16],
    ['adobe-rgb', 16],
    ['prophoto', 32],
    ['rec2020', 32],
  ]) {
    const o = { ...linear, profile, depth, exposure: 0.75, embedOriginal: true, resolution: 240 }
    const { doc, pixels, frame } = await put(o)
    const stored = saveDocument(doc)
    const clone = unpackDocument(structuredClone((await packDocument(doc)).payload))
    assert.equal(sha256(saveDocument(clone)), sha256(stored))
    const d = verifySaved(doc, stored),
      a = rawSourceAt(d, 1)
    assert.equal(d.depth, depth)
    assert.equal(d.resolution, 240)
    assert.equal(inspectDocument(d).layers[0].smart.raw.filename, original.filename)
    assert.equal(sha256(a.bytes), sha256(original.bytes))
    assert.equal(a.settings.exposure, 0.75)
    assert.equal(a.modified, false)
    const inner = d.assets[0].data,
      child = openDocument(inner)
    assert.ok(child.psb)
    assert.equal(child.depth, depth)
    assert.equal(child.profile.name, d.profile.name)
    assert.equal(readRawXmp(read(inner, 1060)).settings.exposure, 0.75)
    if (depth > 8) assert.deepEqual(straightData(child.layers[0].canvas).data, pixels.data)
    const flat = developedDocument(developFrame(frame, o), { ...o, embedOriginal: false }, original)
    const out = saveDocument(flat)
    assert.equal(read(out, 4990), undefined)
    assert.equal(readRawXmp(read(out, 1060)).settings.exposure, 0.75)
    assert.ok(!Buffer.from(out).includes(original.bytes))
  }
})

test('re-develop one instance, preserve the other, undo by snapshot, check layered TIFF', async () => {
  const o = { depth: 16, embedOriginal: true },
    { doc, frame } = await put(o)
  const originalDoc = verifySaved(doc, saveDocument(doc))
  const edited = snapshot(originalDoc)
  const id = applyOperation(edited, { op: 'duplicate', id: 1 })
  const settings = { ...o, exposure: -1.2, crop: [0.1, 0.1, 0.9, 0.9] }
  applyOperation(
    edited,
    updateDeveloped(edited, id, developFrame(frame, settings), settings, rawSourceAt(edited, id), 'instance'),
  )
  const reopened = verifySaved(edited, saveDocument(edited))
  assert.notEqual(locate(reopened, id).l.placedLayer.id, locate(reopened, 1).l.placedLayer.id)
  assert.equal(rawSourceAt(reopened, id).settings.exposure, -1.2)
  assert.equal(rawSourceAt(reopened, 1).settings.exposure, 0)
  assert.equal(originalDoc.assets.length, 1)
  const { reopened: imported } = checkedTiff(reopened)
  assert.equal(rawSourceAt(imported, id).settings.exposure, -1.2)
  assert.equal(sha256(rawSourceAt(imported, id).bytes), sha256(original.bytes))
})

test('rewriting PSB content flags later development, broken resource CRC is rejected', async () => {
  const settings = { depth: 16, embedOriginal: true }
  const { doc, pixels } = await put(settings)
  const child = await openContents(doc, doc.layers[0])
  applyOperation(child.doc, { op: 'set', id: 1, name: '另一次修改' })
  applyOperation(doc, updateContents(1, child.doc, child.file))
  const original = rawSourceAt(doc, 1)
  assert.equal(original.modified, true)
  assert.throws(() => updateDeveloped(doc, 1, pixels, settings, original), /覆盖/)
  assert.doesNotThrow(() => updateDeveloped(doc, 1, pixels, settings, original, 'all', true))
  const damaged = doc.assets[0].data.slice()
  const packet = read(damaged, 4990)
  packet[packet.length - 10] ^= 1
  assert.throws(() => originalSource({ data: damaged }), /校验/)
})

test('XMP settings use namespace URIs, preserve local masks and honour later external adjustments', () => {
  const o = rawSettings({
    exposure: 0.2,
    whiteBalance: 'daylight',
    profile: 'adobe-rgb',
    depth: 16,
    angle: 3.1,
    flipY: true,
    crop: [0.2, 0.2, 0.8, 0.9],
    mixer: { hue: { red: -12, aqua: 20 } },
    grade: { midtones: { hue: 156, saturation: 30, luminance: 3 } },
    masks: [{ name: '明暗 & <区域>', type: 'linear', exposure: 0.83 }],
    curves: {
      blue: [
        [0, 2],
        [128, 141],
        [255, 241],
      ],
    },
  })
  const data = writeRawXmp(o)
  assert.deepEqual(rawSettings(readRawXmp(data).settings), o)
  const xml = new TextDecoder()
    .decode(data)
    .replace('crs:Exposure2012="0.2"', 'crs:Exposure2012="1.9" crs:Future="yes"')
    .replaceAll('crs:', 'preset:')
    .replace('xmlns:crs=', 'xmlns:preset=')
  const result = readRawXmp(xml)
  assert.equal(result.settings.exposure, 1.9)
  assert.deepEqual(result.ignored, ['Future'])
  assert.deepEqual(rawChanges(rawSettings({ exposure: 0.5 })), { exposure: 0.5 })
  assert.ok(isCameraFile('文件.NEF'))
  assert.ok(!isCameraFile('图片.dng.tmp'))
})

test('RAW rejects invalid controls, unsafe XML, malformed sensor streams and external paths', async () => {
  for (const s of [
    { maxSize: 0 },
    {
      curves: {
        red: [
          [20, 0],
          [20, 4],
        ],
      },
    },
    { masks: [{ type: 'linear', line: [0, 0, 0, 0] }] },
    { masks: [{ type: 'brush', strokes: [{ radius: 1, points: [[-2, 1]] }] }] },
    { exposure: 12 },
    { profile: 'unknown' },
    { linkedFile: 'https://example.org/image.dng' },
    { distortion: NaN },
    { demosaic: 'no' },
    { crop: [0, 0, 0, 0] },
  ])
    assert.throws(() => rawSettings(s))
  for (const xml of ['<!DOCTYPE p [<!ENTITY self "x">]><p>&self;</p>', '<recipe/>', '<p>', '<r><x/></r>'])
    assert.throws(() => readRawXmp(xml))
  await assert.rejects(decodeCamera(new Uint8Array(80)))
  await assert.rejects(decodeCamera(original.bytes.subarray(0, 1200)))
  await assert.rejects(decodeCamera(original.bytes, {}, new Uint8Array(16)))
})

test('panel history retains brush shape after rotation, undo, redo and new edit', () => {
  const e = rawEntry({ name: 'p.dng' }, undefined, {
    masks: [{ type: 'brush', strokes: [{ points: [[0.25, 0.75]], radius: 0.2 }] }],
  })
  remember(e, 'initial')
  turnCamera(e.o, 'right')
  remember(e, 'rotation')
  assert.deepEqual(e.o.masks[0].strokes[0].points, [[0.25, 0.25]])
  restore(e, 0)
  assert.deepEqual(e.o.masks[0].strokes[0].points, [[0.25, 0.75]])
  restore(e, 1)
  restore(e, 0)
  e.o.exposure = 1
  remember(e, 'adjust', false)
  e.o.exposure = 1.2
  remember(e, 'adjust')
  assert.equal(e.log.length, 2)
  assert.equal(e.cursor, 1)
  assert.equal(e.o.rotation, 0)
})

test('CLI and MCP share XMP, safe extraction, readback, preview, stale input and subsequent edits', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'photosuper-camera-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const w = new Workspace(root)
  const run = (p, command = 'raw') => execute(command, validate(command, p), w)
  const input = 'chart.dng'
  writeFileSync(join(root, input), original.bytes)
  const guide = (await run({})).result
  assert.ok(guide.fields.includes('masks'))
  assert.equal((await run({ field: 'tone' })).result.schema.type, 'string')
  const { result: info } = await run({ input, info: true })
  assert.equal(info.raw.camera.iso, 320)
  const requested = { input, settings: { maxSize: 120, exposure: 0.3, depth: 16, embedOriginal: true } }
  await assert.rejects(run({ ...requested, expect: '0'.repeat(64), output: 'no.psd' }), {
    code: 'STALE_INPUT',
  })
  assert.ok(!existsSync(join(root, 'no.psd')))
  const preview = await run({ ...requested, dryRun: true })
  assert.ok(preview.preview.length > 100)
  assert.equal(preview.result.raw.source, 'sensor')
  const { result } = await run({
    ...requested,
    output: 'p.psb',
    expect: info.inputSha256,
    ops: [{ op: 'set', id: 1, name: '照片' }],
  })
  assert.equal(result.format, 'PSB')
  assert.equal(result.layers[0].name, '照片')
  assert.equal(result.width, 120)
  const embedded = { input: 'p.psb', id: 1 }
  const output = 'result.dng'
  await run({ ...embedded, extract: 'source', output })
  assert.equal(sha256(readFileSync(join(root, output))), sha256(original.bytes))
  await assert.rejects(run({ ...embedded, extract: 'source', output }), { code: 'OUTPUT_EXISTS' })
  await assert.rejects(run({ ...embedded, extract: 'source', output: 'result.tif' }), {
    code: 'INVALID_FORMAT',
  })
  await run({ ...embedded, output: 'recipe.xmp' })
  const flat = await run({ input, xmp: 'recipe.xmp', output: 'raster.tif' })
  assert.equal(flat.result.layers[0].type, 'pixel')
  assert.equal(flat.result.width, 120)
  const image = await run({ input, xmp: 'recipe.xmp', output: 'render.png' })
  assert.equal(image.result.width, 120)
  assert.equal(image.result.raw.settings.exposure, 0.3)
  await run({ ...embedded, settings: { exposure: 1 }, output: 'new.psb' })
  assert.equal((await run({ input: 'new.psb', id: 1 })).result.raw.settings.exposure, 1)
  assert.equal((await run({ input }, 'inspect')).result.width, 224)
})

test('independent recipes and image-relative masks remain attached across crop and rotation', async () => {
  const { anchorMask } = await import('../core/raw-regions.js')
  const a = rawSettings(),
    b = rawSettings()
  a.grade.shadows = { hue: 20, saturation: 10 }
  a.mixer.saturation = { red: 35 }
  a.curves.red = [
    [0, 20],
    [255, 255],
  ]
  a.masks.push({ type: 'color' })
  assert.deepEqual(rawChanges(b), {})
  const frame = { width: 80, height: 48, data: new Float32Array(80 * 48 * 3).fill(0.18), profile: 'srgb' }
  const crop = [0.25, 0.25, 0.75, 0.75]
  const shapes = [
    { type: 'linear', line: [0.2, 0.2, 0.6, 0.8] },
    { type: 'radial', ellipse: [0.41, 0.52, 0.23, 0.31], angle: 14 },
    {
      type: 'brush',
      strokes: [
        {
          points: [
            [0.32, 0.47],
            [0.68, 0.71],
          ],
          radius: 0.18,
        },
      ],
    },
  ]
  for (const m of shapes) {
    m.exposure = 0.82
    const attached = anchorMask(m, crop, 80, 48)
    const raw = developFrame(frame, { ...linear, masks: [attached] })
    const clipped = developFrame(frame, { ...linear, crop, masks: [attached] })
    const local = developFrame(frame, { ...linear, crop, masks: [m] })
    assert.deepEqual(local.data, clipped.data)
    for (let y = 0; y < 24; y++)
      for (let x = 0; x < 40; x++) assert.equal(pixel(clipped, x, y)[1], pixel(raw, x + 20, y + 12)[1])
  }
})
