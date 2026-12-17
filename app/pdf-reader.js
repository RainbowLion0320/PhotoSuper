// Each open dialog has its own cancellable WASM heap. Only a bounded
// preview or an explicit final raster crosses into the editing process.
export async function startPdf(bytes, password) {
  const url = URL.createObjectURL(new Blob([pdfReaderSource()], { type: 'text/javascript' }))
  let worker,
    serial = 0,
    closed = false
  const pending = new Map()
  function close(reason = 'PDF 导入已取消') {
    if (closed) return
    closed = true
    worker?.terminate()
    URL.revokeObjectURL(url)
    for (const { reject } of pending.values()) reject(Error(reason))
    pending.clear()
  }
  async function call(action, args) {
    if (closed) throw Error('PDF 会话已关闭')
    return new Promise((resolve, reject) => {
      const id = ++serial
      pending.set(id, { resolve, reject })
      try {
        worker.postMessage({ id, action, args })
      } catch (e) {
        pending.delete(id)
        reject(e)
      }
    })
  }
  try {
    worker = new Worker(url)
    worker.onerror = (e) => {
      e.preventDefault()
      close(e.message || 'PDF 读取器启动失败')
    }
    worker.onmessage = ({ data: { id, result, error, code } }) => {
      const task = pending.get(id)
      pending.delete(id)
      if (!task) return
      if (error) task.reject(Object.assign(Error(error), { code }))
      else task.resolve(result)
    }
    await call('open', { bytes, password })
    return { call, close }
  } catch (error) {
    close()
    throw error
  }
}

export function pdfReaderSource() { return __PHOTOSUPER_PDF_WORKER__ }
