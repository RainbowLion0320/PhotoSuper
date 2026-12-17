// Keep browser-selected File objects in memory only. Desktop imports are
// owned by the host, so an imported 512 MiB Blob never stays here.
export function recentStore(host) {
  let files = []
  let paused = false
  let serial = 0
  const native = host?.recent ? host : null
  const snapshot = async (step = 'list', token) => {
    const local = files.find((f) => f.token === token)
    const action = local ? 'list' : step
    const state = native ? await native.recent(action, local ? undefined : token) : { items: [] }
    if (native) paused = state.paused
    else if (step === 'pause' || step === 'resume') paused = step === 'pause'
    if (step === 'clear') files = []
    if (local && step === 'remove') files = files.filter((f) => f !== local)
    if (local && step === 'pin') {
      if (!local.pinned && files.filter((f) => f.pinned).length >= 8) throw Error('本次会话最多固定 8 份文稿')
      local.pinned = !local.pinned
    }
    const items = [...files, ...state.items].sort((a, b) => Number(b.pinned) - Number(a.pinned))
    return { items, paused, damaged: state.damaged, native: !!native }
  }

  async function remember(file) {
    if (!file?.name || file.large) return
    if (native) {
      try {
        paused = (await native.recent('status')).paused
      } catch {
        return
      }
    }
    if (paused) return
    const entry = files.find((x) => x.file === file) || {
      name: file.name,
      token: 'session-' + ++serial,
      pinned: false,
      folder: file.webkitRelativePath?.split('/').at(-2) || '',
      file,
    }
    files = [entry, ...files.filter((x) => x !== entry)]
    if (files.length > 24) {
      for (let i = files.length - 1; i >= 0; i--) {
        if (!files[i].pinned) {
          files.splice(i, 1)
          break
        }
      }
    }
  }

  async function open(item, large, read) {
    if (!item.file) return native.openRecent(item.token, large)
    if (!files.includes(item)) throw Error('最近文件已变更')
    return read(item.file, large)
  }

  return { snapshot, remember, open }
}
