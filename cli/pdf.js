import { parse } from 'node:path'
import { privatePages, readPdf } from '../core/pdf-import.js'
import { pdfBook } from '../core/pdf-write.js'
import { fail, sha256 } from './files.js'

export async function pdfTask(workspace, p, { open, edit }) {
  if (p.dryRun && p.output) fail('INVALID_ARGUMENT', 'Choose an output or dryRun.')
  if (p.input && p.inputs) fail('INVALID_ARGUMENT', 'Specify either input or inputs.')
  if (!p.input && !p.inputs)
    fail('INVALID_ARGUMENT', 'Specify input to inspect a PDF or inputs to create one.')
  if (!p.output && !p.dryRun) {
    if (!p.input || p.settings || p.pdf || p.ops)
      fail('INVALID_ARGUMENT', 'Specify an output or dryRun for conversion.')
    const bytes = workspace.read(p.input, ['.pdf', '.ai'])
    const inputSha256 = sha256(bytes)
    if (p.expect && p.expect.toLowerCase() !== inputSha256) fail('STALE_INPUT', 'PDF has changed.')
    const info = privatePages(bytes)
    const result = await readPdf(bytes, async (session) => {
      const summary = await session.call('summary')
      const pages = []
      const start = p.page || 1,
        limit = p.limit ?? (p.page || p.text ? 1 : 20)
      if (start > summary.count) fail('INVALID_ARGUMENT', 'Page outside the document.')
      let n = 0
      for (let i = start; i <= Math.min(start + limit - 1, summary.count); i++) {
        const item = await session.call('info', i)
        n += item.images.length
        if (n > 10000 && pages.length) break
        pages.push({ ...item, ...info.info(i) })
      }
      const text = p.text ? await session.call('text', start) : undefined
      return {
        ...summary,
        pages,
        next: start + pages.length <= summary.count ? start + pages.length : undefined,
        text,
        inputSha256,
      }
    })
    return { result }
  }
  if (p.text || p.limit || (p.inputs && (p.expect || p.page || p.pdf || p.ops)))
    fail('INVALID_ARGUMENT', 'Use per-page options in inputs. Text extraction only works in inspection mode.')
  if (p.output && !/\.pdf$/i.test(p.output))
    fail('INVALID_ARGUMENT', 'Use apply to save a PSD copy, or choose .pdf here.')
  const entries = p.inputs || [p],
    items = []
  let pixels = 0
  for (const entry of entries) {
    const { doc, inputSha256 } = await open(workspace, entry)
    if (p.ops) await edit(doc, p.ops, workspace, p.output)
    pixels += doc.width * doc.height
    if (pixels > 120000000) fail('TOO_LARGE', 'Combined PDF pages exceed 120 megapixels.')
    items.push({ doc, name: entry.name || parse(entry.input).name, inputSha256 })
  }
  const { bytes, pages } = pdfBook(items, p.settings)
  const result = {
    format: 'PDF',
    count: pages.length,
    pages: pages.map((page, i) => ({ ...page, inputSha256: items[i].inputSha256 })),
  }
  if (p.dryRun) return { result: { ...result, dryRun: true, bytes: bytes.length, sha256: sha256(bytes) } }
  return { result: { ...result, ...workspace.write(p.output, ['.pdf'], bytes) } }
}
