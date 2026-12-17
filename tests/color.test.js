import test from 'node:test'
import { localCMYK as local } from './local-cmyk.js'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { initializeCanvas } from 'ag-psd'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import {
  createDocument,
  openDocument,
  saveDocument,
  applyOperation as apply,
  snapshot,
  renderDocument,
} from '../core/document.js'
import { profileList, profileOf, profileTags, iccFile, sameProfile } from '../core/color-profile.js'
import { engineVersion, colorTransform } from '../core/color-engine.js'
import { displayCanvas, proofSettings, transformCanvas } from '../core/color-view.js'
import { embedProfile, imageProfile, rasterOutput, removeProfile } from '../core/color-export.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { replaceResources, resources } from '../core/resources.js'
import { pixelsToCanvas } from '../core/field-pixels.js'
import { attachData, straightData } from '../core/precision.js'

initializeCanvas(createCanvas)
const p3 = profileOf('display-p3'),
  s = profileOf('srgb'),
  gray = profileOf('sgray')
const run = (d, action, profile, params) => apply(d, { op: 'colorProfile', action, profile, ...params })
const rgb = (c) => [...c.getContext('2d').getImageData(0, 0, 1, 1).data]
const reload = (d) => verifySaved(d, saveDocument(d))
const edits = (bytes, rows) => replaceResources(bytes, scanPSD(bytes), new Map(rows))

test('offline CMM, ICC size and tag bounds, malformed embedded records stay recoverable', () => {
  assert.match(engineVersion(), /^2\.19/)
  const profiles = profileList()
  assert.equal(profiles.length, 11)
  for (const p of profiles) {
    const src = profileOf(p.id)
    assert.ok(src === iccFile(src.bytes))
    assert.equal(p.size, src.bytes.length)
    assert.equal(p.canOutput, p.id !== 'cmyk-view')
    assert.equal(colorTransform(src, s).apply(new Uint8Array(src.channels)).length, 3)
  }
  const broken = p3.bytes.slice()
  new DataView(broken.buffer).setUint32(136, 0xfffffff8)
  assert.throws(() => iccFile(broken), /越界|偏移/)
  assert.throws(() => iccFile(broken.subarray(0, 38)))
  const damaged = edits(saveDocument(createDocument(2, 2, '#101010')), [[1039, broken]])
  const d = openDocument(damaged)
  assert.ok(d.profileIssue)
  assert.deepEqual(saveDocument(d), damaged)
  assert.throws(() => run(d, 'convert', 'srgb'), /ICC/)
  run(d, 'assign', 'srgb')
  assert.ok(sameProfile(reload(d).profile, s))
})

test('assign/discard only touch ICC, untagged and a simple XMP profile field in PSD and PSB', () => {
  const xml =
    '<rdf:Description xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:ICCProfile="Original" note="你好"></rdf:Description>'
  for (const psb of [false, true]) {
    const src = saveDocument(createDocument(7, 5, '#1c7733', { psb }))
    const a = edits(src, [
      [1060, new TextEncoder().encode(xml)],
      [1039, s.bytes],
    ])
    const d = openDocument(a)
    const raw = (x) => x.subarray(scanPSD(x).layerMask)
    const xmp = (x) => new TextDecoder().decode(resources(x, scanPSD(x)).find((e) => e.id === 1060).payload)
    run(d, 'assign', 'display-p3')
    const b = saveDocument(d)
    assert.deepEqual(raw(a), raw(b))
    assert.equal(xmp(b), xml.replace('Original', p3.name))
    const result = verifySaved(d, b)
    assert.ok(sameProfile(result.profile, p3))
    assert.throws(() => verifySaved(d, a), /ICC/)
    run(result, 'discard')
    const c = saveDocument(result)
    assert.deepEqual(raw(a), raw(c))
    assert.equal(xmp(c), xml.replace(' photoshop:ICCProfile="Original"', ''))
    const blank = verifySaved(result, c)
    assert.ok(blank.untagged && !blank.profile)
  }
})

test('8-bit layers retain straight, low-alpha and transparent samples through a profile conversion', () => {
  const d = createDocument(5, 1)
  const data = Uint8ClampedArray.from([
    71, 103, 3, 0, 166, 8, 31, 1, 89, 120, 45, 96, 13, 25, 240, 231, 99, 240, 111, 255,
  ])
  const im = { data, width: 5, height: 1 }
  d.layers[0].canvas = attachData(pixelsToCanvas(im), im)
  const a = reload(d),
    prior = snapshot(a)
  const expected = colorTransform(s, p3, { alpha: true }).apply(data)
  run(a, 'convert', 'display-p3')
  assert.deepEqual([...straightData(reload(a).layers[0].canvas).data], [...expected])
  assert.deepEqual([...straightData(prior.layers[0].canvas).data], [...data])
  assert.equal(prior.profile, undefined)
})

test('16-bit conversion and Gray/RGB 32-bit linear-light transforms preserve alpha, overbright and negative data', () => {
  const opt = { alpha: true, bytes: 4, linearIn: true, linearOut: true }
  for (const [profile, data] of [
    [p3, Float32Array.of(2.27, -0.22, 0.54, 0.275)],
    [gray, Float32Array.of(2.27, 0.275)],
  ]) {
    const projected = colorTransform(profile, s, opt).apply(data)
    const result = colorTransform(s, profile, opt).apply(projected)
    result.forEach((v, i) => assert.ok(Math.abs(v - data[i]) < 0.00001))
    assert.equal(result.at(-1), data.at(-1))
  }
  for (const depth of [16, 32]) {
    const d = createDocument(2, 1, null, { depth })
    const data =
      depth === 16
        ? Uint16Array.from([12345, 56789, 23333, 27550, 33311, 44412, 55513, 65535])
        : Float32Array.from([2.3, -0.4, 0.5, 0.275, 0.6, 0.25, 0.77, 1])
    d.layers[0].canvas = pixelsToCanvas({ data, width: 2, height: 1 })
    const expected = colorTransform(s, p3, {
      ...opt,
      bytes: depth / 8,
      linearIn: depth === 32,
      linearOut: depth === 32,
    }).apply(data)
    run(d, 'convert', 'display-p3')
    const r = reload(d)
    assert.deepEqual(straightData(r.layers[0].canvas).data, expected)
    assert.ok(displayCanvas(r, renderDocument(r)).width === 2)
  }
})

test('layered Gray and RGB retain dimensions and type. Mode changes require explicit merging', () => {
  const d = createDocument(10, 10, '#0c2334')
  apply(d, { op: 'text', text: 'abc', size: 8, x: 1, y: 8, color: '#3388ee' })
  const old = snapshot(d)
  assert.throws(() => run(d, 'convert', 'sgray'), /合并/)
  assert.throws(() => run(d, 'assign', 'sgray'), /模式/)
  assert.throws(() => run(d, 'convert', 'cmyk-view', { flatten: true }), /预览/)
  run(d, 'convert', 'display-p3')
  const r = reload(d)
  assert.equal(r.layers[1].text.text, 'abc')
  assert.ok(sameProfile(r.profile, p3))
  run(r, 'convert', 'sgray', { flatten: true })
  const mono = reload(r)
  assert.equal(mono.mode, 'Grayscale')
  assert.equal(mono.layers.length, 1)
  assert.equal(old.layers.length, 2)
  assert.ok(sameProfile(mono.profile, gray))
  run(mono, 'convert', 'srgb', { flatten: true })
  assert.equal(reload(mono).mode, 'RGB')
})

test('proof and gamut only affect the view, two alarm colors avoid marking real cyan pixels', () => {
  const d = createDocument(4, 4, '#00ff00')
  run(d, 'assign', 'display-p3')
  const a = saveDocument(d)
  const p = proofSettings({ profile: 'srgb', gamut: true, warningColor: '#ff00ff' })
  assert.deepEqual(rgb(displayCanvas(d, renderDocument(d), p)), [255, 0, 255, 255])
  const source = createDocument(4, 4, '#00ffff')
  assert.deepEqual(rgb(displayCanvas(source, renderDocument(source), p)), [0, 255, 255, 255])
  assert.deepEqual(saveDocument(d), a)
  assert.throws(
    () => displayCanvas(d, renderDocument(d), proofSettings({ profile: 'sgray', preserveNumbers: true })),
    /模式/,
  )
  assert.throws(() => proofSettings({ profile: 'cmyk-view' }))
  assert.throws(() => proofSettings({ profile: 'srgb', profileData: p3.bytes }))
  assert.throws(() => proofSettings({ profile: 'srgb', intent: 'legacy' }))
  assert.throws(() => rasterOutput(d, renderDocument(d), { proof: p, colorSpace: 'document' }))
  assert.deepEqual(rgb(transformCanvas(renderDocument(d), 8, p3, s)), [0, 255, 0, 255])
})

test('tagged PNG, JPEG and WebP round-trip, replace existing ICC, JPEG uses multi-part APP2', async () => {
  const c = renderDocument(createDocument(17, 13, '#337396'))
  for (const format of ['png', 'jpeg', 'webp']) {
    const source = c.toBuffer('image/' + format)
    const tagged = embedProfile(source, p3, 17, 13)
    assert.ok(sameProfile(imageProfile(tagged), p3))
    const result = embedProfile(tagged, s, 17, 13)
    assert.ok(sameProfile(imageProfile(result), s))
    const raw = removeProfile(tagged)
    assert.equal(imageProfile(raw), undefined)
    assert.equal((await loadImage(raw)).width, 17)
    const decoded = await loadImage(result)
    assert.equal(decoded.width, 17)
    assert.equal(decoded.height, 13)
  }
  const bytes = new Uint8Array(160000)
  bytes.set(s.bytes)
  new DataView(bytes.buffer).setUint32(0, bytes.length)
  const profile = iccFile(bytes)
  const tagged = embedProfile(c.toBuffer('image/jpeg'), profile, 17, 13)
  assert.ok(sameProfile(imageProfile(tagged), profile))
  assert.throws(() => imageProfile(tagged.subarray(0, 66000)))
})

test('interleaved and evicted transforms give identical results across multiple scratch windows', () => {
  const a = Uint8Array.from({ length: 4 * 100003 }, (_, i) => i % 256)
  const tx = colorTransform(s, p3, { alpha: true })
  const expected = tx.apply(a)
  for (const p of profileList()) {
    for (const intent of ['relative', 'perceptual'])
      colorTransform(profileOf(p.id), s, { intent }).apply(new Uint8Array(p.channels))
  }
  assert.deepEqual(tx.apply(a), expected)
  assert.ok(expected.every((x, i) => i % 4 !== 3 || x === a[i]))
})

test(
  'local CMYK output profile, editing and removing the tag preserve existing plate samples',
  { skip: !existsSync(local) },
  () => {
    const bytes = new Uint8Array(readFileSync(local))
    const d = createDocument(11, 5, '#3a78a9')
    run(d, 'convert', undefined, { profileData: bytes, flatten: true })
    const a = saveDocument(d)
    const c = verifySaved(d, a)
    assert.ok(c.mode === 'CMYK' && c.profile.canOutput)
    const [r, g, b] = rgb(renderDocument(c))
    assert.ok(Math.abs(r - 58) < 15 && Math.abs(g - 120) < 15 && Math.abs(b - 169) < 15)
    run(c, 'discard')
    const result = saveDocument(c)
    assert.deepEqual(a.subarray(scanPSD(a).layerMask), result.subarray(scanPSD(result).layerMask))
  },
)

test('ICC v2 localized Photoshop descriptions prefer bounded Unicode and retain the original bytes', () => {
  const p = profileOf('linear-srgb')
  const bytes = p.bytes.slice()
  const desc = profileTags(bytes).get('desc')
  const view = new DataView(desc.buffer, desc.byteOffset, desc.byteLength)
  const start = 12 + view.getUint32(8)
  const label = 'sRGB (线性 RGB 配置文件)\u0000'
  view.setUint32(start + 4, label.length)
  for (let i = 0; i < label.length; i++) view.setUint16(start + 8 + 2 * i, label.charCodeAt(i))
  const parsed = iccFile(bytes)
  assert.equal(parsed.name, label.slice(0, -1))
  const doc = createDocument(5, 3, '#321145', { depth: 32 })
  apply(doc, { op: 'colorProfile', action: 'assign', profileData: bytes })
  const result = openDocument(saveDocument(doc))
  assert.equal(result.profile.name, parsed.name)
  assert.ok(sameProfile(result.profile, parsed))
  view.setUint32(start + 4, 0xfffffff0)
  assert.equal(iccFile(bytes).name, p.name)
})
