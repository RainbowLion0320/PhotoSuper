import { z } from 'zod'
import { scaleOrders, scaleQualities } from '../core/seam-carving.js'
import { scaleMasks, scaleOutputs, scaleScopes } from '../core/content-scale.js'
import { anchors } from '../core/geometry-plan.js'
import { warpInterpolations } from '../core/warp-map.js'

export function contentScaleSchema(op, id, selection, name) {
  const channel = z.int().min(0).max(55).optional()
  const bool = z.boolean().optional()
  const coord = z.number().min(-100000).max(100000)
  const size = z.int().min(1).max(16384).optional()
  const ratio = z.number().min(0).max(1).optional()
  return op('contentScale', {
    id,
    name,
    selection,
    width: size,
    height: size,
    x: coord.int().optional(),
    y: coord.int().optional(),
    anchor: z.enum(anchors).optional(),
    amount: ratio.describe('1 uses content-aware paths, 0 conventional scaling.'),
    skin: bool,
    scope: z.enum(Object.keys(scaleScopes)).optional(),
    protect: z.enum(scaleMasks).optional(),
    remove: z.enum(scaleMasks).optional(),
    protectChannel: channel,
    removeChannel: channel,
    strokes: z
      .array(
        z.strictObject({
          mode: z.enum(['protect', 'remove', 'erase']),
          size: z.number().min(1).max(4096),
          points: z
            .array(z.tuple([coord, coord]))
            .min(1)
            .max(16000),
        }),
      )
      .max(1000)
      .optional(),
    output: z.enum(Object.keys(scaleOutputs)).optional(),
    rigidity: ratio,
    quality: z.enum(scaleQualities).optional(),
    order: z.enum(scaleOrders).optional(),
    copy: bool,
    keepSelection: bool,
    linkedMask: bool,
    resizeCanvas: bool,
    interpolation: z.enum(warpInterpolations).optional(),
  })
}
