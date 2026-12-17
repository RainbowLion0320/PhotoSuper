// Persist only on an explicit "收藏" action. Paths from PSD records are
// never followed. Favourites are stored per entry, not as one large blob.
import { lookupLimit } from '../core/lut.js'
import { check } from '../core/surface.js'
let connection
function database() {
  return (connection ??= new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(Error('本机收藏库不可用'))
    const req = indexedDB.open('PhotoSuperLookups', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('files', { autoIncrement: true })
      req.result.createObjectStore('labels')
    }
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  }))
}
async function store(mode, op) {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['files', 'labels'], mode)
    const result = op(tx.objectStore('files'), tx.objectStore('labels'))
    tx.oncomplete = () => resolve(result?.result)
    tx.onabort = () => reject(tx.error || Error('本机收藏库写入失败'))
  })
}
export const listLooks = () => store('readonly', (_, labels) => labels.getAll())
export const readLook = (id) => store('readonly', (files) => files.get(id))
export const removeLook = (id) =>
  store('readwrite', (files, labels) => {
    files.delete(id)
    labels.delete(id)
  })
export function keepLook(file, label) {
  check(file.bytes?.length && file.bytes.length <= lookupLimit, '查找表数据无效')
  // Detach a small shrunken view from the PSD's backing buffer.
  return store('readwrite', (files, labels) => {
    const request = files.add({ name: file.name, bytes: new Uint8Array(file.bytes) })
    request.onsuccess = () => labels.put({ id: request.result, label }, request.result)
    return request
  })
}
