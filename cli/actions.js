import { parse } from 'node:path'
import { readAtn } from '../core/atn-file.js'
import { actionFromAtn, atnSummary } from '../core/atn-import.js'
import { exportAtn } from '../core/atn-export.js'
import { analyzeAction, compileAction } from '../core/action-sequence.js'
import { dataJobs } from '../core/action-data.js'
import { actionBatch } from '../core/action-batch.js'
import { fail, sha256 } from './files.js'

function source(workspace, p, inspect = false) {
  const atn = typeof p.action === 'string' && /\.atn$/i.test(p.action)
  const data =
    typeof p.action === 'string'
      ? workspace.read(p.action, ['.json', '.atn'], atn ? 32 * 1024 * 1024 : 8_000_000)
      : Buffer.from(JSON.stringify(p.action))
  const hash = sha256(data)
  if (p.expectAction && p.expectAction.toLowerCase() !== hash)
    fail('STALE_ACTION', 'The action changed. Inspect it again before playing.')
  let parsed
  if (!atn) {
    try {
      parsed = JSON.parse(data.toString('utf8').replace(/^\uFEFF/, ''))
    } catch {
      fail('INVALID_ACTION', '无法读取动作 JSON')
    }
  }
  if (atn || (parsed?.version === 1 && Array.isArray(parsed.actions))) {
    const set = atn ? readAtn(data) : null
    const total = (set || parsed).actions.length
    if (!total || total > 256) fail('INVALID_ACTION', 'Expected an action set with 1 to 256 actions.')
    const get = (i) => (atn ? actionFromAtn(set, i) : analyzeAction(parsed.actions[i]).action)
    const index = p.index
    if (index == null) {
      if (!inspect) fail('INVALID_ARGUMENT', 'Select an action using its zero-based index.')
      const summary = atn
        ? atnSummary(set)
        : {
            actions: parsed.actions.map((_, i) => {
              const a = get(i)
              return {
                index: i,
                name: a.name,
                set: a.set,
                steps: a.steps.length,
                blocked: a.steps.filter((s) => s.unavailable && !s.disabled).length,
              }
            }),
          }
      return { summary, hash, all: () => Array.from({ length: total }, (_, i) => get(i)) }
    }
    if (!Number.isInteger(index) || index < 0 || index >= total)
      fail('INVALID_ARGUMENT', 'Action index out of range.')
    parsed = get(index)
  } else if (p.index != null) fail('INVALID_ARGUMENT', 'Use index only with an action set.')
  return { ...analyzeAction(parsed), hash }
}
export function describeAction(workspace, p) {
  const { action, params, slots, project, hash, summary, all } = source(workspace, p, !p.input)
  if (!p.input) {
    if (
      ['active', 'targets', 'params', 'expect', 'dryRun', 'allowFiles'].some((k) => p[k] != null) ||
      (p.acknowledge != null && !p.output)
    )
      fail('INVALID_ARGUMENT', 'Provide an input file to run this action.')
    if (p.output) {
      const recipes = all ? all() : [action]
      const binary = /\.atn$/i.test(p.output)
      const result = binary
        ? exportAtn(recipes)
        : {
            notes: [],
            bytes: Buffer.from(JSON.stringify(all ? { version: 1, actions: recipes } : action, null, 2)),
          }
      if (binary && recipes.some((r) => r.steps.some((s) => s.unavailable)) && !p.acknowledge)
        fail(
          'INVALID_ARGUMENT',
          'The ATN keeps original unsupported events. Inspect them before explicitly acknowledging the export.',
        )
      if (!binary && result.bytes.length > 8_000_000)
        fail('TOO_LARGE', 'Select one action to export. JSON set exceeds 8 MB.')
      return {
        result: {
          actions: recipes.length,
          actionSha256: hash,
          notes: result.notes,
          ...workspace.write(p.output, ['.atn', '.json'], result.bytes),
        },
      }
    }
    if (summary) return { result: { ...summary, actionSha256: hash } }
    return {
      result: {
        name: action.name,
        set: action.set,
        params,
        slots,
        targets: action.targets,
        requiresProjectFiles: project,
        actionSha256: hash,
        steps: action.steps.map((s, i) => ({
          index: i + 1,
          label: s.label,
          event: s.event,
          op: s.operation?.op,
          disabled: s.disabled,
          dialog: s.dialog,
          pause: s.pause,
          note: s.note,
          caution: s.caution,
          unavailable: s.unavailable,
          operation: s.operation,
        })),
      },
    }
  }
  return {
    hash,
    action,
    resolve(doc) {
      const { active, targets, params, acknowledge, allowFiles } = p
      return compileAction(action, doc, { active, targets, params, acknowledge }, { allowFiles })
    },
  }
}
export async function runBatch(workspace, p, { open, edit, exportImage }) {
  if (!p.output && !p.dryRun) fail('INVALID_ARGUMENT', 'Choose a ZIP filename or dryRun.')
  if (p.output && p.dryRun) fail('INVALID_ARGUMENT', 'Choose output or dryRun.')
  const { action, hash, params } = source(workspace, p)
  if (!!p.data === !!p.jobs || (p.jobs && p.template))
    fail('INVALID_ARGUMENT', 'Provide jobs or a CSV table and optional template.')
  const jobs =
    p.jobs ||
    dataJobs(workspace.read(p.data, ['.csv', '.tsv'], 8_000_000).toString('utf8'), params).map((row, i) => {
      if (row.input && p.template) fail('INVALID_ARGUMENT', 'Use a template or the $input column, not both.')
      if (!row.input && !p.template) fail('INVALID_ARGUMENT', 'Missing template or $input on row ' + (i + 2))
      return { ...row, input: row.input || p.template }
    })
  const { manifest, sheet, archive } = await actionBatch(action, jobs, p, {
    load: async (job) => {
      const { doc, inputSha256 } = await open(job)
      return { doc, inputSha256, name: parse(job.input).name }
    },
    apply: async (doc, ops) => {
      if (ops.some((o) => o.linked && ['placeSmart', 'replaceSmart'].includes(o.op)))
        fail('INVALID_ARGUMENT', 'Embed source images when creating a portable archive.')
      await edit(doc, ops, workspace)
      return doc
    },
    encode: (canvas, format) => exportImage(canvas, 'image.' + format).bytes,
  })
  const result = { ...manifest, actionSha256: hash, dryRun: !!p.dryRun }
  if (!p.dryRun) Object.assign(result, workspace.write(p.output, ['.zip'], archive))
  const preview = workspace.root ? exportImage(sheet, null, 1500).bytes : undefined
  return { result, preview }
}
