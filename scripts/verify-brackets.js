// The memorial sequence is distributed separately by opencv_extra.
// Pass testdata/cv/hdr/exposures with memorial00.png through memorial15.png.
import '../cli/engine.js'
import { readFileSync } from 'node:fs'
import { loadImage } from '@napi-rs/canvas'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { imageDocument, surface } from '../core/document.js'
import { nativeData } from '../core/precision.js'
import { combineDocuments } from '../core/combine.js'

const dir = process.argv[2]
assert.ok(dir, 'Pass the exposures directory')
const rows = []
const list = readFileSync(join(dir, 'list.txt'), 'utf8').trim().split(/\r?\n/)
assert.equal(list.length, 16)
for (const [i, line] of list.entries()) {
  const name = 'memorial' + String(i).padStart(2, '0') + '.png'
  const fields = line.trim().split(/\s+/)
  assert.equal(name, fields[0])
  const ev = Math.log2(1 / Number(fields[1]))
  assert.equal(ev, 5 - i)
  const img = await loadImage(join(dir, name))
  const canvas = surface(img.width, img.height)
  canvas.getContext('2d').drawImage(img, 0, 0)
  rows.push({ name, doc: imageDocument(canvas, name), ev })
}
const test = (rows, options = {}) => {
  const result = combineDocuments(rows, { method: 'hdr', keepSources: false, ...options })
  const hdr = result.session.hdr,
    a = result.session.alignment
  const { span, range, above, peak, response, changed } = hdr
  console.log({ span, range, above, peak, response, changed, p90: a?.p90 })
  assert.equal(response, 'estimated')
  assert.ok(above > 4000 && peak > 10 && range > 14)
  return { a, hdr, data: nativeData(result.doc.layers[0].canvas).data }
}
const exact = test(rows)
const auto = test(rows.map(({ doc }) => ({ doc })))
assert.ok(Math.abs(auto.hdr.span - exact.hdr.span) < 1)
const aligned = test(rows, { align: true, alignment: { projection: 'reposition' } })
assert.ok(aligned.a.p90 < 1)
const deghost = test(rows, { hdr: { deghost: true } })
assert.ok(deghost.hdr.changed < exact.hdr.covered * 0.06)
for (const v of [auto, aligned, deghost]) {
  const d = new Float32Array(exact.hdr.covered)
  const quant = (p) => d[Math.floor(p * (d.length - 1))]
  const errors = []
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < d.length; i++)
      d[i] = Math.log2(Math.max(1e-9, v.data[4 * i + c]) / Math.max(1e-9, exact.data[4 * i + c]))
    d.sort()
    const median = quant(0.5)
    for (let i = 0; i < d.length; i++) d[i] = Math.abs(d[i] - median)
    d.sort()
    errors.push([quant(0.5), quant(0.95), quant(0.99)])
    assert.ok(quant(0.95) < 0.2)
  }
  console.log('Residual stops at p50, p95 and p99 after per-channel median normalization', errors)
}
