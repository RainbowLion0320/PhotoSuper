import '../cli/engine.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyOperation as edit,
  createDocument,
  saveDocument as save,
  openDocument as open,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { smartCanvas } from '../core/smart-pixels.js'
import { sourceCanvas, openContents, updateContents } from '../core/smart-contents.js'
import { straightData } from '../core/precision.js'
import { editedPlanes, devicePlanes } from '../core/process-pixels.js'
import { inkCard } from './ink-fixture.js'
import { pixelsToCanvas } from '../core/field-pixels.js'
import { rectangleQuad } from '../core/projective.js'

test('ordinary smart conversions and scaled placements keep CMYK black and out-of-gamut Lab components', async () => {
  for (const mode of ['CMYK', 'Lab'])
    for (const depth of [8, 16]) {
      const d = open(save(inkCard(mode, depth, false, 31, 23)))
      const original = editedPlanes(smartCanvas({ ...d, recompose: true }), d)
      const id = edit(d, { op: 'convertSmart', id: d.layers[0].id })
      assert.deepEqual(editedPlanes(d.layers[0].canvas, d), original)
      const re = verifySaved(d, save(d))
      const source = await sourceCanvas(re, re.layers[0])
      const planes = editedPlanes(source, re)
      assert.deepEqual(planes, original)
      edit(re, {
        op: 'smartTransform',
        id,
        quad: rectangleQuad(0, 0, 62, 46),
        interpolation: 'nearest',
        canvas: source,
      })
      const result = editedPlanes(re.layers[0].canvas, re)
      assert.equal(result.length, mode === 'CMYK' ? 4 : 3)
      for (let j = 0; j < result.length; j++)
        for (let y = 0; y < 46; y++)
          for (let x = 0; x < 62; x++) {
            assert.equal(result[j][y * 62 + x], original[j][(y >> 1) * 31 + (x >> 1)])
          }
      const copy = verifySaved(re, save(re)),
        l = copy.layers[0]
      const p =
        straightData(l.canvas) ||
        l.canvas.getContext('2d').getImageData(0, 0, l.canvas.width, l.canvas.height)
      assert.deepEqual(devicePlanes(copy, l, p), result)
    }
})
test('editing a smart source preserves signed HDR and 16-bit values between display codes', async () => {
  for (const depth of [16, 32]) {
    const d = createDocument(21, 17, '#002804', { depth })
    const Type = depth === 16 ? Uint16Array : Float32Array
    const data = new Type(d.width * d.height * 4)
    for (let i = 0; i < data.length; i += 4) {
      data.set(
        depth === 16 ? [1528 + i, 28000 + i, 60000 - i, 65535] : [-1 + i * 0.001, 1.75 + i * 0.001, 0.005, 1],
        i,
      )
    }
    const id = edit(d, {
      op: 'image',
      x: 0,
      y: 0,
      canvas: pixelsToCanvas({ width: d.width, height: d.height, data }),
    })
    const smart = edit(d, { op: 'convertSmart', id })
    const re = verifySaved(d, save(d))
    const l = re.layers.find((l) => l.id === smart)
    const c = await sourceCanvas(re, l)
    const check = (c) => {
      const a = straightData(c).data
      assert.equal(a.constructor, Type)
      for (let i = 0; i < a.length; i++)
        assert.ok(Math.abs(a[i] - data[i]) <= (depth === 16 ? 2 : 1e-6), [depth, i, a[i], data[i]].join('/'))
    }
    check(c)
    const { doc, file } = await openContents(re, l)
    edit(doc, { op: 'set', id: doc.layers[0].id, name: 'Deep sample' })
    edit(re, updateContents(l.id, doc, file))
    const end = verifySaved(re, save(re))
    check(end.layers.find((layer) => layer.id === l.id).canvas)
  }
})
