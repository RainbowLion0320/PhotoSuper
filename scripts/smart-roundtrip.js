// Move every placed object preserving all channel streams. Then duplicate a
// shared and a separate instance, and finally replace only the latter while
// giving it native, reorderable smart filters and a perspective transform.
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { ok, strictEqual } from 'node:assert'
import {
  flatten,
  openDocument,
  applyOperation as edit,
  saveDocument,
  createDocument,
  renderDocument,
  locate,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { linkedRecords, assetById } from '../core/linked-data.js'
import { scanPSD } from '../core/preserve.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { runCorpus } from './corpus.js'
const outDir = process.env.PHOTOSUPER_VERIFY_DIR
const objects = (d) => flatten(d.layers).filter((l) => l.placedLayer && !l.locked)
const sha = (b) => createHash('sha256').update(b).digest('hex')
const raw = (b, r) => Buffer.from(b.subarray(r.start, r.end))
function verifyUnaffected(a, b, x, y) {
  for (const tag of x.blocks) {
    const dest = y.blocks.find((r) => r.key === tag.key)
    ok(dest, 'missing ' + tag.key)
    if (['SoLd', 'SoLE'].includes(tag.key)) {
      const before = readDescriptor(a.subarray(tag.data, tag.end), 8),
        after = readDescriptor(b.subarray(dest.data, dest.end), 8)
      for (const item of before.items) {
        if (['Trnf', 'nonAffineTransform'].includes(item.key)) continue
        ok(Buffer.from(item.bytes).equals(after.at(item.key).bytes), 'altered descriptor ' + item.key)
      }
    } else if (!['PlLd', 'plLd', 'vmsk', 'vsms', 'vogk'].includes(tag.key))
      ok(raw(a, tag).equals(raw(b, dest)), 'altered tag ' + tag.key)
  }
  for (const ch of x.channels) {
    const dest = y.channels.find((t) => t.id === ch.id)
    ok(dest && raw(a, ch).equals(raw(b, dest)), 'changed channel ' + ch.id)
  }
}
function verifyLinks(before, data) {
  const after = linkedRecords(data)
  for (const [id, rec] of before.byId) {
    const kept = after.byId.get(id)
    ok(kept && Buffer.from(rec.raw).equals(kept.raw), 'altered linked record')
  }
}
function makeContent() {
  const contents = createDocument(48, 36, '#202033', { psb: true })
  edit(contents, { op: 'shape', kind: 'ellipse', x: 7, y: 5, width: 34, height: 26, color: '#ff9a44' })
  edit(contents, { op: 'text', text: 'Pro', x: 11, y: 22, size: 13, color: '#ffffff', font: 'ArialMT' })
  return { data: saveDocument(contents), canvas: renderDocument(contents), filename: '替换内容.psb' }
}
function measure(file) {
  const result = { file: relative(process.cwd(), file) }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('File exceeds decoder limit')
    const b = readFileSync(file),
      d = openDocument(b),
      scan = scanPSD(b),
      items = objects(d)
    result.count = items.length
    if (!items.length) return result
    const links = linkedRecords(b, scan),
      key = sha(file).slice(0, 24)
    function keep(op, bytes) {
      result[op] = true
      if (outDir) {
        const leaf = key + '-' + op + (d.psb ? '.psb' : '.psd')
        writeFileSync(join(outDir, leaf), bytes, { flag: 'wx' })
        result[op + 'File'] = leaf
      }
    }
    result.changes = []
    for (const l of items) {
      const p = l.placedLayer,
        asset = assetById(d, p.id)
      edit(d, { op: 'move', id: l.id, x: l.left + 1, y: l.top - 1 })
      const placed = locate(d, l.id).l.placedLayer
      result.changes.push({
        source: l.source,
        layer: scan.records[l.source].id,
        id: p.id,
        placed: p.placed,
        external: p.external,
        transform: placed.transform,
        quad: placed.nonAffineTransform,
        digest: asset?.data && sha(asset.data),
        filters: p.filter?.list.length,
      })
    }
    const moved = saveDocument(d),
      re = verifySaved(d, moved),
      after = scanPSD(moved)
    verifyLinks(links, moved)
    for (const l of items) verifyUnaffected(b, moved, scan.records[l.source], after.records[l.source])
    keep('move', moved)
    const first = items[0].id
    const shared = edit(re, { op: 'duplicate', id: first, name: '共享对象' })
    const separate = edit(re, { op: 'duplicate', id: shared, independent: true, name: '独立对象' })
    result.shared = shared
    result.separate = separate
    const copied = saveDocument(re),
      next = verifySaved(re, copied)
    verifyLinks(links, copied)
    strictEqual(objects(next).length, items.length + 2)
    strictEqual(next.assets.length, d.assets.length + 1)
    keep('copy', copied)
    const content = makeContent()
    const id = separate
    const old = locate(next, id).l.placedLayer
    result.originalId = old.id
    // Use the known replacement pixels when removing unsupported old effects
    // rather than resolving external links or reading third-party files.
    if (old.filter) edit(next, { op: 'smartFilter', id, action: 'clear', canvas: content.canvas })
    edit(next, { op: 'replaceSmart', id, scope: 'instance', ...content })
    edit(next, { op: 'smartTransform', id, quad: [2, 2, 48, 5, 44, 37, 3, 32] })
    edit(next, { op: 'smartFilter', id, kind: 'gaussian blur', params: { radius: 2.7 } })
    edit(next, {
      op: 'smartFilter',
      id,
      kind: 'unsharp mask',
      params: { radius: 1.5, amount: 145 },
      opacity: 0.65,
      blendMode: 'luminosity',
    })
    edit(next, { op: 'smartFilter', id, action: 'move', index: 0, to: 1 })
    const replaced = saveDocument(next),
      final = verifySaved(next, replaced)
    verifyLinks(links, replaced)
    strictEqual(locate(final, id).l.placedLayer.id, old.id)
    result.digest = sha(content.data)
    keep('replace', replaced)
  } catch (error) {
    result.error = error.message.slice(0, 400)
  }
  return result
}
runCorpus(measure)
