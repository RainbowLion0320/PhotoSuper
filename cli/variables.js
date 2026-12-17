import { z } from 'zod'
import { basename, extname } from 'node:path'
import { fail, sha256 } from './files.js'
import { applyOperation, flatten, saveDocument, renderDocument } from '../core/document.js'
import { variableInfo } from '../core/variables.js'
import { variableFiles } from '../core/variable-image.js'
import { verifySaved } from '../core/audit.js'
import { displayCanvas } from '../core/color-view.js'
import {
  dataMaterials,
  variableBatch,
  variableCanvas,
  variableVariant,
  pickSets,
} from '../core/variable-batch.js'
import { decodeTable, variableTable } from '../core/variable-table.js'
import { variableSettings } from './variable-schema.js'

const invalid = (message) => fail('INVALID_ARGUMENT', message)
function guide() {
  return {
    settings: z.toJSONSchema(variableSettings),
    notes: [
      'Run optional ops on the template, then import settings.table. Data is never interpreted as a path or instruction. Provide each image under settings.assets.',
      'Inspect with input only. Offset and limit page the values. No output is written. Names and paths can be sensitive.',
      'Use a new PSD/PSB to save the template. Select one set for a specific variant. For ZIP and dryRun with sets, each row starts from the template. Current is the default retention policy for variants.',
      'Variant textFit defaults to report. Shrink retains the original point baseline or box, stopping at minScale (default 0.4). Set textWidths per point variable in page pixels.',
      'Use CSV/TSV for a table. With names=true the first column is $name, for PhotoSuper round trips. Treat formulas in tables as untrusted text.',
    ],
    examples: [
      { input: 'poster.psd', settings: { table: 'captions.tsv', firstColumn: true }, output: 'template.psd' },
      {
        input: 'template.psd',
        settings: { assets: [{ key: 'a.jpg', input: 'images/a.jpg' }], sets: ['Blue'] },
        dryRun: true,
      },
      {
        input: 'template.psd',
        settings: { format: 'psb', assets: [{ input: 'images/a.jpg' }] },
        output: 'versions.zip',
      },
    ],
  }
}
export async function variablesTask(workspace, p, { open, edit, exportImage }) {
  if (!Object.keys(p).length) return { result: guide() }
  if (!p.input) invalid('Specify input or call variables without arguments.')
  if (p.dryRun && p.output) invalid('Choose dryRun or a new output.')
  const { doc, inputSha256 } = await open(workspace, p)
  const cfg = p.settings || {}
  if (p.ops) await edit(doc, p.ops, workspace)
  if (cfg.table) {
    const table = decodeTable(workspace.read(cfg.table, ['.csv', '.tsv', '.txt'], 12000000))
    applyOperation(doc, {
      op: 'dataSet',
      action: 'import',
      table,
      firstColumn: cfg.firstColumn,
      append: cfg.append,
    })
  } else if (cfg.firstColumn != null || cfg.append != null)
    invalid('First column and append require a table.')
  const info = variableInfo(doc, flatten(doc.layers), true),
    { sets, files, ...summary } = info
  const ext = extname(p.output || '').toLowerCase()
  const inspect = !p.output && !p.dryRun
  if (p.output && !['.csv', '.tsv', '.zip', '.psb', '.psd'].includes(ext))
    invalid('Choose a CSV, TSV, ZIP, PSD or PSB output.')
  const result = { inputSha256, ...summary }
  if (!inspect && (cfg.limit != null || cfg.offset != null)) invalid('Pagination applies to inspect only.')
  const fit = cfg.textFit != null || cfg.minScale != null || cfg.textWidths != null
  if (cfg.minScale != null && cfg.textFit !== 'shrink') invalid('minScale requires textFit=shrink.')
  if (inspect) {
    if (fit || cfg.sets || cfg.keep || cfg.format || cfg.maxSize || cfg.names != null || cfg.assets)
      invalid('Use dryRun or a new file to select and export variants.')
    const start = cfg.offset || 0
    const selected = []
    let size = 0
    for (const row of sets.slice(start, start + (cfg.limit || 20))) {
      size += JSON.stringify(row).length
      if (size > 120000 && selected.length) break
      selected.push(row)
    }
    return {
      result: {
        ...result,
        offset: start,
        sets: selected,
        more: start + selected.length < sets.length,
        images: variableFiles(doc.variables || { bindings: [] }, selected),
      },
    }
  }
  if (ext === '.csv' || ext === '.tsv') {
    if (fit || cfg.assets || cfg.keep || cfg.format || cfg.maxSize)
      invalid('Image settings do not apply to table export.')
    const rows = cfg.sets ? pickSets(doc, cfg.sets) : sets
    const table = variableTable(
      { bindings: info.bindings, sets: rows },
      { delimiter: ext === '.csv' ? ',' : '\t', names: cfg.names },
    )
    return {
      result: { ...result, rows: rows.length, ...workspace.write(p.output, [ext], Buffer.from(table)) },
    }
  }
  if (cfg.names != null) invalid('The names option is for CSV and TSV.')
  const batch = ext === '.zip' || (p.dryRun && !!(fit || cfg.sets || cfg.format || cfg.assets || cfg.maxSize))
  if (!batch && (cfg.format || cfg.maxSize)) invalid('Use format and maxSize for batch export.')
  if (!batch && !cfg.sets && (fit || cfg.keep || cfg.assets)) invalid('Choose one set or request a batch.')
  if (!batch && cfg.sets && cfg.sets.length !== 1) invalid('A single PSD or PSB needs one data set.')
  const inputMap = new Map()
  for (const entry of cfg.assets || []) {
    const key = entry.key || basename(entry.input)
    if (inputMap.has(key)) invalid('Duplicate image mapping: ' + key)
    inputMap.set(key, entry)
  }
  const material = dataMaterials(doc, inputMap, async ({ input, expect }) => {
    const source = await open(workspace, { input, expect })
    return variableCanvas(doc, source.doc)
  })
  if (batch) {
    const { manifest, archive, sheet } = await variableBatch(
      doc,
      { ...cfg, inputSha256, dryRun: p.dryRun },
      {
        material,
        encode: (canvas, format) => exportImage(canvas, 'image.' + format).bytes,
      },
    )
    if (p.output) Object.assign(result, workspace.write(p.output, ['.zip'], archive))
    return {
      result: { ...result, ...manifest, dryRun: !!p.dryRun },
      preview: exportImage(sheet, null, 1500).bytes,
    }
  }
  const textLayout = []
  const variant = cfg.sets
    ? await variableVariant(doc, pickSets(doc, cfg.sets)[0], material, cfg.keep, cfg, textLayout)
    : doc
  const bytes = saveDocument(variant, { psb: p.output ? ext === '.psb' : undefined })
  const checked = verifySaved(variant, bytes)
  const receipt = p.output
    ? workspace.write(p.output, [ext], Buffer.from(bytes))
    : { sha256: sha256(bytes), bytes: bytes.length }
  return {
    result: {
      inputSha256,
      ...variableInfo(checked, flatten(checked.layers)),
      ...(textLayout.length ? { textLayout } : {}),
      ...receipt,
      dryRun: !!p.dryRun,
    },
    preview: exportImage(displayCanvas(checked, renderDocument(checked)), null).bytes,
  }
}
