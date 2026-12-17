// A self-contained script also works from a local HTML file and WKWebView.
// One replaceable job per editor. Closing a preview releases the worker and
// its source pixels even when a large patch search is still running.
export function pixelJobs() {
  let url,
    worker,
    sequence = 0
  function cancel() {
    sequence++
    worker?.terminate()
    worker = null
  }
  function close() {
    cancel()
    if (url) URL.revokeObjectURL(url)
    url = null
  }
  function run(job, transfer, done, failed, fallback) {
    cancel()
    const id = sequence
    const complete = (fn, v) => {
      if (id !== sequence) return
      cancel()
      fn(v)
    }
    const sync = () => {
      if (id !== sequence) return
      worker?.terminate()
      worker = null
      try {
        complete(done, fallback())
      } catch (e) {
        complete(failed, e)
      }
    }
    try {
      if (!url) url = URL.createObjectURL(new Blob([__PHOTOSUPER_JOBS__], { type: 'text/javascript' }))
      worker = new Worker(url)
      worker.onmessage = ({ data }) =>
        data.error ? complete(failed, Error(data.error)) : complete(done, data.result)
      worker.onerror = (e) => {
        e.preventDefault()
        sync()
      }
      worker.postMessage(job, transfer)
    } catch {
      sync()
    }
  }
  return { run, cancel, close }
}
export function pixelCopy({ canvas, left = 0, top = 0 }) {
  if (!canvas) throw Error('此图层没有可取样的像素')
  const { width, height } = canvas
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height)
  return { width, height, left, top, data }
}
