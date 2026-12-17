// Compare the preview's line origins with Photoshop's embedded /L records.
// This is separate from the psd-tools raster and record checks.
import '../cli/engine.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { openDocument } from '../core/document.js'
import { positionedText } from '../core/type-layout.js'

const root = process.argv[2]
const read = (name) => openDocument(readFileSync(join(root, name + '.psd')))
function hostLines(doc, t) {
  const rows = []
  function collect(item) {
    if (item[99] === '/L') rows.push(item)
    else if (Array.isArray(item[6])) item[6].forEach(collect)
  }
  collect(doc.textDocument.objects[t.index][1][2][0])
  assert.ok(rows.length)
  return rows.map((r, i) => ({
    text: t.text.slice(r[6][0][20] ?? 0, rows[i + 1]?.[6][0][20]).trimEnd(),
    x: r[6][0][0]?.[0]?.[0] ?? 0,
    y: r[10],
  }))
}
function localLines(t) {
  const rows = []
  for (const { matrix, glyphs } of positionedText(t)) {
    const x = matrix[4] - t.transform[4],
      y = matrix[5] - t.transform[5]
    if (!rows.length || Math.abs(y - rows.at(-1).y) > 0.001) rows.push({ x, y, text: '' })
    rows.at(-1).text += glyphs.map((g) => g.text).join('')
  }
  return rows.map((r) => ({ ...r, text: r.text.trimEnd() }))
}
function compare(name) {
  const src = read(name),
    host = read('native/' + name + '-long')
  const out = { frames: 0, lines: 0, changedBreaks: [], maxX: 0, maxY: 0 }
  for (const layer of src.layers.filter((l) => l.text)) {
    const a = localLines(layer.text)
    const b = hostLines(host, host.layers.find((l) => l.name === layer.name).text)
    out.frames++
    out.lines += b.length
    if (a.map((l) => l.text).join('\n') !== b.map((l) => l.text).join('\n'))
      out.changedBreaks.push({ layer: layer.name, local: a, host: b })
    if (a.length === b.length)
      for (const [i, l] of a.entries()) {
        out.maxX = Math.max(out.maxX, Math.abs(l.x - b[i].x))
        out.maxY = Math.max(out.maxY, Math.abs(l.y - b[i].y))
      }
  }
  return out
}
const results = { single: compare('single'), every: compare('every') }
writeFileSync(join(root, 'lines.json'), JSON.stringify(results, null, 2))
for (const [name, r] of Object.entries(results)) {
  console.log(
    name,
    r.frames,
    r.lines,
    'max origin deviation',
    r.maxX,
    r.maxY,
    'changed breaks',
    r.changedBreaks.map((item) => item.layer),
  )
  assert.equal(r.frames, 64)
  assert(r.changedBreaks.length <= (name === 'single' ? 0 : 1))
  assert(r.maxX < (name === 'single' ? 0.05 : 2.5) && r.maxY < 0.01)
}
