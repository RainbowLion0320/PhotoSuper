// Only injected into the bundled editor. Paths never cross this bridge.
;(() => {
  if (window !== window.top || location.href !== 'https://photosuper.invalid/editor') return
  const channel = window.chrome.webview
  const pending = new Map()
  let sequence = 0, reading
  channel.addEventListener('message', ({ data }) => {
    if (Number.isInteger(data.updateProgress)) {
      window.dispatchEvent(new CustomEvent('photosuper-update-progress', { detail: data.updateProgress }))
      return
    }
    if (data.openPending === true) {
      const job = queue.then(() => open('openPending'))
      queue = job.catch(error => call('problem', { message: String(error.message) }).catch(() => {}))
      return
    }
    const job = pending.get(data.id)
    if (!job) return
    pending.delete(data.id)
    if (data.error) job.reject(new Error(data.error))
    else job.resolve(data.value)
  })

  function call(action, args = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence
      pending.set(id, { resolve, reject })
      try {
        channel.postMessage({ ...args, action, id })
      } catch (error) {
        pending.delete(id)
        reject(error)
      }
    })
  }
  // An Explorer launch must not switch tabs under an unfinished edit.
  async function waitForEditor() {
    while (document.querySelector('dialog[open]'))
      await new Promise(resolve => setTimeout(resolve, 80))
  }

  async function open(action, args) {
    if (action === 'openPending') await waitForEditor()
    const files = await call(action, args)
    let opened = false
    for (const file of files) {
      let retained = false
      try {
        if (action === 'openPending' || action === 'ready') await waitForEditor()
        const host = window.photoSuperWindows
        if (file.large) retained = await host.receiveLarge(file.name, file.size, file.token)
        else {
          reading = file.token
          if (!await host.receive(file.name, file.type, file.size)) continue
        }
        if (file.large && !retained) continue
        await call('remember', { token: file.token })
        opened = true
      } catch (error) {
        await call('problem', { message: String(error.message) })
      } finally {
        reading = undefined
        if (!retained) await call('releaseSource', { token: file.token })
      }
    }
    return opened
  }

  // Opening from Explorer and the Open dialog use the same serial transfer.
  let queue = Promise.resolve()
  Object.defineProperty(window, 'photoSuperWinPost', {
    value(action, args) {
      if (['open', 'openLarge', 'openRecent', 'ready'].includes(action)) {
        const job = queue.then(() => open(action, args))
        queue = job.catch(() => {})
        return job
      }
      return call(action, action === 'read' ? { token: reading } : args)
    },
  })
})()
