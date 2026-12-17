import { brushReference, brushPoints } from './brush-schema.js'
import { z } from 'zod'
import { labelNames } from '../core/layer-options.js'
import { pasteModes } from '../core/clipboard.js'
import { selectionKinds } from '../core/selection.js'
import { colorFamilies } from '../core/selection-color.js'
import { colorMatch } from './wand-schema.js'
import { combinationModes } from '../core/selection-mask.js'

export function selectionOperations(op, id, color, name, selection) {
  const flag = z.boolean().optional(),
    coord = z.number().min(-100000).max(100000)
  const byte = z.number().min(0).max(255).optional(),
    span = z.number().positive().max(16384).optional()
  const clipTarget = {
    id: id.optional(),
    target: z.enum(['pixels', 'mask', 'channel', 'filterMask', 'component']).optional(),
    index: z.int().min(0).max(55).optional(),
  }
  const copy = { ...clipTarget, ids: z.array(id).min(1).max(4096).optional(), asPixels: flag }
  return [
    op('copy', {
      ...copy,
      merged: flag,
      selection,
      path: z
        .string()
        .min(1)
        .max(4096)
        .optional()
        .describe(
          'Optional source inside the workspace. Layer IDs then refer to this file. Clipboard is private to the batch.',
        ),
      expect: z
        .string()
        .regex(/^[a-f0-9]{64}$/i)
        .optional(),
    }),
    op('cut', copy),
    op('paste', {
      ...clipTarget,
      mode: z.enum(pasteModes).optional(),
      above: id.optional(),
      name,
      asPixels: flag,
      keepSelection: flag,
      x: coord.optional(),
      y: coord.optional(),
    }),
    op('select', {
      kind: z
        .enum(selectionKinds)
        .describe(
          'Build or modify the current transient selection. none deselects. Use saveSelection to persist it as an Alpha channel. Subsequent fills, paint, filters, mask strokes and adjustments honor it.',
        ),
      id: id
        .optional()
        .describe('Layer ID for transparency, mask, filterMask, vector or single-layer sampling.'),
      engine: z
        .enum(['auto', 'offline', 'quick', 'vision', 'local'])
        .optional()
        .describe(
          'auto tries Apple Vision when available, then bundled offline networks for people, subject and object. quick skips high-resolution portrait matting. Use x,y for a detected object or person under a point. Add width,height to supply a manual rectangle. local uses color only for object/subject.',
        ),
      mode: z.enum(combinationModes).optional(),
      unit: z
        .enum(['pixels', 'points', 'percent'])
        .optional()
        .describe('Rectangle and ellipse bounds at execution time.'),
      antialias: flag,
      invert: flag,
      merged: flag,
      contiguous: flag,
      colorMatch,
      x: coord.optional(),
      y: coord.optional(),
      width: span,
      height: span,
      index: z.int().min(-1).max(998).optional(),
      ...brushReference,
      points: brushPoints.optional(),
      radius: z.number().min(0).max(1000).optional(),
      size: z.number().min(0.1).max(4096).optional(),
      opacity: z.number().min(0).max(1).optional(),
      tolerance: byte,
      range: z.enum(colorFamilies).optional(),
      fuzziness: byte,
      low: byte,
      high: byte,
      color: color.optional(),
      colors: z.array(color).min(1).max(64).optional(),
      sampleSize: z.int().min(1).max(101).optional(),
      distance: z.number().min(0).max(40000).optional(),
      feather: z.number().min(0).max(1000).optional(),
      edges: flag,
      contrast: z.number().min(0).max(100).optional(),
      smooth: z.int().min(0).max(100).optional(),
      shift: z.number().min(-100).max(100).optional(),
      smartRadius: flag,
      rotation: z.number().min(-36000).max(36000).optional(),
      matrix: z.array(coord).length(6).optional(),
      quad: z.array(coord).length(8).optional(),
      flipX: flag,
      flipY: flag,
      interpolation: z.enum(['nearest', 'bilinear', 'bicubic']).optional(),
    }),
    op('maskFromSelection', {
      id,
      invert: flag,
      deselect: flag,
      coverage: z.enum(['selection', 'all']).optional(),
    }),
    op('saveSelection', { name }),
    op('selectionToPath', { name, tolerance: z.number().min(0).max(32).optional() }),
    op('layerViaSelection', {
      id,
      merged: flag,
      cut: flag,
      name,
      duplicateIfNone: flag,
      deselect: flag,
      label: z.enum(Object.keys(labelNames)).optional(),
    }),
  ]
}
