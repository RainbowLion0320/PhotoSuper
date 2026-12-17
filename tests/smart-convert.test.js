import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import {
  applyOperation as edit,
  createDocument as create,
  saveDocument as save,
  openDocument as open,
  locate,
  flatten,
  renderDocument,
} from '../core/document.js'
import { extractAsset } from '../core/linked-data.js'
import { smartLayerBounds } from '../core/smart-bounds.js'
import { verifySaved } from '../core/audit.js'
import { profileOf } from '../core/color-profile.js'
import { compareCanvases } from '../core/difference.js'
import { scanPSD } from '../core/preserve.js'
import { openContents, updateContents } from '../core/smart-contents.js'
import { stylePixelOffset } from '../core/styles.js'
import { inkCard } from './ink-fixture.js'
import { editedPlanes } from '../core/process-pixels.js'
import { smartCanvas } from '../core/smart-pixels.js'

const at = (d, id) => locate(d, id).l
const reopen = (d) => verifySaved(d, save(d))
const part = (d, id) => open(extractAsset(d, at(d, id)).data)
function card(d, opts = {}) {
  return edit(d, {
    op: 'rect',
    x: 47,
    y: 35,
    width: 72,
    height: 50,
    color: '#255446',
    name: 'Badge',
    ...opts,
  })
}
const convert = (d, id, options = {}) =>
  edit(d, { op: 'convertSmart', ...(Array.isArray(id) ? { ids: id } : { id }), bounds: 'layers', ...options })
const box = (d, id) => at(d, id).placedLayer.transform
test('Photoshop-sized masks preserve off-canvas data, opacity, clipping and negative offsets', () => {
  let d = create(228, 164, '#dfdbce'),
    id = card(d)
  edit(d, { op: 'mask', id, x: 54, y: 41, width: 32, height: 27 })
  edit(d, { op: 'set', id, opacity: 0.65, fillOpacity: 0.45, blendMode: 'multiply', clipping: true })
  d = reopen(d)
  const before = renderDocument(d)
  const placed = convert(d, id)
  d = reopen(d)
  assert.deepEqual(box(d, placed), [54, 41, 86, 41, 86, 68, 54, 68])
  const child = part(d, placed)
  assert.deepEqual([child.width, child.height, child.psb], [32, 27, true])
  const inner = at(child, id)
  assert.deepEqual([inner.left, inner.top, inner.canvas.width, inner.canvas.height], [-7, -6, 72, 50])
  assert.deepEqual(
    [inner.mask.left, inner.mask.top, inner.mask.canvas.width, inner.mask.canvas.height],
    [0, 0, 32, 27],
  )
  assert.equal(inner.opacity, 166 / 255)
  assert.equal(inner.fillOpacity, 115 / 255)
  assert.ok(!inner.clipping)
  assert.equal(at(d, placed).blendMode, 'multiply')
  assert.equal(at(d, placed).opacity, 1)
  assert.ok(at(d, placed).clipping)
  assert.ok(compareCanvases(before, renderDocument(d)).max <= 2)
})

test('groups include hidden children and bleed, group masks do not shrink the text workspace', async () => {
  let d = create(216, 166, '#e8ebdb')
  const p = card(d, { x: -31, y: -13 })
  edit(d, { op: 'set', id: p, visible: false })
  const t = edit(d, { op: 'text', name: 'Heading', text: 'CLOUD', x: 52, y: 84, font: 'ArialMT', size: 21 })
  const g = edit(d, { op: 'group', ids: [p, t], name: 'Crop' })
  edit(d, { op: 'mask', id: g, x: 15, y: 16, width: 32, height: 27 })
  d = reopen(d)
  const id = convert(d, g)
  d = reopen(d)
  const { doc: child, file } = await openContents(d, at(d, id))
  assert.deepEqual(box(d, id).slice(0, 2), [-31, -13])
  assert.deepEqual(at(child, t).text.transform.slice(4), [83, 97])
  assert.ok(at(child, p).hidden)
  assert.equal(child.layers.length, 1)
  assert.equal(child.textDocument.objects.length, 1)
  assert.ok(child.textDocument.modern)
  assert.ok(scanPSD(child.original).globalKeys.includes('Txt2'))
  edit(child, { op: 'editText', id: t, text: 'HILL' })
  edit(d, updateContents(id, child, file))
  d = reopen(d)
  assert.equal(at(part(d, id), t).text.text, 'HILL')
  const out = edit(d, { op: 'smartToLayers', id, keepOriginal: false })
  const title = flatten([at(reopen(d), out)]).find((l) => l.text)
  assert.equal(title.text.text, 'HILL')
  assert.deepEqual(title.text.transform.slice(4), [52, 84])
})

test('isolated contents omit the parent XMP, guides, unrelated layers and assets but retain profile and selected nested files', () => {
  let d = create(150, 130, '#ffffff', { resolution: 144 })
  d.xmpPacket = '<?xpacket?><x:xmpmeta xmlns:x="adobe:ns:meta/"><test>ONLY_THE_PARENT</test></x:xmpmeta>'
  d.profile = profileOf('srgb')
  d.profileChanged = true
  d.globalAngle = -73
  d.globalAltitude = 57
  edit(d, { op: 'guide', action: 'add', direction: 'horizontal', location: 12 })
  const insert = (color, name) => {
    const src = create(27, 33, color)
    return edit(d, {
      op: 'placeSmart',
      filename: name + '.psd',
      data: save(src),
      canvas: renderDocument(src),
      name,
      x: 2,
      y: 3,
    })
  }
  const other = insert('#ee0011', 'not selected')
  const first = insert('#111144', 'original panel')
  const second = edit(d, { op: 'duplicate', id: first })
  edit(d, { op: 'move', id: second, x: 52, y: 22 })
  d = reopen(d)
  const bytes = extractAsset(d, at(d, first)).data
  const id = convert(d, [first, second])
  d = reopen(d)
  const child = part(d, id)
  assert.ok(Buffer.from(d.original).includes('ONLY_THE_PARENT'))
  assert.equal(d.guides.length, 1)
  assert.equal(d.assets.length, 2)
  assert.ok(extractAsset(d, at(d, other)).data.length)
  assert.equal(Buffer.from(child.original).includes('ONLY_THE_PARENT'), false)
  assert.equal(child.layers.length, 2)
  assert.equal(child.guides?.length || 0, 0)
  assert.equal(child.assets.length, 1)
  assert.equal(child.resolution, 144)
  assert.equal(child.globalAngle, -73)
  assert.equal(child.globalAltitude, 57)
  assert.deepEqual(Buffer.from(child.profile.bytes), Buffer.from(d.profile.bytes))
  for (const nested of child.layers)
    assert.deepEqual(Buffer.from(extractAsset(child, nested).data), Buffer.from(bytes))
})

test('whole-canvas recipes can still extract their PSD and switch the selected layers through existing comps', () => {
  let d = create(220, 160, '#d8ddeb')
  const id = card(d)
  edit(d, { op: 'comp', action: 'add', name: 'Show' })
  edit(d, { op: 'set', id, visible: false })
  edit(d, { op: 'comp', action: 'add', name: 'Hide' })
  edit(d, { op: 'set', id, visible: true })
  d = reopen(d)
  const smart = edit(d, { op: 'convertSmart', id })
  d = reopen(d)
  const child = part(d, smart)
  assert.equal(child.psb, false)
  assert.equal(child.width, 220)
  assert.deepEqual(
    child.layerComps.list.map((c) => c.name),
    ['Show', 'Hide'],
  )
  assert.equal(child.layers.length, 1)
  const start = renderDocument(d)
  edit(d, { op: 'smartComp', id: smart, ref: 'Hide' })
  assert.ok(compareCanvases(start, renderDocument(d)).affected > 1000)
  edit(d, { op: 'smartComp', id: smart, ref: 'Show' })
  assert.equal(compareCanvases(start, renderDocument(reopen(d))).max, 0)
})

test('cropped CMYK and Lab PSBs retain their native component planes without RGB round trips', () => {
  for (const mode of ['CMYK', 'Lab'])
    for (const depth of [8, 16]) {
      let d = create(180, 135, '#bbddee', { mode, depth })
      const id = card(d)
      const src = inkCard(mode, depth, false, 72, 50)
      at(d, id).canvas = src.layers[0].canvas
      d = reopen(d)
      const before = editedPlanes(smartCanvas({ ...d, recompose: true }), d)
      const placed = convert(d, id)
      const child = part(d, placed)
      assert.deepEqual([child.width, child.height, child.mode, child.depth], [72, 50, mode, depth])
      const fresh = reopen(d)
      const after = editedPlanes(smartCanvas({ ...fresh, recompose: true }), fresh)
      assert.ok(before.length === (mode === 'CMYK' ? 4 : 3))
      for (let i = 0; i < before.length; i++)
        assert.ok(
          before[i].every((v, k) => v === after[i][k]),
          mode + ' ' + depth + ' plate ' + i,
        )
    }
})

test('native shadow angle, radius, style stroke, glow and bevel bounds agree with the measured placements', () => {
  const d = create(174, 160)
  const id = card(d)
  const rect = at(d, id)
  const pad = (key, e) => {
    const effects = {
      [key]: {
        ...e,
        size: { units: 'Pixels', value: e.size },
        distance: { units: 'Pixels', value: e.distance ?? 0 },
      },
    }
    const r = smartLayerBounds(d, [{ ...rect, effects }])
    return [47 - r.left, 35 - r.top, r.right - 119, r.bottom - 85]
  }
  for (const [angle, x, y] of [
    [30, -10, 6],
    [60, -6, 10],
    [120, 6, 10],
    [-120, 6, -10],
    [-135, 8, -8],
    [90, 0, 11],
    [15, -11, 3],
  ]) {
    const distance = 11
    assert.deepEqual(
      stylePixelOffset({ angle, distance: { value: distance } }, d).map((v) => v || 0),
      [x, y],
    )
    assert.deepEqual(pad('dropShadow', { size: 12, angle, distance }), [12 - x, 12 - y, 12 + x, 12 + y])
  }
  for (const [key, args, expect] of [
    ['dropShadow', { size: 7, angle: 120, distance: 11 }, [1, 0, 13, 17]],
    ['stroke', { size: 6, position: 'outside' }, 8],
    ['stroke', { size: 7, position: 'center' }, 6],
    ['stroke', { size: 7, position: 'inside' }, 4],
    ['innerShadow', { size: 6, distance: 7, angle: -120 }, [2, 5, 4, 0]],
    ['outerGlow', { size: 8 }, [7, 7, 8, 8]],
    ['innerGlow', { size: 8 }, 4],
    ['bevel', { style: 'outer bevel', size: 12 }, 13],
    ['bevel', { style: 'emboss', size: 12 }, 7],
    ['bevel', { style: 'inner bevel', size: 12 }, 4],
  ])
    assert.deepEqual(pad(key, args), Array.isArray(expect) ? expect : new Array(4).fill(expect))
})

test('invalid conversion options, bad selections and locks are atomic', () => {
  let d = create(180, 150)
  const a = card(d),
    b = card(d)
  d = reopen(d)
  assert.throws(() => convert(d, [a, b], { bounds: 'warp' }), /图层范围/)
  assert.throws(() => convert(d, [1, b]), /相邻/)
  assert.throws(() => convert(d, [a, b], { id: a }), /单个图层/)
  assert.equal(save(d), d.original)
  edit(d, { op: 'layerOptions', id: b, protect: { all: true } })
  assert.throws(() => convert(d, [a, b]), /锁定/)
  assert.equal(d.layers.length, 3)
  assert.equal(d.assets.length, 0)
})
