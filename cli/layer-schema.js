import { z } from 'zod'
import { labelNames, lockNames, linkActions, knockoutNames, rangeKeys } from '../core/layer-options.js'
import { alignments, distributes, mergeModes, orders } from '../core/layer-stack.js'

export function layerSchemas(op, id, name) {
  const ids = z.array(id).min(1).max(512)
  const target = { id: id.optional(), ids: ids.optional() }
  const flag = z.boolean().optional()
  const line = z
    .array(z.int().min(0).max(255))
    .length(4)
    .describe('Two black then two white Blend If handles, ascending.')
    .optional()
  const relative = z.enum(['selection', 'layers', 'canvas']).optional()
  return [
    op('layerOptions', {
      ...target,
      label: z.enum(Object.keys(labelNames)).optional(),
      protect: z.strictObject(Object.fromEntries(Object.keys(lockNames).map((k) => [k, flag]))).optional(),
      link: z.enum(linkActions).optional(),
      unlockBackground: flag,
    }),
    op('blending', {
      id,
      knockout: z.enum(knockoutNames).optional(),
      excludeChannels: z.array(z.int().min(0).max(3)).max(4).optional(),
      blendIf: z
        .array(
          z.strictObject({
            channel: z.union([z.enum(rangeKeys), z.int().min(0).max(4)]),
            source: line,
            underlying: line,
          }),
        )
        .min(1)
        .max(5)
        .optional(),
      transparencyShapesLayer: flag,
      blendClippedElements: flag,
      blendInteriorElements: flag,
      layerMaskAsGlobalMask: flag,
      vectorMaskAsGlobalMask: flag,
    }),
    op('reorder', { ids, where: z.enum(orders), relativeTo: id.optional() }),
    op('deleteLayers', { ids }),
    op('emptyGroup', { name, above: id.optional(), label: z.enum(Object.keys(labelNames)).optional() }),
    op('ungroup', { ids, discardGroupEffects: flag }),
    op('align', { ids, edge: z.enum(alignments), relative }),
    op('distribute', { ids, edge: z.enum(distributes), relative }),
    op('mergeLayers', { ...target, name, mode: z.enum(mergeModes).optional() }),
  ]
}
