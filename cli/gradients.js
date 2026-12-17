import { flatten } from '../core/document.js'
import { styleInfo } from '../core/style-edit.js'
import { mapRamp } from '../core/gradient-map.js'
import { paintInfo } from '../core/shape-edit.js'
import { sampleGradient } from '../core/gradient-sample.js'
import { extname } from 'node:path'
import { drawRamp } from '../core/gradient-preview.js'
import { surface } from '../core/surface.js'
import {
  gradients,
  gradientPreset,
  readGradientLibrary,
  writeGRD,
  writeGGR,
  normalizeGradient,
} from '../core/gradient-library.js'
import { sha256, fail } from './files.js'
const extensions = ['.grd', '.ggr', '.json']
function load(workspace, path, fg, bg) {
  if (!path) return { presets: gradients, warnings: [] }
  const bytes = workspace.read(path, extensions, 32 * 1024 * 1024)
  return { ...readGradientLibrary(bytes, fg, bg), inputSha256: sha256(bytes) }
}
export function libraryRamp(o, workspace, budget) {
  if (o.gradientPreset == null) fail('INVALID_ARGUMENT', 'Provide a zero-based gradientPreset index.')
  const key = JSON.stringify([o.gradientLibrary, o.foreground, o.background])
  if (budget.rampKey !== key) {
    budget.ramps = load(workspace, o.gradientLibrary, o.foreground, o.background).presets
    budget.rampKey = key
  }
  return gradientPreset(o, budget.ramps)
}
function preview(g, doc, map) {
  const canvas = surface(560, 96)
  drawRamp(canvas, g, g.reverse, doc, map)
  return canvas.toBuffer('image/png')
}
function paint(p) {
  const { name, noise, stops, opacityStops, smoothness, method, reverse, dither } = p
  return { name, ...(noise ? { noise } : { stops, opacityStops, smoothness }), method, reverse, dither }
}
function rampsFromDoc(doc, sample) {
  const entries = [],
    presets = [],
    warnings = []
  const add = (l, source, value) => {
    if (!value) return
    entries.push({ id: l?.id, layer: l?.name, source })
    presets.push(paint(value))
  }
  if (sample) add(null, 'sample', sampleGradient(doc, sample))
  else
    for (const l of flatten(doc.layers)) {
      if (l.adjustment?.type === 'gradient map') add(l, 'gradient map', mapRamp(l.adjustment, doc))
      if (l.vectorFill) add(l, 'fill', paintInfo(l.vectorFill, doc).gradient)
      const s = l.vectorStroke?.content
      if (s) add(l, 'stroke', paintInfo(s, doc).gradient)
      for (const e of styleInfo(l) || []) add(l, e.kind + '.' + e.index, e.gradient)
    }
  if (!sample && presets.length)
    warnings.push(
      'Live CMYK and Lab stops include nativeColor. Retain the source for higher precision and original color records.',
    )
  return { presets, entries, warnings }
}
export async function listGradients(workspace, { library, document, sample, index, output }, open) {
  if ((library && document) || (sample != null && !document))
    fail('INVALID_ARGUMENT', 'Choose one library or document. Sampling requires a document.')
  const source = document ? await open(workspace, { input: document }) : null
  const { presets, warnings, inputSha256, entries } = source
    ? { ...rampsFromDoc(source.doc, sample), inputSha256: source.inputSha256 }
    : load(workspace, library)
  if (!presets.length && output)
    fail('INVALID_ARGUMENT', 'No gradients in the document. To sample the image use --sample 8.')
  if (sample != null) index ??= 0
  const result = { count: presets.length, warnings, inputSha256 }
  let bytes
  if (index != null) {
    const p = presets[index]
    if (!p) fail('INVALID_ARGUMENT', 'Gradient index out of range.')
    result.settings = normalizeGradient(p, source?.doc)
    const ramp = paint(p)
    if (entries) result.source = entries[index]
    result.mapExample = {
      op: 'adjustment',
      kind: 'gradient map',
      ...(document ? { gradient: ramp } : { gradientLibrary: library, gradientPreset: index }),
    }
    result.example = {
      op: 'gradientLayer',
      name: p.name,
      ...(document ? { gradient: ramp } : { gradientLibrary: library, gradientPreset: index }),
      line: [0, 0, 600, 180],
    }
    if (!output || /\.png$/i.test(output)) bytes = preview(p, source?.doc, entries?.[index]?.source === 'gradient map')
  } else
    result.gradients = presets.map((g, index) => ({
      index,
      name: g.name,
      ...entries?.[index],
      stops: g.stops?.length,
      noise: !!g.noise,
    }))
  if (!output) return { result, preview: bytes }
  const ext = extname(output).toLowerCase()
  const list = index != null ? [presets[index]] : presets
  if (ext === '.json') bytes = Buffer.from(JSON.stringify(list, null, 2))
  else if (ext === '.grd') bytes = Buffer.from(writeGRD(list))
  else if (ext === '.ggr' && list.length === 1) {
    bytes = Buffer.from(writeGGR(list[0], source?.doc))
    warnings.push('GGR samples a fixed RGB ramp in 256 linear segments.')
  } else if (!bytes)
    fail('INVALID_ARGUMENT', 'Export a GRD or JSON library, or specify --index for one PNG or GGR.')
  return { result: { ...result, ...workspace.write(output, [...extensions, '.png'], bytes) } }
}
