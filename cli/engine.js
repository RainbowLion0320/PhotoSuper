import { lightExt, hdrStart, hdrOutput } from './hdr.js'
import { combineGuide, combineTask } from './combine.js'
import { analysisReport, reportBytes } from '../core/analysis-export.js'
import { attachRasterInfo, embedRasterInfo } from '../core/info-raster.js'
import { isPng } from '../core/png-pixels.js'
import { pngCanvas } from '../core/png-input.js'
import { isJpeg, jpegCanvas } from '../core/jpeg-input.js'
import { pngOutput } from '../core/png-output.js'
import { jpegOutput } from '../core/jpeg-output.js'
import { fileInfo, metadataCatalog, templateEdit, exportInfo } from '../core/file-info.js'
import { privacyGroups } from '../core/info-fields.js'
import { isCameraFile, rawExtensions } from '../core/raw-options.js'
import { defaultCamera, openRaw, photoCamera } from './raw.js'
import { importPdf, pdfPath } from '../core/pdf-import.js'
import { checkedPdf } from '../core/pdf-write.js'
import { epsTask, printExt } from './eps.js'
import { isEps } from '../core/eps-bytes.js'
import { pdfTask } from './pdf.js'
import { checkedTiff, tiffBook } from '../core/tiff-write.js'
import { pageList } from '../core/tiff-ifd.js'
import { runMigration } from './migrate.js'
import { describeAction, runBatch } from './actions.js'
import { mapReferences } from '../core/references.js'
import { readFileSync } from 'node:fs'
import { photoshopInputs, photoshopPath, photoshopAlias } from '../core/project-path.js'
import { readHeader } from '../core/psd-header.js'
import { detectRegions } from '../core/face-detect.js'
import { mapData } from '../core/distort.js'
import { loadInks, listInks } from './duotone.js'
import { listTable, loadTable } from './table.js'
import { lutCommand, prepareLookupStep } from './lut.js'
import { toneCommand, prepareTone } from './tone.js'
import { prepareStyle, listStyles } from './styles.js'
import { importPatterns, listPatterns } from './patterns.js'
import { listGradients, libraryRamp } from './gradients.js'
import { libraryStroke, listBrushes } from './brushes.js'
import { extname, parse, relative, dirname } from 'node:path'
import { shortcutsTask } from './shortcuts.js'
import { variablesTask } from './variables.js'
import { createCanvas, loadImage, GlobalFonts } from '@napi-rs/canvas'
import { fontLookup, migrationReport, usedFonts } from '../core/migration.js'
import { roundtrip } from '../core/roundtrip.js'
import { linkOperations, linkArchive } from '../core/link-package.js'
import { initializeCanvas } from 'ag-psd'
import { imageSize } from 'image-size'
import {
  createDocument,
  locate,
  openDocument,
  imageDocument,
  inspectDocument,
  renderDocument,
  saveDocument,
  applyOperation,
} from '../core/document.js'
import { renderSlice, slicePreview } from '../core/slice-export.js'
import { renderBoard, boardSheet } from '../core/artboard-export.js'
import { renderMoment } from '../core/timeline.js'
import { encodeMovie } from './movie.js'
import { animate, animatedDocument, frameSheet, renderFrame } from '../core/animation-io.js'
import { exportGroup } from '../core/bulk-export.js'
import { compSheet, renderComp } from '../core/proof-sheet.js'
import { prepareSubject, locateSubjects } from '../core/subject.js'
import { segmentation } from './subject.js'
import { selectionPreview } from '../core/selection-preview.js'
import { describeSelection } from '../core/selection-mask.js'
import { extractAsset } from '../core/linked-data.js'
import { extractAdjustmentSource } from '../core/adjustment-source.js'
import { listProfiles, proofOptions, profileArgs } from './profiles.js'
import { rasterOutput, embedProfile, removeProfile } from '../core/color-export.js'
import { displayCanvas } from '../core/color-view.js'
import { filterCatalog, filterTypes } from '../core/filter-catalog.js'
import { assetFormat } from '../core/smart.js'
import {
  decodeMaterial,
  openContents,
  prepareSmartLayers,
  updateContents,
  sourceCanvas,
  filterCanvas,
} from '../core/smart-contents.js'
import { operations as operationSchema } from './schema.js'
import { operationGuide } from './operation-guide.js'
import { compareDocument, verifySaved } from '../core/audit.js'
import { mapInkCopy, mapInkPlan } from '../core/map-handoff.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { appearanceCopy } from '../core/appearance-copy.js'
import { protectedCopy, protectedReport } from '../core/protected-copy.js'
import { largeTask } from './large.js'
import { fail, sha256 } from './files.js'

initializeCanvas(createCanvas)

const images = ['.png', '.jpg', '.jpeg', '.webp']
const tiffExt = ['.tif', '.tiff']
const tiffPath = (path) => /\.tiff?$/i.test(path || '')
const sources = [
  ...photoshopInputs,
  ...lightExt,
  ...tiffExt,
  ...printExt,
  '.pdf',
  '.ai',
  '.gif',
  '.apng',
  ...images,
]
const isLayered = (path) => photoshopPath(path) || /\.(tiff?|exr|hdr|pic|pfm)$/i.test(path)

function checkArea({ width, height }) {
  if (!(width > 0 && height > 0 && width <= 16384 && height <= 16384 && width * height <= 40_000_000)) {
    fail('INVALID_SIZE', 'Maximum 16384 px per edge and 40 million pixels.')
  }
}

async function decode(bytes) {
  if (isPng(bytes)) return pngCanvas(bytes)
  if (isJpeg(bytes)) return jpegCanvas(bytes)
  const dimensions = imageSize(bytes)
  if (!['png', 'jpg', 'webp', 'gif'].includes(dimensions.type)) {
    fail('INVALID_FORMAT', 'Only PNG, JPEG or WebP image data is supported.')
  }
  checkArea(dimensions)
  // Always pass local bytes. loadImage also accepts URLs and unsandboxed paths.
  const image = await loadImage(bytes)
  checkArea(image)
  const canvas = createCanvas(image.width, image.height)
  canvas.getContext('2d').drawImage(image, 0, 0)
  return canvas
}

function exportImage(source, output, maxSize) {
  const ext = extname(output ?? 'inline.png').toLowerCase()
  const jpg = ext === '.jpg' || ext === '.jpeg'
  const edge = Math.max(source.width, source.height)
  const cap = output ? (maxSize ?? edge) : Math.min(maxSize ?? 1024, 2048)
  const ratio = Math.min(cap / edge, 1)
  const width = Math.max(1, Math.round(source.width * ratio))
  const height = Math.max(1, Math.round(source.height * ratio))
  let canvas = source
  if (jpg || ratio < 1) {
    canvas = createCanvas(width, height)
    const ctx = canvas.getContext('2d')
    if (jpg) {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, width, height)
    }
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, width, height)
  }
  const bytes = jpg
    ? canvas.toBuffer('image/jpeg', 92)
    : ext === '.webp'
      ? canvas.toBuffer('image/webp', 92)
      : canvas.toBuffer('image/png')
  return { bytes, width, height }
}

async function imageFile(data, path) {
  if (isEps(data) || /\.zip$/i.test(path))
    return openDocument(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  if (pdfPath(path)) return importPdf(data, parse(path).base)
  if (isCameraFile(path)) return defaultCamera(data, path)
  const name = parse(path).name
  return attachRasterInfo(
    (await animatedDocument(data, name, decode)) || imageDocument(await decode(data), name),
    data,
  )
}

async function edit(doc, operations, workspace, output, depth = 0, budget = { steps: 0 }) {
  if (depth > 12) fail('INVALID_ARGUMENT', 'Embedded documents exceed 12 levels.')
  budget.steps += operations.length
  if (budget.steps > 1024) fail('INVALID_ARGUMENT', 'Too many nested operations.')
  const ids = [],
    clipboard = {}
  const base = inspectDocument(doc).layers.at(-1)?.id
  function id(ref) {
    if (typeof ref === 'number') return ref
    const resolved = ref === '$base' ? base : ids[Number(ref.slice(1)) - 1]
    if (typeof resolved !== 'number') fail('INVALID_REFERENCE', 'No layer for ' + ref)
    return resolved
  }
  for (const operation of operations) {
    let action = { ...operation }
    try {
      if (action.inkFile) action = loadInks(workspace, action)
      if (action.paletteFile) action = loadTable(workspace, action)
      if (action.op === 'colorProfile' || action.op === 'convertMode') action = await profileArgs(workspace, action, doc.mode)
      if (action.op === 'copy' && action.path) {
        const file = workspace.read(action.path, sources)
        if (action.expect && action.expect.toLowerCase() !== sha256(file))
          fail('STALE_INPUT', 'Copy source has changed.')
        const source = isLayered(action.path)
          ? openDocument(new Uint8Array(file.buffer, file.byteOffset, file.length))
          : await imageFile(file, action.path)
        const sourceId = (ref) => {
          if (ref === '$base') return source.layers[0].id
          if (!Number.isInteger(ref))
            fail('INVALID_REFERENCE', 'Use a numeric source layer ID or $base when copying from a file.')
          return ref
        }
        if (action.id != null) action.id = sourceId(action.id)
        if (action.ids) action.ids = action.ids.map(sourceId)
        if (!action.ids && !action.id && !action.merged && (!action.target || action.target === 'pixels'))
          action.ids = source.layers.map((l) => l.id)
        applyOperation(source, action, clipboard)
        ids.push(undefined)
        continue
      }
      if (action.op === 'copy' && action.expect)
        fail('INVALID_ARGUMENT', 'Copy expect requires a source path.')
      action = mapReferences(action, id)
      if (
        'width' in action &&
        'height' in action &&
        !['points', 'percent'].includes(action.unit) &&
        !(action.op === 'canvasSize' && action.relative)
      )
        checkArea(action)
      if (action.op === 'smartToLayers') await prepareSmartLayers(doc, locate(doc, action.id).l, decode)
      if (['placeSmart', 'replaceSmart'].includes(action.op)) {
        const source = workspace.readWithInfo(action.path, sources)
        const file = source.data
        if (action.linked) action.modified = source.lastModified
        if (action.linked && lightExt.includes(extname(action.path).toLowerCase()))
          fail('INVALID_ARGUMENT', 'Use embedded placement or convert HDR to PSB before linking.')
        if (action.pdf && !pdfPath(action.path))
          fail('INVALID_ARGUMENT', 'PDF settings require a PDF source.')
        Object.assign(action, await decodeMaterial(file, parse(action.path).base, decode, action.pdf))
        if (action.linked && output)
          action.linkPath = relative(
            dirname(workspace.path(output, ['.psd', '.psb', '.pdf', ...tiffExt])),
            workspace.path(action.path, sources),
          )
        delete action.path
      }
      if (
        (action.op === 'pixelFilter' && action.liveWhenSmart && locate(doc, action.id).l.type === 'smart') ||
        action.op === 'smartTransform' ||
        action.op === 'smartFilter' ||
        action.op === 'filterMask' ||
        (action.target === 'filterMask' && action.op !== 'copy')
      ) {
        action.canvas = await (action.op === 'smartTransform' ? sourceCanvas : filterCanvas)(
          doc,
          locate(doc, action.id).l,
          decode,
          true,
        )
      }
      if (action.op === 'smartFilter' || action.op === 'pixelFilter') {
        if (action.liquify?.mesh) {
          const data = workspace.read(action.liquify.mesh, ['.msh'])
          if (data.length > 64 * 1024 * 1024) fail('INVALID_SIZE', 'Mesh exceeds 64 MiB.')
          action.meshData = new Uint8Array(data.buffer, data.byteOffset, data.length)
        }
        if (action.map) {
          const file = workspace.read(action.map, sources)
          const { canvas } = await decodeMaterial(file, parse(action.map).base, decode)
          const name = output
            ? relative(
                dirname(
                  workspace.path(output, [
                    '.psd',
                    '.psb',
                    ...tiffExt,
                    '.pdf',
                    '.png',
                    '.jpg',
                    '.jpeg',
                    '.webp',
                  ]),
                ),
                workspace.path(action.map, sources),
              )
            : parse(action.map).base
          action.displacement = mapData(canvas, name)
          delete action.map
        }
      }
      if (action.op === 'editContents') {
        const inner = operationSchema.safeParse(action.ops)
        if (!inner.success)
          fail(
            'INVALID_ARGUMENT',
            inner.error.issues
              .slice(0, 3)
              .map((i) => i.message)
              .join(', '),
          )
        const contents = await openContents(doc, locate(doc, action.id).l, decode)
        await edit(contents.doc, inner.data, workspace, output, depth + 1, budget)
        action = updateContents(action.id, contents.doc, contents.file, action.scope)
      }
      if (action.op === 'select')
        action = await prepareSubject(
          doc,
          action,
          action.id != null ? locate(doc, action.id).l : null,
          segmentation,
        )
      if (action.op === 'image') {
        action.canvas = await decode(workspace.read(action.path, images))
        action.name ??= parse(action.path).name
        delete action.path
      }
      if (['set', 'editText'].includes(action.op) && Object.keys(action).length === 2) {
        fail('INVALID_ARGUMENT', 'Specify at least one field to change.')
      }
      if (action.op === 'filter' && action.filter !== 'blur' && action.value > 4) {
        fail('INVALID_ARGUMENT', 'Filter multiplier must be in [0,4].')
      }
      if (action.library && (action.op === 'adjustment' || action.op === 'editAdjustment'))
        action =
          action.kind === 'color lookup'
            ? prepareLookupStep(workspace, action, budget)
            : prepareTone(workspace, doc, action)
      if (action.op === 'layerStyle') action = prepareStyle(action, workspace, budget)
      if (action.op === 'pattern') action = importPatterns(action, workspace, budget)
      if (action.gradientLibrary) action = libraryRamp(action, workspace, budget)
      if (action.brushLibrary) action = libraryStroke(action, workspace, budget)
      const result = applyOperation(doc, action, clipboard)
      ids.push(action.op === 'slice' ? doc.activeSlice : result)
    } catch (error) {
      fail(
        error.code ?? 'EDIT_FAILED',
        'Operation ' + (ids.length + 1) + ' (' + action.op + ') — ' + error.message,
      )
    }
  }
  return clipboard
}

function saveNative(doc, params) {
  const format =
    params.format ||
    extname(params.output || '')
      .slice(1)
      .toUpperCase()
  return saveDocument(doc, { psb: ['PSD', 'PSB'].includes(format) ? format === 'PSB' : undefined })
}
async function openInput(workspace, params, photos) {
  const data = workspace.read(params.input, [...sources, ...rawExtensions])
  if (photoshopAlias(params.input)) readHeader(data)
  const inputSha256 = sha256(data)
  if (params.expect && params.expect.toLowerCase() !== inputSha256)
    fail('STALE_INPUT', 'Input has changed. Inspect it again before editing.')
  if (pdfPath(params.input) && !isEps(data))
    return {
      doc: await importPdf(data, parse(params.input).base, { ...params.pdf, page: params.page }),
      inputSha256,
    }
  if (params.pdf) fail('INVALID_ARGUMENT', 'PDF import settings require a PDF or compatible AI file.')
  if (params.page != null && !tiffPath(params.input))
    fail('INVALID_ARGUMENT', 'Page selection needs a TIFF or PDF input.')
  if (photos && isCameraFile(params.input))
    return { ...(await photoCamera(data, params.input, photos)), inputSha256 }
  const doc = isLayered(params.input)
    ? openDocument(new Uint8Array(data.buffer, data.byteOffset, data.length), {
        page: params.page,
        light: params.settings?.read,
      })
    : await imageFile(data, params.input)
  return {
    doc,
    inputSha256,
    ...(photos ? { bytes: new Uint8Array(data.buffer, data.byteOffset, data.length) } : {}),
  }
}

export async function execute(command, params, workspace) {
  if (command === 'inpaint') {
    const { inpaint } = await import('./inpaint.js')
    return inpaint(workspace, params, await openInput(workspace, params))
  }
  if (command === 'hdr') {
    const response = hdrStart(workspace, params)
    if (response) return response
  }
  if (command === 'large') return largeTask(workspace, params, { edit, exportImage })
  if (command === 'metadata' && !params.input) {
    if (Object.keys(params).length)
      fail('INVALID_ARGUMENT', 'Specify an input or use metadata without arguments.')
    return { result: { fields: metadataCatalog(), remove: privacyGroups } }
  }
  if (command === 'eps') return epsTask(workspace, params, { open: openInput, edit })
  if (command === 'pdf') return pdfTask(workspace, params, { open: openInput, edit })
  if (command === 'tiff') {
    if (params.input) {
      if (params.inputs || params.tiff || params.output || params.dryRun)
        fail('INVALID_ARGUMENT', 'Use input alone for page listing.')
      const data = workspace.read(params.input, tiffExt)
      return { result: { inputSha256: sha256(data), pages: pageList(data) } }
    }
    if (!params.inputs || !!params.dryRun === !!params.output)
      fail('INVALID_ARGUMENT', 'Use inputs and either output or dryRun.')
    const docs = []
    let total = 0
    for (const item of params.inputs) {
      const loaded = await openInput(workspace, item)
      total +=
        loaded.doc.width *
          loaded.doc.height *
          Math.max(1, loaded.doc.depth / 8) *
          Math.max(4, loaded.doc.plates?.length ?? 0) +
        (loaded.doc.original?.length || 0)
      if (total > 512 * 1024 * 1024) fail('INVALID_ARGUMENT', 'Reduce the number or size of pages.')
      docs.push({ doc: loaded.doc, name: item.name ?? parse(item.input).name })
    }
    const bytes = tiffBook(docs, params.tiff)
    const summary = { pages: pageList(bytes), bytes: bytes.length, sha256: sha256(bytes) }
    if (params.dryRun) return { result: { ...summary, dryRun: true } }
    return { result: { ...summary, ...workspace.write(params.output, tiffExt, bytes) } }
  }
  if (command === 'migrate') return runMigration(workspace, params, { sources, decode })
  if (command === 'batch')
    return runBatch(workspace, params, { open: (p) => openInput(workspace, p), edit, exportImage })
  let program, run
  if (command === 'action') {
    if (params.format && !params.input) fail('INVALID_ARGUMENT', 'Use format with an input document.')
    program = describeAction(workspace, params)
    if (program.result) return program
    if (params.dryRun && params.output) fail('INVALID_ARGUMENT', 'Choose output or dryRun.')
    command = 'apply'
  }
  let doc
  let inputSha256, raw, combination
  if (command === 'operations') return { result: operationGuide(params) }
  if (command === 'duotone') return listInks(workspace, params)
  if (command === 'table') return listTable(workspace, params)
  if (command === 'profiles') return listProfiles(workspace, params)
  if (command === 'shortcuts') return shortcutsTask(workspace, params)
  if (command === 'variables') return variablesTask(workspace, params, { open: openInput, edit, exportImage })
  if (command === 'lut') return lutCommand(workspace, params, openInput, edit)
  if (command === 'tone') return toneCommand(workspace, params, openInput, edit)
  if (command === 'styles') return listStyles(workspace, params)
  if (command === 'patterns') return listPatterns(workspace, params)
  if (command === 'gradients') return listGradients(workspace, params, openInput)
  if (command === 'brushes') return listBrushes(workspace, params)
  if (command === 'filters') {
    if (!params.kind)
      return {
        result: {
          filters: filterTypes.map((kind) => ({
            kind,
            label: filterCatalog[kind].label,
            group: filterCatalog[kind].group,
          })),
        },
      }
    const { type, label, group, usage, compatibility, params: fields } = filterCatalog[params.kind]
    const values = Object.fromEntries(
      Object.entries(fields).map(([k, { value, pixels, percent, path, ...rest }]) => [
        k,
        { ...rest, default: value, unit: pixels ? 'px' : percent ? '%' : rest.unit },
      ]),
    )
    return {
      result: {
        kind: type,
        label,
        group,
        ...(usage && { usage }),
        ...(compatibility && { compatibility }),
        params: values,
        example: {
          op: 'smartFilter',
          kind: type,
          id: '$base',
          ...(type === 'liquify'
            ? {
                liquify: {
                  strokes: [
                    {
                      tool: 'forward',
                      size: 120,
                      points: [
                        [80, 85],
                        [108, 81],
                      ],
                    },
                  ],
                },
              }
            : type === 'displace'
              ? { map: 'map.psd' }
              : {}),
          params: Object.fromEntries(Object.entries(values).map(([k, m]) => [k, m.default])),
        },
      },
    }
  }
  if (command === 'combine') {
    if (!Object.keys(params).length) return { result: combineGuide() }
    if (!params.inputs || !!params.output === !!params.dryRun)
      fail('INVALID_ARGUMENT', 'Provide at least two inputs and choose a fresh output or dryRun.')
  }
  if (['apply', 'new'].includes(command) && !params.dryRun && !params.output) {
    fail('INVALID_ARGUMENT', 'Specify an output .psd or request a dry run.')
  }
  if (['apply', 'new', 'combine'].includes(command)) {
    if (
      params.format &&
      ((params.tiff && params.format !== 'TIFF') || (params.pdfExport && params.format !== 'PDF'))
    )
      fail('INVALID_ARGUMENT', 'Output options must match the requested format.')
    if (
      params.format &&
      params.output &&
      !(params.format === 'TIFF' && tiffPath(params.output)) &&
      extname(params.output).toUpperCase() !== '.' + params.format
    )
      fail('INVALID_ARGUMENT', 'The output extension must match the requested document format.')
  }
  if (command === 'combine') {
    const response = await combineTask(workspace, params, openInput)
    doc = response.doc
    combination = response.combination
  } else if (command === 'new') {
    checkArea(params)
    if (['CMYK', 'Lab'].includes(params.mode) && params.depth === 32)
      fail('INVALID_ARGUMENT', 'Use 8 or 16 bit channels for CMYK or Lab.')
    doc = createDocument(params.width, params.height, params.background ?? null, {
      mode: params.mode,
      depth: params.depth,
      resolution: params.resolution,
      psb: params.format === 'PSB' || /\.psb$/i.test(params.output || ''),
    })
  } else if (command === 'raw') {
    const response = await openRaw(workspace, params, openInput)
    if (response.result) return response
    doc = response.doc
    inputSha256 = response.inputSha256
    raw = response.raw
    if (response.image) {
      await edit(doc, params.ops ?? [], workspace, params.output)
      command = 'render'
    }
  } else {
    const loaded = await openInput(workspace, params)
    doc = loaded.doc
    inputSha256 = loaded.inputSha256
    if (program) {
      run = program.resolve(doc)
      params = { ...params, ops: run.ops }
    }
  }

  if (command === 'measure') {
    if (params.ops?.length) await edit(doc, params.ops, workspace)
    const report = analysisReport(doc, params)
    if (!params.output) return { result: { inputSha256, ...report } }
    const format = extname(params.output).slice(1).toLowerCase()
    const bytes = reportBytes(report, format)
    const file = workspace.write(params.output, ['.csv', '.tsv', '.txt', '.json'], bytes)
    return { result: { inputSha256, kind: report.kind, rows: report.rows?.length, ...file } }
  }
  if (command === 'metadata') {
    const xmp = params.output && /\.xmp$/i.test(params.output)
    if (params.format && !xmp) fail('INVALID_ARGUMENT', 'Use format with a new .xmp output.')
    if (params.output && params.dryRun) fail('INVALID_ARGUMENT', 'Choose an output or dryRun.')
    if (params.template || params.ops?.length) {
      if (!params.output && !params.dryRun)
        fail('INVALID_ARGUMENT', 'Edited metadata needs dryRun or an output copy.')
      const steps = params.template
        ? [templateEdit(workspace.read(params.template, ['.xmp']), { gps: params.gps })]
        : []
      await edit(doc, [...steps, ...(params.ops || [])], workspace)
    }
    if (xmp) {
      const format = params.format || 'template'
      const bytes = exportInfo(doc, format)
      const file = workspace.write(params.output, ['.xmp'], bytes)
      return { result: { inputSha256, format, ...file } }
    }
    const info = fileInfo(doc, params)
    if (!params.output && !params.dryRun) return { result: { ...info, inputSha256 } }
    const pdf = /\.pdf$/i.test(params.output || '')
    const exported = pdf
      ? checkedPdf(doc, undefined, params.page != null)
      : tiffPath(params.output)
        ? checkedTiff(doc, undefined, params.page != null)
        : null
    const bytes = exported ? exported.bytes : saveNative(doc, params)
    const saved = exported ? exported.reopened : verifySaved(doc, bytes)
    const result = fileInfo(saved, params)
    result.warnings = [...new Set([...info.warnings, ...result.warnings])]
    const file = params.dryRun
      ? { dryRun: true, bytes: bytes.length, sha256: sha256(bytes) }
      : workspace.write(
          params.output,
          pdf ? ['.pdf'] : exported ? tiffExt : [saved.psb ? '.psb' : '.psd'],
          bytes,
        )
    return { result: { ...result, ...file, inputSha256 } }
  }
  if(command==='objects'){
    const layer=params.id==null?null:locate(doc,params.id).l
    const objects=await locateSubjects(doc,{threshold:params.threshold,merged:!layer},layer,segmentation)
    const example=objects.length?{
      op:'select',kind:objects[0].category===0?'people':'object',
      ...(layer?{id:params.id,merged:false}:{merged:true}),engine:'offline',
      ...objects[0].region,
    }:undefined
    return {result:{inputSha256,engine:'offline',objects,example}}
  }
  if (command === 'faces') {
    const l = params.id == null ? null : locate(doc, params.id).l
    const source = l ? l.canvas : renderDocument(doc)
    if (!source) fail('INVALID_SOURCE', 'Select a rasterized layer or use the document composite.')
    const model = readFileSync(new URL('../assets/facefinder.bin', import.meta.url))
    const { engine, faces } = await detectRegions(source, {
      model,
      provider: segmentation,
      engine: params.engine,
      origin: l ? { x: l.left, y: l.top } : undefined,
    })
    const result = { inputSha256, engine, faces }
    if (faces.length)
      result.example = {
        op: l?.placedLayer ? 'smartFilter' : 'pixelFilter',
        id: l?.id ?? '$base',
        kind: 'liquify',
        liquify: { faces: [{ region: faces[0], adjust: { smile: 15 } }] },
      }
    return { result }
  }
  if (command === 'package') {
    let budget = 512 * 1024 * 1024
    const links = (params.links ?? []).map(({ id, path }) => {
      const { data, size, lastModified } = workspace.readWithInfo(path, sources, budget)
      budget -= size
      return { id, file: { name: parse(path).base, size, lastModified, arrayBuffer: () => data } }
    })
    const plan = await linkOperations(doc, links, 'package', decode, { name: parse(params.input).base })
    const { bytes, ...summary } = linkArchive(doc, plan)
    return { result: { inputSha256, ...summary, ...workspace.write(params.output, ['.zip'], bytes) } }
  }
  if (command === 'inspect') {
    const result = { ...inspectDocument(doc), sha256: inputSha256 }
    if (params.migration) {
      const local = GlobalFonts.families.map((entry) => entry.family)
      const fonts = fontLookup(usedFonts(doc), local, new Map(), local.length > 0)
      result.migration = migrationReport(doc, fonts)
    }
    if (params.roundtrip) result.roundtrip = roundtrip(doc)
    return { result }
  }
  if (command === 'extract') {
    if (params.adjustmentSource) {
      if (params.mesh != null) fail('INVALID_ARGUMENT', 'Choose a mesh or an adjustment source.')
      const f = extractAsset(doc, locate(doc, params.id).l)
      const { data, format } = extractAdjustmentSource(f)
      const file = workspace.write(params.output, ['.' + format], data)
      return { result: { inputSha256, format, id: params.id, adjustmentSource: true, ...file } }
    }
    if (params.mesh != null) {
      const item = locate(doc, params.id).l.placedLayer?.filter?.list[params.mesh]
      if (item?.type !== 'liquify' || !item.filter?.liquifyMesh)
        fail('INVALID_FILTER', 'Select a Liquify filter index.')
      const file = workspace.write(params.output, ['.msh'], item.filter.liquifyMesh)
      return { result: { inputSha256, format: 'msh', id: params.id, mesh: params.mesh, ...file } }
    }
    const f = extractAsset(doc, locate(doc, params.id).l)
    const format = assetFormat(f)
    const suffixes =
      format === 'eps'
        ? ['.eps', '.epsf', '.epsi', '.dcs', '.dcs2']
        : format === 'jpg'
          ? ['.jpg', '.jpeg']
          : format === 'tif'
            ? ['.tif', '.tiff']
            : ['.' + format]
    const file = workspace.write(params.output, suffixes, f.data)
    return { result: { inputSha256, format, id: params.id, ...file } }
  }
  if (command === 'compare') {
    if (params.against && params.redrawShapes)
      fail('INVALID_ARGUMENT', 'Compare shape redraws on a single input. Omit against.')
    let other, otherSha256
    if (params.against) {
      const source = workspace.read(params.against, sources)
      otherSha256 = sha256(source)
      other = isLayered(params.against) ? openDocument(source) : await imageFile(source, params.against)
    }
    const kind = other ? 'compare' : params.redrawShapes ? 'shapes' : 'layers'
    const { difference, metrics, structure, shapes } = compareDocument(doc, {
      kind,
      other,
      gain: params.gain,
      tolerance: params.tolerance,
      difference: !!(params.output || workspace.root),
    })
    const result = { inputSha256, otherSha256, kind, metrics, structure, shapes, gain: params.gain ?? 4 }
    if (!difference) return { result }
    const bytes = exportImage(difference, params.output).bytes
    if (!params.output) return { result, preview: bytes }
    return { result: { ...result, ...workspace.write(params.output, ['.png'], bytes) } }
  }
  if (command === 'selection') {
    if (params.ops.some((o) => o.op !== 'select'))
      fail('INVALID_ARGUMENT', 'Only select operations can be previewed here.')
    await edit(doc, params.ops, workspace)
    if (!doc.selection) fail('EDIT_FAILED', 'Selection is empty.')
    const view = params.view || 'overlay'
    const preview = selectionPreview(renderDocument(doc), doc.selection, view, view === 'overlay' ? 0.55 : 1)
    const { bytes, width, height } = exportImage(preview, params.output, params.maxSize)
    const result = { inputSha256, width, height, selection: describeSelection(doc.selection), view }
    if (!params.output) return { result, preview: bytes }
    return { result: { ...result, ...workspace.write(params.output, ['.png'], bytes) } }
  }
  if (command === 'animate') {
    const ext = extname(params.output).toLowerCase(),
      suffixes = ['.gif', '.apng', '.png', '.mp4', '.webm']
    workspace.path(params.output, suffixes)
    const video = ext === '.mp4' || ext === '.webm'
    if (!video && params.audio) fail('INVALID_ARGUMENT', 'Audio requires MP4 or WebM output.')
    const { bytes, ...result } = video
      ? await encodeMovie(doc, params, ext.slice(1), workspace)
      : await animate(doc, { ...params, format: ext === '.gif' ? 'gif' : 'apng' })
    return { result: { inputSha256, ...result, ...workspace.write(params.output, suffixes, bytes) } }
  }
  if (command === 'export') {
    const { bytes, files } = await exportGroup(
      doc,
      params,
      (canvas, format) => exportImage(canvas, 'image.' + format).bytes,
    )
    return { result: { inputSha256, files, ...workspace.write(params.output, ['.zip'], bytes) } }
  }
  if (command === 'render') {
    if (params.workingProfile)
      applyOperation(doc, await profileArgs(workspace, {
        op: 'colorProfile', action: 'working', profileFile: params.workingProfile,
      }))
    const focus = [
        params.slice,
        params.slices || undefined,
        params.artboard,
        params.boards || undefined,
        params.time,
        params.frame,
        params.storyboard || undefined,
        params.comp,
        params.compId,
        params.sheet || undefined,
      ].filter((v) => v != null)
    if (focus.length > 1) fail('INVALID_ARGUMENT', 'Select a single preview type.')
    const fullPng = !focus.length && /\.png$/i.test(params.output || '')
    if (params.pngDepth && !fullPng)
      fail('INVALID_ARGUMENT', 'Use pngDepth with a full document and an output .png file.')
    const fullJpeg = !focus.length && /\.jpe?g$/i.test(params.output || '')
    if (params.jpeg && !fullJpeg)
      fail('INVALID_ARGUMENT', 'Use jpeg options with a full document and a .jpg or .jpeg output.')
    if (fullPng || fullJpeg) {
      const proof = await proofOptions(workspace, params)
      const edge = Math.max(doc.width, doc.height)
      const ratio = raw ? 1 : Math.min(1, (params.maxSize ?? edge) / edge)
      const render = fullJpeg ? jpegOutput : pngOutput
      const { width, height, depth, mode, bytes, profile, ...details } = render(
        params.recompose ? { ...doc, recompose: true } : doc,
        {
          width: Math.max(1, Math.round(doc.width * ratio)),
          height: Math.max(1, Math.round(doc.height * ratio)),
          ...(fullJpeg ? params.jpeg : { depth: params.pngDepth ?? 8 }),
          colorSpace: params.colorSpace, metadata: params.metadata, proof,
        },
      )
      return { result: {
        ...details,
        inputSha256, ...(raw ? { raw } : {}), width, height, depth, mode,
        profile: profile?.title || profile?.name, metadata: params.metadata,
        workingProfile: doc.workingProfile?.name,
        proof: proof?.profile.name, gamut: proof?.gamut, compatibility: inspectDocument(doc).compatibility,
        ...workspace.write(params.output, fullJpeg ? ['.jpg', '.jpeg'] : ['.png'], bytes),
      } }
    }
    const variants = params.sheet || params.comp != null || params.compId != null
    const output =
      params.slice != null
        ? renderSlice(doc, params.slice)
        : params.slices
          ? slicePreview(doc)
          : params.artboard != null
            ? renderBoard(doc, params.artboard)
            : params.boards
              ? boardSheet(doc)
              : params.time != null
                ? renderMoment(doc, params.time)
                : params.frame != null
                  ? renderFrame(doc, params.frame)
                  : params.storyboard
                    ? frameSheet(doc)
                    : params.sheet
                      ? compSheet(doc)
                      : variants
                        ? renderComp(doc, { ref: params.comp, compId: params.compId })
                        : renderDocument(params.recompose ? { ...doc, recompose: true } : doc)
    const proof = await proofOptions(workspace, params)
    const { canvas, profile } = rasterOutput(doc, output, { colorSpace: params.colorSpace, proof })
    const {
      bytes: bitmap,
      width,
      height,
    } = exportImage(canvas, params.output, raw ? undefined : params.maxSize)
    const tagged = profile ? embedProfile(bitmap, profile, width, height) : removeProfile(bitmap)
    if (!params.output && params.metadata && params.metadata !== 'none')
      fail('INVALID_ARGUMENT', 'Use a new output path to include metadata.')
    const bytes = Buffer.from(embedRasterInfo(doc, tagged, params.metadata, width, height, profile))
    const result = {
      inputSha256,
      ...(raw ? { raw } : {}),
      width,
      height,
      profile: profile?.title || profile?.name,
      workingProfile: doc.workingProfile?.name,
      metadata: params.metadata,
      proof: proof?.profile.name,
      gamut: proof?.gamut,
      compatibility: inspectDocument(doc).compatibility,
    }
    if (!params.output) return { result, preview: bytes }
    return { result: { ...result, ...workspace.write(params.output, images, bytes) } }
  }

  const session = await edit(doc, params.ops ?? [], workspace, params.output)
  if (
    command === 'hdr' ||
    (['apply', 'new', 'combine'].includes(command) &&
      lightExt.includes(extname(params.output || '').toLowerCase()))
  ) {
    if (params.pdfExport || params.tiff)
      fail('INVALID_ARGUMENT', 'Document settings cannot be applied to HDR output.')
    const response = hdrOutput(
      workspace,
      doc,
      command === 'hdr' ? params : { ...params, settings: undefined },
      inputSha256,
      exportImage,
      combination,
    )
    if (response) return response
  }
  const tiff = tiffPath(params.output) || (params.dryRun && (params.format === 'TIFF' || !!params.tiff))
  if (params.tiff && !tiff) fail('INVALID_ARGUMENT', 'TIFF output options require a .tif or .tiff file.')
  const pdf =
    /\.pdf$/i.test(params.output || '') || (params.dryRun && (params.format === 'PDF' || !!params.pdfExport))
  if ((params.pdfExport && !pdf) || (pdf && tiff))
    fail('INVALID_ARGUMENT', 'Choose PDF output with PDF settings only.')
  if (pdf && params.pdfExport?.layers === false && !params.pdfExport.attach)
    fail('INVALID_ARGUMENT', 'Use pdf for flat output or enable layers or attach.')
  if (params.photoshopInks && (params.appearance || tiff || pdf || doc.mode !== 'CMYK' || doc.fixedChannels))
    fail('INVALID_ARGUMENT', 'photoshopInks requires a layered CMYK PSD/PSB copy.')
  if (params.photoshop16 && (tiff || pdf || doc.depth !== 16 || doc.fixedChannels))
    fail('INVALID_ARGUMENT', 'photoshop16 requires a 16-bit RGB, gray, Lab or CMYK PSD/PSB output.')
  if (params.appearance && (tiff || pdf))
    fail('INVALID_ARGUMENT', 'appearance requires a PSD or PSB output.')
  if (params.protectAdjustments && (params.appearance || tiff || pdf))
    fail('INVALID_ARGUMENT', 'protectAdjustments needs layered PSD/PSB output without appearance.')
  const original = params.protectAdjustments && doc
  const protectedLayers = original && protectedCopy(doc)
  const appearance = params.appearance && appearanceCopy(doc)
  if (protectedLayers) doc = protectedLayers.doc
  if (appearance) doc = appearance.doc
  const inks = params.photoshopInks && mapInkCopy(doc)
  if (inks) doc = inks.doc
  const exported = pdf
    ? checkedPdf(doc, params.pdfExport, params.page != null)
    : tiff
      ? checkedTiff(doc, params.tiff, params.page != null)
      : null
  const native = exported ? exported.bytes : saveNative(doc, params)
  const aligned = params.photoshop16 && photoshopCopy16(native)
  const bytes = aligned ? aligned.bytes : native
  // Report the actual on-disk layer IDs and fail before publishing an
  // unreadable result. This is a read-back check with the same PSD engine.
  const selection = describeSelection(doc.selection)
  const saved = exported ? exported.reopened : verifySaved(doc, bytes)
  const metadataWarnings = doc.metadataWarnings
  doc = undefined
  const inspection = inspectDocument(saved)
  if (pdf) {
    inspection.format = 'PDF'
    inspection.pages = exported.pages
    inspection.original = !!exported.original
  }
  if (session.stack) inspection.stack = session.stack
  if (aligned) inspection.photoshop16 = aligned.stats
  if (inks) {
    if (mapInkPlan(saved).components) fail('VERIFICATION_FAILED', 'Gradient map ink alignment did not persist.')
    inspection.photoshopInks = inks.stats
  }
  if (appearance) inspection.appearance = appearance.report
  if (protectedLayers) inspection.protection = protectedReport(original, saved, protectedLayers.report)
  if (session.blending) inspection.blending = session.blending
  if (session.alignment) inspection.alignment = session.alignment
  if (metadataWarnings?.length) inspection.metadataWarnings = metadataWarnings
  if (combination) inspection.combination = combination
  if (raw) inspection.raw = raw
  if (run)
    inspection.action = {
      name: run.name,
      actionSha256: program.hash,
      steps: run.positions,
      bindings: run.bindings,
    }
  if (selection) inspection.transientSelection = selection
  if (params.dryRun) {
    const result = {
      ...inspection,
      dryRun: true,
      inputSha256,
      bytes: bytes.byteLength,
      sha256: sha256(bytes),
    }
    const preview = workspace.root
      ? exportImage(displayCanvas(saved, renderDocument(saved))).bytes
      : undefined
    return { result, preview }
  }
  const file = workspace.write(
    params.output,
    pdf ? ['.pdf'] : tiff ? tiffExt : [saved.psb ? '.psb' : '.psd'],
    bytes,
  )
  return { result: { ...inspection, ...file, inputSha256 } }
}
