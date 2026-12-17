import { z } from 'zod'
import { colorNames } from '../core/shortcuts.js'
export const settings = z.strictObject({
  name: z.string().min(1).max(80).optional(),
  bindings: z.record(z.string(), z.array(z.string().max(64)).max(12)).optional(),
  replace: z.boolean().optional(),
  cycle: z.enum(['direct', 'shift']).optional(),
  hidden: z.array(z.string()).max(1024).optional(),
  colors: z.record(z.string(), z.enum(Object.keys(colorNames))).optional(),
  platform: z.enum(['mac', 'win']).optional(),
  format: z.enum(['json', 'kys', 'html']).optional(),
})
export function shortcutsSchema(path) {
  return z.strictObject({
    input: path.optional(),
    query: z.string().max(120).optional(),
    offset: z.int().min(0).optional(),
    limit: z.int().min(1).max(200).optional(),
    settings: settings.optional(),
    dryRun: z.boolean().optional(),
    output: path.optional(),
  })
}
