import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { runCorpus } from './corpus.js'
import { openDocument, saveDocument, applyOperation, flatten } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { scanPSD } from '../core/preserve.js'
import { adjustmentTags } from '../core/adjustment-record.js'
import { readCurveRecords, levelRecords, sameBytes } from '../core/curve-record.js'
import { chartFor, chartIndex } from '../core/curve-edit.js'
const directory = process.env.PHOTOSUPER_VERIFY_DIR
const shot = {
  brit: ['brightness', 37],
  expA: ['exposure', 0.375],
  hue2: ['master.lightness', 32],
  vibA: ['vibrance', 19],
  blnc: ['midtones.cyanRed', 23],
  blwh: ['reds', 42],
  phfl: ['density', 0.63],
  grdm: ['reverse', true],
  clrL: ['dither', true],
  post: ['levels', 13],
  thrs: ['level', 119],
  selc: ['reds.k', 16],
}
function probe(d, l, pencil = false) {
  const key = adjustmentTags.find((k) => l.adjustmentOrigin.bodies[k])
  const a = l.adjustment
  const op = { op: 'editAdjustment', kind: a.type, id: l.id }
  const rec = { record: l.source, key }
  const channel = Object.keys(chartFor(d.mode)).at(-1)
  const index = chartIndex(d.mode, channel, a)
  if (key === 'nvrt') {
    rec.value = l.opacity < 0.7 ? 209 : 128
    applyOperation(d, { op: 'set', id: l.id, opacity: rec.value / 255 })
    return rec
  }
  if (key === 'curv') {
    rec.index = index
    rec.value = 159
    rec.pencil = pencil
    if (pencil) {
      op.curveMode = 'pencil'
      op.maps = { [channel]: Array.from({ length: 256 }, (_, x) => (x === 113 ? 159 : x)) }
    } else
      op.curves = {
        [channel]: [
          [0, 3],
          [113, 159],
          [255, 252],
        ],
      }
  } else if (key === 'levl') {
    rec.index = index
    rec.value = 1.81
    op.settings = { [channel + '.midtoneInput']: rec.value }
  } else {
    const [name, v] =
      key === 'mixr'
        ? [(a.monochrome ? 'gray' : d.mode === 'CMYK' ? 'cyan' : 'red') + '.constant', 13]
        : shot[key]
    rec.value = typeof v === 'boolean' ? !a[name] : v
    op.settings = { [name]: rec.value }
  }
  applyOperation(d, op)
  return rec
}
function retain(a, b, e) {
  const key = e.key
  let fields = 0
  const equal = (x, y) => {
    assert(sameBytes(x, y), key + ' adjacent data')
    fields++
  }
  if (key !== 'brit') equal(a.CgEd, b.CgEd)
  if (key === 'curv' && !e.pencil) {
    const src = readCurveRecords(a.curv),
      dst = readCurveRecords(b.curv)
    for (const k of ['rows', 'extra'])
      for (const [id, raw] of src[k] ?? []) if (id !== e.index) equal(raw, dst[k]?.get(id))
  } else if (key === 'levl') {
    const src = levelRecords(a.levl),
      dst = levelRecords(b.levl)
    for (const [i, raw] of src.rows.entries()) if (i !== e.index) equal(raw, dst.rows[i])
  } else if (key === 'hue2') equal(a[key].subarray(16), b[key].subarray(16))
  else if (key === 'grdm') equal(a[key].subarray(3), b[key].subarray(3))
  else if (key === 'nvrt') equal(a[key], b[key])
  return fields
}
await runCorpus((file) => {
  const row = { file: relative(process.cwd(), file) }
  try {
    const bytes = readFileSync(file)
    if (!scanPSD(bytes).records.some((l) => l.keys.some((k) => adjustmentTags.includes(k))))
      return { ...row, skip: true }
    const d = openDocument(bytes)
    const list = (o) => flatten(o.layers).filter((l) => l.adjustmentOrigin)
    const layers = list(d)
    const write = (prefix, edits) => {
      const out = saveDocument(d),
        saved = verifySaved(d, out)
      const after = list(saved)
      assert.equal(layers.length, after.length)
      const fields = edits.reduce(
        (n, e, i) => n + retain(layers[i].adjustmentOrigin.bodies, after[i].adjustmentOrigin.bodies, e),
        0,
      )
      const name = prefix + createHash('sha256').update(row.file).digest('hex') + (d.psb ? '.psb' : '.psd')
      if (directory) writeFileSync(join(directory, name), out)
      return { name, edits, fields }
    }
    const edits = layers.map((l) => probe(d, l))
    row.outputs = [write('a', edits)]
    if (edits.some((e) => e.key === 'curv'))
      row.outputs.push(
        write(
          'b',
          edits.map((e, i) => (e.key === 'curv' ? probe(d, layers[i], true) : e)),
        ),
      )
    row.ok = true
  } catch (e) {
    row.error = e.message.slice(0, 200)
  }
  return row
})
