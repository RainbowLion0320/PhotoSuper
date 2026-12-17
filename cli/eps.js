import { inkReport, inkPreview } from '../core/print-proof.js'
import { checkedEps, epsExtension } from '../core/eps-write.js'
import { epsDirectory, epsEncoding } from '../core/eps-read.js'
import { isEps } from '../core/eps-bytes.js'
import { fail, sha256 } from './files.js'

export const printExt = ['.eps', '.epsi', '.epsf', '.dcs', '.dcs2', '.zip']
export async function epsTask(workspace, p, { open, edit }) {
  if (!p.dryRun && (p.proof != null || p.inkLimit != null))
    fail('INVALID_ARGUMENT', 'Use dryRun for proof options.')
  if (p.dryRun && p.output) fail('INVALID_ARGUMENT', 'Choose an output or dryRun.')
  if (!p.output && !p.dryRun) {
    if (p.ops || p.settings || p.pdf || p.page)
      fail('INVALID_ARGUMENT', 'Specify an output or dryRun for conversion.')
    const bytes = workspace.read(p.input, [...printExt, '.ai'])
    const inputSha256 = sha256(bytes)
    if (p.expect && p.expect.toLowerCase() !== inputSha256) fail('STALE_INPUT', 'EPS has changed.')
    if (isEps(bytes)) {
      const info = epsDirectory(bytes)
      const { width, height, depth, mode } = info.image || {}
      return {
        result: {
          inputSha256,
          format: info.plates.length ? (info.dcs1 ? 'DCS 1.0' : 'DCS 2.0') : 'EPS',
          title: info.title,
          creator: info.creator,
          box: info.preciseBox || info.box,
          composite: info.image
            ? {
                width,
                height,
                depth,
                mode: { 0: 'Bitmap', 1: 'Grayscale', 3: 'RGB', 4: 'CMYK', 9: 'Lab' }[mode],
                encoding: epsEncoding(info),
              }
            : null,
          preview: info.tiff ? 'tiff' : info.preview ? 'epsi' : info.wmf ? 'wmf' : 'none',
          plates: info.plates,
          resourceBytes: info.resources?.length || 0,
          profileBytes: info.profile?.length || 0,
        },
      }
    }
    if (!/\.zip$/i.test(p.input)) fail('INVALID_ARGUMENT', 'Expected a Photoshop EPS, DCS or DCS ZIP.')
    const { doc } = await open(workspace, p)
    return {
      result: {
        inputSha256,
        ...doc.eps,
        width: doc.width,
        height: doc.height,
        depth: doc.depth,
        mode: doc.mode,
      },
    }
  }
  const { doc, inputSha256 } = await open(workspace, p)
  if (p.ops) await edit(doc, p.ops, workspace, p.output)
  const { bytes, report, proof } = checkedEps(doc, p.settings, !!p.dryRun)
  const result = { inputSha256, ...report }
  const format = report.archive ? 'dcs2files' : report.format === 'DCS 2.0' ? 'dcs2' : 'eps'
  if (p.dryRun) {
    if ((p.proof === 'total' || p.inkLimit != null) && !proof.tac)
      fail('INVALID_ARGUMENT', 'Total coverage needs CMYK plates.')
    if (typeof p.proof === 'number' && p.proof >= proof.plates.length)
      fail('INVALID_ARGUMENT', 'Plate index is outside the document.')
    const preview = inkPreview(proof, p.proof, p.inkLimit).toBuffer('image/png')
    return {
      preview,
      result: {
        ...result,
        proof: inkReport(proof, p.inkLimit),
        dryRun: true,
        bytes: bytes.length,
        sha256: sha256(bytes),
      },
    }
  }
  return { result: { ...result, ...workspace.write(p.output, epsExtension(format), bytes) } }
}
