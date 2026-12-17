import { basename, extname } from 'node:path'
import { lookupPresets } from '../core/lut-presets.js'
import { z } from 'zod'
import { lookupFormats, lookupLimit, readLookup, embeddedLookup } from '../core/lut.js'
import { lookupSettings, originalLookup } from '../core/lut-edit.js'
import { gradeLookup } from '../core/lut-grade.js'
import { lookupChart, lookupSamples } from '../core/lut-preview.js'
import { checkLookup, writeLookup, lookupOutputs } from '../core/lut-write.js'
import { locate } from '../core/document.js'
import { fail, sha256 } from './files.js'
import { lutOptions } from './lut-schema.js'

const extensions = lookupFormats.map((x) => '.' + x)
export function prepareLookupStep(workspace, step, budget) {
  const { library, ...rest } = step
  if (budget.lutPath !== library) {
    const bytes = workspace.read(library, extensions, lookupLimit)
    budget.lut = { name: basename(library), bytes }
    budget.lutPath = library
  }
  return { ...rest, lookup: budget.lut }
}
function guide() {
  return {
    presets: lookupPresets,
    formats: lookupFormats,
    output: lookupOutputs,
    settings: z.toJSONSchema(lutOptions),
    notes: [
      'Use library to inspect or convert one local LUT. Use settings.read.index (zero-based) or cccid for ASC CDL.',
      'Use input to bake visible adjustment layers, settings.ids to limit layers, or id for a single embedded lookup. Only per-pixel transforms can be baked. Original extracts the embedded file, profile selects an embedded ICC.',
      'Preview wedges show input above result. Samples use native unit values for ICC output, otherwise RGB. CMYK uses ink coverage. Lab uses L/100, (a+128)/255, (b+128)/255.',
      'To apply a LUT use an adjustment step with kind color lookup and library. Pass read settings directly under step.settings.',
    ],
    examples: [
      { library: 'film.cube', settings: { samples: [[0.2, 0.1, 0.5]] } },
      { input: 'edit.psd', settings: { grid: 33 }, output: 'grade.cube' },
      { input: 'edit.psd', id: 2, original: true, output: 'embedded.cube' },
    ],
  }
}
const invalid = (m) => fail('INVALID_ARGUMENT', m)
export async function lutCommand(workspace, p, open, edit) {
  if (!Object.keys(p).length) return { result: guide() }
  const { input, library, output, id, ops, original, profile, dryRun } = p
  if (!!input === !!library) invalid('Choose one document or one local LUT library.')
  if (output && dryRun) invalid('Choose dryRun or a new output file.')
  const cfg = { ...p.settings }
  const extension = extname(output || '')
    .slice(1)
    .toLowerCase()
  const selected = extension === 'icm' ? 'icc' : extension
  if (!original && !profile && output && selected !== 'png') {
    if (!lookupOutputs.includes(selected) || (cfg.format && cfg.format !== selected))
      invalid('LUT output format and extension do not match.')
    cfg.format = selected
  }
  let t,
    result = {}
  if (library) {
    if (id != null || ops || p.page != null || original || profile || cfg.ids)
      invalid('Document options require input.')
    const bytes = workspace.read(library, extensions, lookupLimit)
    result.inputSha256 = sha256(bytes)
    if (p.expect && p.expect.toLowerCase() !== result.inputSha256) fail('STALE_INPUT', 'Lookup file changed.')
    t = readLookup(bytes, library, cfg.read)
    result.example = { op: 'adjustment', kind: 'color lookup', library, settings: cfg.read }
  } else {
    if (cfg.read) invalid('Read options require a LUT library.')
    const { doc, inputSha256 } = await open(workspace, p)
    if (ops) await edit(doc, ops, workspace)
    result.inputSha256 = inputSha256
    if (id != null) {
      if (cfg.ids) invalid('Choose a single lookup id or a set of grade layer ids.')
      const a = locate(doc, id).l.adjustment
      if (a?.type !== 'color lookup') invalid('Select a color lookup layer.')
      result.lookup = lookupSettings(a)
      if (original || profile) {
        if (p.settings) invalid('Original extraction cannot take conversion options.')
        const { bytes, format } = originalLookup(a, profile)
        if (output && (format !== selected || !lookupFormats.includes(format)))
          invalid('Embedded data requires .' + format)
        result.original = { format, bytes: bytes.length, sha256: sha256(bytes) }
        if (output) Object.assign(result, workspace.write(output, ['.' + extension], Buffer.from(bytes)))
        return { result }
      }
      t = embeddedLookup(a, doc)
    } else {
      if (original || profile) invalid('Original extraction requires a color lookup layer id.')
      t = gradeLookup(doc, cfg)
    }
  }
  const { batch, apply, ...info } = t
  Object.assign(result, { source: info })
  if (cfg.samples) result.samples = lookupSamples(t, cfg.samples)
  const preview = lookupChart(t).toBuffer('image/png')
  let content
  if (cfg.outputBits !== undefined && cfg.format !== '3dl') invalid('Output bit depth requires 3DL format.')
  if (dryRun || cfg.format || cfg.grid || cfg.range || cfg.title || cfg.copyright) {
    const { bytes, report } = checkLookup(t, writeLookup(t, cfg), cfg)
    result.export = { ...report, sha256: sha256(bytes) }
    content = Buffer.from(bytes)
  }
  if (output)
    Object.assign(result, workspace.write(output, ['.' + extension], extension === 'png' ? preview : content))
  return { result, preview }
}
