import { photoshopInputs } from '../core/project-path.js'
import { extname } from 'node:path'
import { openDocument, surface } from '../core/document.js'
import { readPAT, writePAT, writeGimp, maxPAT, patternSummary } from '../core/pattern-library.js'
import { documentPatterns } from '../core/pattern-tool.js'
import { sha256, fail } from './files.js'

export function importPatterns(action, workspace, budget) {
  if (action.action === 'smooth') {
    if (action.id == null || !action.target || action.library != null || action.selection != null || action.name != null)
      fail('INVALID_ARGUMENT', 'To smooth a pattern, supply id, target and optionally a stroke index.')
    return action
  }
  if (action.target != null) fail('INVALID_ARGUMENT', 'Pattern target requires action smooth.')
  if (action.action === 'define') {
    if (action.library != null || action.index != null)
      fail('INVALID_ARGUMENT', 'A pattern definition samples the document. Use import for a library.')
    return action
  }
  if (!action.library || action.id != null || action.name != null || action.selection != null)
    fail('INVALID_ARGUMENT', 'Import requires a .pat library and an optional zero-based index.')
  if (action.library !== budget.patternPath) {
    const bytes = workspace.read(action.library, ['.pat'], maxPAT)
    budget.patterns = readPAT(bytes)
    budget.patternPath = action.library
  }
  return { ...action, library: budget.patterns }
}

function preview(p, full) {
  const { w, h } = p.bounds
  const c = surface(w, h),
    ctx = c.getContext('2d')
  const image = ctx.createImageData(w, h)
  image.data.set(p.data)
  ctx.putImageData(image, 0, 0)
  if (full || Math.max(w, h) <= 720) return c.toBuffer('image/png')
  const k = 720 / Math.max(w, h)
  const small = surface(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)))
  small.getContext('2d').drawImage(c, 0, 0, small.width, small.height)
  return small.toBuffer('image/png')
}
export function listPatterns(workspace, { document, library, index, output, gimp }) {
  if (!!document === !!library) fail('INVALID_ARGUMENT', 'Choose a .pat library or a PSD/PSB document.')
  const bytes = document
    ? workspace.read(document, [...photoshopInputs, '.tif', '.tiff'])
    : workspace.read(library, ['.pat'], maxPAT)
  const doc = document ? openDocument(bytes) : null
  const { entries, extra, warnings, format } = doc
    ? {
        entries: documentPatterns(doc),
        warnings: doc.compatibility.warnings,
        format: doc.psb ? 'PSB' : 'PSD',
      }
    : readPAT(bytes)
  if (index != null && !entries[index]) fail('INVALID_ARGUMENT', 'Pattern index out of range.')
  const list = index == null ? entries : [entries[index]]
  const result = {
    count: entries.length,
    inputSha256: sha256(bytes),
    format,
    warnings,
    patterns: list.map((e, i) => patternSummary(e, index ?? i)),
  }
  if (index != null)
    result.example = {
      op: 'patternLayer',
      patternId: document ? list[0].pattern.id : '@last',
      scale: 1,
      angle: 0,
    }
  if (index != null && library) result.import = { op: 'pattern', action: 'import', library, index }
  const ext = output && extname(output).toLowerCase()
  if (gimp && (list.length !== 1 || ext !== '.pat'))
    fail('INVALID_ARGUMENT', 'GIMP PAT needs exactly one pattern and a .pat output.')
  if (!output) return { result, preview: index == null ? undefined : preview(entries[index].pattern, false) }
  let data
  if (ext === '.pat') {
    data = gimp ? writeGimp(list[0].pattern) : writePAT(list, index == null ? extra : undefined)
    if (gimp) result.warnings = [...warnings, 'GIMP PAT stores a single 8-bit RGBA preview.']
  } else if (ext === '.png' && list.length === 1) data = preview(list[0].pattern, true)
  else fail('INVALID_ARGUMENT', 'Use a .pat output or export a single pattern as PNG.')
  return { result: { ...result, ...workspace.write(output, ['.pat', '.png'], Buffer.from(data)) } }
}
