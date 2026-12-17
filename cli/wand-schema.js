import { z } from 'zod'
import { wandMatches } from '../core/wand.js'

export const colorMatch = z
  .enum(Object.keys(wandMatches))
  .optional()
  .describe(
    'Wand, bucket, grow and similar matching. photoshop uses working colors, plus a logarithmic highlight range for HDR grow and similar. HDR wand and bucket default to native values. channels compares native components, exact tuples at tolerance 0. display compares the RGB preview.',
  )
