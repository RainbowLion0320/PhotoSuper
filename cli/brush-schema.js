import { z } from 'zod'
import { brushRanges, brushFlags, brushChoices } from '../core/brush-settings.js'

const sampler = z
  .strictObject({
    width: z.int().min(1).max(4096),
    height: z.int().min(1).max(4096),
    data: z.string().min(4).max(5592408).describe('Base64 of a single 8 bit alpha plane in row-major order.'),
  })
  .optional()
export const brushSchema = z
  .strictObject({
    ...Object.fromEntries(
      Object.entries(brushRanges).map(([k, [, min, max, int]]) => [
        k,
        (int ? z.int() : z.number()).min(min).max(max).optional(),
      ]),
    ),
    ...Object.fromEntries(Object.entries(brushChoices).map(([k, v]) => [k, z.enum(v).optional()])),
    ...Object.fromEntries(brushFlags.map((k) => [k, z.boolean().optional()])),
    background: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
    center: z.array(z.number().min(-100000).max(100000)).length(2).optional(),
    tip: sampler,
    texture: sampler,
  })
  .optional()
  .describe(
    'Dab spacing and scatter in multiples of diameter. Fractional flow and opacity. Use pressureSize or pressureOpacity with pressure input.',
  )
export const brushReference = {
  brushLibrary: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe('Project-relative .abr or PhotoSuper JSON file. Omit for built-in presets.'),
  brushPreset: z
    .int()
    .min(0)
    .max(511)
    .optional()
    .describe('Zero-based photosuper_brushes index. Explicit settings override this preset.'),
  brush: brushSchema,
}
export const brushPoints = z
  .array(z.array(z.number().min(-100000).max(1e9)).min(2).max(7))
  .min(1)
  .max(10000)
  .describe(
    'Points are [x,y,pressure=1,tiltX=0,tiltY=0,twist=0,timeMilliseconds=0]. Angles in degrees, pressure 0..1.',
  )
