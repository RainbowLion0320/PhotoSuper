import test from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { createDocument, applyOperation, snapshot } from '../core/document.js'
import { checkedCopy } from '../app/save-copy.js'
import { RecoveryJournal } from '../app/recovery-journal.js'
import { recoveryStore } from '../app/recovery-store.js'
import { makeRecoveryCopy } from '../app/background-save.js'
function mockStore() {
  const records = new Map()
  let enabled = true
  return {
    records,
    enabled: async () => enabled,
    configure: async (v) => {
      enabled = v
    },
    list: async () => Array.from(records.values(), (v) => v.item),
    read: async (item) => records.get(item.id).bytes.slice(),
    write: async (item, bytes) => {
      records.set(item.id, { item, bytes: bytes.slice() })
    },
    remove: async (ids) => {
      for (const id of ids) records.delete(id)
    },
  }
}
function tab(name = 'same.psd') {
  const doc = createDocument(33, 16, '#4c8873')
  return { name, states: [{ doc, revision: {}, step: '打开' }], index: 0, id: doc.layers[0].id }
}
function edit(t, step) {
  const d = snapshot(t.states[t.index].doc)
  t.id = applyOperation(d, {
    op: 'rect',
    x: t.index,
    y: 2,
    width: 5,
    height: 9,
    color: '#1122aa',
    name: step,
  })
  t.index = t.states.push({ doc: d, step, revision: {} }) - 1
}
async function journal(t, props = {}) {
  let now = 1700000000000
  const errors = []
  const state = new RecoveryJournal({
    now: () => now++,
    delay: 60000,
    store: mockStore(),
    encode: checkedCopy,
    error: (e) => errors.push(e.message),
    ...props,
  })
  t.after(() => {
    for (const s of state.tabs.values()) state.cancel(s)
  })
  await state.start()
  return { state, errors }
}
test('two same-named documents never replace each other, old auto copies rotate but named versions stay', async (t) => {
  const { state, errors } = await journal(t)
  const a = tab(),
    b = tab()
  const named = await state.snapshot(a, 'V1')
  for (const key of ['One', 'Two', 'Three']) {
    edit(a, key)
    state.track(a, true)
    await state.flush(a)
  }
  edit(b, 'Other document')
  state.track(b, true)
  await state.flush(b)
  assert.deepEqual(
    state.records.map((r) => r.label),
    ['Other document', 'Three', 'Two', 'V1'],
  )
  assert.equal(state.outstanding(), 0)
  const restart = (await journal(t, { store: state.store })).state
  assert.equal(restart.outstanding(), 2)
  const m = restart.records.find((r) => r.label === 'Three')
  const loaded = await restart.restore(m)
  assert.equal(loaded.doc.layers.length, 4)
  assert.equal(loaded.id, loaded.doc.layers.at(-1).id)
  assert.equal(loaded.doc.layers.at(-1).name, 'Three')
  await state.clean(a, true)
  assert.deepEqual(
    state.records.map((r) => r.label),
    ['Other document', 'V1'],
  )
  const record = state.store.records.get(named.id)
  record.bytes[60] ^= 1
  await assert.rejects(() => state.restore(named), /校验失败/)
  assert.deepEqual(errors, [])
})
test('restore all groups by family, try older valid backups and never prune previous sessions', async (t) => {
  const { state } = await journal(t)
  const tabs = [tab(), tab(), tab('broken.psb')]
  for (const [i, current] of tabs.entries()) {
    for (const suffix of ['before', 'after']) {
      edit(current, i + '-' + suffix)
      state.track(current, true)
      await state.flush(current)
    }
  }
  await state.snapshot(tabs[0], 'Named')
  for (const m of state.records) {
    if (m.label === '0-after' || m.label.startsWith('2-')) state.store.records.get(m.id).bytes[64] ^= 1
  }
  const { state: restart } = await journal(t, { store: state.store })
  assert.equal(restart.outstanding(), 3)
  const loaded = []
  const done = await restart.recoverPending(({ doc }, item) => {
    const next = tab(item.name)
    assert.equal(doc.layers.at(-1).name, item.label)
    loaded.push({ title: item.label, next })
    return next
  })
  assert.deepEqual(loaded.map((o) => o.title), ['1-after', '0-before'])
  assert.deepEqual([done.restored, done.older, done.failed.length], [2, 1, 1])
  assert.equal(done.failed[0].name, 'broken.psb')
  assert.equal(restart.outstanding(), 2)
  for (const { next } of loaded) {
    restart.resolve(next)
    await restart.clean(next, true)
  }
  assert.equal(restart.outstanding(), 2)
  assert.equal(state.store.records.size, 7)
  const cancelled = await restart.recoverPending(() => assert.fail('cancelled'), null, AbortSignal.abort())
  assert.equal(cancelled.restored, 0)
})
test('Windows combines paginated snapshots and legacy entries while retaining user preferences', async () => {
  const old = mockStore()
  await old.configure(false)
  await old.write({ id: 'old' }, Uint8Array.of(3, 4))
  let enabled, calls = 0
  const removed = []
  const store = recoveryStore({
    recoveryPages: true,
    recovery: async (step, args) => {
      if (step === 'enabled') return enabled
      if (step === 'configure') enabled = args.enabled
      if (step === 'remove') removed.push(...args.ids)
      if (step === 'list' || step === 'more') {
        calls++
        return { entries: [{ id: step }], more: step === 'list', skipped: 1 }
      }
    },
    readRecovery: (id) => id,
  }, old)
  assert.equal(await store.enabled(), false)
  assert.equal(enabled, false)
  const [items] = await Promise.all([store.list(), store.list()])
  assert.equal(calls, 2)
  assert.deepEqual(items.map((i) => i.id), ['list', 'more', 'old'])
  assert.equal(await store.read(items[1]), 'more')
  assert.deepEqual(await store.read(items[2]), Uint8Array.of(3, 4))
  assert.match(store.notice, /^2 /)
  await store.remove(['more', 'old'])
  assert.deepEqual(removed, ['more'])
  assert.equal(old.records.size, 0)
})
test('a short write cannot remove an older backup and a failed manual write is reported', async (t) => {
  const { state, errors } = await journal(t)
  const a = tab()
  edit(a, 'before')
  state.track(a, true)
  await state.flush(a)
  const write = state.store.write
  state.store.write = async () => {
    throw Error('磁盘空间不足')
  }
  edit(a, 'failed')
  state.track(a, true)
  await state.flush(a)
  assert.deepEqual(errors, ['磁盘空间不足'])
  assert.equal((await state.restore(state.records[0])).doc.layers.length, 2)
  await assert.rejects(() => state.snapshot(a, 'important'), /磁盘/)
  state.store.write = write
  await state.flush(a)
  assert.equal(state.records[0].label, 'failed')
  assert.equal(state.records.length, 2)
})
test('closing during an IPC transfer removes the late draft but retains pinned copies', async (t) => {
  const { state } = await journal(t)
  const a = tab()
  const manual = await state.snapshot(a, 'Keep')
  let resume, signal
  const paused = new Promise((resolve) => {
    resume = resolve
  })
  const entered = new Promise((resolve) => {
    signal = resolve
  })
  const write = state.store.write
  state.store.write = async (...args) => {
    signal()
    await paused
    await write(...args)
  }
  edit(a, 'after')
  state.track(a, true)
  const inProgress = state.flush(a)
  await entered
  const closed = state.clean(a, true)
  resume()
  await Promise.all([inProgress, closed])
  assert.equal(state.tabs.size, 0)
  assert.deepEqual(
    (await state.store.list()).map((item) => item.id),
    [manual.id],
  )
})
test('pause and resume applies only to autosave, no duplicate copies for repeated headers or a transient selection', async (t) => {
  const { state } = await journal(t)
  const a = tab()
  await state.configure(false)
  edit(a, 'draft')
  state.track(a, true)
  await state.flush(a)
  assert.equal(state.records.length, 0)
  await state.snapshot(a, 'Pinned')
  await state.configure(true)
  state.track(a, true)
  await state.flush(a)
  const revision = a.states[a.index].revision
  a.index = a.states.push({ ...a.states[a.index], revision, step: 'selection' }) - 1
  state.track(a, true)
  await state.flush(a)
  assert.deepEqual(
    state.records.map((r) => r.label),
    ['draft', 'Pinned'],
  )
  state.track(a, false)
  await state.clean(a)
  assert.deepEqual(
    state.records.map((r) => r.label),
    ['Pinned'],
  )
  const abort = new AbortController()
  abort.abort()
  await assert.rejects(makeRecoveryCopy(a.states[0].doc, abort.signal), { name: 'AbortError' })
})
test('when a queued document changes during save, the newer version is also captured', async (t) => {
  const log = []
  const encode = async (d) => {
    log.push(d.layers.length)
    return checkedCopy(d)
  }
  const { state } = await journal(t, { encode })
  const a = tab()
  let resume, signal
  const pause = new Promise((res) => {
      resume = res
    }),
    entered = new Promise((res) => {
      signal = res
    })
  const write = state.store.write
  state.store.write = async (...args) => {
    signal()
    await pause
    await write(...args)
  }
  edit(a, 'one')
  state.track(a, true)
  const run = state.flush(a)
  await entered
  edit(a, 'two')
  state.track(a, true)
  const latest = state.flush(a)
  resume()
  await Promise.all([run, latest])
  assert.ok(state.tabs.get(a).timer)
  await state.flush(a)
  assert.deepEqual(log, [2, 3])
  assert.deepEqual(
    state.records.map((r) => r.label),
    ['two', 'one'],
  )
})
