import { basename, extname } from 'node:path'
import { z } from 'zod'
import {
  rawSchema,
  rawSettings,
  rawChanges,
  rawFormats,
  rawExtensions,
  rawAdjustments,
  rawDefaults,
  rawLocalControls,
  isCameraFile,
} from '../core/raw-options.js'
import { rawSession } from '../core/raw-decode.js'
import { developFrame } from '../core/raw-render.js'
import { rawSourceAt, developedDocument, updateDeveloped } from '../core/raw-record.js'
import { writeRawXmp, readRawXmp } from '../core/raw-xmp.js'
import { applyOperation } from '../core/document.js'
import { fail, sha256 } from './files.js'

const invalid = (message) => fail('INVALID_ARGUMENT', message)
function guide(field) {
  const schema = rawSchema.shape[field]
  if (field) {
    if (!Object.hasOwn(rawSchema.shape, field)) invalid('Unknown RAW field.')
    return {
      field,
      schema: z.toJSONSchema(schema),
      default: rawDefaults[field],
      units:
        field === 'masks'
          ? 'Coordinates in [0,1] after cropping. Brush radius is a fraction of the shorter edge.'
          : undefined,
    }
  }
  return {
    formats: rawFormats,
    defaults: rawDefaults,
    sliders: Object.fromEntries(
      Object.entries(rawAdjustments).map(([key, [label, min, max, value, step]]) => [
        key,
        { label, min, max, step },
      ]),
    ),
    fields: Object.keys(rawSchema.shape),
    local: rawLocalControls,
    examples: [
      { input: 'photo.dng', info: true },
      {
        input: 'photo.dng',
        maxSize: 1600,
        settings: { exposure: 0.35, highlights: -35, embedOriginal: true },
        dryRun: true,
      },
      {
        input: 'photo.dng',
        settings: {
          depth: 16,
          profile: 'adobe-rgb',
          tone: 'portrait',
          masks: [{ type: 'radial', exposure: 0.45, ellipse: [0.46, 0.35, 0.25, 0.38] }],
        },
        output: 'portrait.psd',
      },
      {
        input: 'embedded.psd',
        id: 1,
        settings: { temperature: 15 },
        scope: 'instance',
        output: 'warmer.psd',
      },
      { input: 'embedded.psd', id: 1, extract: 'source', output: 'recovered.dng' },
    ],
    help: 'Use field for its schema. Settings override XMP. embedOriginal includes the original bytes, which may contain GPS. Editable objects use a developed PSB and PhotoSuper recipe. Rendering is independent from Adobe Camera Raw.',
  }
}
export async function photoCamera(data, path, photos) {
  const session = await rawSession(data)
  try {
    const settings =
      photos.method === 'hdr'
        ? { tone: 'linear', depth: 32, embedOriginal: !!photos.smart }
        : { embedOriginal: !!photos.smart }
    const pixels = developFrame(await session.decode(settings), settings)
    return {
      doc: developedDocument(pixels, settings, { filename: basename(path), bytes: data }),
      camera: session.info,
      sensor: true,
    }
  } finally {
    session.close()
  }
}
export async function defaultCamera(data, path) {
  const session = await rawSession(data)
  try {
    const pixels = developFrame(await session.decode())
    return developedDocument(pixels, {}, { filename: basename(path), bytes: data })
  } finally {
    session.close()
  }
}
export async function openRaw(workspace, p, open) {
  if (!p.input) {
    if (Object.keys(p).some((k) => k !== 'field')) invalid('Pass input or request a RAW field by name.')
    return { result: guide(p.field) }
  }
  if (p.field) invalid('Request field without input.')
  if (p.xmp && p.embeddedXmp) invalid('Select an explicit sidecar or embedded settings.')
  if (p.dryRun && p.output) invalid('Choose dryRun or output.')
  if (p.info && (p.output || p.dryRun || p.ops || p.extract))
    invalid('Use info without edits, output, extraction or dryRun.')
  if (p.id == null && (p.extract || p.scope || p.replaceEdited))
    invalid('Embedded RAW options require a layer id.')
  if (
    p.extract &&
    (!p.output ||
      p.ops ||
      p.xmp ||
      p.embeddedXmp ||
      p.dcp ||
      p.settings ||
      p.maxSize ||
      p.scope ||
      p.replaceEdited ||
      p.tiff)
  )
    invalid('Extract with input, id, extract and output only.')
  let parent, source, inputSha256
  if (p.id != null) {
    if (!/\.(ps[bd]|psdt|pdd|tiff?)$/i.test(p.input)) invalid('Use a PSD, PSB or TIFF for embedded RAW.')
    const loaded = await open(workspace, p)
    parent = loaded.doc
    inputSha256 = loaded.inputSha256
    source = rawSourceAt(parent, p.id)
  } else {
    if (p.page != null) invalid('A page number requires TIFF input and a layer id.')
    const bytes = workspace.read(p.input, rawExtensions)
    inputSha256 = sha256(bytes)
    if (p.expect && p.expect.toLowerCase() !== inputSha256)
      fail('STALE_INPUT', 'Input has changed. Inspect the camera file again.')
    source = { bytes, filename: basename(p.input) }
  }
  const rawSha256 = parent ? sha256(source.bytes) : inputSha256
  if (p.extract) {
    const profile = p.extract === 'dcp'
    if (profile && !source.dcp) invalid('The embedded RAW has no custom DCP profile.')
    if (!profile && !isCameraFile(source.filename)) invalid('Unknown RAW extension.')
    const data = profile ? source.dcp : source.bytes
    const file = workspace.write(
      p.output,
      profile ? ['.dcp'] : [extname(source.filename).toLowerCase()],
      data,
    )
    return { result: { inputSha256, rawSha256, extracted: p.extract, ...file } }
  }
  const xmpOut = /\.xmp$/i.test(p.output || '')
  const image = /\.(png|jpe?g|webp)$/i.test(p.output || '')
  if ((xmpOut || image || p.info) && p.tiff) invalid('TIFF options need TIFF output.')
  if (xmpOut && (p.ops || p.scope || p.replaceEdited || p.dcp)) invalid('XMP output contains settings only.')
  if (p.dcp) source = { ...source, dcp: workspace.read(p.dcp, ['.dcp'], 32 * 1024 * 1024) }
  const session = await rawSession(source.bytes)
  let pixels, o, report
  try {
    const packet = p.xmp
      ? workspace.read(p.xmp, ['.xmp'], 4 * 1024 * 1024)
      : p.embeddedXmp
        ? await session.xmp()
        : null
    if (p.embeddedXmp && !packet) invalid('The RAW contains no usable XMP packet.')
    const preset = packet ? readRawXmp(packet) : null
    // Sidecar content must not opt the user into embedding a private file.
    if (parent && p.settings?.embedOriginal === false)
      invalid('Re-developing an embedded object keeps its source.')
    o = rawSettings({
      ...source.settings,
      ...preset?.settings,
      ...p.settings,
      embedOriginal: !!parent || p.settings?.embedOriginal === true,
      ...(p.maxSize != null ? { maxSize: p.maxSize } : {}),
    })
    const changes = rawChanges(o)
    report = {
      filename: source.filename,
      rawSha256,
      bytes: source.bytes.length,
      dcpSha256: source.dcp ? sha256(source.dcp) : undefined,
      xmpSha256: packet ? sha256(packet) : undefined,
      ignored: preset?.ignored,
      modified: source.modified,
      camera: session.info,
      settings:
        JSON.stringify(changes).length > 65536 ? { truncated: true, maskCount: o.masks.length } : changes,
      originalIncluded:
        !image &&
        !xmpOut &&
        !p.info &&
        !!(p.output || p.dryRun) &&
        o.embedOriginal &&
        p.tiff?.layers !== false,
      depth: o.depth,
      profile: o.profile,
    }
    if (p.info || (!p.output && !p.dryRun)) {
      if (p.ops || p.scope || p.replaceEdited || p.tiff) invalid('Use output or dryRun for edits.')
      return { result: { inputSha256, raw: report } }
    }
    if (xmpOut) {
      const xmp = writeRawXmp(o)
      readRawXmp(xmp)
      return { result: { inputSha256, raw: report, ...workspace.write(p.output, ['.xmp'], xmp) } }
    }
    if (p.output)
      workspace.path(p.output, ['.psd', '.psb', '.tif', '.tiff', '.png', '.jpg', '.jpeg', '.webp'])
    if (o.embedOriginal && ((!parent && image) || p.tiff?.layers === false))
      invalid('Choose a layered output to include the RAW source.')
    const frame = await session.decode(o, false, source.dcp)
    pixels = developFrame(frame, o)
    Object.assign(report, {
      decoder: frame.decoder,
      source: frame.source,
      warnings: frame.cautions,
      developed: {
        width: pixels.width,
        height: pixels.height,
        autoEV: pixels.autoEV,
        baselineEV: pixels.baselineEV,
        shadow: pixels.shadow,
        highlight: pixels.highlight,
        min: pixels.min,
        max: pixels.max,
      },
    })
  } finally {
    session.close()
  }
  const doc = parent || developedDocument(pixels, o, source)
  if (parent)
    applyOperation(parent, updateDeveloped(parent, p.id, pixels, o, source, p.scope, p.replaceEdited))
  else doc.psb = /\.psb$/i.test(p.output || '')
  return { doc, inputSha256, raw: report, image }
}
