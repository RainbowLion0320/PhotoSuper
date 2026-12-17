// Shared by the two desktop hosts. Injected into the bundled top-level
// page only. Limit the size of each message even for very large PSBs.
;(() => {
  const windows = window.photoSuperWinPost
  const post = windows || ((action, data = {}) =>
    window.webkit.messageHandlers.photoSuper.postMessage({ action, ...data }))
  const chunkSize = 768 * 1024
  let saving = false
  let opening = false
  let lastStatus = null
  let fontList

  async function readFaces(refresh) {
    const faces = []
    for (;;) {
      const page = await post('fontFaces', { offset: faces.length, refresh: !!refresh && !faces.length })
      if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.total) ||
          page.items.length > 256 || page.total < page.items.length + faces.length)
        throw new Error('无法读取本机字体列表')
      faces.push(...page.items)
      if (faces.length === page.total) return faces
      if (!page.items.length) throw new Error('本机字体列表不完整，请刷新')
    }
  }
  function fontFaces(refresh = false) {
    if (!fontList || refresh) {
      const result = readFaces(refresh)
      fontList = result
      result.catch(() => { if (fontList === result) fontList = null })
    }
    return fontList
  }

  async function writeFile(name, input, project) {
    if (saving) throw new Error('正在保存另一个文件')
    saving = true
    let started = false
    try {
      const blob = input instanceof Blob ? input : new Blob([input])
      if (!blob.size) throw new Error('无法保存空文件')
      started = await post(project ? 'beginProject' : 'begin', { name, size: blob.size, ...project })
      if (!started) return false
      for (let offset = 0; offset < blob.size; offset += chunkSize) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer())
        let binary = ''
        for (let i = 0; i < bytes.length; i += 16384) {
          binary += String.fromCharCode(...bytes.subarray(i, i + 16384))
        }
        await post('write', { chunk: btoa(binary) })
      }
      const result = await post('finish')
      return project ? result : true
    } catch (error) {
      if (started) await post('cancel').catch(() => {})
      throw error
    } finally {
      saving = false
    }
  }

  // The caller sends bounded chunks. Do not retain the archive in a Blob
  // or expose a filesystem path to the editor or its workers.
  async function saveArchive(name, produce, signal) {
    if (saving) throw new Error('正在保存另一个文件')
    saving = true
    let started = false
    let bytes = 0
    const check = () => {
      if (signal?.aborted) throw new DOMException('已取消迁移', 'AbortError')
    }
    try {
      check()
      started = await post('beginArchive', { name })
      if (!started) return null
      check()
      const report = await produce(async (data) => {
        for (let offset = 0; offset < data.length; offset += chunkSize) {
          check()
          const block = data.subarray(offset, offset + chunkSize)
          let binary = ''
          for (let i = 0; i < block.length; i += 16384)
            binary += String.fromCharCode(...block.subarray(i, i + 16384))
          await post('write', { chunk: btoa(binary) })
          bytes += block.length
        }
      })
      check()
      if (bytes !== report.bytes) throw new Error('迁移包写入不完整')
      await post('finishArchive', { size: bytes })
      return report
    } catch (error) {
      if (started) await post('cancel').catch(() => {})
      throw error
    } finally {
      saving = false
    }
  }

  // Color catalog IDs are short lived and separate from document tokens.
  // The native host validates the signature, size and location on each read.
  async function colorProfile({ token, name, size }) {
    if (typeof token !== 'string' || !/^[^\\/]+\.(csf|icm|icc)$/i.test(name) ||
      !Number.isSafeInteger(size) || size < 132 || size > 68 * 1024 * 1024)
      throw new Error('本机颜色配置条目无效')
    const parts = []
    for (let offset = 0; offset < size; offset += chunkSize) {
      const count = Math.min(chunkSize, size - offset)
      const data = atob(await post('colorProfileChunk', { token, offset, count }))
      if (data.length !== count) throw new Error('本机颜色配置读取不完整')
      const bytes = new Uint8Array(count)
      for (let i = 0; i < count; i++) bytes[i] = data.charCodeAt(i)
      parts.push(bytes)
    }
    return new File(parts, name)
  }

  // A pending read can only originate in the OS or a native file picker.
  // Filesystem paths are never accepted from JavaScript.
  async function receive(name, type, size) {
    const parts = []
    let bytesRead = 0
    while (bytesRead < size) {
      const binary = atob(await post('read'))
      if (!binary.length) throw new Error('读取文件时遇到意外结尾')
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
      bytesRead += bytes.length
      parts.push(bytes)
    }
    if (bytesRead !== size) throw new Error('文件大小已改变，请重新打开')
    const file = new File(parts, name, { type })
    parts.length = 0
    return (await window.photoSuperOpen(file)) !== false
  }

  // Bound both the literal payload and the total bytes copied per native
  // call. A mask edit can interleave thousands of tiny PackBits rows with
  // unmodified source spans. Preserve ordering without reading them into
  // JS. The staging view is not reused until its message is acknowledged.
  function* writeParts(parts) {
    const batchLimit = 4 * 1024 * 1024
    let staging, ops = [], used = 0, length = 0
    function packet() {
      const batch = { ops, length, data: used ? staging.subarray(0, used) : null }
      ops = []
      length = used = 0
      return batch
    }
    for (const part of parts) {
      const literal = part instanceof Uint8Array
      let pos = 0
      while (pos < part.length) {
        const count = Math.min(part.length - pos, batchLimit - length, literal ? chunkSize - used : Infinity)
        const offset = literal ? -1 : part.start + pos
        if (literal) {
          staging ??= new Uint8Array(chunkSize)
          staging.set(part.subarray(pos, pos + count), used)
          used += count
        }
        const end = ops.length
        if (end && (literal ? ops[end - 2] === -1 : ops[end - 2] >= 0 && ops[end - 2] + ops[end - 1] === offset))
          ops[end - 1] += count
        else ops.push(offset, count)
        length += count
        pos += count
        if (used === chunkSize || length === batchLimit || ops.length === 2048) yield packet()
      }
    }
    if (length) yield packet()
  }

  // The native host alone resolves paths and owns open handles. Use an
  // opaque token for lazy reads and copy unmodified spans on the host.
  async function receiveLarge(name, size, token) {
    // Connected regions can be open in several independent tabs. Borrow
    // the same source until the very last tab is closed on either host.
    let references = 0
    const file = {
      name,
      size,
      large: true,
      retain() {
        references++
      },
      release() {
        if (!references || --references) return
        return post('releaseSource', { token }).catch(() => {})
      },
      async archiveDigest(offset, size, signal, progress) {
        let result, finished = false
        try {
          const step = 4 * 1024 * 1024
          for (let i = 0; i < size; i += step) {
            if (signal?.aborted) throw new DOMException('取消校验', 'AbortError')
            const count = Math.min(step, size - i)
            result = await post('archiveDigest', { token, offset:offset+i, count, begin: !i, end:i+count === size })
            progress(count)
          }
          finished = true
          return result
        } finally {
          if (!finished) await post('clearDigest', {token}).catch(()=>{})
        }
      },
      async read(offset, length) {
        const data = new Uint8Array(length)
        for (let i = 0; i < length; i += chunkSize) {
          const count = Math.min(chunkSize, length - i)
          const text = atob(await post('source', { token, offset: offset + i, count }))
          if (text.length !== count) throw Error('原稿区段不完整')
          for (let j = 0; j < count; j++) data[i + j] = text.charCodeAt(j)
        }
        return data
      },
      async saveParts(filename, plan, signal, progress) {
        if (saving) throw Error('正在保存另一个文件')
        saving = true
        let started = false
        try {
          await post('verifySource', { token })
          started = await post('begin', { name: filename, size: plan.size })
          if (!started) return false
          let written = 0
          for (const { ops, data, length } of writeParts(plan.parts)) {
            if (signal?.aborted) throw Error('已取消存储')
            let text = ''
            if (data)
              for (let j = 0; j < data.length; j += 16384)
                text += String.fromCharCode(...data.subarray(j, j + 16384))
            if (ops.length > 2) await post('regionBatch', { token, ops, chunk: btoa(text) })
            else if (data) await post('write', { chunk: btoa(text) })
            else await post('copyRange', { token, offset: ops[0], count: length })
            written += length
            progress?.(written / plan.size)
          }
          await post('verifySource', { token })
          if (signal?.aborted) throw Error('已取消存储')
          await post('finish')
          return true
        } catch (e) {
          if (started) await post('cancel').catch(() => {})
          throw e
        } finally {
          saving = false
        }
      },
    }
    await window.photoSuperOpen(file)
    return references > 0
  }
  const board = (step, data) => post('clipboard', { step, ...data })
  async function copyImage(data) {
    const [blob, revision] = await Promise.all([data, windows ? board('revision') : undefined])
    await board('start', { size: blob.size, ...(windows ? { revision } : {}) })
    try {
      for (let offset = 0; offset < blob.size; offset += chunkSize) {
        const bytes = new Uint8Array(await blob.slice(offset, offset + chunkSize).arrayBuffer())
        let s = ''
        for (let i = 0; i < bytes.length; i += 16384)
          s += String.fromCharCode(...bytes.subarray(i, i + 16384))
        await board('chunk', { chunk: btoa(s) })
      }
      await board('commit')
    } catch (error) {
      await board('cancel').catch(() => {})
      throw error
    }
  }
  async function pasteImage() {
    const result = await board('inspect')
    if (result.kind !== 'png') return result.kind
    const parts = []
    try {
      if (result.size < 1 || result.size > 192 * 1024 * 1024) throw Error('剪贴板图像大小无效')
      for (let size = 0; size < result.size; ) {
        const s = atob(await board('read'))
        if (!s.length || size + s.length > result.size) throw Error('读取剪贴板失败')
        const bytes = new Uint8Array(s.length)
        for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i)
        parts.push(bytes)
        size += s.length
      }
    } catch (error) {
      if (windows) await board('end').catch(() => {})
      throw error
    }
    return new Blob(parts, { type: 'image/png' })
  }
  const recovery = (step, data) => post('recovery', { step, ...data })
  async function writeRecovery(entry, bytes) {
    await recovery('begin', { entry })
    try {
      for (let i = 0; i < bytes.length; i += chunkSize) {
        const row = bytes.subarray(i, i + chunkSize)
        let s = ''
        for (let j = 0; j < row.length; j += 16384) s += String.fromCharCode(...row.subarray(j, j + 16384))
        await recovery('write', { chunk: btoa(s) })
      }
      await recovery('finish')
    } catch (e) {
      await recovery('cancel').catch(() => {})
      throw e
    }
  }
  async function readRecovery(id, length) {
    const size = await recovery('load', windows ? { entryId: id } : { id })
    try {
      if (size !== length || size < 1 || size > 512 * 1024 * 1024) throw Error('副本长度与记录不符')
      const bytes = new Uint8Array(size)
      for (let i = 0; i < size; ) {
        const block = atob(await recovery('read'))
        if (!block.length || block.length + i > size) throw Error('副本数据不完整')
        for (let j = 0; j < block.length; j++) bytes[i++] = block.charCodeAt(j)
      }
      return bytes
    } finally {
      await recovery('end')
    }
  }
  const status = (title, dirty, activeDirty = dirty, otherDirty = 0) => {
    const next = [String(title), Boolean(dirty), Boolean(activeDirty), otherDirty]
    if (lastStatus && next.every((value, index) => lastStatus[index] === value)) return
    lastStatus = next
    return post('status', { title: next[0], dirty: next[1], activeDirty: next[2], otherDirty })
  }
  async function open(large = false) {
    if (opening) return false
    opening = true
    try {
      return await post(large ? 'openLarge' : 'open')
    } finally {
      opening = false
    }
  }
  Object.defineProperty(window, windows ? 'photoSuperWindows' : 'photoSuperMac', {
    value: Object.freeze({
      open,
      recent: (step = 'list', token) => post('recent', { step, ...(token ? { token } : {}) }),
      openRecent: (token, large = false) => post('openRecent', { token, large }),
      save: (name, input) => writeFile(name, input),
      saveArchive,
      status,
      receive,
      receiveLarge,
      colorProfiles: () => post('colorProfiles'),
      colorProfile,
      fontFaces,
      fontMissing: (name, characters) => post('fontMissing', { name, characters }),
      fonts: async () => {
        const faces = await fontFaces().catch(() => null)
        return faces?.length ? faces.map((f) => f.name) : post('fonts')
      },
      copyImage,
      pasteImage,
      recovery,
      writeRecovery,
      readRecovery,
      ...(windows ? {
        tracksClipboard: true,
        recoveryPages: true,
        saveProject: (name, input, psb, token = '') => writeFile(name, input, { psb, token }),
        forgetProject: (token) => post('forgetProject', { token }),
        finishClose: () => post('finishClose'),
        update: (step) => post('update', { step }),
      } : {
        updatePage: () => post('updatePage'),
        updatesAtLaunch: (enabled) => post('updatesAtLaunch', typeof enabled === 'boolean' ? { enabled } : {}),
        menuKeys: (keys) => post('menuKeys', { keys }),
        segment: (data) => post('segment', data),
      }),
    }),
  })

  // Defer "Open With" until the editor has mounted its callbacks.
  const ready = () => {
    if (typeof window.photoSuperOpen === 'function' && typeof window.photoSuperCommand === 'function') {
      post('ready')
    } else setTimeout(ready, 100)
  }
  window.addEventListener('DOMContentLoaded', ready, { once: true })
})()
