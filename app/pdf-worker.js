import { unzlibSync } from 'fflate'
import { initPdf, pdfSession } from '../core/pdf-render.js'

let instance, session
self.onmessage = async ({ data: { id, action, args } }) => {
  try {
    let result
    if (action === 'open') {
      if (!instance) {
        const binary = atob(__PHOTOSUPER_PDF_WASM__)
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
        instance = await initPdf(unzlibSync(bytes))
      }
      session?.close()
      session = pdfSession(instance, args.bytes, args.password)
    } else {
      if (!session || !['summary', 'info', 'render', 'text'].includes(action)) throw Error('PDF 会话不可用')
      result = session[action](args)
    }
    self.postMessage({ id, result }, result?.data ? [result.data.buffer] : [])
  } catch (e) {
    self.postMessage({ id, error: e.message || String(e), code: e.code })
  }
}
