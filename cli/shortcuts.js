import { settings } from './shortcut-schema.js'
import { extname } from 'node:path'
import { z } from 'zod'
import { fail, sha256 } from './files.js'
import { shortcutRows } from '../app/shortcut-catalog.js'
import { shortcutModel } from '../core/shortcuts.js'
const model = shortcutModel(shortcutRows)
export function shortcutsTask(workspace, p) {
  const invalid = (s) => fail('INVALID_ARGUMENT', s)
  if (p.dryRun && p.output) invalid('Choose dryRun or a new output.')
  if (!Object.keys(p).length)
    return {
      result: {
        settings: z.toJSONSchema(settings),
        commands: shortcutRows.length,
        examples: [
          { query: 'curves' },
          { settings: { bindings: { palette: ['Mod+K', 'F11'] } }, output: 'keys.json' },
        ],
        notes: [
          'Read a KYS or JSON preset. Query by command, title or chord. Mod = Command / Ctrl. Empty arrays unbind a command.',
          'Set replace to explicitly displace conflicting assignments. Hidden replaces the hidden list. JSON includes menu preferences. KYS retains unknown input records.',
        ],
      },
    }
  const source = p.input ? workspace.read(p.input, ['.json', '.kys'], 3 * 1024 * 1024) : null
  const { profile: original, report } = source ? model.read(source) : { profile: model.preset() }
  const ext = p.output ? extname(p.output).toLowerCase().slice(1) : undefined
  const { platform, format = ext || 'json', ...patch } = p.settings || {}
  if (p.output && ext !== format) invalid('Use an output extension that matches format.')
  const { profile, displaced } = model.apply(original, patch)
  const { bindings, groups } = model.resolved(profile)
  const rows = model.search(profile, p.query)
  const offset = p.offset ?? 0,
    limit = p.limit ?? 40
  const result = {
    name: profile.name,
    total: rows.length,
    offset,
    cycle: profile.cycle,
    displaced,
    groups,
    items: rows
      .slice(offset, offset + limit)
      .map((row) => ({
        ...row,
        keys: bindings[row.id],
        hidden: profile.hidden.includes(row.id),
        color: profile.colors[row.id],
      })),
  }
  if (report)
    result.imported = {
      ...report,
      unsupportedCount: report.unsupported.length,
      unsupported: report.unsupported.slice(offset, offset + limit),
    }
  if (source) result.inputSha256 = sha256(source)
  if (p.output || p.dryRun) {
    const { bytes, ...summary } = model.write(profile, format, platform)
    result.export = { format, ...summary, bytes: bytes.length, sha256: sha256(bytes) }
    if (p.output)
      Object.assign(result, workspace.write(p.output, ['.json', '.kys', '.html'], Buffer.from(bytes)))
    else result.dryRun = true
  }
  return { result }
}
