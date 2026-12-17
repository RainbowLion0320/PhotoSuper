import { extname } from 'node:path'
import { fail, sha256 } from './files.js'
import { dominantColors, sampleHue, colorStrip } from '../core/hue-analysis.js'
import { histogramData, histogramSummary, histogramSource } from '../core/histogram.js'
import { histogramPreview } from '../core/histogram-plot.js'
import { locate } from '../core/document.js'
import {
  toneTypes,
  toneLimit,
  readTonePreset,
  writeTonePreset,
  presetInputs,
  tonePreset,
  applyTonePreset,
} from '../core/tone-preset.js'

function load(workspace, library) {
  return readTonePreset(workspace.read(library, toneTypes, toneLimit), library)
}
export function prepareTone(workspace, doc, action) {
  return applyTonePreset(action, load(workspace, action.library), doc.mode)
}
function describe(workspace, params, preset, mode, hash) {
  const { output, library, channel, low, high, plate, weighted, bins, source } = params
  if ([low, high, plate, weighted, bins, source].some((v) => v != null))
    fail('INVALID_ARGUMENT', 'Histogram settings require image or layer input.')
  if (library && channel)
    fail('INVALID_ARGUMENT', 'Set channel on the apply step for a single destination channel.')
  const type = preset.type
  const step = presetInputs(preset, mode)
  const result = {
    inputSha256: hash,
    type,
    mode,
    records: preset.rows.size,
    example: { op: 'adjustment', ...step },
  }
  if (library) result.apply = { op: 'adjustment', kind: step.kind, library }
  if (output) {
    const bytes = writeTonePreset(preset)
    const copy = readTonePreset(bytes, type)
    if (JSON.stringify(presetInputs(copy, mode)) !== JSON.stringify(step))
      fail('DOCUMENT_ERROR', 'Tone preset readback failed.')
    Object.assign(result, workspace.write(output, ['.' + type], Buffer.from(bytes)))
  }
  return { result }
}
export async function toneCommand(workspace, params, open, edit) {
  const { input, id, library, output, channel, source, low = 0, high = 255 } = params
  if (!!input === !!library) fail('INVALID_ARGUMENT', 'Choose an input or a tone preset.')
  if (library) {
    if (params.colors || params.points) fail('INVALID_ARGUMENT', 'Color analysis requires a document.')
    if (id != null || params.ops || params.page != null)
      fail('INVALID_ARGUMENT', 'Use input with document options.')
    const preset = load(workspace, library)
    return describe(workspace, params, preset, 'RGB', sha256(preset.original))
  }
  const { doc, inputSha256 } = await open(workspace, params)
  if (params.ops) await edit(doc, params.ops, workspace)
  const l = id != null ? locate(doc, id).l : null
  if (params.colors || params.points) {
    if (['low', 'high', 'plate', 'weighted', 'bins', 'channel'].some((k) => params[k] !== undefined))
      fail('INVALID_ARGUMENT', 'Histogram parameters are separate from color analysis.')
    if (source === 'image' && id != null) fail('INVALID_ARGUMENT', 'Omit id to inspect the whole image.')
    const src = histogramSource(doc, source ?? (l?.adjustment ? 'below' : l ? 'layer' : 'image'), id)
    const analysis = params.colors ? dominantColors(src) : {}
    const samples = params.points?.map((point) => sampleHue(src, ...point))
    const example = analysis.colors?.length
      ? {
          op: 'adjustment',
          kind: 'hue/saturation',
          settings: { ...analysis.settings, [analysis.colors[0].zone + '.saturation']: 15 },
        }
      : undefined
    const result = { inputSha256, mode: doc.mode, ...analysis, samples, example }
    const list = analysis.colors?.length ? analysis.colors : (samples ?? [])
    const preview = list.length ? colorStrip(list).toBuffer('image/png') : undefined
    if (output) {
      const ext = extname(output).toLowerCase()
      if (ext === '.png' && !preview) fail('INVALID_ARGUMENT', 'The image has no distinct colors.')
      const bytes = ext === '.png' ? preview : Buffer.from(JSON.stringify(result) + '\n')
      Object.assign(result, workspace.write(output, ['.png', '.json'], bytes))
    }
    return { result, preview }
  }
  if (l?.adjustment && !source)
    return describe(
      workspace,
      params,
      tonePreset(
        l.adjustment,
        doc.mode,
        channel,
        l.adjustmentOrigin?.bodies?.hue2 ?? l.adjustmentOrigin?.bodies?.selc,
      ),
      doc.mode,
      inputSha256,
    )
  if (source === 'image' && id != null) fail('INVALID_ARGUMENT', 'Omit id to inspect the full image.')
  const data = histogramData(doc, { ...params, source: source ?? (l ? 'layer' : 'image') })
  const result = { inputSha256, ...histogramSummary(data, params) }
  const range = low === 0 && high === 255 ? null : [low, high]
  const preview = histogramPreview(data, channel, range).toBuffer('image/png')
  if (output) {
    const ext = extname(output).toLowerCase()
    let content
    if (ext === '.csv') {
      const keys = Object.keys(result.channels)
      const rows = [['level', ...keys]]
      for (let i = low; i <= high; i++) rows.push([i, ...keys.map((k) => data.table[k].bins[i])])
      content = Buffer.from(rows.map((row) => row.join(',') + '\r\n').join(''))
    } else if (ext === '.json')
      content = Buffer.from(
        JSON.stringify({ ...result, ...histogramSummary(data, { ...params, bins: true }) }) + '\n',
      )
    else if (ext === '.png') content = preview
    else
      fail(
        'INVALID_ARGUMENT',
        'Histogram output needs PNG, CSV or JSON. Use id of an adjustment for ACV, AMP or ALV.',
      )
    Object.assign(result, workspace.write(output, [ext], content))
  }
  return { result, preview }
}
