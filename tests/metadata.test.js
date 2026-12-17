import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace } from '../cli/files.js'
import {
  createDocument,
  openDocument,
  saveDocument,
  inspectDocument,
  snapshot,
  applyOperation as edit,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { resources, replaceResources, view } from '../core/resources.js'
import { parseIptc, patchIptc, equalBytes } from '../core/info-iptc.js'
import { parseXmp, patchXmp } from '../core/info-xmp.js'
import { parseExif, patchExif } from '../core/info-exif.js'
import { infoFields, namespaces as ns } from '../core/info-fields.js'
import { fileInfo, exportInfo, templateEdit, metadataRecords } from '../core/file-info.js'
import { readRasterInfo, embedRasterInfo, attachRasterInfo } from '../core/info-raster.js'
import { fields, assembleTiff, readTiffIndex } from '../core/tiff-ifd.js'
import { checkedTiff } from '../core/tiff-write.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { embedProfile, imageProfile } from '../core/color-export.js'
import { profileOf } from '../core/color-profile.js'

test('protect a single translated PSD title on Adobe open without creating a visible translation or stale copy', () => {
  let d = createDocument(18, 15)
  const change = (op) => {
    edit(d, { op: 'metadata', ...op })
    d = verifySaved(d, saveDocument(d))
    return new TextDecoder().decode(metadataRecords(d).get(1060))
  }
  const x = change({ fields: { title: 'Proof A' }, localized: { title: { 'zh-CN': '校样' } } })
  assert.match(x, /xml:lang="x-photosup">Proof A</)
  assert.deepEqual({ ...fileInfo(d).localized.title }, { 'x-default': 'Proof A', 'zh-CN': '校样' })
  assert.doesNotMatch(change({ fields: { title: 'Proof B' } }), /Proof A/)
  assert.match(change({ fields: { rating: 3 } }), /xml:lang="x-photosup">Proof B</)
  assert.doesNotMatch(change({ localized: { title: { fr: 'Épreuve' } } }), /x-photosup/)
  assert.match(change({ localized: { title: { fr: null } } }), /x-photosup/)
  assert.doesNotMatch(change({ localized: { title: { 'zh-CN': null } } }), /校样|x-photosup/)
  assert.match(change({ localized: { title: { zh: '校样' } } }), /x-photosup/)
  assert.doesNotMatch(change({ fields: { title: null } }), /校样|Proof B|x-photosup/)
})

const text = (v) => new TextEncoder().encode(v)
const xml = (body, attrs = '') =>
  '<?xpacket begin="\ufeff" id="X"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><r:RDF xmlns:r="' +
  ns.rdf +
  '" xmlns:d="' +
  ns.dc +
  '" xmlns:p="' +
  ns.xmp +
  '" xmlns:m="' +
  ns.xmpMM +
  '" xmlns:c="' +
  ns.Iptc4xmpCore +
  '" xmlns:g="' +
  ns.exif +
  '" xmlns:custom="urn:private"><r:Description r:about="" ' +
  attrs +
  '>' +
  body +
  '</r:Description></r:RDF></x:xmpmeta><?xpacket end="w"?>'
const doc = () => createDocument(42, 37, '#558d91')
const point = { latitude: -26.14400001, longitude: 170.82712789, altitude: -42.475 }
const data = {
  op: 'metadata',
  fields: {
    title: '山海',
    description: '说明 & <备注>\n第二行',
    authors: ['Me', 'Lin'],
    keywords: ['雪', '云'],
    rights: '© Artist',
    marked: true,
    rightsUrl: 'https://example.invalid/more',
    credit: 'FNF',
    created: '2024-02-29T10:11:12.54+08:00',
    rating: 5,
  },
  localized: { title: { en: 'Sea', 'ja-JP': '海' } },
  gps: point,
}
const sameGps = (p) => {
  for (const [k, v] of Object.entries(point)) assert(Math.abs(p[k] - v) < 1e-8, k)
}
function fixture(records) {
  const a = saveDocument(doc())
  return openDocument(replaceResources(a, scanPSD(a), records))
}
test('Photoshop alternative protection is per property and clearing also erases the fallback', () => {
  const d = createDocument(24, 17)
  const keys = Object.entries(infoFields)
    .filter(([, [, , k]]) => k === 'alt')
    .map(([k]) => k)
  assert.equal(keys.length, 7)
  const pairs = (fn) => Object.fromEntries(keys.map((k) => [k, fn(k)]))
  const fields = pairs((k) => k + ' test')
  edit(d, { op: 'metadata', fields, localized: pairs((k) => ({ 'fr-FR': k + ' été' })) })
  const xml = () => new TextDecoder().decode(metadataRecords(d).get(1060))
  assert.equal(xml().match(/x-photosup/g).length, keys.length)
  const check = verifySaved(d, saveDocument(d))
  for (const k of keys)
    assert.deepEqual({ ...fileInfo(check).localized[k] }, { 'x-default': fields[k], 'fr-FR': k + ' été' })
  edit(d, { op: 'metadata', localized: { description: { de: 'Sommer' } } })
  assert.equal(xml().match(/x-photosup/g).length, keys.length - 1)
  edit(d, { op: 'metadata', fields: pairs(() => null) })
  assert.doesNotMatch(xml(), /x-photosup|été|Sommer| test/)
})

test('PSD and PSB with EXIF mirror the lead creator, including when GPS is added later', () => {
  const authors = ['秦海', 'Lin & Co', 'Marina']
  for (const psb of [false, true])
    for (const later of [false, true]) {
      const d = createDocument(12, 13, '#397da1', { psb })
      edit(d, { op: 'metadata', fields: { authors }, ...(!later && { gps: point }) })
      if (later) {
        assert(!metadataRecords(d).has(1058))
        edit(d, { op: 'metadata', gps: point })
      }
      const next = verifySaved(d, saveDocument(d))
      const info = fileInfo(next, { details: true, gps: true })
      sameGps(info.gps)
      assert.deepEqual(info.fields.authors, authors)
      assert.deepEqual(info.sources.IPTC.authors, authors)
      assert.deepEqual(info.sources.EXIF.authors, [authors[0]])
      assert.deepEqual(info.conflicts, [])
      edit(next, { op: 'metadata', fields: { authors: ['New', 'Byline'] }, gps: null })
      const a = verifySaved(next, saveDocument(next))
      assert.equal(fileInfo(a).hasGps, false)
      assert.deepEqual(fileInfo(a, { details: true }).sources.EXIF.authors, ['New'])
      assert(!Buffer.from(metadataRecords(a).get(1058)).includes(text(authors[0])))
      edit(a, { op: 'metadata', fields: { authors: null } })
      const b = verifySaved(a, saveDocument(a))
      assert(!fileInfo(b).fields.authors)
      for (const data of metadataRecords(b).values()) assert(!Buffer.from(data).includes(text('New')))
    }
})

test('EXIF creator policy preserves other tags and honors a request to keep legacy data', () => {
  for (const little of [true, false]) {
    const root = fields(little)
    root.ascii(271, 'Synthetic Camera')
    const raw = assembleTiff([root], little),
      d = fixture(new Map([[1058, raw]]))
    const authors = ['刘海', 'Jack']
    edit(d, { op: 'metadata', fields: { authors }, legacy: 'preserve' })
    assert(equalBytes(metadataRecords(d).get(1058), raw))
    assert(d.metadataWarnings.some((w) => w.includes('第二位作者')))
    assert.throws(() => edit(d, { op: 'metadata', fields: { authors }, legacy: 'strict' }), /ASCII/)
    edit(d, { op: 'metadata', fields: { authors } })
    const e = parseExif(metadataRecords(verifySaved(d, saveDocument(d))).get(1058))
    assert.equal(e.root.text(271), 'Synthetic Camera')
    assert.deepEqual(e.fields.authors, [authors[0]])
    assert.equal(e.index.little, little)
  }
})
test('all field shapes share their data model across new PSD, PSB and packed snapshots', async () => {
  const values = {}
  for (const [key, [label, , kind]] of Object.entries(infoFields)) {
    values[key] =
      {
        seq: ['Lin', '何'],
        bag: ['标签', 'A & B'],
        date: '2024-02-29T17:19:23Z',
        urgency: 4,
        rating: -1,
        boolean: false,
      }[kind] ?? (key === 'category' ? 'ART' : key === 'countryCode' ? 'CHN' : label + ' / $1')
  }
  for (const psb of [false, true]) {
    const d = createDocument(40, 31, '#507c63', { psb })
    const before = snapshot(d)
    edit(d, { op: 'metadata', fields: values, localized: data.localized, gps: point })
    assert(!fileInfo(before).fields.title)
    const summary = JSON.stringify(inspectDocument(d))
    assert(!summary.includes('26.144') && !summary.includes('文档标题'))
    const clone = unpackDocument(structuredClone((await packDocument(d)).payload))
    const b = saveDocument(d)
    assert(equalBytes(saveDocument(clone), b))
    const reopen = verifySaved(d, b),
      out = fileInfo(reopen, { gps: true, details: true })
    assert.deepEqual(out.fields, values)
    assert.equal(out.digest, 'match')
    assert.equal(out.sources.IPTC.created, '2024-02-29T17:19:23+00:00')
    assert.equal(out.localized.title.en, 'Sea')
    sameGps(out.gps)
    assert(!fileInfo(reopen).gps)
    assert.equal(reopen.psb, psb)
    assert.equal(saveDocument(reopen), reopen.original)
  }
})
test('RDF attribute syntax, inherited namespace aliases, nested text and UTF-16 survive targeted edits', () => {
  const foreign =
    '<custom:Data q="1" xmlns:q="urn:q"><![CDATA[ <hello> ]]></custom:Data><!-- a --><custom:Unknown>💡</custom:Unknown>'
  const body =
    foreign +
    '<d:title><r:Alt><r:li xml:lang="it">Canale</r:li><r:li xml:lang="x-default">Old</r:li></r:Alt></d:title><c:CreatorContactInfo><r:Description c:CiEmailWork="old" custom:keep="yes"/></c:CreatorContactInfo>'
  for (const encoding of ['utf-8', 'utf-16le', 'utf-16be']) {
    const source = xml(body, 'p:Label="a &gt; b" p:Rating=\'3\'') + '\0'
    const le = Buffer.from('\ufeff' + source, 'utf16le')
    const raw = encoding === 'utf-8' ? text(source) : encoding === 'utf-16le' ? le : le.swap16()
    const first = parseXmp(raw)
    assert.equal(first.fields.title, 'Old')
    assert.equal(first.fields.contactEmail, 'old')
    const changed = patchXmp(first, {
      fields: { title: '🦊', label: '<br>\r\n"\'', rating: 0, contactEmail: 'A&B', contactPhone: '1' },
      localized: { title: { fr: 'Paris' } },
    })
    const second = parseXmp(changed)
    assert(second.xml.includes(foreign))
    assert(second.xml.includes('custom:keep="yes"'))
    assert.equal(second.fields.label, '<br>\r\n"\'')
    assert.equal(second.fields.contactEmail, 'A&B')
    assert.equal(second.fields.contactPhone, '1')
    assert.equal(second.fields.rating, 0)
    assert.equal(second.localized.title.it, 'Canale')
    assert.equal(second.localized.title.fr, 'Paris')
    assert.equal(second.fields.title, '🦊')
    assert.equal(new TextDecoder(encoding).decode(changed).at(-1), '\0')
    const third = parseXmp(patchXmp(second, { localized: { title: { IT: null } } }))
    assert.equal(third.localized.title.it, undefined)
    assert.equal(third.localized.title.fr, 'Paris')
    assert.equal(parseXmp(patchXmp(third, { fields: { title: null } })).fields.title, undefined)
  }
  const compact = parseXmp(text('<q:RDF xmlns:q="' + ns.rdf + '"/>'))
  assert.equal(
    parseXmp(patchXmp(compact, { fields: { authors: ['Jess'], contactCity: '城市' } })).fields.contactCity,
    '城市',
  )
})
test('IIM repeats, extended lengths, unknown bytes, CR and byte limits are reversible', () => {
  const raw = Buffer.from(
    '1c0200000200041c020500034f6c641c02e780040000000480fffdfe1c02190001611c02190001620000',
    'hex',
  )
  const a = parseIptc(raw)
  assert.deepEqual(a.fields.keywords, ['a', 'b'])
  assert.equal(a.fields.title, 'Old')
  const warnings = []
  const update = patchIptc(a, { title: 'New', keywords: ['云', '雪'], description: 'A\nB' }, 'auto', warnings)
  assert.equal(warnings.length, 1)
  assert(Buffer.from(update).includes(a.rows[2].raw))
  const b = parseIptc(update)
  assert.equal(b.fields.title, 'New')
  assert.equal(b.fields.keywords, undefined)
  assert.equal(b.fields.description, 'A\nB')
  assert.throws(() => patchIptc(b, { title: 'L'.repeat(65) }, 'strict', []), /64/)
  const empty = patchIptc(undefined, { title: '海'.repeat(22) }, 'auto', [])
  assert.equal(empty, undefined)
  assert.throws(() => parseIptc(Buffer.from('1c02058004ffff', 'hex')), /长度/)
})
test('IIM digest, keyword merge and source conflicts are reported without exposing metadata to inspect', () => {
  const a = doc()
  edit(a, data)
  const b = saveDocument(a)
  const records = metadataRecords(a)
  const digest = createHash('md5').update(records.get(1028)).digest()
  assert(equalBytes(records.get(1061), digest))
  const legacy = patchIptc(parseIptc(records.get(1028)), { title: 'other' }, 'auto', [])
  const d = openDocument(replaceResources(b, scanPSD(b), new Map([[1028, legacy]])))
  const before = fileInfo(d, { details: true })
  assert.equal(before.sources.IPTC.title, 'other')
  assert.equal(before.fields.title, '山海')
  assert.equal(before.digest, 'mismatch')
  assert(before.conflicts.some((x) => x.field === 'title'))
  edit(d, {
    op: 'metadata',
    appendKeywords: ['雾', '雪'],
    removeKeywords: ['云'],
    fields: { title: 'Archive' },
  })
  const saved = verifySaved(d, saveDocument(d))
  const after = fileInfo(saved, { details: true })
  assert.deepEqual(after.fields.keywords, ['雪', '雾'])
  assert.equal(after.sources.IPTC.title, 'Archive')
  assert.equal(after.digest, 'match')
  const original = snapshot(d)
  edit(d, { op: 'metadata', legacy: 'preserve', fields: { title: 'changed' } })
  assert(equalBytes(metadataRecords(d).get(1028), metadataRecords(original).get(1028)))
  edit(d, { op: 'metadata', fields: { title: '🌧'.repeat(18) } })
  const final = fileInfo(d, { details: true })
  assert.equal(final.sources.IPTC.title, undefined)
  assert.equal(final.fields.title, '🌧'.repeat(18))
  assert(final.warnings.some((x) => x.includes('64')))
})
test('bad descriptions, out-of-range coordinates and ambiguous structured metadata fail atomically', () => {
  const d = doc()
  edit(d, data)
  const b = saveDocument(d)
  for (const m of [
    {},
    { fields: { text: 'typo' } },
    { fields: { title: '\0' } },
    { fields: { title: '\ud801' } },
    { fields: { rating: 7 } },
    { fields: { created: '2023-02-29' } },
    { fields: { country: 'c', title: '海'.repeat(90) }, legacy: 'strict' },
    { gps: { latitude: 91, longitude: 9 } },
    { localized: { title: { 'a b': 'hi' } } },
    { fields: { authors: 'Lin' } },
  ]) {
    assert.throws(() => edit(d, { op: 'metadata', ...m }))
    assert(equalBytes(saveDocument(d), b))
  }
  assert.throws(() =>
    validate('apply', { input: 'x.psd', ops: [{ op: 'metadata', fields: { unknown: 1 } }] }),
  )
  const damaged = fixture(
    new Map([
      [1060, text('<xmp>bad</xmp>')],
      [1028, Uint8Array.of(28)],
    ]),
  )
  assert.throws(() => edit(damaged, data))
  assert.equal(damaged.dirty, false)
  edit(damaged, { op: 'metadata', remove: ['all'] })
  assert(!metadataRecords(verifySaved(damaged, saveDocument(damaged))).size)
  assert.throws(() => templateEdit(text('<!DOCTYPE test SYSTEM "file:///never"><test/>')))
})
test('clearing GPS erases old bytes while preserving MakerNote, byte order and unrelated EXIF data', () => {
  for (const little of [true, false]) {
    const root = fields(little),
      sub = fields(little)
    root.ascii(315, 'Old Name')
    root.ascii(33432, 'Copyright')
    root.ascii(270, 'Original Description')
    root.ints(274, 6)
    sub.ascii(36867, '2020:05:09 14:41:27')
    sub.field(37500, 7, Uint8Array.of(77, 77, 17, 131, 43, 255, 31, 41))
    sub.ints(40962, 500, true)
    root.add(34665, sub)
    const first = parseExif(assembleTiff([root], little))
    const camera = (e) => e.index.directory(e.root.num(34665)).tags.get(37500)
    const updated = patchExif(first, {
      gps: point,
      values: { authors: ['新作者'], description: 'Changed' },
      orientation: 1,
      image: { width: 35, height: 40 },
    })
    const second = parseExif(updated)
    assert.equal(second.camera.PixelXDimension, 35)
    assert.equal(second.camera.Orientation, 1)
    assert.equal(second.fields.authors, undefined)
    assert.equal(second.fields.description, 'Changed')
    assert.equal(second.fields.rights, 'Copyright')
    assert.equal(camera(first).offset, camera(second).offset)
    assert(equalBytes(camera(first).data, camera(second).data))
    sameGps(second.gps)
    const gps = second.index.directory(second.root.num(34853)),
      lat = gps.tags.get(2)
    const removed = patchExif(second, { remove: new Set(['gps']) })
    assert(!removed.subarray(lat.offset, lat.offset + lat.data.length).some(Boolean))
    const third = parseExif(removed)
    assert(!third.gps && !third.hasGps)
    assert.equal(third.index.little, little)
    assert(equalBytes(camera(first).data, camera(third).data))
    const alias = new Uint8Array(updated)
    view(alias).setUint32(gps.offset + 2 + 12 * 2 + 8, camera(first).offset, little)
    assert.throws(() => patchExif(parseExif(alias), { remove: new Set(['gps']) }), /共用/)
  }
})

test('privacy removes GPS in nested IPTC locations, contact and history but retains unrelated RDF and image resources', () => {
  const nested = xml(
    '<m:History><r:Seq><r:li>history</r:li></r:Seq></m:History><custom:Site><r:Description g:GPSLatitude="10,30N" custom:other="bird"><g:GPSLongitude>80,9E</g:GPSLongitude></r:Description></custom:Site><c:CreatorContactInfo r:parseType="Resource"><c:CiTelWork>123</c:CiTelWork></c:CreatorContactInfo>',
  )
  const original = fixture(
    new Map([
      [1060, text(nested)],
      [1036, new Uint8Array(28)],
      [4998, text('unknown')],
    ]),
  )
  const before = fileInfo(original)
  assert.equal(before.history, 1)
  assert.equal(before.hasGps, true)
  assert.equal(before.fields.contactPhone, '123')
  edit(original, { op: 'metadata', remove: ['gps', 'contact', 'history', 'thumbnails'] })
  const copy = verifySaved(original, saveDocument(original))
  const info = fileInfo(copy, { raw: true })
  assert(!info.history && !info.hasGps && !info.thumbnail && !info.fields.contactPhone)
  assert(!/GPS|123|History/.test(info.xml))
  assert(info.xml.includes('custom:other="bird"'))
  assert(
    resources(copy.original, scanPSD(copy.original)).some(
      (r) => r.id === 4998 && equalBytes(r.payload, text('unknown')),
    ),
  )
})
test('document edits survive a color conversion, TIFF relocation and removal without resurrecting hidden records', () => {
  const a = doc()
  edit(a, data)
  edit(a, { op: 'convertMode', mode: 'Grayscale', depth: 16 })
  for (const byteOrder of ['little', 'big']) {
    const old = checkedTiff(a, { byteOrder }),
      b = old.reopened
    const idx = readTiffIndex(old.bytes)
    assert(idx.pages[0].num(34853))
    sameGps(fileInfo(b, { gps: true }).gps)
    const source = saveDocument(b)
    edit(b, { op: 'metadata', fields: { title: 'Tagged' } })
    const tagged = saveDocument(b)
    assert(equalBytes(source.subarray(scanPSD(source).layerMask), tagged.subarray(scanPSD(tagged).layerMask)))
    edit(b, { op: 'metadata', remove: ['all'] })
    const cleaned = checkedTiff(b, { byteOrder })
    const page = readTiffIndex(cleaned.bytes).pages[0]
    assert(!page.raw(700) && !page.raw(33723) && !page.raw(34853) && !page.raw(34665))
    assert(!metadataRecords(cleaned.reopened).size)
  }
})
test('XMP template is separate from full packet, location needs opt-in and rights export omits contacts', () => {
  const d = doc()
  edit(d, data)
  edit(d, { op: 'metadata', fields: { contactEmail: 'info@example.invalid' } })
  const all = exportInfo(d, 'packet'),
    template = exportInfo(d),
    rights = exportInfo(d, 'rights')
  assert(equalBytes(all, metadataRecords(d).get(1060)))
  assert(!templateEdit(all).gps && !parseXmp(template).hasGps)
  sameGps(templateEdit(all, { gps: true }).gps)
  const info = parseXmp(rights)
  assert(!info.fields.contactEmail && !info.fields.title && !info.hasGps)
  assert.equal(info.fields.rights, '© Artist')
  assert.deepEqual(parseXmp(template).fields, fileInfo(d).fields)
  const next = doc()
  edit(next, templateEdit(template))
  assert.equal(fileInfo(next).localized.title.en, 'Sea')
  assert(!fileInfo(next).hasGps)
})
test('PNG, WebP and JPEG exports use private defaults, carry metadata when requested and preserve ICC', async () => {
  const d = doc()
  edit(d, data)
  const canvas = createCanvas(42, 37),
    profile = profileOf('srgb')
  canvas.getContext('2d').fillRect(1, 1, 13, 11)
  for (const format of ['png', 'webp', 'jpeg']) {
    const bitmap = canvas.toBuffer('image/' + format, 95)
    const tagged = embedProfile(bitmap, profile, 42, 37)
    assert.equal(embedRasterInfo(d, tagged), tagged)
    assert.equal(readRasterInfo(tagged).size, 0)
    const rights = embedRasterInfo(d, tagged, 'rights')
    assert(!fileInfo({ metadataSource: readRasterInfo(rights) }).hasGps)
    const bytes = embedRasterInfo(d, tagged, 'all', 42, 37, profile)
    assert(equalBytes(imageProfile(bytes).bytes, profile.bytes))
    const decoded = await loadImage(Buffer.from(bytes))
    assert.equal(decoded.width, 42)
    const next = attachRasterInfo(doc(), bytes)
    const c = verifySaved(next, saveDocument(next)),
      info = fileInfo(c, { gps: true })
    sameGps(info.gps)
    assert.equal(info.fields.title, '山海')
    assert.equal(info.localized.title['ja-JP'], '海')
    assert.equal(info.fields.description, data.fields.description)
    if (format === 'jpeg') assert.equal(info.digest, 'match')
  }
})
test('shuffled extended JPEG segments preserve the RDF graph and reject mismatched, missing or damaged chunks', () => {
  const d = doc()
  const description = '晨光 & <Cloud> 💡'.repeat(4100)
  edit(d, { ...data, fields: { ...data.fields, description } })
  const jpeg = createCanvas(42, 37).toBuffer('image/jpeg', 85)
  const bytes = embedRasterInfo(d, jpeg, 'all')
  const positions = []
  let p = 2
  while (bytes[p] === 255 && bytes[p + 1] !== 218) {
    const len = view(bytes).getUint16(p + 2) + 2
    if (Buffer.from(bytes.subarray(p + 4, p + 39)).toString() === 'http://ns.adobe.com/xmp/extension/\0')
      positions.push([p, p + len])
    p += len
  }
  assert(positions.length >= 2)
  const header = bytes.subarray(0, positions[0][0]),
    tail = bytes.subarray(positions.at(-1)[1])
  const body = positions.map(([a, b]) => bytes.subarray(a, b))
  const shuffled = Buffer.concat([header, ...body.slice().reverse(), tail])
  const info = fileInfo({ metadataSource: readRasterInfo(shuffled) }, { gps: true })
  assert.equal(info.fields.description, description)
  assert.equal(info.fields.title, '山海')
  sameGps(info.gps)
  const damaged = new Uint8Array(bytes)
  damaged[positions[0][1] - 5] ^= 1
  assert.throws(() => readRasterInfo(damaged), /校验/)
  assert.throws(() => readRasterInfo(Buffer.concat([header, ...body.slice(1), tail])), /断点/)
  assert.throws(() => readRasterInfo(Buffer.concat([header, ...body, ...body, tail])), /重叠/)
})
test('file-info CLI runs safely in a project directory and does not interpret template data as actions', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ps-meta-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const workspace = new Workspace(root)
  const call = async (c, p) => (await execute(c, validate(c, p), workspace)).result
  writeFileSync(join(root, 'A.psd'), saveDocument(doc()))
  const before = await call('metadata', { input: 'A.psd', ops: [data], dryRun: true })
  assert(before.hasGps && !before.gps && before.dryRun)
  const result = await call('metadata', {
    input: 'A.psd',
    ops: [data],
    output: 'B.psd',
    expect: before.inputSha256,
  })
  assert.equal(result.sha256, before.sha256)
  await assert.rejects(() => call('metadata', { input: 'A.psd', expect: result.sha256 }))
  await call('metadata', { input: 'B.psd', output: 'packet.xmp', format: 'packet' })
  assert(parseXmp(readFileSync(join(root, 'packet.xmp'))).hasGps)
  const next = await call('metadata', { input: 'A.psd', template: 'packet.xmp', output: 'C.psd' })
  assert.equal(next.fields.title, '山海')
  assert(!next.hasGps)
  for (const ext of ['png', 'jpg', 'webp']) {
    await call('render', { input: 'B.psd', output: 'out.' + ext, metadata: 'all', maxSize: 23 })
    const info = await call('metadata', { input: 'out.' + ext, gps: true })
    sameGps(info.gps)
    assert.equal(info.fields.title, '山海')
  }
  await assert.rejects(() => call('metadata', { input: 'A.psd', output: 'A.psd', ops: [data] }))
  await assert.rejects(() => call('metadata', { input: 'A.psd', template: '../packet.xmp', dryRun: true }))
})

test('legacy contact and alternate location datasets are cleared without deleting unrelated information', () => {
  const raw = Buffer.from(
    '1c0200000200041c021a00035553411c021b00035553411c02760003426f621c026e0003546561',
    'hex',
  )
  const d = fixture(new Map([[1028, raw]]))
  edit(d, { op: 'metadata', remove: ['contact', 'location'] })
  const cleaned = metadataRecords(d).get(1028)
  assert.equal(Buffer.from(cleaned).toString('hex'), '1c0200000200041c026e0003546561')
  assert.equal(fileInfo(d).digest, 'match')
  edit(d, data)
  edit(d, {
    op: 'metadata',
    remove: ['all'],
    fields: { marked: true, rightsUrl: data.fields.rightsUrl, authors: ['Lin'] },
  })
  const good = verifySaved(d, saveDocument(d))
  assert.equal(metadataRecords(good).get(1034)[0], 1)
  assert.equal(fileInfo(good).fields.authors[0], 'Lin')
  assert(!fileInfo(good).hasGps)
  assert.throws(
    () => edit(good, { op: 'metadata', fields: { created: '2026-02-03T04:55:06.8Z' }, legacy: 'strict' }),
    /精度/,
  )
})
