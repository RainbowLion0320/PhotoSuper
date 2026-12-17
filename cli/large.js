import { createHash } from 'node:crypto'
import { extname } from 'node:path'
import { fail } from './files.js'
import { largeInfo, largeIndex } from '../core/large-index.js'
import { flipLarge } from '../core/large-version.js'
import { renameLarge } from '../core/large-records.js'
import { readWindow } from '../core/large-window.js'
import { returnWindow } from '../core/large-edit.js'
import { previewCopy } from '../core/large-output.js'
import { displayCanvas } from '../core/color-view.js'
import { openDocument, renderDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { photoshopInputs } from '../core/project-path.js'

const documents = ['.psd', '.psb']
const images = ['.png', '.jpg', '.jpeg', '.webp']
function inputHash(source) {
  const hash = createHash('sha256')
  for (let i = 0; i < source.size; i += 4 * 1024 * 1024)
    hash.update(source.read(i, Math.min(source.size - i, 4 * 1024 * 1024)))
  source.unchanged()
  return hash.digest('hex')
}
function invalid(reason) {
  fail('INVALID_ARGUMENT', reason)
}

const box = ([x, y, width, height]) => ({ x, y, width, height })
function checkTarget(item) {
  if (item.mask && item.layer == null) invalid('A mask needs a layer index.')
  if (item.mask && item.channel != null) invalid('Choose either channel or mask.')
  if ((item.layer != null || item.channel != null) && (item.kind || item.name || item.wrap))
    invalid('A layer, mask or channel write-back updates its own samples. Omit kind, name and wrap.')
}
async function many(s, p, workspace, edit, whole) {
  let index = s,
    output,
    last,
    shift = 0,
    changed = 0,
    rows = 0,
    added = 0
  const regions = []
  for (const item of p.regions) {
    checkTarget(item)
    if (!item.ops.length) invalid('Each region needs at least one edit.')
    const settings = { ...item, region: box(item.region) }
    if (item.layer != null) {
      if (!s.records[item.layer]) invalid('Use layer indices from the original input.')
      // An isolated composite patch prepends one group divider. Never let
      // this redirect a later edit to a different original layer.
      settings.layer += shift
      const prior = s.records[item.layer],
        current = index.records[settings.layer]
      if (!current || current.id !== prior.id || current.name !== prior.name)
        invalid('Layer index changed during edits.')
    }
    const win = await readWindow(index, settings)
    last = openDocument(win.bytes)
    await edit(last, item.ops, workspace, p.output)
    const result = await returnWindow(index, win, last, item)
    const { output: plan, index: next, ...change } = result
    if (result.wrapped) shift++
    output = plan
    index = next
    changed += change.changed
    rows += change.rows
    added += change.added
    regions.push({ ...change, region: item.region, origin: win.origin, layer: item.layer, mask: item.mask })
  }
  return whole({ output, index, kind: 'regions', regions, changed, rows, added }, last)
}

export async function largeTask(workspace, p, { edit, exportImage }) {
  return workspace.withSource(p.input, photoshopInputs, async (source) => {
    const s = await largeIndex(source)
    const ext = extname(p.output || '').toLowerCase()
    const region = p.region && box(p.region)
    if (p.regions) {
      if (
        p.region ||
        p.ops ||
        p.kind ||
        p.wrap ||
        p.name ||
        p.convert ||
        p.thumbnail ||
        p.rename ||
        p.layer != null ||
        p.mask ||
        p.channel != null ||
        p.maxSize
      )
        invalid('Put each region, target and its ops inside regions. Omit unrelated edits.')
      if (p.regions.reduce((n, item) => n + item.ops.length, 0) > 256)
        invalid('Use at most 256 operations across all regions.')
    }
    const full = (p.convert ? !s.psb : s.psb) ? '.psb' : '.psd'
    const preview = (doc) => exportImage(displayCanvas(doc, renderDocument(doc)), undefined, p.maxSize).bytes
    if (p.output && p.dryRun) invalid('Choose output or dryRun.')
    if (
      (p.convert || p.thumbnail) &&
      (p.layer != null ||
        (p.convert && p.thumbnail) ||
        p.mask ||
        p.writeBack ||
        p.ops ||
        p.rename ||
        p.channel != null ||
        region ||
        p.maxSize)
    )
      invalid('Convert and thumbnail each use the entire original file. Omit selections and other edits.')
    if ((p.regions || p.writeBack || p.rename || p.convert || p.thumbnail) && !p.dryRun && ext !== full)
      invalid('Use dryRun or a new ' + full + ' for a full-size copy.')
    if (p.writeBack && !p.regions && (!region || p.maxSize || !p.ops?.length))
      invalid('Write-back needs edits and a full-resolution region [x,y,width,height].')
    if (p.writeBack) checkTarget(p)
    if (!p.writeBack && (p.kind || p.wrap || p.name)) invalid('Use kind, wrap and name with writeBack.')
    if (p.ops?.length && !p.output && !p.dryRun) invalid('Choose output or dryRun for edits.')
    if (
      p.rename &&
      (p.layer == null || p.writeBack || p.ops || p.channel != null || region || p.mask || p.maxSize)
    )
      invalid('Rename requires only layer, rename and an output or dryRun.')
    if (p.maxSize && p.ops?.length) invalid('Edit at original resolution. Omit maxSize.')
    if (p.output)
      workspace.path(
        p.output,
        p.regions || p.writeBack || p.rename || p.convert || p.thumbnail ? [full] : [...documents, ...images],
      )
    const inputSha256 = p.expect || p.checksum ? inputHash(source) : undefined
    if (p.expect && p.expect.toLowerCase() !== inputSha256) fail('STALE_INPUT', 'Input hash changed.')
    const summary = { inputSha256, ...largeInfo(s, p.offset, p.limit) }
    const whole = (patch, doc) => {
      const { output, index, ...change } = patch
      source.unchanged()
      const result = { inputSha256, ...largeInfo(index, p.offset, p.limit), change, region }
      if (p.dryRun) return { result: { ...result, dryRun: true }, preview: doc ? preview(doc) : undefined }
      return { result: { ...result, ...workspace.writeParts(p.output, [full], source, output) } }
    }
    if (p.regions) return many(s, p, workspace, edit, whole)
    if (p.thumbnail) return whole(await previewCopy(s))
    if (p.convert) return whole(await flipLarge(s))
    if (p.rename) return whole(await renameLarge(s, p.layer, p.rename))
    if (!p.output && !p.dryRun && !region && !p.maxSize && p.layer == null && p.channel == null && !p.mask)
      return { result: summary }
    const maxSize = p.maxSize ?? (!p.output && !p.ops?.length && !region ? 1024 : undefined)
    const crop = await readWindow(s, { ...p, region, maxSize, psb: ext === '.psb' && !p.writeBack })
    const doc = openDocument(crop.bytes)
    if (p.ops) await edit(doc, p.ops, workspace, p.output)
    if (p.writeBack) return whole(await returnWindow(s, crop, doc, p), doc)
    const result = {
      inputSha256,
      source: summary.format,
      region: crop.box,
      origin: crop.origin,
      width: doc.width,
      height: doc.height,
      depth: doc.depth,
      mode: doc.mode,
      compatibility: doc.compatibility,
    }
    source.unchanged()
    if (!p.output)
      return { result: { ...result, ...(p.dryRun ? { dryRun: true } : {}) }, preview: preview(doc) }
    if (images.includes(ext)) {
      const bytes = exportImage(displayCanvas(doc, renderDocument(doc)), p.output).bytes
      return { result: { ...result, ...workspace.write(p.output, images, bytes) } }
    }
    const bytes = saveDocument(doc, { psb: ext === '.psb' })
    verifySaved(doc, bytes)
    return { result: { ...result, ...workspace.write(p.output, documents, bytes) } }
  })
}
