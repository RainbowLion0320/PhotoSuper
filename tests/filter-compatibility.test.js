import test from 'node:test'
import assert from 'node:assert/strict'
import { deflate } from 'pako'
import { unzipSync } from 'fflate'
import '../cli/engine.js'
import {
  createDocument,
  renderDocument,
  saveDocument,
  openDocument,
  applyOperation as edit,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { readFilterResources, decodeFilterPlane } from '../core/filter-resources.js'
import { predictFloatRows, undoPrediction, planeBytes, concatBytes as join } from '../core/channel-bytes.js'
import { be16, be32, signature, view } from '../core/resources.js'
import { replaceGlobalBlocks, scanPSD } from '../core/preserve.js'
import { nativeData } from '../core/precision.js'
import { tagData } from '../core/descriptor-bytes.js'
import { migrateProjects } from '../core/project-migration.js'
import { file } from './migration-batch-fixture.js'

const sized = (a) => join([be32(0), be32(a.length), a])
function legacy(depth, mode) {
  const d = createDocument(110, 76, '#163438', { depth })
  const child = createDocument(47, 29, '#f2ee9e')
  edit(child, { op: 'ellipse', x: 4, y: 3, width: 15, height: 18, color: '#65273f' })
  const id = edit(d, {
    op: 'placeSmart',
    name: 'Old',
    x: 27,
    y: 23,
    canvas: renderDocument(child),
    data: saveDocument(child),
    filename: 'old.psd',
  })
  edit(d, { op: 'smartFilter', id, kind: 'gaussian blur', params: { radius: 4 } })
  const current = saveDocument(d)
  const row = readFilterResources(current).groups[0].rows[0]
  const { input, mask } = row,
    w = input.right - input.left,
    h = input.bottom - input.top
  const clip = depth === 8,
    area = clip ? [23, 27, 52, 74] : [input.top, input.left, input.bottom, input.right]
  const oldChannel = (samples, width, height) =>
    sized(join([be16(mode), deflate(planeBytes(samples, depth, width, height))]))
  const body = [...area.map((v) => be32(v)), be32(depth), be32(24)]
  for (const c of input.channels) {
    if (!c) {
      body.push(be32(0))
      continue
    }
    let pixels = decodeFilterPlane(c, w, h, depth)
    if (clip) {
      const region = new Uint8Array(47 * 29)
      for (let y = 0; y < 29; y++) {
        const offset = w * (y + 23 - input.top) + 27 - input.left
        region.set(pixels.subarray(offset, offset + 47), y * 47)
      }
      pixels = region
    }
    body.push(be32(1), oldChannel(pixels, area[3] - area[1], area[2] - area[0]))
  }
  const record = join([
    Uint8Array.of(row.id.length),
    signature(row.id),
    be32(1),
    sized(join(body)),
    Uint8Array.of(1),
    be32(0),
    be32(0),
    be32(76),
    be32(110),
    oldChannel(decodeFilterPlane(mask.channel, 110, 76, depth), 110, 76),
  ])
  const data = join([be32(3), sized(record), new Uint8Array((4 - (record.length % 4)) % 4)])
  const b = replaceGlobalBlocks(current, new Map([['FEid', tagData('FEid', data, { global: true })]]))
  if (mode === 3) {
    const s = scanPSD(b)
    assert.equal(view(b).getUint16(s.composite), 0)
    view(b).setFloat32(s.composite + 2 + 4 * (30 + 110 * 30), NaN)
  }
  return { b, current }
}
test('32-bit filter compression shuffles and differences rows reversibly', () => {
  const x = Uint8Array.from({ length: 13 * 4 * 5 }, (_, i) => (i * 197) % 256)
  const y = predictFloatRows(x.slice(), 13, 5)
  assert.notDeepEqual(y, x)
  assert.deepEqual(undoPrediction(y, 13, 5, 32), x)
})
for (const [depth, mode] of [
  [8, 2],
  [32, 2],
  [32, 3],
])
  test('Legacy smart input: ' + depth + ' bit old ZIP marker ' + mode, async () => {
    const { b, current } = legacy(depth, mode)
    const original = Buffer.from(b),
      d = openDocument(b)
    assert.equal(d.filterRepairs.extent, Number(depth === 8))
    assert.equal(d.filterRepairs.zip32, Number(depth === 32))
    assert.equal(d.filterRepairs.recompose, mode === 3)
    assert.deepEqual(saveDocument(d), b)
    const chunks = []
    const info = await migrateProjects([file(b, 'old.psd')], {}, { write: (c) => chunks.push(c) })
    const row = info.files[0]
    assert.ok(row.output, JSON.stringify(row))
    assert.ok(row.warnings.some((s) => s.includes('智能滤镜输入缓存')))
    const migrated = unzipSync(Buffer.concat(chunks))[row.output]
    const reopened = verifySaved(d, migrated)
    assert.equal(reopened.filterRepairs, undefined)
    assert.deepEqual(original, Buffer.from(b))
    assert.deepEqual(saveDocument(reopened), migrated)
    const a = scanPSD(b),
      z = scanPSD(migrated)
    assert.deepEqual(b.subarray(a.recordStart, a.recordEnd), migrated.subarray(z.recordStart, z.recordEnd))
    if (mode !== 3) assert.deepEqual(b.subarray(a.composite), migrated.subarray(z.composite))
    const actual = readFilterResources(migrated).groups[0].rows[0]
    const expected = readFilterResources(current).groups[0].rows[0]
    const area = actual.input,
      w = area.right - area.left,
      h = area.bottom - area.top
    assert.deepEqual(
      [area.left, area.top, area.right, area.bottom],
      ['left', 'top', 'right', 'bottom'].map((k) => reopened.layers[1][k]),
    )
    for (let c of [0, 1, 2, 25]) {
      assert.equal(area.channels[c].compressionMode, depth === 32 ? 3 : 2)
      const a = decodeFilterPlane(area.channels[c], w, h, depth)
      const b = decodeFilterPlane(expected.input.channels[c], w, h, depth)
      assert.deepEqual(a, b)
    }
    if (depth === 32) {
      assert.ok(nativeData(reopened.composite).data.every(Number.isFinite))
      assert.equal(actual.mask.channel.compressionMode, 3)
    }
    edit(d, { op: 'set', id: d.layers[1].id, name: 'Renamed' })
    const after = verifySaved(d, saveDocument(d))
    assert.equal(after.filterRepairs, undefined)
    assert.equal(after.layers[1].name, 'Renamed')
  })
