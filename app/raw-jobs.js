// One in-flight request. Repeated slider moves replace the queued preview,
// while a final render or a sampler request is always delivered in order.
export function rawJobs() {
  const url = URL.createObjectURL(new Blob([__PHOTOSUPER_RAW_WORKER__], { type: 'text/javascript' }))
  let worker,
    active,
    opened,
    closed = false
  const waiting = []
  function settle(error, result) {
    const task = active
    if (!task) return
    active = null
    if (error) {
      opened = undefined
      task.reject(error)
    } else {
      opened = task.params.kind === 'final' ? undefined : task.params.sourceId
      task.resolve(result)
    }
    step()
  }
  function step() {
    if (closed || active || !waiting.length) return
    active = waiting.shift()
    const { params, source } = active
    try {
      if (!worker) {
        worker = new Worker(url)
        worker.onmessage = ({ data }) => settle(data.error ? Error(data.error) : null, data.result)
        worker.onerror = (e) => {
          e.preventDefault()
          worker?.terminate()
          worker = undefined
          settle(Error(e.message || '无法启动相机解码器'))
        }
      }
      worker.postMessage({
        ...params,
        bytes: opened === params.sourceId ? undefined : source.bytes,
        dcp: source.dcp,
      })
    } catch (e) {
      settle(e)
    }
  }
  function run(source, params) {
    if (closed) return Promise.reject(Error('显影已取消'))
    return new Promise((resolve, reject) => {
      if (waiting.at(-1)?.params.kind === 'preview') waiting.pop().resolve(null)
      waiting.push({ source, params, resolve, reject })
      step()
    })
  }
  function close() {
    closed = true
    worker?.terminate()
    URL.revokeObjectURL(url)
    if (active) active.reject(Error('显影已取消'))
    for (const pending of waiting) pending.reject(Error('显影已取消'))
    waiting.length = 0
    active = null
  }
  return { run, close }
}
