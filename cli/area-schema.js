import { z } from 'zod'
import { liveGradient, solid as swatch } from './vector-schema.js'
import { areaTargets } from '../core/area-paint.js'
import { colorMatch } from './wand-schema.js'
import { paintModes } from '../core/brush-settings.js'
import { blendModes } from '../core/blend.js'
const ratio = z.number().min(0).max(1).optional()
const flag = z.boolean().optional()
export const pixelColor = z
  .union([
    swatch,
    z.strictObject({ screen: z.string().regex(/^#[0-9a-fA-F]{6}$/) }),
    z.strictObject({
      mode: z.enum(['CMYK', 'Lab', 'RGB', 'Grayscale']),
      depth: z.union([z.literal(8), z.literal(16), z.literal(32)]),
      channels: z.array(z.number().finite()).min(1).max(4),
    }),
  ])
  .describe(
    'Working hex, {screen: #rrggbb} for sRGB input, matching CMYK/Lab components, or pixelColor from a sampler. Use a matching mode and depth. Channels are file samples in order, no alpha. For CMYK zero is full ink.',
  )
const line = z.array(z.number().min(-100000).max(100000)).length(4).optional()
export function areaSchemas(op, id, selection, color, name, coordinate) {
  const shared = {
    id,
    selection,
    target: z
      .enum(areaTargets)
      .optional()
      .describe(
        'Default pixels. For component (layer color) or channel (extra alpha/spot) specify zero-based index, for mask or filterMask supply the owner id.',
      ),
    index: z.int().min(0).max(55).optional(),
    blendMode: z.enum(paintModes).optional(),
    opacity: ratio,
    seed: z.int().min(0).max(2147483647).optional(),
    preserveAlpha: flag,
  }
  const solid = {
    ...shared,
    color: pixelColor.optional(),
    background: color.optional(),
    patternId: z.string().min(1).max(256).optional(),
    patternAngle: z.number().min(-360).max(360).optional(),
    patternScale: z.number().min(0.01).max(100).optional(),
    offset: z.array(coordinate).length(2).optional(),
  }
  const ramp = {
    line,
    gradient: liveGradient,
    color: swatch.optional(),
    end: swatch.optional(),
    gradientPreset: z.int().min(0).max(4095).optional(),
    gradientLibrary: z.string().min(1).max(4096).optional(),
    foreground: color.optional(),
    background: color.optional(),
  }
  return [
    op('fill', solid),
    op('bucket', {
      ...solid,
      x: coordinate,
      y: coordinate,
      tolerance: z.number().min(0).max(255).optional(),
      antialias: flag,
      merged: flag,
      contiguous: flag,
      colorMatch,
      sampleSize: z.int().min(1).max(101).optional(),
    }),
    op('strokeSelection', {
      ...solid,
      width: z.int().min(1).max(1000),
      position: z.enum(['inside', 'center', 'outside']).optional(),
    }),
    op('gradient', { ...shared, ...ramp }),
    op('gradientLayer', {
      id: id.optional().describe('Omit to create a live gradient layer. With an id edits the existing fill.'),
      name,
      above: id.optional(),
      selection,
      blendMode: z.enum(blendModes).optional(),
      opacity: ratio,
      ...ramp,
    }),
  ]
}
