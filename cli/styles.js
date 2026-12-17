import { photoshopInputs } from '../core/project-path.js'
import { extname } from 'node:path'
import { flatten, openDocument } from '../core/document.js'
import { readASL, writeASL, maxASL, stylesFromLayers, subsetStyles } from '../core/style-library.js'
import { sampleStyle, styleSummary } from '../core/style-preview.js'
import { sha256, fail } from './files.js'

export function prepareStyle(action, workspace, budget) {
  if (action.action !== 'apply') return action
  if (!action.library) fail('INVALID_ARGUMENT', 'Choose a project-relative ASL style library.')
  if (budget.stylePath !== action.library) {
    const bytes = workspace.read(action.library, ['.asl'], maxASL)
    budget.styles = readASL(bytes)
    budget.stylePath = action.library
  }
  const { library, index = 0, ...rest } = action
  if (!budget.styles.entries[index]) fail('INVALID_ARGUMENT', 'Style index out of range.')
  return { ...rest, library: subsetStyles(budget.styles, [index]), index: 0 }
}
export function listStyles(workspace, { library, document, index, output, effectsOnly }) {
  if (!!library === !!document) fail('INVALID_ARGUMENT', 'Choose one document or ASL library.')
  if (library && effectsOnly) fail('INVALID_ARGUMENT', 'Use effectsOnly when extracting from a document.')
  const bytes = document
    ? workspace.read(document, [...photoshopInputs, '.tif', '.tiff'])
    : workspace.read(library, ['.asl'], maxASL)
  const d = document ? openDocument(bytes) : null
  const lib = d
    ? stylesFromLayers(
        d,
        flatten(d.layers)
          .reverse()
          .filter((l) => l.effects),
        !effectsOnly,
      )
    : readASL(bytes)
  const count = lib.entries.length
  if (index != null && !lib.entries[index]) fail('INVALID_ARGUMENT', 'Style index out of range.')
  const part = index == null ? lib : subsetStyles(lib, [index])
  const result = {
    count,
    patterns: part.patterns.length,
    inputSha256: sha256(bytes),
    warnings: lib.warnings ?? [],
    styles: part.entries.map((e, i) => styleSummary(lib, index ?? i)),
  }
  if (index != null) {
    const e = lib.entries[index]
    if (!e.error)
      result.example = library
        ? { op: 'layerStyle', action: 'apply', library, index, id: '$base' }
        : { op: 'layerStyle', action: 'copy', sourceId: e.layerId, id: '$base' }
  }
  const preview = () => sampleStyle(lib, index ?? 0).canvas.toBuffer('image/png')
  if (!output) {
    if (index == null || lib.entries[index].error) return { result }
    try {
      return { result, preview: preview() }
    } catch (e) {
      result.warnings = [...result.warnings, e.message]
      return { result }
    }
  }
  const ext = extname(output).toLowerCase()
  let data
  if (ext === '.asl') {
    data = writeASL(part)
    const readback = readASL(data)
    if (
      readback.entries.length !== part.entries.length ||
      readback.entries.some((e, i) => e.error && !part.entries[i].error)
    )
      fail('DOCUMENT_ERROR', 'Style library failed readback.')
  } else if (ext === '.png' && part.entries.length === 1) data = preview()
  else fail('INVALID_ARGUMENT', 'Use .asl or choose one preset for a .png preview.')
  return { result: { ...result, ...workspace.write(output, ['.asl', '.png'], Buffer.from(data)) } }
}
