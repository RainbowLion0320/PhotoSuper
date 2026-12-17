import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Workspace } from '../cli/files.js'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { nativeProject, projectFile } from '../core/project-library.js'
import { projectName, templatePath } from '../core/project-path.js'
import { recentStore } from '../app/recent-store.js'

function local(t) {
  const root = mkdtempSync(join(tmpdir(), 'photosuper-template-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const ws = new Workspace(root)
  const run = async (k, p) => (await execute(k, validate(k, p), ws)).result
  return { run, path: (name) => join(root, name) }
}
test('templates and legacy inputs use the actual PSD version in CLI/MCP, library and large operations', async (t) => {
  const { run, path } = local(t)
  for (const [input, file, kind, content] of [
    ['画册.psdt', 'type.psd', 'PSD', 'EDIT ME'],
    ['蒙版.PDD', 'path-type.psb', 'PSB', 'Arc in motion'],
  ]) {
    const bytes = readFileSync('validation/photoshop/cases/' + file)
    writeFileSync(path(input), bytes)
    const output = projectName(input, kind === 'PSB')
    assert.equal(templatePath(input), kind === 'PSD')
    assert.equal(projectFile({ name: input }), true)
    assert.equal(nativeProject({ name: input }), true)
    const meta = await run('inspect', { input, migration: true, roundtrip: true })
    assert.equal(meta.format, kind)
    const target = meta.layers.find((l) => l.name === 'TypeTarget')
    assert.equal(target.text, content)
    const indexed = await run('large', { input })
    assert.equal(indexed.format, kind)
    const ops = [{ op: 'editText', id: target.id, text: 'New Label' }]
    await run('apply', { input, output, ops, expect: meta.sha256 })
    const reopened = await run('inspect', { input: output })
    assert.equal(reopened.layers.find((l) => l.name === 'TypeTarget').text, 'New Label')
    assert.equal(reopened.format, kind)
    assert.deepEqual(readFileSync(path(input)), bytes)
    await assert.rejects(() => run('apply', { input, ops, output: 'duplicate.psdt' }))
    await assert.rejects(() => run('large', { input, region: [0, 0, 40, 40], output: 'duplicate.pdd' }))
    assert.equal(existsSync(path('duplicate.pdd')), false)
    assert.equal(existsSync(path('duplicate.psdt')), false)
  }
  assert.equal(projectFile({ name: '._Hidden.psdt' }), false)
  writeFileSync(path('bad.psdt'), Buffer.alloc(64))
  await assert.rejects(() => run('inspect', { input: 'bad.psdt' }), /PSD/)
  await assert.rejects(() => run('large', { input: 'bad.psdt' }))
})
test('browser history retains file identity, evicts unpinned files and obeys pause', async () => {
  const r = recentStore()
  const file = { name: 'same.psd', webkitRelativePath: 'old/same.psd' }
  await r.remember(file)
  await r.remember(file)
  await r.remember({ ...file, webkitRelativePath: 'copy/same.psd' })
  let { items } = await r.snapshot()
  assert.equal(items.length, 2)
  await r.snapshot('pin', items[1].token)
  for (let i = 0; i < 32; i++) await r.remember({ name: i + '.psd' })
  items = (await r.snapshot('pause')).items
  assert.equal(items.length, 24)
  assert.equal(items[0].file, file)
  assert.equal(items[0].folder, 'old')
  assert.equal(items[1].name, '31.psd')
  await r.remember({ name: 'private.psd' })
  assert.equal((await r.snapshot()).items[1].name, '31.psd')
  assert.equal(await r.open(items[0], true, (f, large) => large && f), file)
  await r.snapshot('clear')
  await assert.rejects(() => r.open(items[0], false, () => true))
  assert.equal((await r.snapshot()).paused, true)
  await r.snapshot('resume')
  await r.remember(file)
  assert.equal((await r.snapshot()).items.length, 1)
})
test('native references are opened only through opaque tokens, independent from local session files', async () => {
  let requested
  const r = recentStore({
    recent: async () => ({ items: [{ token: 'opaque', name: '模板.psdt' }], paused: false }),
    openRecent: (token, large) => {
      requested = { token, large }
    },
  })
  await r.remember({ name: 'big.psb', large: true })
  await r.remember({ name: 'dropped.psd' })
  const { items } = await r.snapshot()
  assert.equal(items.length, 2)
  await r.open(items[1], true)
  assert.deepEqual(requested, { token: 'opaque', large: true })
})
