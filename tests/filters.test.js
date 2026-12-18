import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  openDocument,
  createDocument,
  renderDocument,
  saveDocument,
  locate,
  snapshot,
} from '../core/document.js'
import { mapData } from '../core/distort.js'
import { filterCanvas } from '../core/smart-contents.js'
import { verifySaved } from '../core/audit.js'
import { filterTypes, filterCatalog, filterValues } from '../core/filter-catalog.js'
import { maskSamples, readFilterResources, filterSource, saveFilterResources } from '../core/filter-resources.js'
import { maskedFilterPreview } from '../core/filter-preview.js'
import { attachData, straightData, nativeData } from '../core/precision.js'
import { surface } from '../core/surface.js'
import { maxSample } from '../core/channel-bytes.js'
import { scanPSD } from '../core/preserve.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
const reopened = (d) => verifySaved(d, saveDocument(d))
const layer = (d, id) => locate(d, id).l
const fx = (d, id) => layer(d, id).placedLayer.filter
const px = (canvas, x, y) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data]
test('separately stored filter masks match a real merge, preserve effect data and do not apply twice', () => {
  const { d, id } = setup(8, 17, 13)
  edit(d, { op:'smartFilter', id, kind:'invert' })
  const unmasked = saveDocument(d)
  const doc = openDocument(unmasked)
  const pixels = canvas => Buffer.from(canvas.getContext('2d').getImageData(0,0,17,13).data)
  const redraw = d => pixels(renderDocument({...d,recompose:true}))
  const original = pixels(layer(doc,id).canvas)
  const mask = new Uint8ClampedArray(17*13)
  for (let i=0;i<mask.length;i++) mask[i]=Math.round(255*(i%17)/16)
  edit(doc,{op:'filterMask',id,action:'selection',selection:{x:0,y:0,width:17,height:13,mask}})
  const flattenedMask = saveDocument(doc)
  const alreadyApplied = openDocument(flattenedMask)
  assert.ok(!layer(alreadyApplied,id).filterRecord.separateMask)
  assert.deepEqual(redraw(alreadyApplied),pixels(alreadyApplied.composite))
  // Compose a separate-cache fixture from the complete effect bitmap, a
  // new FEid mask and the independently rendered masked composite.
  const raw = saveFilterResources(doc,unmasked,doc.layers)
  const source = Buffer.concat([raw.subarray(0,scanPSD(raw).composite),
    flattenedMask.subarray(scanPSD(flattenedMask).composite)])
  const loaded = openDocument(source)
  assert.ok(layer(loaded,id).filterRecord.separateMask)
  assert.deepEqual(redraw(loaded),pixels(alreadyApplied.composite))
  assert.deepEqual(Buffer.from(saveDocument(loaded)),source)
  const edited = snapshot(loaded)
  edit(edited,{op:'filterMask',id,action:'invert'})
  const after = reopened(edited)
  assert.ok(layer(after,id).filterRecord.separateMask)
  assert.deepEqual(pixels(layer(after,id).filterRecord.output.canvas),original)
  assert.notDeepEqual(pixels(after.composite),pixels(loaded.composite))
  assert.deepEqual(redraw(edited),redraw(after))
  assert.deepEqual(redraw(after),pixels(after.composite))
  edit(after,{op:'filterMask',id,action:'invert'})
  assert.deepEqual(redraw(reopened(after)),redraw(loaded))
})
test('a separate gradient filter mask normalizes the byte weight after rounding effect alpha', () => {
  const image = values => {
    const canvas=surface(1,1)
    attachData(canvas,{width:1,height:1,data:new Uint8ClampedArray(values)})
    return {canvas,top:0,left:0}
  }
  const input=image([9,9,9,255]), effect=image([80,80,80,254])
  const mask={left:0,top:0,right:1,bottom:1,depth:8,samples:Uint8Array.of(9)}
  const preview=maskedFilterPreview(input,effect,mask,true)
  assert.deepEqual([...straightData(preview.canvas).data],[12,12,12,255])
})
function setup(depth = 8, width = 24, height = 22) {
  const base = createDocument(17, 13, '#db6234')
  edit(base, { op: 'ellipse', x: 1, y: 3, width: 12, height: 8, color: '#55aabb' })
  const data = saveDocument(base),
    canvas = renderDocument(base)
  const d = createDocument(width, height, null, { depth, psb: depth === 16 })
  const id = edit(d, { op: 'placeSmart', data, canvas, filename: 'content.psd', x: 0, y: 0 })
  return { d, id, canvas }
}
for (const depth of [8, 16, 32])
  test('All native filters can be edited after saving at ' + depth + ' bits', () => {
    const { d: original, id } = setup(depth)
    for (const kind of filterTypes) {
      const d = snapshot(original)
      const asset = kind === 'displace' ? { displacement: mapData(original.layers[0].canvas, 'map.psd') } : {}
      edit(d, { op: 'smartFilter', id, kind, ...asset })
      const doc = reopened(d)
      assert.equal(fx(doc, id).list[0].type, kind)
      const params = Object.fromEntries(
        Object.entries(filterCatalog[kind].params).map(([k, m]) => [
          k,
          m.choices?.at(-1) ??
            (m.boolean ? !m.value : m.kind ? m.value : Math.min(m.max, m.value + (m.step < 1 ? 0.1 : 1))),
        ]),
      )
      edit(doc, {
        op: 'smartFilter',
        id,
        action: 'update',
        index: 0,
        ...asset,
        opacity: 0.81,
        blendMode: 'overlay',
        params,
      })
      const saved = reopened(doc),
        actual = layer(saved, id)
      if (depth > 8) assert.ok(nativeData(actual.canvas)?.data.every(Number.isFinite), kind)
      const item = fx(saved, id).list[0]
      assert.equal(item.type, kind)
      assert.equal(item.opacity, 0.81)
      assert.equal(item.blendMode, 'overlay')
      const a = filterSource(doc, layer(doc, id).filterInput),
        b = filterSource(saved, actual.filterInput)
      // The persisted input also covers newly exposed filter output.
      // Every original sample must survive at its document coordinate.
      assert.ok(b.left <= a.left && b.top <= a.top && b.right >= a.right && b.bottom >= a.bottom, kind)
      assert.ok(b.left <= actual.left && b.top <= actual.top, kind)
      assert.ok(b.right >= actual.left + actual.canvas.width && b.bottom >= actual.top + actual.canvas.height, kind)
      const restored = new a.raw.data.constructor(b.raw.data.length)
      for (let y = 0; y < a.raw.height; y++) {
        const offset = ((a.top - b.top + y) * b.raw.width + a.left - b.left) * 4
        const row = y * a.raw.width * 4
        restored.set(a.raw.data.subarray(row, row + 4 * a.raw.width), offset)
      }
      assert.deepEqual(b.raw.data, restored, kind)
    }
  })

function parts(b) {
  const blk = scanPSD(b)
    .records.flatMap((r) => r.blocks)
    .find((t) => t.key === 'SoLd')
  const list = readDescriptor(b.subarray(blk.data, blk.end), 8)
    .at('filterFX')
    .child.at('filterFXList').payload
  const items = []
  for (let at = 4; at < list.length; ) {
    const f = readDescriptor(list, at + 4, false)
    items.push(Buffer.from(list.buffer, list.byteOffset + at, f.end - at))
    at = f.end
  }
  return items
}
test('Unrecognized plugin bytes remain aligned through parameter edits and stack changes', async () => {
  const { d, id } = setup()
  edit(d, { op: 'smartFilter', id, kind: 'curves' })
  edit(d, { op: 'smartFilter', id, kind: 'gaussian blur', params: { radius: 3.5 } })
  const b = Buffer.from(saveDocument(d)),
    section = parts(b)[1],
    offset = section.indexOf('Crvs')
  assert.ok(offset > 0)
  section.write('XRqs', offset)
  const doc = openDocument(b)
  assert.deepEqual(
    fx(doc, id).list.map((f) => f.type),
    ['gaussian blur', 'unknown'],
  )
  const initial = doc.layers
  assert.throws(
    () => edit(doc, { op: 'smartFilter', id, action: 'update', index: 0, params: { radius: 8.8 } }),
    /原生插件/,
  )
  assert.equal(doc.layers, initial)
  edit(doc, { op: 'smartFilter', id, action: 'update', index: 1, enabled: false })
  const disabled = Buffer.from(saveDocument(doc)),
    saved = verifySaved(doc, disabled)
  const plugin = parts(disabled)[1]
  assert.equal(plugin.length, section.length)
  assert.equal(
    plugin.reduce((n, v, i) => n + (v !== section[i]), 0),
    1,
  )
  edit(saved, { op: 'smartFilter', id, action: 'update', index: 0, params: { radius: 8.8 } })
  edit(saved, { op: 'smartFilter', id, action: 'duplicate', index: 1 })
  edit(saved, { op: 'smartFilter', id, action: 'move', index: 1, to: 0 })
  const out = saveDocument(saved),
    after = verifySaved(saved, out)
  const rows = parts(out)
  assert.deepEqual(rows[0], plugin)
  assert.deepEqual(rows[2], plugin)
  assert.equal(filterValues(fx(after, id).list[1]).radius, 8.8)
  edit(after, { op: 'smartFilter', id, action: 'clear' })
  assert.equal(readFilterResources(saveDocument(after)).byId.size, 0)
  edit(after, { op: 'smartFilter', id, kind: 'average', canvas: await filterCanvas(after, layer(after, id)) })
  assert.equal(fx(reopened(after), id).list[0].type, 'average')
})

test('Copy once, edit one stack independently, preserve the shared embedded content', async () => {
  const { d, id } = setup()
  const duplicate = edit(d, { op: 'duplicate', id })
  edit(d, { op: 'smartFilter', id, kind: 'gaussian blur', params: { radius: 2 } })
  edit(d, { op: 'smartFilter', id, kind: 'high pass' })
  const doc = reopened(d)
  edit(doc, {
    op: 'smartFilter',
    id: duplicate,
    action: 'copyFrom',
    from: id,
    canvas: await filterCanvas(doc, layer(doc, duplicate)),
  })
  edit(doc, { op: 'smartFilter', id: duplicate, action: 'remove', index: 0 })
  edit(doc, { op: 'smartFilter', id: duplicate, action: 'update', index: 0, params: { radius: 4 } })
  edit(doc, { op: 'smartFilter', id: duplicate, action: 'stack', enabled: false })
  const after = reopened(doc)
  assert.equal(fx(after, id).list.length, 2)
  assert.equal(fx(after, duplicate).enabled, false)
  assert.equal(filterValues(fx(after, duplicate).list[0]).radius, 4)
  assert.equal(filterValues(fx(after, id).list[1]).radius, 2)
  assert.equal(after.assets.length, 1)
  assert.equal(after.filterStore.byId.size, 2)
})

for (const depth of [8, 16, 32])
  test('Paint, link, transform and reload filter masks at ' + depth + ' bits', () => {
    const { d, id, canvas } = setup(depth, 35, 26)
    const selection = { x: 1, y: 2, width: 5, height: 4 }
    edit(d, { op: 'smartFilter', id, kind: 'invert', selection })
    const doc = reopened(d)
    const pixels = (d) => maskSamples(layer(d, id).filterPixels)
    const max = maxSample(depth)
    assert.equal(pixels(doc)[2 * 35 + 2], max)
    assert.equal(pixels(doc)[0], 0)
    edit(doc, {
      op: 'filterMask',
      id,
      action: 'stroke',
      points: [
        [2, 2],
        [8, 2],
      ],
      size: 4,
      value: 0,
    })
    assert.equal(pixels(reopened(doc))[2 * 35 + 2], 0)
    edit(doc, { op: 'channel', action: 'add', name: 'alpha', selection })
    edit(doc, { op: 'filterMask', id, action: 'fromChannel', index: 0 })
    assert.deepEqual(pixels(doc), pixels(d))
    const before = renderDocument(doc)
    edit(doc, { op: 'move', id, x: 2, y: 0 })
    assert.equal(layer(doc, id).filterPixels.left, 0)
    const unmovedMask = renderDocument(doc)
    assert.notDeepEqual(px(unmovedMask, 7, 3), px(before, 5, 3))
    edit(doc, { op: 'smartFilter', id, action: 'stack', maskLinked: true, maskExtendWithWhite: false })
    edit(doc, { op: 'move', id, x: 0, y: 0 })
    assert.equal(layer(doc, id).filterPixels.left, -2)
    edit(doc, {
      op: 'smartTransform',
      id,
      canvas,
      quad: [0, 0, 34, 0, 34, 26, 0, 26],
      interpolation: 'nearest',
    })
    const saved = reopened(doc),
      mask = layer(saved, id).filterPixels
    assert.equal(mask.left, -4)
    assert.equal(mask.right - mask.left, 70)
    assert.equal(pixels(saved)[5 * 70 + 5], max)
    assert.equal(pixels(saved)[5 * 70 + 14], 0)
    edit(saved, { op: 'filterMask', id, action: 'invert', selection })
    edit(saved, { op: 'filterMask', id, action: 'remove' })
    assert.equal(layer(reopened(saved), id).filterPixels, undefined)
  })

test('A selected pixel filter respects opacity and failed parameter edits are atomic', () => {
  const d = createDocument(30, 27, '#ff3300')
  const id = d.layers[0].id
  edit(d, {
    op: 'pixelFilter',
    id,
    kind: 'invert',
    opacity: 0.25,
    selection: { x: 2, y: 3, width: 4, height: 5 },
  })
  const canvas = renderDocument(reopened(d))
  assert.deepEqual(px(canvas, 1, 4), [255, 51, 0, 255])
  assert.deepEqual(px(canvas, 2, 4), [191, 89, 64, 255])
  const before = saveDocument(d)
  for (const params of [{ radius: -1 }, { radius: NaN }, { bad: 2 }]) {
    assert.throws(() => edit(d, { op: 'pixelFilter', id, kind: 'gaussian blur', params }))
  }
  assert.deepEqual(saveDocument(d), before)
})
