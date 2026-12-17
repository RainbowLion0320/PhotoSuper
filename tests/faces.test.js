import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import '../cli/engine.js'
import { createDocument, saveDocument, locate, applyOperation as act, surface } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { newMesh, readMesh } from '../core/liquify-mesh.js'
import { liquidState } from '../core/liquify-brush.js'
import { faceMesh, faceGeometry, transformFace, moveFace, faceParameters } from '../core/face-geometry.js'
import { detectRegions, portableFaces } from '../core/face-detect.js'
const model = readFileSync(new URL('../assets/facefinder.bin', import.meta.url))
const region = { x: 30, y: 40, width: 164, height: 216, angle: 10 }
const input = () => liquidState(newMesh(512, 296))
const change = (adjust, box = region) => ({ region: box, adjust })
const distance = ([x, y], [u, v]) => Math.hypot(x - u, y - v)

test('All facial controls have bounded support, zero is neutral and parameter order does not matter', () => {
  const state = input()
  for (const name of faceParameters) {
    const back = faceMesh(state, [change({ [name]: 0 })])
    assert.equal(back, state.mesh)
    const values = faceMesh(state, [change({ [name]: -68 })]).values
    assert.ok(values.some(Boolean), name)
    assert.ok(values.every(Number.isFinite))
    assert.ok(values.every((v, i) => (i >> 1) % 128 < 80 || v === 0))
  }
  const a = faceMesh(state, [change({ smile: 70, noseHeight: -33, eyeTilt: 60, jaw: 20 })])
  const b = faceMesh(state, [change({ noseHeight: -33, jaw: 20, smile: 70, eyeTilt: 60 })])
  assert.deepEqual(a.values, b.values)
  assert.ok(!state.mesh.values.some(Boolean))
})
test('Two people, single-eye controls, frozen half and translated document origins remain independent', () => {
  const state = input()
  const left = change({ leftEyeSize: 51 }),
    right = change({ rightEyeSize: 48 }, moveFace(region, 232, 0))
  const a = faceMesh(state, [left]).values,
    b = faceMesh(state, [right]).values
  const both = faceMesh(state, [left, right]).values
  assert.deepEqual(
    both,
    a.map((v, i) => v + b[i]),
  )
  const eye = faceGeometry(region)
  for (let i = 0; i < a.length; i++)
    if (a[i]) {
      const p = [((i >> 1) % 128) * 4 + 2, Math.floor((i >> 1) / 128) * 4 + 2]
      assert.ok(distance(p, eye.leftEye) < distance(p, eye.rightEye))
    }
  const locked = liquidState(state.mesh, (x) => (x < 248 ? 255 : 0))
  assert.deepEqual(faceMesh(locked, [left, right]).values, b)
  const shifted = liquidState(state.mesh, null, { x: 14, y: -5 })
  assert.deepEqual(faceMesh(shifted, [{ ...left, region: moveFace(left.region, 14, -5) }]).values, a)
})
test('Manual positions rotate and resize around the image-local center, independently from the source', () => {
  const f = { x: 0, y: 0, width: 100, height: 200, angle: 0, mouth: [67, 149] }
  const t = transformFace(f, { angle: 90 })
  assert.deepEqual(t.mouth, [1, 117])
  assert.deepEqual(transformFace(t, { angle: 0 }).mouth, f.mouth)
  assert.deepEqual(moveFace(f, 12, -3).mouth, [79, 146])
  assert.deepEqual(transformFace(f, { height: 100 }).mouth, [67, 74.5])
  assert.throws(() => faceMesh(input(), [change({ mystery: 7 })]))
  assert.throws(() => faceMesh(input(), [change({ smile: -101 })]))
  assert.throws(() => faceMesh(input(), [change({ jaw: 24 }, { ...f, width: 0 })]))
  assert.throws(() => faceMesh(input(), [change({ jaw: 42 }, { ...f, mouth: [56, NaN] })]))
})
test('Reopened smart layer contains the same field as manual controls, including optional anchors', () => {
  const d = createDocument(512, 296, '#112233')
  const id = act(d, { op: 'convertSmart', id: 1 })
  const faces = [change({ smile: 20, eyeWidth: 60, noseWidth: -16 }, { ...region, mouth: [125, 175] })]
  act(d, { op: 'smartFilter', kind: 'liquify', id, liquify: { faces } })
  const a = verifySaved(d, saveDocument(d))
  const item = locate(a, id).l.placedLayer.filter.list[0]
  assert.deepEqual(readMesh(item.filter.liquifyMesh).values, faceMesh(input(), faces).values)
})
test('Provider data use document coordinates in reading order. Offline detector and invalid models fail cleanly on blanks', async () => {
  const img = surface(256, 128)
  const provider = async (req) => {
    assert.equal(req.kind, 'landmarks')
    assert.ok(req.png.startsWith('iVBOR'))
    return {
      landmarks: [
        {
          box: [
            [158, 60],
            [50, 65],
          ],
          leftEye: [[193, 80]],
          rightEye: [[173, 80]],
        },
        {
          box: [
            [20, 22],
            [62, 72],
          ],
        },
      ],
    }
  }
  const a = await detectRegions(img, { provider, model, origin: { x: -8, y: 10 } })
  assert.equal(a.engine, 'vision')
  assert.equal(a.faces[0].x, 12)
  assert.deepEqual(a.faces[1].leftEye, [165, 90])
  const b = await detectRegions(img, {
    provider: async () => {
      throw Error('bad')
    },
    model,
  })
  assert.deepEqual(b, { engine: 'portable', faces: [] })
  await assert.rejects(detectRegions(img, { model, engine: 'vision' }))
  assert.throws(() => portableFaces(img.getContext('2d').getImageData(0, 0, 256, 128), new Uint8Array(32)))
})
