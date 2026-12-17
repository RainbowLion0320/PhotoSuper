// Browser storage lives in the editor's own origin. The native WebView uses
// an ephemeral website data store, so the Mac bridge owns a separate vault.
function webStore() {
  let opening
  function connect() {
    if (opening) return opening
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open('PhotoSuperRecovery', 1)
      request.onupgradeneeded = () => {
        const db = request.result
        db.createObjectStore('entries', { keyPath: 'id' })
        db.createObjectStore('images')
        db.createObjectStore('settings')
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          opening = null
        }
        resolve(db)
      }
      request.onerror = () => {
        opening = null
        reject(request.error)
      }
      request.onblocked = () => reject(Error('请关闭旧版编辑器后重试'))
    })
    return opening
  }
  async function run(tables, mode, task) {
    const db = await connect()
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(tables, mode)
      tx.onabort = () =>
        reject(
          tx.error?.name === 'QuotaExceededError'
            ? Error('浏览器本地空间不足，未写入恢复副本')
            : tx.error || Error('本地存储操作已中止'),
        )
      try {
        const request = task(...tables.map((name) => tx.objectStore(name)))
        tx.oncomplete = () => resolve(request?.result)
      } catch (e) {
        tx.abort()
        reject(e)
      }
    })
  }
  return {
    native: false,
    list: () => run(['entries'], 'readonly', (entries) => entries.getAll()),
    enabled: async () => (await run(['settings'], 'readonly', (s) => s.get('enabled'))) !== false,
    configure: (v) => run(['settings'], 'readwrite', (s) => s.put(v, 'enabled')),
    write: (entry, bytes) =>
      run(['entries', 'images'], 'readwrite', (entries, images) => {
        images.add(new Blob([bytes], { type: 'image/vnd.adobe.photoshop' }), entry.id)
        return entries.add(entry)
      }),
    async read(entry) {
      const blob = await run(['images'], 'readonly', (images) => images.get(entry.id))
      if (!blob || blob.size !== entry.size) throw Error('找不到完整的本地版本，原稿不受影响')
      return new Uint8Array(await blob.arrayBuffer())
    },
    remove: (ids) =>
      run(['entries', 'images'], 'readwrite', (entries, images) => {
        for (const id of ids) {
          images.delete(id)
          entries.delete(id)
        }
      }),
  }
}
// Existing Windows builds kept their versions in IndexedDB. Continue
// reading those entries, but use the independent local store for new saves.
// Never copy or delete an old version merely because a new host is running.
export function recoveryStore(host, legacy) {
  if (!host?.recovery) return webStore()
  const call = host.recovery
  const native = {
    native: true,
    list: () => call('list'),
    enabled: () => call('enabled'),
    configure: (enabled) => call('configure', { enabled }),
    write: (entry, bytes) => host.writeRecovery(entry, bytes),
    read: (entry) => host.readRecovery(entry.id, entry.size),
    remove: (ids) => call('remove', { ids }),
  }
  if (!host.recoveryPages) return native
  legacy ??= webStore()
  const old = new Set()
  let listing
  async function list() {
    const records = []
    let page = await native.list(), skipped = 0
    for (;;) {
      records.push(...page.entries)
      skipped += page.skipped
      if (!page.more) break
      page = await call('more')
    }
    const warnings = []
    if (skipped) warnings.push(skipped + ' 份本地记录缺失或损坏，请检查恢复目录')
    const current = new Set(records.map((m) => m.id))
    try {
      const entries = await legacy.list()
      for (const row of entries) if (!current.has(row.id)) {
        old.add(row.id)
        records.push({ ...row, legacy: true })
      }
    } catch {
      warnings.push('旧版浏览器存储暂时不可用')
    }
    for (const id of current) old.delete(id)
    store.notice = warnings.join(' · ')
    return records
  }
  const store = {
    ...native,
    list: () => (listing ??= list().finally(() => { listing = undefined })),
    async enabled() {
      const enabled = await native.enabled()
      if (typeof enabled === 'boolean') return enabled
      let before
      try {
        before = await legacy.enabled()
      } catch {
        // A failed settings lookup must not re-enable recovery without consent.
        return false
      }
      await native.configure(before)
      return before
    },
    read: (item) => item.legacy ? legacy.read(item) : native.read(item),
    async remove(ids) {
      const previous = ids.filter((id) => old.has(id))
      const current = ids.filter((id) => !old.has(id))
      if (current.length) await native.remove(current)
      if (previous.length) {
        await legacy.remove(previous)
        for (const id of previous) old.delete(id)
      }
    },
  }
  return store
}
