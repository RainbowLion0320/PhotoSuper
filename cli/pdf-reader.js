import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { initPdf, pdfSession } from '../core/pdf-render.js'

let binary, instance
export async function startPdf(bytes, password) {
  binary ??= readFile(createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm'))
  instance ??= binary.then(initPdf)
  const api = await instance
  const session = pdfSession(api, bytes, password)
  return { call: async (key, args) => session[key](args), close: () => session.close() }
}
