import test from 'node:test'
import assert from 'node:assert/strict'
import { projectFiles } from '../app/project-save.js'

function mock() {
  const calls = [], forgotten = []
  let seq = 0
  const host = {
    async saveProject(name, input, psb, token) {
      calls.push({ name, input, psb, token })
      if (input instanceof Error) throw input
      return input ? { token: String(++seq), name, psb } : false
    },
    async forgetProject(token) { forgotten.push(token) },
  }
  const files = projectFiles(host)
  const save = (tab, name, input = 1, pick = false, stillOpen = () => true) =>
    files.write(tab, name, input, name.endsWith('.psb'), pick, stillOpen, '[]')
  return { files, save, forgotten, calls }
}

test('native working paths are independent per tab and are never part of a project snapshot', async () => {
  const { files, save, calls, forgotten } = mock()
  const a = { name: 'source.psd' }, b = { ...a }
  assert.equal(files.get(a), undefined)
  await save(a, 'a.psd')
  await save(b, 'b.psd')
  await save(a, 'a.psd')
  assert.deepEqual(a, { name: 'a.psd' })
  assert.deepEqual(calls.map((c) => c.token), ['', '', '1'])
  assert.deepEqual(forgotten, ['1'])
  assert.equal(files.get(b).token, '2')
  assert.equal(files.get(a).token, '3')
  files.close(a)
  assert.equal(files.get(a), undefined)
  assert.deepEqual(forgotten, ['1', '3'])
})
test('cancel, an external edit, retarget to PSB, and a closed tab cannot silently change the active target', async () => {
  const { files, save, calls, forgotten } = mock()
  const a = { name: 'source.psd' }
  await save(a, 'a.psd')
  assert.equal(await save(a, 'aborted.psd', null, true), false)
  await assert.rejects(save(a, 'a.psd', Error('changed')), { message: 'changed', projectChanged: true })
  assert.equal(a.name, 'a.psd')
  assert.equal(files.get(a).token, '1')
  await save(a, 'converted.psb')
  await save(a, 'converted.psb')
  assert.deepEqual(calls.map((c) => c.token), ['', '', '1', '', '2'])
  assert.equal(files.get(a).psb, true)
  files.close(a)
  assert.equal(await save(a, 'late.psd', 1, true, () => false), false)
  assert.equal(files.get(a), undefined)
  assert.deepEqual(forgotten, ['1', '2', '3', '4'])
  assert.equal(projectFiles(null).available, false)
})
