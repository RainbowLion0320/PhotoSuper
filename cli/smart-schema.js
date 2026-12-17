import { stackModes } from '../core/stack-statistics.js'
import { pdfPlace } from './pdf-schema.js'
import { z } from 'zod'
import { warpTypes } from '../core/deformation.js'

const coord = z.number().min(-200000).max(200000)
const span = z.number().positive().max(16384).optional()
const pct = z.number().min(-100).max(100).optional()
const flag = z.boolean().optional()
const grid = z.int().min(4).max(61).optional()
const warp = z
  .strictObject({
    style: z.enum(warpTypes).optional(),
    bend: pct,
    perspective: pct,
    perspectiveOther: pct,
    rotate: z.enum(['horizontal', 'vertical']).optional(),
    rows: grid,
    columns: grid,
    points: z.array(z.array(coord).length(2)).min(16).max(3721).optional(),
  })
  .optional()
const interpolation = z.enum(['nearest', 'bilinear', 'bicubic']).optional()
const transform = {
  x: coord.optional(),
  y: coord.optional(),
  width: span,
  height: span,
  rotation: z.number().min(-36000).max(36000).optional(),
  flipX: flag,
  flipY: flag,
  matrix: z.array(coord).length(6).optional(),
  quad: z.array(coord).length(8).optional(),
  warp,
  interpolation,
}
const scope = z
  .enum(['all', 'instance'])
  .optional()
  .describe('Update every instance or fork only this layer. Default all.')
export const stackFields = {
  mode: z.enum(stackModes),
  storage: z.enum(['auto','photoshop','layered']).optional(),
  gain: z.number().min(0).max(10000).optional(),
  offset: z.number().min(-10000).max(10000).optional(),
  percentile: z.number().min(0).max(100).optional(),
  sigma: z.number().min(0.1).max(12).optional(),
  iterations: z.int().min(1).max(10).optional(),
}
export function smartOperations(op, id, name, path) {
  const source = { path, linked: flag, interpolation, pdf: pdfPlace.optional() }
  return [
    op('placeSmart', { ...source, ...transform, fit: flag, name, above: id.optional() }),
    op('replaceSmart', { ...source, id, scope }),
    op('convertSmart', {
      id: id.optional(), ids: z.array(id).min(1).max(512).optional(), name,
      bounds: z.enum(['layers','canvas']).optional()
        .describe('Use selected layer bounds like Photoshop, or the whole canvas (default for existing scripts).'),
    }),
    op('stackMode', { id, scope, ...stackFields }),
    op('smartToLayers', {
      id, name, interpolation,
      placement: z.enum(['current', 'original']).optional()
        .describe('Keep the current placement (default), or center the original size without warping or rotating.'),
      keepOriginal: z.boolean().optional()
        .describe('Keep the hidden original beneath the result (default true). Outer smart filters and stack renderers stay on the original.'),
    }),
    op('rasterSmart', { id }),
    op('smartTransform', { id, ...transform }),
    op('editContents', {
      id,
      scope,
      ops: z
        .array(z.record(z.string(), z.unknown()))
        .min(1)
        .max(256)
        .describe('Nested operations applied to the embedded document. Layer references are local to it.'),
    }),
    op('duplicate', { id, independent: flag, name }),
  ]
}
