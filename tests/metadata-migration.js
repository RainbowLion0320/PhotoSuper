// Run once to make input and again after each Photoshop round. Use only
// generated documents so this test never needs real names or locations.
import '../cli/engine.js'
import { mkdirSync as mkdir, readFileSync as read, writeFileSync as write, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import assert from 'node:assert/strict'
import {
  openDocument as open,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  flatten,
} from '../core/document.js'
import { fileInfo } from '../core/file-info.js'
import { verifySaved } from '../core/audit.js'
import { infoFields, namespaces } from '../core/info-fields.js'
const root = resolve(process.argv[2] || 'output/native-info')
const phase = existsSync(join(root, 'second')) ? 2 : existsSync(join(root, 'returned')) ? 1 : 0
const pdfolder = phase ? 'edited' : 'input'
const parent = phase === 2 ? 'second' : 'returned'
if (phase !== 2) mkdir(join(root, pdfolder), { recursive: true })

const gps = { latitude: 34.1256861, longitude: -114.5123456, altitude: 18.652 }
const fields = {},
  labels = []
for (const [k, [label, , kind]] of Object.entries(infoFields)) {
  fields[k] =
    {
      title: 'Harbor — 旧稿迁移',
      authors: ['Lin Example', 'Sun Example', '王海'],
      description: 'A&B <2026>\n第二行',
      rating: 4,
      category: 'ART',
      categories: ['PHO', 'Travel'],
      countryCode: 'CHN',
      contactPhone: '+1-555-0100',
      contactEmail: 'office@example.invalid',
      keywords: ['Studio', '中文 海', 'A & B'],
      sceneCodes: ['010600', '012300'],
      subjectCodes: ['01000000', '04000000'],
      languages: ['en', 'zh-CN'],
      creatorTool: 'Internal Drawing 2020',
      certificate: 'https://example.invalid/c',
      contactUrl: 'https://example.invalid/contact',
      rightsUrl: 'https://example.invalid/rights',
      label: 'Red',
    }[k] ??
    {
      seq: ['Lin', '何'],
      bag: ['标签', 'A & B'],
      date: '2024-02-29T17:19:23+08:00',
      urgency: 4,
      rating: 5,
      boolean: true,
    }[kind] ??
    label + ' / X'
  if (kind === 'alt') labels.push(k)
}

assert.equal(Object.keys(fields).length, 50)
const head1 = 'Headline from Photoshop',
  head2 = 'Final from Photoshop'
const credits = ['方舟', 'Marina Test', 'A&B', '杨皓']
const tests = []
const translations = (i) =>
  Object.fromEntries(
    labels.map((k, j) => [
      k,
      i === 0
        ? { 'zh-CN': '港湾 · ' + j }
        : i === 1
          ? { fr: 'Façade ' + j, 'zh-CN': '海岸 ' + j, de: 'Küste ' + j }
          : { ja: '岩場 ' + j },
    ]),
  )
const compare = (d, expected, localized, position, big) => {
  const a = fileInfo(d, { gps: true, details: true })
  assert.equal(d.psb, big)
  for (const [k, v] of Object.entries(expected))
    if (k !== 'modifiedAt' && k !== 'metadataDate') assert.deepEqual(a.fields[k], v, k)
  for (const k of labels)
    assert.deepEqual({ ...a.localized[k] }, { 'x-default': expected[k], ...localized[k] }, k)
  assert.deepEqual(a.sources.EXIF.authors, [expected.authors[0]])
  assert.equal(a.hasGps, position)
  if (position) for (const [k, v] of Object.entries(gps)) assert(Math.abs(v - a.gps[k]) < 1e-6, k)
  assert.equal(a.digest, 'match')
}
for (const big of [false, true])
  for (let i = 0; i < 3; i++) {
    const file = 'info-' + i + (big ? '.psb' : '.psd')
    const original = {
      ...fields,
      authors: [
        fields.authors,
        ['王海', '梁晨'],
        ['Lin', 'Mai', '王海', 'Alpha', 'Beta', 'Gamma', 'Delta', 'Sigma', 'Zeta'],
      ][i],
    }
    const localized = translations(i)
    const changed = {
      ...original,
      authors: credits,
      title: 'New title · 修订',
      description: 'New description',
      headline: head1,
    }
    const langs = { ...localized, rights: { ...localized.rights, fr: 'Droits réservés' } }
    const input =
      phase === 0 ? create(137, 83, '#185169', { psb: big }) : open(read(join(root, parent, file)))
    if (!phase) {
      if (i === 2) edit(input, { op: 'metadata', gps })
      edit(input, { op: 'metadata', fields: original, localized, ...(!i && { gps }) })
      if (i === 1) edit(input, { op: 'metadata', gps })
    } else {
      compare(
        input,
        phase === 2 ? { ...changed, headline: head2 } : { ...original, headline: head1 },
        phase === 2 ? langs : localized,
        phase === 1,
        big,
      )
      const target = flatten(input.layers).find(
        (l) => l.name === (phase === 1 ? 'Adobe info layer' : 'Edited information'),
      )
      assert(target, file + ' layer')
      if (phase === 2) continue
      edit(input, { op: 'set', id: target.id, name: 'Edited information' })
      edit(input, {
        op: 'metadata',
        fields: { authors: credits, title: changed.title, description: changed.description },
        localized: { rights: { fr: langs.rights.fr } },
        remove: ['gps'],
      })
    }
    const raw = save(input)
    const expected = phase ? changed : original,
      expectedLangs = phase ? langs : localized
    compare(verifySaved(input, raw), expected, expectedLangs, !phase, big)
    write(join(root, pdfolder, file), raw)
    tests.push({
      file,
      fields: expected,
      localized: expectedLangs,
      gps: phase ? null : gps,
      headline: phase ? head2 : head1,
    })
  }
if (phase !== 2)
  write(join(root, pdfolder + '.json'), JSON.stringify({ schema: infoFields, namespaces, tests }, null, 2))
console.log('Checked six PSD and PSB files, metadata round', phase)
