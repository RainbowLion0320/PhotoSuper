import { packDocument, unpackDocument } from '../core/render-copy.js'
import { checkedCopy, modeCopy } from './save-copy.js'

export const saveWorkerURL = () => URL.createObjectURL(new Blob([__PHOTOSUPER_SAVE_WORKER__], { type: 'text/javascript' }))

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0))
function abort(signal) {
  if (signal?.aborted) throw new DOMException('本次保存已取消', 'AbortError')
}
async function background(doc, signal, modeOperation) {
  const { payload, transfer } = await packDocument(
    doc,
    async () => {
      await nextTask()
      abort(signal)
    },
    undefined,
    ['saveTiff', 'tiffBook', 'pdfBook', 'photoMerge', 'combine', 'lightRead', 'lightWrite'].includes(
      modeOperation?.op,
    ),
  )
  abort(signal)
  const url = saveWorkerURL()
  let worker, stop
  try {
    worker = new Worker(url)
    return await new Promise((resolve, reject) => {
      stop = () => reject(new DOMException('本次保存已取消', 'AbortError'))
      signal?.addEventListener('abort', stop, { once: true })
      worker.onmessage = ({ data }) =>
        data.error
          ? reject(Object.assign(Error(data.error), { jobFailure: true }))
          : resolve({ ...data, worker: true })
      worker.onerror = (e) => {
        e.preventDefault()
        reject(Error(e.message))
      }
      worker.onmessageerror = () => reject(Error('无法读取后台文档副本'))
      worker.postMessage({ ...payload, modeOperation }, transfer)
    })
  } finally {
    if (stop) signal?.removeEventListener('abort', stop)
    worker?.terminate()
    URL.revokeObjectURL(url)
  }
}
export async function readLightCopy(bytes, signal, settings) {
  const { packed, product } = await runCopy({ bytes }, signal, { op: 'lightRead', settings })
  abort(signal)
  return (packed ? unpackDocument(packed) : product).doc
}
export const writeLookups = (doc, signal, options) => runCopy(doc, signal, { op: 'lutExport', options })
export const writeLightCopy = (doc, signal, settings) => runCopy(doc, signal, { op: 'lightWrite', settings })
export async function makeCombination(rows, signal, settings) {
  const { packed, product, id, session, worker } = await runCopy(rows, signal, { op: 'combine', settings })
  abort(signal)
  return { ...(packed ? unpackDocument(packed) : product), id, session, worker }
}
export async function makePhotoPreview(doc, signal, steps) {
  const { packed, product, results, session, worker } = await runCopy(doc, signal, {
    op: 'photoMerge',
    steps,
  })
  abort(signal)
  return { ...(packed ? unpackDocument(packed) : product), source: doc, steps, results, session, worker }
}
export const makeRecoveryCopy = (doc, signal) => runCopy(doc, signal)
export const makePdfBook = (list, signal, options) =>
  runCopy(
    list.map(({ doc, name }) => ({ doc, name })),
    signal,
    { op: 'pdfBook', options },
  )
export const makeTiffBook = (list, signal, options) =>
  runCopy(
    list.map(({ doc, name }) => ({ doc, name })),
    signal,
    { op: 'tiffBook', options },
  )
export const makeEpsCopy = (doc, signal, options, preflight = false) =>
  runCopy(doc, signal, { op: 'saveEps', options, preflight })
export const makeVersionCopy = (doc, signal, psb, photoshop16 = false, appearance = false, photoshopInks = false) =>
  runCopy(doc, signal, { op: 'saveVersion', psb, photoshop16, appearance, photoshopInks })
export const makeProtectedCopy = (doc, signal, psb, photoshop16, photoshopInks = false) =>
  runCopy(doc, signal, { op: 'saveVersion', psb, photoshop16, photoshopInks, protectAdjustments: true, preview: true })
export const inspectCopy = (bytes, signal, options) => runCopy({ bytes }, signal, { op: 'library', ...options })
export const readback = (doc, signal, psb) => runCopy(doc, signal, { op: 'roundtrip', psb })
export const packageCopy = (doc, plan, psb, signal) => runCopy({ doc, plan }, signal, { op: 'linkArchive', psb })
export const makeTiffCopy = (doc, signal, options) => runCopy(doc, signal, { op: 'saveTiff', options })
export const makeRamp = (doc, signal, count) => runCopy(doc, signal, { op: 'gradientSample', count })
export const makeDominant = (doc, signal) => runCopy(doc, signal, { op: 'dominant' })
export const makeHistogram = (doc, signal, options) => runCopy(doc, signal, { op: 'histogram', options })
export const makeModeCopy = (doc, signal, operation) => runCopy(doc, signal, operation)
async function runCopy(doc, signal, modeOperation) {
  abort(signal)
  if (
    (modeOperation || doc.dirty || !doc.original) &&
    typeof OffscreenCanvas === 'function' &&
    typeof Worker === 'function'
  ) {
    try {
      return await background(doc, signal, modeOperation)
    } catch (e) {
      abort(signal)
      if (
        e.jobFailure &&
        (modeOperation?.protectAdjustments ||
          ['lutExport', 'photoMerge', 'combine', 'lightRead', 'lightWrite', 'library'].includes(modeOperation?.op))
      )
        throw e
      console.warn('PhotoSuper · 使用主线程完成', modeOperation?.op || 'save')
    }
  }
  await nextTask()
  abort(signal)
  return { ...(modeOperation ? modeCopy(doc, modeOperation) : checkedCopy(doc)), worker: false }
}
