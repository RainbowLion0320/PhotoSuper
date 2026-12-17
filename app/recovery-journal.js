import { flatten, openDocument, withGroupState } from '../core/document.js'
import { check } from '../core/surface.js'

function sessionID() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  return Array.from(
    bytes,
    (n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0'),
  ).join('')
}
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const maxFile = 512 * 1024 * 1024
const byDate = (a, b) => b.created - a.created
const label = (value, limit = 180) =>
  String(value || '')
    .trim()
    .replace(/[\x00-\x1f]/g, ' ')
    .slice(0, limit)
async function digest(bytes) {
  const data = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(data), (n) => n.toString(16).padStart(2, '0')).join('')
}
function valid(m) {
  return (
    m?.version === 1 &&
    uuid.test(m.id) &&
    uuid.test(m.family) &&
    typeof m.automatic === 'boolean' &&
    Number.isSafeInteger(m.size) &&
    m.size > 0 &&
    m.size <= maxFile &&
    Number.isSafeInteger(m.created) &&
    Number.isSafeInteger(m.width) &&
    Number.isSafeInteger(m.height) &&
    [1, 8, 16, 32].includes(m.depth) &&
    m.created > 0 &&
    m.created <= 8640000000000000 &&
    typeof m.name === 'string' &&
    typeof m.label === 'string' &&
    typeof m.mode === 'string' &&
    /^[0-9a-f]{64}$/.test(m.hash)
  )
}
function capture(t) {
  const { doc, step, revision } = t.states[t.index]
  const layer = flatten(doc.layers).findIndex((l) => l.id === t.id)
  return { doc: withGroupState(doc, t.closed), step, revision, layer, name: t.name }
}

// One serial writer for all tabs. Queue identifiers refer to history revisions,
// not paths or names. A late result cannot reinstate a closed or saved draft.
export class RecoveryJournal {
  constructor({
    store,
    encode,
    preview = () => '',
    change = () => {},
    error = () => {},
    delay = 15000,
    maxWait = 60000,
    now = Date.now,
  }) {
    this.store = store
    this.encode = encode
    this.preview = preview
    this.change = change
    this.error = error
    this.delay = delay
    this.maxWait = maxWait
    this.now = now
    this.queue = Promise.resolve()
    this.records = []
    this.resolved = new Set()
    this.tabs = new Map()
    this.enabled = false
    this.available = false
  }
  async start() {
    this.enabled = await this.store.enabled()
    await this.refresh()
    this.available = true
    for (const [t, s] of this.tabs) if (s.dirty) this.track(t, true)
    this.change()
  }
  async refresh() {
    this.records = (await this.store.list()).filter(valid).sort(byDate)
    this.change()
    return this.records
  }
  serial(fn) {
    const op = this.queue.then(fn)
    this.queue = op.catch(() => {})
    return op
  }
  watch(t) {
    if (!this.tabs.has(t)) this.tabs.set(t, { family: sessionID() })
    return this.tabs.get(t)
  }
  cancel(s) {
    clearTimeout(s.timer)
    s.timer = null
    s.first = null
    s.controller?.abort()
    s.controller = null
    s.requested = null
  }
  async configure(enabled) {
    await this.store.configure(enabled)
    this.enabled = enabled
    for (const [t, s] of this.tabs) {
      this.cancel(s)
      if (enabled && s.dirty) this.track(t, true)
    }
    this.change()
  }
  track(t, dirty) {
    const s = this.watch(t)
    s.dirty = dirty
    if (!dirty || !this.enabled || !this.available) {
      this.cancel(s)
      return
    }
    const next = t.states[t.index].revision
    if (s.requested === next) return
    s.requested = next
    clearTimeout(s.timer)
    s.timer = null
    if (s.latest === next && !s.controller) return
    s.first ??= this.now()
    const time = Math.max(0, Math.min(this.delay, s.first + this.maxWait - this.now()))
    s.timer = setTimeout(() => this.flush(t), time)
  }
  flush(t) {
    const s = this.tabs.get(t)
    if (!s?.dirty || !this.enabled || !this.available) return this.queue
    clearTimeout(s.timer)
    s.timer = null
    s.first = null
    if (s.pending) return s.pending
    const run = this.serial(async () => {
      if (!s.dirty || !this.enabled || this.tabs.get(t) !== s) return
      const state = capture(t)
      if (s.latest === state.revision) return
      const controller = (s.controller = new AbortController())
      this.change()
      try {
        const entry = await this.write(s, state, null, controller.signal)
        if (!entry || controller.signal.aborted) return
        s.error = null
        s.latest = state.revision
        s.last = entry.created
        const older = this.records.filter((m) => m.family === s.family && m.automatic && m.id !== entry.id)
        // Prune only after the new copy is committed. Named snapshots and
        // unresolved drafts from other documents or sessions are never evicted.
        await this.removeNow(older.slice(1).map((m) => m.id))
        return entry
      } catch (e) {
        if (!controller.signal.aborted) {
          s.error = e.message
          this.error(e)
        }
      } finally {
        if (s.controller === controller) s.controller = null
      }
    })
    s.pending = run.finally(() => {
      s.pending = null
      this.change()
      // An edit may have become due while the previous save was running.
      if (s.dirty && s.requested && s.requested !== s.latest && !s.timer && !s.error && this.tabs.has(t))
        this.trackAgain(t, s)
    })
    return s.pending
  }
  trackAgain(t, s) {
    s.requested = null
    this.track(t, true)
  }
  snapshot(t, title) {
    const name = label(title, 90)
    check(name, '请输入版本名称')
    const state = capture(t),
      s = this.watch(t)
    return this.serial(() => this.write(s, state, name))
  }
  async write(s, state, title, signal) {
    const { doc, layer } = state
    const { bytes, thumbnail, worker } = await this.encode(doc, signal)
    if (signal?.aborted) return
    check(bytes.length && bytes.length <= maxFile, '恢复文件超过本地读取上限')
    const item = {
      version: 1,
      id: sessionID(),
      family: s.family,
      name: label(state.name) || '未命名.psd',
      created: this.now(),
      automatic: title == null,
      label: title ?? label(state.step),
      layer,
      width: doc.width,
      height: doc.height,
      mode: doc.mode,
      depth: doc.depth,
      psb: !!doc.psb,
      size: bytes.length,
      hash: await digest(bytes),
      thumb: this.preview(thumbnail),
      worker: !!worker,
    }
    if (signal?.aborted) return
    await this.store.write(item, bytes)
    if (signal?.aborted) {
      await this.store.remove([item.id])
      return
    }
    this.records.unshift(item)
    this.change()
    return item
  }
  async bytes(item) {
    check(valid(item), '版本信息不完整')
    const data = await this.store.read(item)
    check(data.length === item.size && (await digest(data)) === item.hash, '版本校验失败，未打开损坏的副本')
    return data
  }
  async restore(item) {
    const doc = openDocument(await this.bytes(item))
    check(
      doc.width === item.width &&
        doc.height === item.height &&
        doc.depth === item.depth &&
        doc.mode === item.mode &&
        !!doc.psb === item.psb,
      '副本与原版本信息不一致',
    )
    return { doc, id: flatten(doc.layers)[item.layer]?.id }
  }
  async removeNow(ids) {
    if (!ids.length) return
    check(
      ids.every((id) => uuid.test(id)),
      '无效的副本编号',
    )
    await this.store.remove(ids)
    const set = new Set(ids)
    this.records = this.records.filter((m) => !set.has(m.id))
    this.change()
  }
  remove(item) {
    return this.serial(async () => {
      await this.removeNow([item.id])
      const s = [...this.tabs.values()].find((s) => s.family === item.family)
      if (s && s.last === item.created && item.automatic) {
        s.last = s.latest = null
        this.change()
      }
    })
  }
  clean(t, close = false) {
    const s = this.tabs.get(t)
    if (!s) return this.queue
    this.cancel(s)
    s.dirty = false
    s.last = s.latest = s.error = null
    if (close) this.tabs.delete(t)
    return this.serial(() =>
      this.removeNow(this.records.filter((m) => m.family === s.family && m.automatic).map((m) => m.id)),
    ).catch(this.error)
  }
  pending() {
    const live = new Set([...this.tabs.values()].map((s) => s.family))
    const opened = new Set([...this.tabs.values()].map((s) => s.recovered?.id))
    const groups = new Map()
    for (const item of this.records) {
      if (!item.automatic || live.has(item.family)) continue
      if (!groups.has(item.family)) groups.set(item.family, [])
      groups.get(item.family).push(item)
    }
    return [...groups.values()].filter(([latest]) => !opened.has(latest.id) && !this.resolved.has(latest.id))
  }
  outstanding() {
    return this.pending().length
  }
  recovered(t, item) {
    if (!item.automatic) return
    this.watch(t).recovered = item
    this.change()
  }
  resolve(t) {
    const item = this.tabs.get(t)?.recovered
    if (!item) return
    // A successful project save acknowledges this revision only. Keep all
    // previous-session files, especially when a newer draft still exists.
    this.resolved.add(item.id)
    return item.id
  }
  async recoverPending(open, progress, signal) {
    const groups = this.pending()
    const result = { restored: 0, older: 0, failed: [] }
    for (const items of groups) {
      let issue, loaded
      for (const item of items) {
        if (signal?.aborted) return result
        progress?.(item, result, groups.length)
        try {
          loaded = await this.restore(item)
        } catch (error) {
          issue = error.message
          continue
        }
        if (signal?.aborted) return result
        const t = open(loaded, item)
        this.recovered(t, item)
        if (item !== items[0]) result.older++
        result.restored++
        break
      }
      if (!loaded) result.failed.push({ name: items[0].name, error: issue })
    }
    return result
  }
}
