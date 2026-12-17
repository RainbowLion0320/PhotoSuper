import { brushReference, brushPoints } from './brush-schema.js'
import { faceParameters, facePoints } from '../core/face-geometry.js'
import { liquidSources } from '../core/distort.js'
import { liquidTools, liquidMaskActions } from '../core/liquify-brush.js'
import { z } from 'zod'
import { filterMaskActions } from '../core/filter-mask.js'
import { blendModes } from '../core/blend.js'
import { filterTypes, filterActions } from '../core/filter-catalog.js'

export const filterKind = z.enum(filterTypes)
export function filterOperations(op, id, color, selection, path) {
  const index = z.int().min(0).max(2047).optional()
  const flag = z.boolean().optional()
  const param = z.union([
    z.number(),
    z.string().max(100),
    z.boolean(),
    z.array(z.number()).length(25),
    z.array(z.array(z.number()).length(2)).max(256),
  ])
  const value = z.number().min(0).max(1).optional()
  const xy = z.number().min(-100000).max(100000)
  const point = z.union([z.tuple([xy, xy]), z.tuple([xy, xy, z.number().min(0).max(1)])])
  const stroke = z.union([
    z.strictObject({ action: z.enum(liquidMaskActions) }),
    z.strictObject({
      tool: z.enum(Object.keys(liquidTools)).optional(),
      size: z.number().min(1).max(16384).optional(),
      strength: value,
      density: value,
      rate: value,
      reverse: flag,
      points: z.array(point).min(1).max(16000),
    }),
  ])
  const region = z.strictObject({
    x: xy,
    y: xy,
    width: z.number().min(8).max(65536),
    height: z.number().min(8).max(65536),
    angle: z.number().min(-360).max(360).optional(),
    ...Object.fromEntries(Object.keys(facePoints).map((k) => [k, z.tuple([xy, xy]).optional()])),
  })
  const faceEdit = z.strictObject({
    region,
    adjust: z.partialRecord(z.enum(faceParameters), z.number().min(-100).max(100)),
  })
  const fields = {
    id,
    map: path
      .optional()
      .describe(
        'Displace only. Explicit local displacement map. For Photoshop use a flattened PSD. Relink on update.',
      ),
    liquify: z
      .strictObject({
        mesh: path.optional().describe('Optional .msh path. Omit on update to continue from the saved mesh.'),
        amount: z.number().min(-4).max(4).optional(),
        reset: flag,
        freeze: z.enum(liquidSources).optional(),
        freezeChannel: z.int().min(0).max(255).optional(),
        strokes: z.array(stroke).max(2048).optional(),
        faces: z
          .array(faceEdit)
          .max(32)
          .optional()
          .describe(
            'Use a region from photosuper_faces. Adjustments range from -100 to 100. Eyes are image left and right.',
          ),
      })
      .optional()
      .describe('Liquify only. Brush points are [x,y,pressure?] in document coordinates.'),
    opacity: z.number().min(0).max(1).optional(),
    blendMode: z.enum(blendModes).optional(),
    foreground: color.optional(),
    background: color.optional(),
    params: z
      .record(z.string().min(1).max(64), param)
      .optional()
      .describe(
        'Filter-specific options. Use photosuper_filters with kind for defaults, units and limits. Percentages are 0..100 unless indicated.',
      ),
  }
  return [
    op('pixelFilter', {
      ...fields,
      kind: filterKind,
      selection,
      liveWhenSmart: flag.describe(
        'Apply to smart objects as an editable filter. Pixel layers still use a pixel edit.',
      ),
    }),
    op('filterMask', {
      id,
      action: z.enum(filterMaskActions),
      selection,
      index,
      value: z.number().min(0).max(255).optional(),
      ...brushReference,
      points: brushPoints.optional(),
      size: z.number().min(0.1).max(4096).optional(),
    }),
    op('smartFilter', {
      ...fields,
      selection,
      kind: filterKind.optional(),
      action: z
        .enum(filterActions)
        .optional()
        .describe(
          'Default add on top. Index 0 is the top, processed last. update patches one item. stack sets global enabled. copyFrom takes from layer ID.',
        ),
      index,
      to: index,
      from: id.optional(),
      enabled: flag,
      maskEnabled: flag,
      maskLinked: flag,
      maskExtendWithWhite: flag,
    }),
  ]
}
