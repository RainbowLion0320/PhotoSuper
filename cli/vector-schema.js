import { z } from 'zod'
import { booleanOps, shapeKinds } from '../core/paths.js'
import {
  strokeCaps,
  strokeJoins,
  strokePositions,
  gradientStyles,
  gradientMethods,
} from '../core/shape-edit.js'
import { blendModes } from '../core/blend.js'

const fraction = z.number().min(0).max(1)
const point = z.number().min(-300000).max(300000)
const distance = z.number().min(0).max(16384)
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/)
const percent = z.number().min(0).max(100)
const axis = z.number().min(-128).max(127)
const inks = [
  z.strictObject({ c: percent, m: percent, y: percent, k: percent }),
  z.strictObject({ l: percent, a: axis, b: axis }),
]
export const solid = z
  .union([color, ...inks])
  .describe('Hex or document values. CMYK in percent, Lab in L*, a*, b*.')
const flag = z.boolean().optional()
const operation = z.enum(booleanOps).optional()
const dash = z.number().min(0).max(4096)
const index = z.int().min(0).max(998)
const offset = fraction.optional(),
  midpoint = z.number().min(0.01).max(0.99).optional()
const location = { offset, midpoint }
const angle = z.number().min(-3600).max(3600).optional()
const scale = z.number().min(0.01).max(100).optional()
const gradientSchema = (live) =>
  z
    .strictObject({
      name: z.string().max(1024).optional(),
      type: z.enum(['solid', 'noise']).optional(),
      noise: z
        .strictObject({
          colorModel: z.enum(['rgb', 'hsb', 'lab', 'hsl']).optional(),
          roughness: fraction.optional(),
          randomSeed: z.int().min(-2147483648).max(2147483647).optional(),
          restrictColors: flag,
          addTransparency: flag,
          min: z.array(fraction).length(4).optional(),
          max: z.array(fraction).length(4).optional(),
        })
        .optional(),
      style: z.enum(gradientStyles).optional(),
      angle,
      scale: z.number().min(0.00001).max(1000).optional(),
      aspectRatio: z.number().min(0.01).max(100).optional(),
      method: z.enum(gradientMethods).optional(),
      reverse: flag,
      align: flag,
      dither: flag,
      smoothness: fraction.optional(),
      offsetX: z.number().min(-100).max(100).optional(),
      offsetY: z.number().min(-100).max(100).optional(),
      stops: z
        .array(
          z.strictObject({
            color: live ? solid : color,
            ...(live
              ? {
                  nativeColor: z
                    .union(inks)
                    .optional()
                    .describe('Optional document components from inspect. Override the display swatch.'),
                }
              : {}),
            type: z.enum(['foreground', 'background', 'user']).optional(),
            opacity: fraction.optional(),
            ...location,
          }),
        )
        .min(2)
        .max(256)
        .optional(),
      opacityStops: z
        .array(z.strictObject({ opacity: fraction, offset: fraction, midpoint }))
        .min(2)
        .max(256)
        .optional(),
    })
    .optional()
export const gradient = gradientSchema(false)
export const liveGradient = gradientSchema(true)
const pathComponent = z.strictObject({
  knots: z
    .array(
      z.union([
        z.array(point).length(2),
        z.array(point).length(6),
        z.strictObject({ points: z.array(point).length(6), linked: flag }),
      ]),
    )
    .min(1)
    .max(65535)
    .describe('Each knot is [x,y] or [inX,inY,x,y,outX,outY] in document pixels.'),
  open: flag,
  operation,
  fillRule: z.enum(['even-odd', 'non-zero']).optional(),
})
const geometry = {
  kind: z.enum(shapeKinds).optional(),
  x: point.optional(),
  y: point.optional(),
  x2: point.optional(),
  y2: point.optional(),
  lineWeight: z
    .number()
    .min(0.001)
    .max(4096)
    .optional()
    .describe('Filled line thickness in pixels, independent of strokeWidth.'),
  arrowStart: flag,
  arrowEnd: flag,
  arrowWidth: dash.optional(),
  arrowLength: dash.optional(),
  arrowConcavity: z.int().min(-50).max(50).optional(),
  width: distance.optional(),
  height: distance.optional(),
  radius: z.union([distance, z.array(distance).length(4)]).optional(),
  sides: z.int().min(3).max(1024).optional(),
  ratio: fraction.optional(),
  rotation: angle,
  paths: z.array(pathComponent).min(1).max(4096).optional(),
  append: flag,
  operation,
  sourcePath: z.int().min(-1).max(998).optional().describe('Path panel index, -1 for work path.'),
}
const mask = {
  ...geometry,
  invert: flag,
  disabled: flag,
  linked: flag,
  density: fraction.optional(),
  feather: z.number().min(0).max(1000).optional(),
  matrix: z.array(point).length(6).optional(),
  component: z.int().min(0).max(4095).optional(),
}
const patternId = z.string().min(1).max(255).optional()
export const shapeFields = {
  ...mask,
  alignPixels: z.boolean().optional()
    .describe('Align the painted shape to pixel edges without moving its editable anchor points (PSD sn2P).'),
  color: solid.optional(),
  gradient: liveGradient,
  patternId,
  patternScale: scale,
  patternAngle: angle,
  patternLinked: z.boolean().optional(),
  patternX: point.optional(),
  patternY: point.optional(),
  fillEnabled: flag,
  strokeEnabled: flag,
  strokeColor: solid.optional(),
  strokeGradient: liveGradient,
  strokePatternId: patternId,
  strokePatternScale: scale,
  strokePatternAngle: angle,
  strokePatternX: point.optional(),
  strokePatternY: point.optional(),
  strokePatternLinked: flag,
  strokeWidth: dash.optional(),
  strokeOpacity: fraction.optional(),
  strokeMode: z.enum(blendModes).optional()
    .describe('Native shape stroke setting. Photoshop retains this value but paints the stroke separately. Use the layer blend mode for visible blending.'),
  position: z.enum(strokePositions).optional(),
  cap: z.enum(strokeCaps).optional(),
  join: z.enum(strokeJoins).optional(),
  miter: z.number().min(1).max(1000).optional(),
  dashes: z
    .array(dash)
    .max(64)
    .refine((values) => !values.length || values.some((v) => v > 0), '虚线间距不能全为零')
    .describe(
      'Alternating marks and gaps, e.g. [8,4]. Use [] for solid. Photoshop discards a lone value. Inspect vector.dashPreview for effective pixels.',
    )
    .optional(),
  dashUnit: z.enum(['pixels', 'width']).optional()
    .describe('Use with dashes. Default pixels. Width multiples follow the stroke width when resized.'),
  dashOffset: z.number().min(-4096).max(4096).optional().describe('Phase in pixels, independent of dashUnit.'),
}
export const maskFields = { ...mask, action: z.enum(['set', 'add', 'remove', 'options']).optional() }
export const pathFields = {
  ...geometry,
  index: index.optional(),
  flatness: z.number().min(0).max(100).optional(),
  action: z.enum(['work', 'save', 'clear', 'update', 'rename', 'remove', 'clip', 'unclip']),
}
