import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile, mkdtemp, mkdir, symlink, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInThisContext } from 'node:vm'

const script = await readFile(new URL('../scripts/drive-sync.mjs', import.meta.url), 'utf8')
const sync = runInThisContext(script)
const execute = promisify(execFile)
const directory = 'application/vnd.google-apps.folder'
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const folder = { id: 'folder123', url: 'https://drive.google.com/drive/folders/folder123' }

async function fixture(t) {
  // Exercise the real isolated file operations, never a real Drive or repository.
  const root = await realpath(await mkdtemp(join(tmpdir(), "sync '目录' ")))
  t.after(() => rm(root, { recursive: true, force: true }))
  const path = (p) => join(root, p)
  const write = (p, b) => writeFile(path(p), b)
  const read = (p) => readFile(path(p), 'utf8')
  await mkdir(path('.git/objects'), { recursive: true })
  await write('.git/HEAD', 'ref: refs/heads/main')
  const items = new Map(),
    writes = [],
    calls = []
  let count = 0
  const set = (record, data) => {
    record.modified_time = String(++count)
    if (data !== undefined) {
      record.data = Buffer.from(data)
      record.sha256_checksum = digest(record.data)
      record.size = String(record.data.length)
    }
    return record
  }
  function add(title, bytes, parent = folder.id, id = 'item-' + ++count) {
    const record = set(
      {
        id,
        title,
        parent_ids: [parent],
        shared: false,
        url:
          bytes === undefined
            ? 'https://drive.google.com/drive/folders/' + id
            : 'https://drive.google.com/file/d/' + id + '/view',
        mime_type: bytes === undefined ? directory : 'application/octet-stream',
      },
      bytes,
    )
    items.set(id, record)
    return record
  }
  add('Private project', undefined, 'parent', folder.id)
  const archive = add('Removed folders', undefined, 'parent', 'archive123')
  const get = (name, parent = folder.id) =>
    [...items.values()].find((i) => i.title === name && i.parent_ids[0] === parent)
  const idFrom = (url) => url.match(/\/d\/([\w-]+)/)?.[1] ?? url.split('/').at(-1)
  const omitData = ({ data, ...meta }) => meta
  const actions = {
    get_file_metadata: ({ fileId }) => omitData(items.get(fileId)),
    list_folder_page: ({ url, page_token = '0' }) => {
      const start = Number(page_token)
      const children = [...items.values()].filter((item) => item.parent_ids[0] === idFrom(url))
      return {
        files: children.slice(start, start + 2).map(omitData),
        next_page_token: start + 2 < children.length ? String(start + 2) : null,
      }
    },
    fetch: async ({ url, download_raw_file, include_base64 }) => {
      assert.equal(download_raw_file, true)
      assert.equal(include_base64, false)
      const id = idFrom(url)
      const workspace_path = path('.git/materialized-' + id)
      await writeFile(workspace_path, items.get(id).data)
      return { id, workspace_path }
    },
    upload_file: async ({ file_name, parent_folder_id, file_uri }) => ({
      success: true,
      id: add(file_name, await readFile(file_uri), parent_folder_id).id,
    }),
    update_file: async ({ fileId, file_uri, addParents, removeParents }) => {
      const item = items.get(fileId)
      if (addParents) {
        assert.deepEqual(item.parent_ids, [removeParents])
        item.parent_ids = [addParents]
        return { success: true, id: fileId }
      }
      return { success: true, id: set(item, await readFile(file_uri)).id }
    },
    create_folder: ({ name, parent_folder }) => ({
      success: true,
      id: add(name, undefined, parent_folder).id,
    }),
    trash_file: ({ url }) => ({ success: items.delete(idFrom(url)) }),
  }
  const tools = {
    async exec_command({ cmd, workdir, shell }) {
      try {
        const result = await execute(shell, ['-c', cmd], { cwd: workdir, maxBuffer: 1024 * 1024 * 4 })
        return { exit_code: 0, output: result.stdout }
      } catch (e) {
        return { exit_code: e.code, output: e.stderr }
      }
    },
  }
  for (const name of Object.keys(actions)) {
    tools['mcp__codex_apps__google_drive_' + name] = async (args) => {
      calls.push(name)
      if (!['list_folder_page', 'get_file_metadata', 'fetch'].includes(name)) writes.push(name)
      return { structuredContent: await actions[name](args) }
    }
  }
  const run = (options) => sync({ tools, root, folder, archive, ...options })
  return { path, write, read, add, get, set, items, actions, writes, calls, run }
}

test('Drive mirrors both ways, preserves IDs and old local data, and dry runs never write', async (t) => {
  const { path, write, read, add, get, set, items, writes, run } = await fixture(t)
  await mkdir(path('local/sub'), { recursive: true })
  await write("local/sub/O'Brien.js", 'local')
  const dir = add('remote')
  const upstream = add('文档', Buffer.alloc(72000, 0xf1), dir.id)
  add('empty', '')
  add('same', 'same')
  await write('same', 'same')
  const preview = await run({ dryRun: true })
  assert.equal(preview.applied, 0)
  assert.deepEqual(writes, [])
  await assert.rejects(read('empty'), /ENOENT/)
  await assert.rejects(read('.git/drive-sync-state.json'), /ENOENT/)
  const result = await run()
  assert.deepEqual(result.counts, { download: 2, mkdirDrive: 2, upload: 1, mkdirLocal: 1 })
  assert.equal(await read('empty'), '')
  assert.deepEqual(await readFile(path('remote/文档')), upstream.data)
  const local = get("O'Brien.js", get('sub', get('local').id).id)
  assert.equal(local.data.toString(), 'local')
  await write("local/sub/O'Brien.js", 'updated')
  const oldHash = upstream.sha256_checksum
  set(upstream, 'changed remotely')
  const changed = await run()
  assert.deepEqual(changed.counts, { updateDrive: 1, updateLocal: 1 })
  assert.equal(items.get(local.id).data.toString(), 'updated')
  assert.equal(await read('remote/文档'), 'changed remotely')
  assert.equal(digest(await readFile(path(changed.backup + '/remote/文档'))), oldHash)
  assert.equal((await run({ verifyAll: false })).applied, 0)
  items.delete(get('empty').id)
  await rm(path('same'))
  const removed = await run()
  assert.deepEqual(removed.counts, { trashLocal: 1, trashDrive: 1 })
  assert.equal(await read(removed.backup + '/empty'), '')
  assert.equal(get('same'), undefined)
})

test('Drive stops before any changes on divergent edits or delete versus edit', async (t) => {
  const { path, write, read, add, set, items, writes, run } = await fixture(t)
  const edit = add('edit', 'old'),
    removed = add('gone', 'old')
  await run()
  const baseline = await read('.git/drive-sync-state.json')
  set(edit, 'cloud')
  items.delete(removed.id)
  await write('edit', 'local')
  await write('gone', 'local')
  await write('other', 'would upload')
  const outcome = await run()
  assert.equal(outcome.ok, false)
  assert.deepEqual(
    outcome.conflicts.map((c) => c.path),
    ['edit', 'gone'],
  )
  assert.deepEqual(writes, [])
  assert.equal(await read('edit'), 'local')
  assert.equal(edit.data.toString(), 'cloud')
  assert.equal(await read('.git/drive-sync-state.json'), baseline)
  await rm(path('gone'))
  await write('edit', 'cloud')
  assert.equal((await run()).applied, 1)
})

test('Drive handles whole-folder deletion, keeping a restorable local copy', async (t) => {
  const { path, write, read, add, get, items, run } = await fixture(t)
  const a = add('a'),
    b = add('b')
  add('file', 'one', a.id)
  add('file', 'two', b.id)
  await run()
  items.delete(a.id)
  await rm(path('b'), { recursive: true })
  await write('a/new', 'recent')
  const conflict = await run()
  assert.deepEqual(
    conflict.conflicts.map((c) => c.reason),
    ['directory-deleted-on-other-side'],
  )
  assert.ok(get('b'))
  await rm(path('a/new'))
  await write('a/.env', 'do not touch')
  assert.equal((await run()).conflicts[0].reason, 'directory-has-excluded-children')
  await rm(path('a/.env'))
  const trash = await run()
  assert.deepEqual(trash.counts, { trashLocal: 1, trashDrive: 1 })
  assert.equal(get('b'), undefined)
  assert.equal(get('b', 'archive123').id, b.id)
  assert.equal(await read(trash.backup + '/a/file'), 'one')
  await assert.rejects(read('a/file'), /ENOENT/)
})

test('Drive ignores private files and generated output. Unsafe paths, sharing and symlinks stop the scan', async (t) => {
  const { path, write, add, items, writes, run } = await fixture(t)
  for (const name of [
    '.env.local',
    '.npmrc',
    '._README',
    'prod.pem',
    'credentials.json',
    'id_rsa',
    'service-account.json',
  ]) {
    await write(name, 'private')
  }
  await mkdir(path('node_modules'))
  await write('node_modules/private', 'ignored')
  add('.git')
  add('build')
  add('.env', 'cloud')
  assert.equal((await run()).verifiedEntries, 0)
  assert.deepEqual(writes, [])
  const unsafe = add('../untrusted', 'wrong')
  await assert.rejects(run(), /Unsafe filename/)
  items.delete(unsafe.id)
  const dupe = add('Dup', 'x')
  const second = add('dup', 'y')
  await assert.rejects(run(), /ambiguous/)
  items.delete(second.id)
  dupe.shared = true
  await assert.rejects(run(), /shared/)
  dupe.shared = false
  await symlink(path('.env.local'), path('link'))
  await assert.rejects(run(), /Links and special files/)
  assert.deepEqual(writes, [])
})

test('Drive verifies raw downloads before any write and fails safely on incomplete listings', async (t) => {
  const { path, write, read, add, actions, writes, run } = await fixture(t)
  add('bad.bin', 'abc')
  await write('source', 'local')
  actions.fetch = () => ({ workspace_path: path('.git/HEAD') })
  await assert.rejects(run(), /checksum mismatch/)
  assert.deepEqual(writes, [])
  await assert.rejects(read('bad.bin'), /ENOENT/)
  await assert.rejects(read('.git/drive-sync-state.json'), /ENOENT/)
  actions.list_folder_page = () => ({ files: [], next_page_token: 'again' })
  await assert.rejects(run(), /Repeated Drive page/)
  await assert.rejects(read('.git/drive-sync.lock'), /ENOENT/)
})

test('Drive never trashes an untracked replacement with identical content', async (t) => {
  const { path, add, items, run, writes } = await fixture(t)
  const file = add('example.bin', 'bytes')
  await run()
  await rm(path('example.bin'))
  items.delete(file.id)
  add('example.bin', 'bytes')
  const blocked = await run()
  assert.equal(blocked.conflicts[0].reason, 'drive-item-replaced')
  assert.deepEqual(writes, [])
})

test('Drive aborts if the user edits during transfer staging or a folder is shared', async (t) => {
  const { write, actions, read, items, add, run, writes } = await fixture(t)
  await write('existing', 'before')
  add('incoming', 'cloud')
  const fetch = actions.fetch
  actions.fetch = async (args) => {
    await write('existing', 'live edit')
    return fetch(args)
  }
  await assert.rejects(run(), /local (source )?changed/i)
  assert.equal(await read('existing'), 'live edit')
  await assert.rejects(read('incoming'), /ENOENT/)
  assert.deepEqual(writes, [])
  items.get(folder.id).shared = true
  await assert.rejects(run(), /shared/)
  await write('.git/drive-sync.lock', 'busy')
  await assert.rejects(run(), /sync is active/)
})

test('Drive requires authenticated downloads and refuses in-place XLSX writes without atomic revision checks', async (t) => {
  const { write, add, actions, run, writes } = await fixture(t)
  add('notes.xlsx', 'sample')
  const fetch = actions.fetch
  actions.fetch = () => ({ file_uri: { download_url: 'http://invalid.example/secret' } })
  await assert.rejects(
    run(),
    (e) => e.message.includes('No authenticated file') && !e.message.includes('secret'),
  )
  actions.fetch = fetch
  await run()
  await write('notes.xlsx', 'modified')
  const report = await run()
  assert.equal(report.conflicts[0].reason, 'xlsx-update-requires-atomic-revision')
  assert.deepEqual(writes, [])
})

test('Drive accepts verified Docs viewer URLs for stored binary files and rejects mismatched IDs', async (t) => {
  const { add, run, read } = await fixture(t)
  const first = add('README.md', 'markdown')
  first.url = 'https://docs.google.com/document/d/' + first.id + '/edit?usp=drive_link'
  const slides = add('slides.pptx', 'binary')
  slides.url = 'https://docs.google.com/presentation/u/0/d/' + slides.id + '/edit'
  await run()
  assert.equal(await read('README.md'), 'markdown')
  slides.url = 'https://docs.google.com/presentation/d/mismatch/edit?other=' + slides.id
  await assert.rejects(run(), /Verified Drive URL required/)
})
