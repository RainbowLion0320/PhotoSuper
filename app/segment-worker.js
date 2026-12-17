import { createOfflineDetector } from '../core/offline-selection.js'
import wasm from '../assets/selection-kernels.wasm'
// Decode a single model on demand, on the worker thread. Messages and
// model replies share a port; detections are serialized to bound memory.
let resolveModel,
  queue = Promise.resolve()
const detect = createOfflineDetector(
  wasm,
  (model) =>
    new Promise((resolve) => {
      resolveModel = resolve
      self.postMessage({ model })
    }),
)
function decode(source) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(source)
  const s = atob(source),
    bytes = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i)
  return bytes
}
self.onmessage = ({ data: { id, request, model, source } }) => {
  if (model) {
    resolveModel(decode(source))
    resolveModel = undefined
    return
  }
  queue = queue.then(async () => {
    try {
      const result = await detect(request)
      self.postMessage({ id, result }, result.mask ? [result.mask.buffer] : [])
    } catch (error) {
      self.postMessage({ id, error: error.message })
    }
  })
}
