import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync as read, existsSync } from 'node:fs'
import '../cli/engine.js'
import { localCMYK } from './local-cmyk.js'
import { toneRamp } from './tone-samples.js'
import {
  createDocument as create,
  saveDocument as save,
  openDocument as open,
  applyOperation as edit,
  renderDocument as render,
  inspectDocument as inspect,
  snapshot,
} from '../core/document.js'
import { verifySaved, auditCanvases } from '../core/audit.js'
import { sameProfile } from '../core/color-profile.js'
import { inkPreview } from '../core/ink-preview.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { operations } from '../cli/schema.js'
import { profileArgs } from '../cli/profiles.js'
import { scanPSD } from '../core/preserve.js'
const options = { skip: !existsSync(localCMYK) }
const mode = 'CMYK'
const command = (action, target = {}) => ({ op: 'colorProfile', action, ...target })
const set = (d) => edit(d, command('working', { profileData: read(localCMYK) }))
const reset = (d) => edit(d, command('resetWorking'))
const pixel = (c) => Array.from(c.getContext('2d').getImageData(0, 0, 1, 1).data)
function sameBytes(a, b) {
  const index = a.findIndex((v, i) => v !== b[i])
  assert.equal(index, -1, 'Changed byte ' + index + ' of ' + a.length + '/' + b.length)
  assert.equal(a.length, b.length)
}
const payload = (b) => b.subarray(scanPSD(b).layerMask)

test('temporary CMYK profiles reject protected, embedded, wrong or one-way inputs without touching the document', async () => {
  const d = create(12, 6, '#336699', { mode })
  const bytes = save(d)
  for (const op of [
    command('working', { profile: 'srgb' }),
    command('working', { profile: 'cmyk-view' }),
    command('working', { profile: 'srgb', flatten: true }),
    command('resetWorking', { profile: 'srgb' }),
  ]) {
    assert.throws(() => edit(d, op))
    sameBytes(save(d), bytes)
  }
  assert.throws(() => reset(create(10, 6)), /CMYK/)
  assert.throws(() => reset({ ...d, profileIssue: 'malformed' }), /ICC/)
  assert.throws(() => reset({ ...d, profileProtected: true }), /重复/)
  const q = [command('working', { profileFile: 'press.icc' }), command('resetWorking')]
  operations.parse(q)
  assert.deepEqual(await profileArgs({}, q[1]), q[1])
  await assert.rejects(profileArgs({}, command('working')), /profileFile/)
  await assert.rejects(
    profileArgs({}, command('resetWorking', { profileFile: 'press.icc' })),
    /target profile/,
  )
})

test(
  'working, reset, assignment and depth changes keep local and embedded ICC independent',
  options,
  async () => {
    for (const depth of [8, 16]) {
      const missing = create(19, 9, '#356e95', { mode, depth, psb: depth === 16 })
      if (depth === 16) edit(missing, command('discard'))
      const bytes = save(missing)
      const d = open(bytes)
      const view = inkPreview(d, d.width, d.height)
      const old = pixel(render(d))
      assert.deepEqual(pixel(view(null)), old)
      set(d)
      const state = inspect(d).colorProfile
      assert.equal(state.state, depth === 16 ? 'untagged' : 'missing')
      assert.equal(state.embedded, null)
      assert.equal(state.working.mode, mode)
      sameBytes(save(d), bytes)
      assert(!d.dirty)
      assert(!open(save(d)).workingProfile)
      const current = pixel(render(d))
      assert(current.some((v, i) => v !== old[i]))
      assert(current.every((v, i) => Math.abs(v - pixel(view(d.workingProfile))[i]) <= 1))
      const copy = snapshot(d)
      reset(copy)
      sameBytes(save(copy), bytes)
      assert.deepEqual(pixel(render(copy)), old)
      const another = snapshot(d)
      edit(another, command('assign', { profileData: read(localCMYK) }))
      assert(!another.workingProfile)
      assert(sameProfile(another.profile, d.workingProfile))
      sameBytes(payload(save(another)), payload(bytes))
      assert.throws(() => set(another), /ICC/)
      const depthCopy = snapshot(d)
      edit(depthCopy, { op: 'convertMode', mode, depth: depth === 16 ? 8 : 16 })
      assert(!depthCopy.profile && sameProfile(depthCopy.workingProfile, d.workingProfile))
      assert(!open(save(depthCopy)).profile)
    }
  },
)

test(
  'temporary profiles keep current edits and IDs, and background saved plates match explicit assignment',
  options,
  async () => {
    for (const depth of [8, 16]) {
      const d = open(save(toneRamp(mode, depth)))
      const id = edit(d, { op: 'adjustment', kind: 'brightness/contrast', settings: { brightness: 22 } })
      edit(d, { op: 'select', kind: 'rectangle', x: 5, y: 8, width: 12, height: 6 })
      const before = save(d),
        selection = d.selection,
        ref = open(before)
      set(d)
      assert.equal(d.layers[1].id, id)
      assert.equal(d.selection, selection)
      sameBytes(save(d), before)
      ref.selection = selection
      edit(ref, command('assign', { profileData: read(localCMYK) }))
      for (const current of [d, ref]) {
        edit(current, {
          op: 'editAdjustment',
          id: current.layers[1].id,
          kind: 'brightness/contrast',
          settings: { brightness: -23 },
        })
        edit(current, {
          op: 'adjustment',
          kind: 'gradient map',
          settings: { from: '#58335c', to: '#db8833', method: 'perceptual' },
        })
      }
      const { payload: graph, transfer } = await packDocument(d)
      const copy = unpackDocument(structuredClone(graph, { transfer }))
      assert(sameProfile(copy.workingProfile, d.workingProfile))
      const b = save(copy)
      const result = verifySaved(d, b)
      assert(sameProfile(result.workingProfile, d.workingProfile))
      assert(!result.profile && !open(b).profile)
      sameBytes(payload(b), payload(save(ref)))
      const proof = auditCanvases(d, 'save')
      assert(!proof.structure.count)
      reset(copy)
      sameBytes(b, save(copy))
    }
  },
)
