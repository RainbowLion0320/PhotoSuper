import { z } from 'zod'
import { exrMethods } from '../core/exr-index.js'
import { sceneSpaces } from '../core/scene-color.js'
const flag = z.boolean().optional()
const part = z.int().min(0).max(127).optional(),
  prefix = z.string().max(255).optional()
const offset = z.int().min(-1000000).max(1000000).optional()
const read = z.strictObject({
  part,
  prefix,
  embed: flag,
  level: z.array(z.int().min(0).max(20)).length(2).optional(),
  window: z.enum(['display', 'data', 'union']).optional(),
  space: z.enum(['convert', 'numbers']).optional(),
  alpha: z.enum(['premultiplied', 'straight', 'channel']).optional(),
  aux: z.enum(['layers', 'skip']).optional(),
  scale: flag,
  exposure: flag,
})
const common = { mode: z.literal('export').optional() }
const exr = z.strictObject({
  ...common,
  format: z.literal('exr').optional(),
  precision: z.enum(['float', 'half']).optional(),
  compression: z.enum(exrMethods.slice(0, 10)).optional(),
  quality: z.number().min(0).max(1000).optional(),
  tileSize: z.int().min(8).max(1024).optional(),
  pixelAspectRatio: z.number().min(0.0001).max(10000).optional(),
  x: offset,
  y: offset,
  space: z.enum(Object.keys(sceneSpaces)).optional(),
  alpha: z.enum(['premultiplied', 'straight', 'omit']).optional(),
  layout: z.enum(['composite', 'layers', 'multipart']).optional(),
  channels: flag,
  composite: flag,
  ids: z.array(z.int().positive()).min(1).max(128).optional(),
})
const scale = z.number().min(1e-20).max(1e20).optional()
const write = z.union([
  exr,
  z.strictObject({ ...common, format: z.literal('hdr'), xyze: flag, exposure: scale }),
  z.strictObject({
    ...common,
    format: z.literal('pfm'),
    gray: flag,
    endian: z.enum(['big', 'little']).optional(),
    scale,
  }),
  z.strictObject({ mode: z.literal('original'), format: z.enum(['exr', 'hdr', 'pfm']).optional() }),
  z.strictObject({
    mode: z.literal('update'),
    format: z.literal('exr').optional(),
    part,
    prefix,
    levelOnly: flag,
    plate: z.union([z.literal('original'), z.int().min(0).max(55)]).optional(),
  }),
])
const preview = z.strictObject({
  mode: z.enum(['color', 'stops']).optional(),
  exposure: z.number().min(-32).max(32).optional(),
  gamma: z.number().min(0.1).max(10).optional(),
  clipping: flag,
  maxSize: z.int().min(1).max(16384).optional(),
})
export const settings = z.strictObject({
  read: read.optional(),
  write: write.optional(),
  preview: preview.optional(),
})
export function hdrCommand(source, dest, ops) {
  return z.strictObject({
    input: source.input.optional(),
    expect: source.expect,
    settings: settings.optional(),
    info: flag,
    ops: ops.optional(),
    output: dest.output.describe('New output file.'),
    dryRun: flag,
  })
}
