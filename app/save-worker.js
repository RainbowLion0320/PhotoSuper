import { initializeCanvas } from 'ag-psd'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { archiveHash } from './archive-hash.js'
import { verifyMigration } from '../core/migration-archive.js'
import { fileSource } from '../core/large-source.js'
import { migrateWorker } from './migrate-worker.js'
import { checkedCopy, modeCopy } from './save-copy.js'

// No filesystem access. Send a verified, reusable PSD/PSB image back as
// transferable bytes. The caller always retains the original history state.
initializeCanvas((w, h) => new OffscreenCanvas(w, h))
self.onmessage = async ({ data }) => {
  try {
    if (data.archive) {
      const report = await verifyMigration(fileSource(data.archive), {
        digest: await archiveHash(),
        progress: (progress) => self.postMessage({ progress }),
      })
      self.postMessage({ report })
      return
    }
    if (data.projects) return await migrateWorker(data)
    const doc = unpackDocument(data)
    const result = data.modeOperation ? modeCopy(doc, data.modeOperation) : checkedCopy(doc)
    if (result.product) {
      const { payload } = await packDocument(result.product, undefined, 768 * 1024 * 1024, true)
      delete result.product
      self.postMessage(
        { ...result, packed: payload },
        payload.surfaces.map((surface) => surface.rgba.buffer),
      )
      return
    }
    self.postMessage(result, result.bytes ? [result.bytes.buffer] : [])
  } catch (error) {
    self.postMessage({ error: error.message || String(error) })
  }
}
