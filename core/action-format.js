import { z } from 'zod'

// An action is portable data, not JavaScript. Only user-chosen parameters,
// document-local layer references and known editor commands are expanded.
export const slotKey = z
  .string()
  .regex(/^[\p{L}_][\p{L}\p{N}_-]{0,63}$/u)
  .refine((k) => !['__proto__', 'prototype', 'constructor', 'toString', 'valueOf'].includes(k))
const name = z.string().trim().min(1).max(255)
export const scalar = z.union([z.string().max(65535), z.number().finite(), z.boolean()])
export const parameterValues = z.record(slotKey, scalar)
export const layerBindings = z.record(slotKey, z.int().nonnegative())
export const actionLayer = z.strictObject({
  path: z.array(name).min(1).max(96),
  type: z.enum(['text', 'smart', 'vector', 'adjustment', 'group', 'pixel']).optional(),
})
export const actionStep = z.strictObject({
  label: name.optional(),
  atnId: z.int().min(0).max(32767).optional(),
  event: name.optional(),
  caution: z.string().max(255).optional(),
  pause: z.boolean().optional(),
  disabled: z.boolean().optional(),
  dialog: z.boolean().optional(),
  note: z.string().trim().max(1000).optional(),
  operation: z.record(z.string().max(128), z.unknown()).optional(),
  unavailable: z.string().min(1).max(255).optional(),
})
export const actionFormat = z.strictObject({
  version: z.literal(1),
  name,
  set: name.optional(),
  atn: z.string().min(1).max(2000000).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .optional(),
  shortcut: z
    .string()
    .regex(/^(Shift\+)?(Alt\+)?F([2-9]|1[0-2])$/)
    .optional(),
  targets: z.record(slotKey, actionLayer).optional(),
  steps: z.array(actionStep).max(256),
})
export const actionValues = {
  active: z.int().nonnegative().optional(),
  targets: layerBindings.optional(),
  params: parameterValues.optional(),
  acknowledge: z.boolean().optional(),
}
export const actionSource = z
  .union([
    z.string().min(1).max(4096),
    z.looseObject({
      name: z.string(),
      version: z.literal(1),
      steps: z.array(z.record(z.string(), z.unknown())).max(256),
    }),
  ])
  .describe(
    'PhotoSuper action object or project-relative .json or .atn action set. Each step has an operation. @active means the current layer. Optional parameters use {"$param":"title","default":"Hello"}.',
  )
