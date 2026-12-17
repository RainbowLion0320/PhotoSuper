import { z } from 'zod'
import { variableTypes, placements, horizontal, vertical } from '../core/variable-table.js'
import { dataPolicies } from '../core/variable-table.js'
import { textPolicies } from '../core/variable-fit.js'

const label = z.string().min(1).max(1024)
const optional = z.boolean().optional()
const field = z.string().min(1).max(255)
const safeKey = z
  .string()
  .min(1)
  .max(8192)
  .refine((k) => !['__proto__', 'constructor', 'prototype'].includes(k))
export function variableSchemas(op, id) {
  return [
    op('variable', {
      action: z.enum(['define', 'unbind', 'rename', 'relink', 'clear']),
      type: z.enum(variableTypes).optional(),
      id: id.optional(),
      sourceId: id.optional(),
      name: field.optional(),
      newName: field.optional(),
      method: z.enum(placements).optional(),
      align: z.enum(horizontal).optional(),
      valign: z.enum(vertical).optional(),
      clip: optional,
      resetFrame: optional,
    }),
    op('dataSet', {
      action: z.enum(['set', 'apply', 'import', 'clear', 'move', 'rename', 'remove']),
      name: label.optional(),
      newName: label.optional(),
      from: label.optional(),
      index: z.int().min(0).max(4095).optional(),
      values: z.record(safeKey, z.union([z.boolean(), z.string().max(65535)])).optional(),
      sourceLayers: z.record(safeKey, id).optional(),
      table: z.string().min(1).max(4000000).optional(),
      firstColumn: optional,
      append: optional,
    }),
  ]
}
export const variableSettings = z.strictObject({
  table: z.string().min(1).max(4096).optional().describe('Project CSV/TSV path to import after ops.'),
  firstColumn: optional,
  append: optional,
  names: optional.describe('Include $name on table export.'),
  assets: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(8192).optional(),
        input: z.string().min(1).max(4096),
        expect: z
          .string()
          .regex(/^[0-9a-f]{64}$/i)
          .optional(),
      }),
    )
    .max(4096)
    .optional(),
  sets: z.array(label).min(1).max(256).optional(),
  format: z.enum(['layered', 'psd', 'psb', 'png', 'jpg', 'webp']).optional(),
  maxSize: z.int().min(1).max(16384).optional(),
  keep: z.enum(dataPolicies).optional().describe('Batch outputs retain the current set unless overridden.'),
  textFit: z
    .enum(textPolicies)
    .optional()
    .describe('Variants only. Report overflow, shrink editable type or stop.'),
  minScale: z.number().min(0.1).max(1).optional(),
  textWidths: z.record(field, z.number().min(1).max(300000)).optional(),
  offset: z.int().min(0).max(4096).optional(),
  limit: z.int().min(1).max(256).optional(),
})
export function variableSchema(path, source, operations) {
  return z.strictObject({
    input: path.optional(),
    expect: source.expect,
    ops: operations.optional(),
    settings: variableSettings.optional(),
    output: path.optional(),
    dryRun: optional,
  })
}
