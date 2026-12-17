// One worker is shared by the editor, action playback and command preview.
// Lazy startup avoids inference overhead until a selection is requested.
let worker,
  id = 0,
  idle
const waiting = new Map()
function reset(error) {
  clearTimeout(idle)
  worker?.terminate()
  worker = undefined
  for (const { reject, timer } of waiting.values()) {
    clearTimeout(timer)
    reject(error)
  }
  waiting.clear()
}
function openWorker() {
  const url = URL.createObjectURL(new Blob([__PHOTOSUPER_SEGMENT_WORKER__], { type: 'text/javascript' }))
  try {
    const current = new Worker(url)
    current.onmessage = ({ data }) => {
      if (current !== worker) return
      if (data.model) {
        if (!['face', 'people', 'portrait', 'subject', 'objects'].includes(data.model))
          return reset(Error('未知识别模型'))
        const source = document.getElementById('selection-data-' + data.model)?.textContent
        if (!source) return reset(Error('此版本未包含识别模型'))
        current.postMessage({ model: data.model, source })
        return
      }
      const entry = waiting.get(data.id)
      if (!entry) return
      waiting.delete(data.id)
      clearTimeout(entry.timer)
      if (!waiting.size) idle = setTimeout(() => reset(), 45000)
      if (data.error) entry.reject(Error(data.error))
      else entry.resolve(data.result)
    }
    current.onmessageerror = current.onerror = () => {
      if (current === worker) reset(Error('无法加载本机识别模型，请检查浏览器是否支持 WebAssembly SIMD'))
    }
    return current
  } finally {
    URL.revokeObjectURL(url)
  }
}
function offline(request, job) {
  if (job?.obsolete) throw Error('识别已取消')
  if (waiting.size >= 4) throw Error('识别任务较多，请稍后再试')
  clearTimeout(idle)
  worker ??= openWorker()
  return new Promise((resolve, reject) => {
    const token = ++id
    if (job) job.token = token
    const timer = setTimeout(() => reset(Error('识别超时，请重试')), 60000)
    waiting.set(token, { timer, reject, resolve })
    try {
      worker.postMessage({ id: token, request }, [request.pixels.buffer])
    } catch (error) {
      reset(error)
    }
  })
}
export const segmentation = {
  get vision() {
    return globalThis.photoSuperMac?.segment
  },
  offline,
}
// Escape cancels only the invoking operation. A simultaneous request
// from the action player must retain its own result and timeout.
export function selectionTask() {
  const job = {
    vision: segmentation.vision,
    obsolete: false,
    offline: (request) => offline(request, job),
    cancel() {
      job.obsolete = true
      const entry = waiting.get(job.token)
      if (!entry) return
      waiting.delete(job.token)
      clearTimeout(entry.timer)
      entry.reject(Error('识别已取消'))
      if (!waiting.size) reset()
    },
  }
  return job
}
export const recognitionEngines = {
  auto: '自动识别',
  offline: '离线精细',
  quick: '离线快速',
  ...(segmentation.vision ? { vision: 'Apple Vision' } : {}),
  local: '颜色分割',
}
