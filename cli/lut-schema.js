import { z } from 'zod'
import { lookupOutputs } from '../core/lut-write.js'

const order = z.enum(['rgb', 'bgr']).optional()
const read = z.strictObject({
  dataOrder: order,
  tableOrder: order,
  interpolation: z.enum(['linear', 'tetrahedral', 'nearest']).optional(),
  bits: z.int().min(8).max(16).optional(),
  index: z.int().min(0).max(4095).optional(),
  cccid: z.string().max(256).optional(),
  clamp: z.boolean().optional(),
})
const triple = z.array(z.number().min(-65536).max(65536)).length(3)
export const lutOptions = z.strictObject({
  read: read.optional(),
  ids: z.array(z.int().nonnegative()).min(1).max(512).optional(),
  samples: z
    .array(z.array(z.number().min(-65536).max(65536)).min(1).max(4))
    .min(1)
    .max(1024)
    .optional(),
  format: z.enum(lookupOutputs).optional(),
  grid: z.int().min(2).max(129).optional(),
  title: z.string().max(240).optional(),
  copyright: z.string().max(512).optional(),
  outputBits: z.literal([8, 10, 12, 16]).optional(),
  range: z.array(triple).length(2).optional(),
})
export function lutCommandSchema(path, source, ops) {
  return z.strictObject({
    input: path.optional(),
    expect: source.expect,
    page: source.page,
    library: path.optional(),
    id: z.int().nonnegative().optional(),
    original: z.boolean().optional(),
    profile: z.boolean().optional(),
    settings: lutOptions.optional(),
    ops: ops.optional(),
    dryRun: z.boolean().optional(),
    output: path.optional(),
  })
}
