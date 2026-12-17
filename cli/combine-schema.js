import { z } from 'zod'
import { geometrySchemas } from './geometry-schema.js'
import { stackFields } from './smart-schema.js'
import { photoMethods, toneMethods } from '../core/combine.js'
import { responseNames } from '../core/hdr-response.js'
import { profileList } from '../core/color-profile.js'

const flag = z.boolean().optional()
const position = z.int().min(1).max(64)
const stops = z.number().min(-64).max(64).optional()
const hdr = z.strictObject({
  reference: position.optional().describe('One-based deghosting reference.'),
  exif: flag,
  base: stops,
  response: z.enum(Object.keys(responseNames)).optional(),
  power: z.number().min(0.1).max(10).optional(),
  curves: z
    .array(z.array(z.number().min(0).max(65536)).length(256))
    .length(3)
    .optional(),
  deghost: flag,
  threshold: z.number().min(0.05).max(6).optional(),
  feather: z.int().min(0).max(64).optional(),
  ghostChannel: flag,
  keepRadiance: flag,
})
const tone = z.strictObject({
  toning: z.enum(Object.keys(toneMethods)).optional(),
  exposure: z.number().min(-32).max(32).optional(),
  gamma: z.number().min(0.1).max(10).optional(),
  strength: z.number().min(0).max(4).optional(),
  detail: z.number().min(0).max(4).optional(),
  radius: z.int().min(1).max(500).optional(),
  dither: flag,
})
export function combineCommand(source, destination, operations, name, color, dimension) {
  const photo = Object.fromEntries(
    geometrySchemas((n, o) => [n, z.strictObject(o)], position, color, dimension),
  )
  const settings = z.strictObject({
    method: z.enum(Object.keys(photoMethods)).optional(),
    depth: z.literal([8, 16, 32]).optional(),
    profile: z
      .enum(
        profileList()
          .filter((p) => p.mode === 'RGB')
          .map((p) => p.id),
      )
      .optional(),
    center: flag,
    smart: flag,
    asObject: flag,
    align: flag,
    alignment: photo.autoAlign.omit({ ids: true, scaleStyles: true }).optional(),
    blend: flag,
    blending: photo.autoBlend.omit({ ids: true, method: true }).optional(),
    fillEdges: flag,
    stack: z.strictObject(stackFields).optional(),
    hdr: hdr.optional(),
    keepSources: flag,
    tone: tone.optional(),
  })
  return z.strictObject({
    inputs: z
      .array(
        z.strictObject({
          ...source,
          name,
          ev: stops.describe('Relative exposure in stops. Brighter means positive.'),
        }),
      )
      .min(2)
      .max(64)
      .optional(),
    settings: settings.optional(),
    ops: operations.optional(),
    ...destination,
  })
}
