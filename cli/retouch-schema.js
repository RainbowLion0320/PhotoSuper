import { repairNames, repairOutputs, repairMethods, repairRotations } from '../core/repair.js'
import { z } from 'zod'
import { brushReference, brushPoints } from './brush-schema.js'
import {
  retouchKinds,
  retouchRanges,
  retouchFlags,
  sourceModes,
  sampleModes,
  replacementModes,
  tonalRanges,
  historyStyles,
} from '../core/retouch-source.js'

export function repairSchema(op, id, selection, name) {
  const unit = z.number().min(0).max(1).optional()
  return op('repair', {
    id,
    name,
    above: id.optional(),
    selection,
    action: z
      .enum(Object.keys(repairNames))
      .describe(
        'Active selection or selection box. patch samples destination+offset. move fills the original and moves it by offset. extend copies by offset. fill synthesizes an in-place replacement.',
      ),
    output: z
      .enum(Object.keys(repairOutputs))
      .optional()
      .describe('Default new independent pixel layer. Current only for flat color modes.'),
    sample: z.enum(Object.keys(sourceModes)).optional(),
    method: z.enum(Object.keys(repairMethods)).optional(),
    offset: z.array(z.int().min(-32768).max(32768)).length(2).optional(),
    sourceId: id.optional(),
    sourceArea: selection,
    sourceChannel: z.int().min(0).max(55).optional(),
    rotation: z.enum(Object.keys(repairRotations)).optional(),
    mirror: z.boolean().optional(),
    scale: z.boolean().optional(),
    moveSelection: z.boolean().optional(),
    ignoreAdjustments: z.boolean().optional(),
    transparent: z.boolean().optional(),
    structure: unit,
    colorAdapt: unit,
    opacity: unit,
    diffusion: z.int().min(1).max(7).optional(),
    seed: z.int().min(0).max(2147483647).optional(),
  })
}

export function retouchSchema(op, id, selection, color) {
  const coord = z.array(z.number().min(-100000).max(100000)).length(2).optional()
  const values = Object.fromEntries(
    Object.entries(retouchRanges).map(([key, [min, max, int]]) => [
      key,
      (int ? z.int() : z.number()).min(min).max(max).optional(),
    ]),
  )
  const flags = Object.fromEntries(retouchFlags.map((k) => [k, z.boolean().optional()]))
  return op('retouch', {
    id,
    kind: z
      .enum(retouchKinds)
      .describe(
        'Pixels. Clone/heal: source=[x,y] maps to first point. For a non-destructive pass add an empty layer, then set sample=below. Source layer by sourceId.',
      ),
    points: brushPoints,
    size: z.number().min(0.1).max(4096),
    ...brushReference,
    ...values,
    ...flags,
    selection,
    sourceArea: selection,
    source: coord,
    offset: coord,
    sourceId: id.optional(),
    color: color.optional(),
    background: color.optional(),
    patternId: z.string().min(1).max(256).optional(),
    sample: z.enum(Object.keys(sourceModes)).optional(),
    sampling: z.enum(Object.keys(sampleModes)).optional(),
    method: z.enum(['auto', 'smooth', 'texture']).optional(),
    replacementMode: z.enum(Object.keys(replacementModes)).optional(),
    range: z.enum(Object.keys(tonalRanges)).optional(),
    style: z.enum(Object.keys(historyStyles)).optional(),
  })
}
