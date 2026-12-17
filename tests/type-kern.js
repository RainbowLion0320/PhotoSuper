import '../cli/engine.js'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createDocument, openDocument, applyOperation as edit, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { aliases } from '../core/text-style.js'
import { legacyStory } from './legacy-story.js'
const root = process.argv[2]
const second = existsSync(join(root, 'reference'))
const dir = join(root, second ? 'changed' : 'initial')
if (!second) mkdirSync(root)
mkdirSync(dir)
const kernSamples = [
  ['ArialMT', 'HAMBURG', { kerning: 100 }],
  [
    'ArialMT',
    'HAMBURG',
    {
      spans: [
        { start: 2, end: 3, kerning: 130 },
        { start: 5, end: 6, kerning: -80 },
      ],
    },
  ],
  ['ArialMT', 'AVATAR', { kerning: 0 }],
  [
    'TimesNewRomanPSMT',
    'AVATAR',
    {
      spans: [
        { start: 1, end: 2, kerning: 75 },
        { start: 3, end: 5, kerning: -95 },
      ],
    },
  ],
  ['MicrosoftYaHei', '春日即将来临', { kerning: 155 }],
  [
    'Georgia',
    'Spring air 2026',
    {
      spans: [
        { start: 7, end: 8, kerning: 75 },
        { start: 12, end: 14, kerning: -30 },
      ],
    },
  ],
  ['ArialMT', 'type\nProof', { kerning: 65 }],
  [
    'CourierNewPSMT',
    'item costs $18',
    {
      spans: [
        { start: 1, end: 2, kerning: 0 },
        { start: 3, end: 4, kerning: 180 },
      ],
    },
  ],
  ['ArialMT', 'ABC123', { spans: [{ start: 1, end: 4, kerning: 80, size: 56, color: '#ff5533' }] }],
  [
    'ArialMT',
    'A.B.C',
    {
      spans: [
        { start: 1, end: 2, kerning: -85 },
        { start: 3, end: 5, kerning: 180 },
      ],
      hScale: 1.15,
    },
  ],
  ['ArialMT', 'AVATAR', { kernMode: 'optical' }],
  ['TimesNewRomanPSMT', 'Welcome', { kernMode: 'optical' }],
  [
    'ArialMT',
    'APRIL 2026',
    {
      spans: [
        { start: 1, end: 2, kerning: -75 },
        { start: 6, end: 7, kerning: 40 },
      ],
    },
  ],
  [
    'Georgia',
    'Room 18.90',
    {
      spans: [
        { start: 1, end: 2, kerning: 30 },
        { start: 2, end: 3, kerning: -90 },
        { start: 6, end: 9, kerning: 135 },
      ],
    },
  ],
  [
    'Arial-BoldMT',
    'POWER',
    {
      spans: [
        { start: 1, end: 2, kerning: 180 },
        { start: 2, end: 4, kerning: 20 },
      ],
    },
  ],
  [
    'MicrosoftYaHei',
    '房价 28.80 元',
    {
      spans: [
        { start: 1, end: 2, kerning: 110 },
        { start: 4, end: 6, kerning: -65 },
      ],
    },
  ],
]
function expected(text, opts) {
  const pairs = []
  for (let i = 1; i < text.length; i++) {
    const style = opts.spans?.find((run) => run.start <= i && run.end > i)
    const value = style?.kerning ?? opts.kerning
    if (value != null && text[i - 1] !== '\n' && text[i] !== '\n') pairs.push([i - 1, value])
  }
  return pairs
}
function clean({ kerning, spans, ...rest }) {
  return { ...rest, spans: spans?.map(({ kerning, ...other }) => other) }
}
function keep(d, path) {
  const bytes = saveDocument(d)
  verifySaved(d, bytes)
  writeFileSync(path, bytes, { flag: 'wx' })
}
const metadata = []
for (const depth of [8, 16]) {
  const file = 'pairs-' + depth + '.psd'
  const source = () => createDocument(740, 240, '#231745', { depth })
  const d = second ? openDocument(readFileSync(join(root, 'reference', file))) : source()
  const control = second ? null : source()
  if (!second && process.argv.includes('--legacy')) {
    // Use the same composer on both sides of the Photoshop control.
    // A named stream is upgraded using a different paragraph engine.
    d.textDocument = legacyStory()
    control.textDocument = legacyStory()
  }
  for (let [i, [font, text, opts]] of kernSamples.entries()) {
    const name = 'K' + (100 + i)
    const antiAlias = aliases[i % aliases.length]
    let pairs = expected(text, opts)
    const pending = {
      op: 'text',
      x: 26,
      y: 100,
      size: 48,
      name,
      font,
      text,
      color: '#44dfb3',
      antiAlias,
      ...opts,
    }
    if (!second) {
      edit(d, pending)
      edit(control, clean(pending))
    } else {
      const layer = d.layers.find((l) => l.name === name)
      const update = { op: 'editText', id: layer.id }
      if (i % 3 === 0) {
        text = 'X ' + text
        pairs = pairs.map(([k, v]) => [k + 2, v])
      } else if (i % 3 === 1) {
        text = text.slice(1)
        pairs = pairs.filter(([k]) => k >= 1).map(([k, v]) => [k - 1, v])
      } else text = text.replace(/[0-9]/g, '2').replace(/^./, 'R')
      if (i === 7) {
        update.kernMode = 'metrics'
        pairs = []
      }
      if (i === 9) update.color = '#3399ee'
      edit(d, { ...update, text })
    }
    if (depth === 8) metadata.push({ name, text, pairs, antiAlias, optical: opts.kernMode === 'optical' })
  }
  keep(d, join(dir, file))
  if (control) keep(control, join(dir, 'seed-' + depth + '.psd'))
}
writeFileSync(join(dir, 'values.json'), JSON.stringify(metadata, null, 2))
const data = metadata.map((item) => item.pairs.map((pair) => pair.join('=')).join(',') || '-').join('\n')
writeFileSync(join(dir, 'pairs.txt'), data)
console.log(
  dir,
  metadata.length * 2,
  metadata.reduce((n, x) => n + x.pairs.length * 2, 0),
  'pairs',
)
