import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { runCorpus } from './corpus.js'
import { openDocument, saveDocument, applyOperation, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { descriptorRows } from '../core/layer-metadata.js'
import { styleInfo } from '../core/style-edit.js'
import { mergeStyles, styleTags } from '../core/style-record.js'

const directory = process.env.PHOTOSUPER_VERIFY_DIR
const tags = {
  dropShadow: ['DrSh', 'dropShadowMulti'],
  innerShadow: ['IrSh', 'innerShadowMulti'],
  outerGlow: ['OrGl'],
  innerGlow: ['IrGl'],
  stroke: ['FrFX', 'frameFXMulti'],
  solidFill: ['SoFi', 'solidFillMulti'],
  gradientOverlay: ['GrFl', 'gradientFillMulti'],
  patternOverlay: ['patternFill'],
  satin: ['ChFX'],
  bevel: ['ebbl'],
}
function probe(l) {
  const { body, key } = l.styleOrigin
  const a = readDescriptor(body, 4)
  assert(
    Buffer.from(mergeStyles(l.effects, l.styleOrigin, key !== 'lfx2')).equals(body.subarray(a.header, a.end)),
    'unchanged descriptor',
  )
  const first = styleInfo(l).at(-1)
  const props = { record: l.source }
  if (!first)
    return {
      ...props,
      field: 'masterFXSwitch',
      value: !!l.effects.disabled,
      op: { op: 'layerStyle', action: 'visibility', visible: !!l.effects.disabled, id: l.id },
    }
  const { kind, index } = first
  const field = tags[kind].find((k) => a.at(k))
  assert(field, kind)
  const value = kind === 'bevel' ? 1.31587 : 0.36713
  const op = { op: 'effect', kind, index, id: l.id, [kind === 'bevel' ? 'strength' : 'opacity']: value }
  return { ...props, field, index, prop: kind === 'bevel' ? 'srgR' : 'Opct', value, op }
}
function retained(left, right, edit) {
  const a = readDescriptor(left.body, 4),
    b = readDescriptor(right.body, 4)
  const equal = (x, y) => assert(Buffer.from(x.bytes).equals(y.bytes), x.key)
  let fields = 0
  for (const row of a.items)
    if (row.key !== edit.field) {
      equal(row, b.at(row.key))
      fields++
    }
  if (!edit.prop) return fields
  const rows = (d) => {
    const f = d.at(edit.field)
    return f.child ? [f.child] : descriptorRows(f).map((v) => v.d)
  }
  const before = rows(a),
    after = rows(b)
  assert.equal(before.length, after.length)
  for (const [i, entry] of before.entries()) {
    for (const item of entry.items)
      if (i !== edit.index || item.key !== edit.prop) {
        equal(item, after[i].at(item.key))
        fields++
      }
  }
  return fields
}
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file) }
  try {
    const bytes = readFileSync(file)
    const scan = scanPSD(bytes)
    if (!scan.records.some((l) => l.blocks.some((v) => styleTags.includes(v.key))))
      return { ...row, skip: true }
    const d = openDocument(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    const layers = flatten(d.layers).filter((l) => l.styleOrigin?.body)
    const edits = layers.map(probe)
    for (const e of edits) applyOperation(d, e.op)
    const out = saveDocument(d),
      saved = verifySaved(d, out)
    const rows = flatten(saved.layers).filter((l) => l.styleOrigin?.body)
    assert.equal(rows.length, layers.length)
    row.fields = rows.reduce((n, l, i) => n + retained(layers[i].styleOrigin, l.styleOrigin, edits[i]), 0)
    row.edits = edits.map(({ op, ...meta }) => meta)
    row.name = createHash('sha256').update(row.file).digest('hex') + (d.psb ? '.psb' : '.psd')
    if (directory) writeFileSync(join(directory, row.name), out)
    row.ok = true
  } catch (e) {
    row.error = e.message.slice(0, 220)
  }
  return row
})
