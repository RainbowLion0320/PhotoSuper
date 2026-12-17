import { extname } from 'node:path'
import { z } from 'zod'
import { settings } from './hdr-schema.js'
import { lightInfo } from '../core/light-open.js'
import { lightSummary } from '../core/light-source.js'
import { saveLight } from '../core/light-save.js'
import { lightPixels } from '../core/exr-export.js'
import { lightPreview } from '../core/hdr-view.js'
import { profileOf } from '../core/color-profile.js'
import { fail, sha256 } from './files.js'

export const lightExt = ['.exr', '.hdr', '.pic', '.pfm']
export function hdrStart(workspace, params) {
  if (!Object.keys(params).length)
    return {
      result: {
        settings: z.toJSONSchema(settings),
        notes: [
          'All parts and resolution levels are zero-based. Use info for header details.',
          'Use read.embed only to retain the complete original including metadata in the PSD or PSB.',
          'write.mode update patches a selected EXR view with the visible composite. Other views are retained. original extracts the unedited source.',
          'Omit write for a layered PSD. Use preview for display-only exposure and false-color stops.',
        ],
        examples: [
          { input: 'scene.exr', info: true },
          {
            input: 'scene.exr',
            settings: { read: { part: 0, alpha: 'channel', embed: true } },
            dryRun: true,
          },
          { input: 'edit.psb', settings: { write: { mode: 'update' } }, output: 'next.exr' },
          {
            input: 'edit.psd',
            settings: { write: { layout: 'multipart', compression: 'piz' } },
            dryRun: true,
          },
          { input: 'scene.hdr', settings: { preview: { exposure: -3, clipping: true } }, output: 'view.png' },
        ],
      },
    }
  if (!params.input) fail('INVALID_ARGUMENT', 'An input is required.')
  if (params.info) {
    if (params.ops || params.output || params.dryRun || params.settings)
      fail('INVALID_ARGUMENT', 'Request info alone.')
    const b = workspace.read(params.input, lightExt),
      inputSha256 = sha256(b)
    if (params.expect && params.expect.toLowerCase() !== inputSha256) fail('STALE_INPUT', 'Input changed.')
    return { result: { inputSha256, ...lightInfo(b) } }
  }
  if (!!params.output === !!params.dryRun) fail('INVALID_ARGUMENT', 'Choose an output or dryRun.')
  if (params.settings?.read && !lightExt.includes(extname(params.input).toLowerCase()))
    fail('INVALID_ARGUMENT', 'Use read only for EXR, HDR or PFM input.')
  if (params.settings?.write?.mode === 'original' && params.ops?.length)
    fail('INVALID_ARGUMENT', 'Original extraction does not apply edits.')
}
function previewCanvas(doc, options) {
  return lightPreview({ profile: profileOf('srgb'), mode: 'RGB' }, lightPixels(doc), options)
}
export function hdrOutput(workspace, doc, params, hash, exportImage, combination) {
  const ext = extname(params.output || '').toLowerCase()
  const settings = params.settings || {},
    preview = settings.preview
  const write = settings.write
  const fromExt = ext === '.pic' ? 'hdr' : ext.slice(1)
  const format =
    write?.format || (ext ? fromExt : write?.mode === 'original' ? doc.lightSource?.format : 'exr')
  const result = {
    inputSha256: hash,
    width: doc.width,
    height: doc.height,
    source: lightSummary(doc),
    combination,
  }
  let data, allowed
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(ext) || (!ext && preview && !write)) {
    if (write) fail('INVALID_ARGUMENT', 'Use preview for PNG, JPEG or WebP.')
    const image = exportImage(previewCanvas(doc, preview), params.output, preview?.maxSize)
    result.width = image.width
    result.height = image.height
    result.format = (fromExt || 'png').toUpperCase()
    data = image.bytes
    allowed = ['.png', '.jpg', '.jpeg', '.webp']
  } else if (lightExt.includes(ext) || write) {
    if ((ext && format !== fromExt) || !format)
      fail('INVALID_ARGUMENT', 'HDR settings must match the output extension.')
    if (write && format !== 'exr' && !write.format && write.mode !== 'original')
      fail('INVALID_ARGUMENT', 'Specify write.format for HDR or PFM options.')
    if (preview && !params.dryRun)
      fail('INVALID_ARGUMENT', 'A display preview is available with dryRun or raster output only.')
    result.changes = {}
    data = saveLight(doc, { ...write, format }, result.changes)
    result.outputInfo = lightInfo(data)
    result.format = format.toUpperCase()
    allowed = lightExt
  } else {
    if (preview) fail('INVALID_ARGUMENT', 'Use preview with a raster output or dryRun.')
    return
  }
  if (params.dryRun)
    return {
      result: { ...result, bytes: data.length, sha256: sha256(data), dryRun: true },
      preview: workspace.root
        ? exportImage(previewCanvas(doc, preview), undefined, preview?.maxSize).bytes
        : undefined,
    }
  return { result: { ...result, ...workspace.write(params.output, allowed, data) } }
}
