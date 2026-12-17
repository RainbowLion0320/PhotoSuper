import { extname } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import {
  defaultPresets,
  checkLibrary,
  checkPreset,
  presetStroke,
  readBrushPack,
  writeBrushPack,
} from '../core/brush-presets.js'
import { inkStroke } from '../core/ink.js'
import { sha256, fail } from './files.js'

function load(workspace, library) {
  if (!library) return { presets: defaultPresets, warnings: [] }
  const bytes = workspace.read(library, ['.abr', '.json'], 64 * 1024 * 1024)
  const pack = /\.abr$/i.test(library)
    ? readBrushPack(bytes)
    : { presets: checkLibrary(JSON.parse(bytes)), warnings: [] }
  if (!pack.presets.length) fail('INVALID_ARGUMENT', 'Empty brush library.')
  return { ...pack, inputSha256: sha256(bytes) }
}
export function libraryStroke(o, workspace, budget) {
  if (o.brushPreset === undefined) fail('INVALID_ARGUMENT', 'Provide a zero-based brushPreset index.')
  if (budget.brushPath !== o.brushLibrary) {
    budget.brushes = load(workspace, o.brushLibrary).presets
    budget.brushPath = o.brushLibrary
  }
  return presetStroke(o, budget.brushes)
}
function preview(p) {
  const width = 560,
    height = 160,
    canvas = createCanvas(width, height),
    ctx = canvas.getContext('2d')
  ctx.fillStyle = '#20242b'
  ctx.fillRect(0, 0, width, height)
  const points = Array.from({ length: 97 }, (_, i) => {
    const t = i / 96
    return [
      58 + 444 * t,
      80 + Math.sin(t * Math.PI * 2) * 28,
      Math.sin(Math.PI * t) * 0.9 + 0.1,
      25,
      8,
      0,
      t * 500,
    ]
  })
  const brush = { ...p.brush, center: undefined, symmetry: 'off', blendMode: 'normal', background: '#7df0c1' }
  inkStroke(canvas, { points, size: Math.min(90, p.size), brush, color: '#ffffff' }).paint(ctx)
  return canvas.toBuffer('image/png')
}
export function listBrushes(workspace, { library, index, output }) {
  const { presets, warnings, inputSha256 } = load(workspace, library)
  const result = { inputSha256, count: presets.length, warnings }
  let bytes
  if (index != null) {
    if (!presets[index]) fail('INVALID_ARGUMENT', 'Brush index out of range.')
    const p = checkPreset(presets[index])
    const { tip, texture, ...rest } = p.brush
    result.name = p.name
    result.size = p.size
    result.settings = rest
    if (tip) result.sampleSize = [tip.width, tip.height]
    if (texture) result.textureSize = [texture.width, texture.height]
    result.example = {
      op: 'stroke',
      id: '$base',
      brushLibrary: library,
      brushPreset: index,
      color: '#1e5090',
      size: 32,
      points: [
        [18, 50, 0.3],
        [104, 32, 1],
        [190, 64, 0.1],
      ],
    }
    if (!output || /\.png$/i.test(output)) bytes = preview(p)
  } else
    result.brushes = presets.map(({ name, size, brush }, index) => ({
      index,
      name,
      size,
      shape: brush.shape || 'round',
    }))
  if (!output) return { result, preview: bytes }
  const extension = extname(output).toLowerCase()
  const list = index == null ? presets : [presets[index]]
  if (extension === '.abr') bytes = Buffer.from(writeBrushPack(list))
  else if (extension === '.json') bytes = Buffer.from(JSON.stringify(checkLibrary(list), null, 2))
  else if (!bytes) fail('INVALID_ARGUMENT', 'Specify --index to render one PNG, or export .json or .abr.')
  return { result: { ...result, ...workspace.write(output, ['.png', '.abr', '.json'], bytes) } }
}
