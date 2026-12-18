import { psdModes as modes } from './psd-header.js'
import { strokeForWriter, strokeFromFile } from './stroke-codec.js'
import { convertVersion } from './psd-version.js'
import { transferCommand, pasteStack, clearAlpha } from './clipboard.js'
import { typeOverset } from './type-layout.js'
import { adaptCanvas, saveTransferredPatterns } from './transfer.js'
import { smartToLayers } from './smart-layers.js'
import { convertSmart } from './smart-convert.js'
import { inheritRaster } from './raster-input.js'
import { supplementaryPatterns } from './pattern-reader.js'
import { hasPattern, legacySampling } from './pattern-origin.js'
import { detectPatternSampling } from './pattern-preview.js'
import { detectGradientPhases } from './gradient-dither.js'
import { editSlices, describeSlices } from './slices.js'
import { syncLayerSlices } from './slice-layout.js'
import { loadSlices, saveSlices } from './slice-record.js'
import { pageSettings, savePageSettings } from './page-settings.js'
import { stackOps, editStack, topRows } from './layer-stack.js'
import {
  layerOptions,
  advancedSettings,
  layerDetails,
  prepareKnockouts,
  saveLinks,
  alphaLocked,
} from './layer-options.js'
import { editBoard, noteBoards, describeBoard, describeBoards } from './artboards.js'
import { editBoardGuides } from './artboard-guides.js'
import { saveBoardIndex } from './artboard-record.js'
import { editFrame, loadFrames, noteFrameEdits, describeFrames, framesForWriter } from './frames.js'
import { loadTimeline, describeTimeline, describeClip, editTimeline, noteTimelineEdits } from './timeline.js'
import { preciseTimelineKeys, saveTimeline } from './timeline-record.js'
import { saveFrames } from './frame-record.js'
import { selectSmartComp } from './smart-comps.js'
import { loadComps, describeComps, editComp, noteCompEdits, compForWriter } from './layer-comps.js'
import { saveCompIndex } from './layer-metadata.js'
import { stackMode } from './stack-object.js'
import { autoBlend } from './auto-blend.js'
import { alignDocument } from './align-doc.js'
import { editGeometry, moveRecordedLayer } from './geometry.js'
import { geometryOperations, pixelDistance } from './geometry-plan.js'
import { checkpoint, targetLayer } from './action-context.js'
import { editSelection, constrainChange, selectedLayer } from './selection.js'
import { pathsFromSelection } from './selection-shape.js'
import { describeSelection, packedSelection, selectionMask, invertedSelection } from './selection-mask.js'
import {
  initPlates,
  editChannel,
  plateCanvas,
  describePlates,
  savePlates,
  samplesFromGray,
} from './channels.js'
import { byteArrayToBase64 } from 'ag-psd'
import { openTextDocument, prepareTextSave, textLayoutNotice } from './text-document.js'
import { pagePathPoints } from './type-path.js'
import { readTextGamma } from './type-blend.js'
import { legacyTypeLayer } from './type-record.js'
import { needsTypeStory } from './type-kern.js'
import { typeChanges } from './type-search.js'
import { readNativeStack } from './stack-native.js'
import { restoreToning } from './hdr-header.js'
import { importTypeSize, textCapabilities, typeOptions } from './text-style.js'
import { loadPaths, pathChange, savePathResources } from './path-resources.js'
import { missingPathOrigins, repairPathOrigins } from './path-repair.js'
import { shapeOriginGaps, repairShapeOrigins } from './line-repair.js'
import { assetById, pruneAssets, saveAssets, readLinkTimes } from './linked-data.js'
import {
  copiedPlacement,
  moveSmart,
  smartInfo,
  smartForWriter,
  placeSmart,
  replaceSmart,
  transformSmart,
  refreshMovedFilters,
  editSmartFilter,
  cleanFilename,
} from './smart.js'
import { loadDuotone, describeDuotone } from './duotone.js'
import { isEps } from './eps-bytes.js'
import { openEps, isEpsArchive } from './eps-read.js'
import { projectInZip, importProject } from './packed-project.js'
import { isPdf } from './pdf-objects.js'
import { openPdfLayers } from './pdf-layers.js'
import { isTiff } from './tiff-ifd.js'
import { openTiff } from './tiff-read.js'
import { tableChange } from './table-edit.js'
import { convertMode } from './mode-edit.js'
import { profileChange } from './color-edit.js'
import { lightFormat, lightSummary, loadLightSource, saveLightSource } from './light-source.js'
import { openLight } from './light-open.js'
import { loadAnalysis, analysisSummary, saveAnalysis } from './analysis-record.js'
import { scaleMarker } from './scale-marker.js'
import { editAnalysis } from './analysis-edit.js'
import { loadVariables, saveVariables } from './variable-resource.js'
import { variableInfo, variableCommand } from './variables.js'
import { describeMetadata, editMetadata, saveFileInfo } from './file-info.js'
import { readColorProfile, describeProfile, saveColorProfile, withInkCodec } from './color-record.js'
import { profileOf, checkWorkingProfile, renderProfile } from './color-profile.js'
import { filterPixelsInLayer } from './smart-filter.js'
import { loadFilterResources, saveFilterResources, moveFilterData } from './filter-resources.js'
import { resolveFilterPreviews } from './filter-preview.js'
import { detectGrayExposure } from './exposure.js'
import { trackFilters } from './filter-record.js'
import { userMask, setUserMask } from './user-mask.js'
import { presetStroke } from './brush-presets.js'
import { hasBrush } from './brush-settings.js'
import { areaCommand, areaOps } from './area-paint.js'
import { rasterShape } from './raster-shape.js'
import { nativePaint } from './paint-device.js'
import { paintFrame, strokePixels } from './brush-device.js'
import { mapRamp } from './gradient-map.js'
import { gradientPreset } from './gradient-library.js'
import { patternCommand, patternLayer, describePatterns } from './pattern-tool.js'
import { smoothPattern } from './pattern-resample.js'
import { gradientLayer } from './gradient-tool.js'
import { editContentScale, resizeWithScale } from './content-scale.js'
import { editRepair } from './repair.js'
import { retouchStroke } from './retouch.js'
import { inkStroke } from './ink.js'
import { shapePixels } from './shape-paint.js'
import { newShape, editShape, editVectorMask, shapeInfo } from './shape-edit.js'
import { shapeLabels, transformPaths, moveOrigins, validatePaths, composeMatrix } from './paths.js'
import { writeFixed, quantizeFixed } from './fixed-mode.js'
import { floatProjection, restoreFloatComposite, writeFloatMatte } from './float-matte.js'
import { writeWordMatte } from './word-blend.js'
import { colorCount } from './merged.js'
import {
  hydratePhotoshopPixels,
  nativeData,
  retainNativeSamples,
  maskData,
  invertMaskData,
} from './precision.js'
import { componentEdit, carryEdits } from './component-edit.js'
import { refreshThumbnail } from './thumbnail.js'
import { noteCompositeEdit } from './composite-edits.js'
import { rememberInks, separatedMode, editedPlanes } from './process-pixels.js'
import { renderPrecise, renderRegion, renderTile } from './compositor.js'
import { previewState, rebuildIssue, detectPreviewIssue, missingTextPixels, restorableText, fitMissingType } from './preview-source.js'
import { readPhotoshop as readPsd, writePhotoshop as writePsdUint8Array, colorData } from './psd-codec.js'
import { adjustmentOrigin } from './adjustment-record.js'
import { styleOrigin } from './style-record.js'
import { layerStyle } from './style-group.js'
import { applyEffect, styleInfo } from './style-edit.js'
import { scanPSD, preservePSD } from './preserve.js'
import { toneParameters } from './auto-tone.js'
import { adjustmentNames, editedAdjustment, readSettings } from './adjustment-edit.js'
import { compatibilityFor } from './adjustment-risk.js'
import { makeColorTransform } from './tone.js'
import { makeAdjustment, adjustmentPoints } from './adjustments.js'
import {
  renderDocument,
  surface,
  dimensions,
  check,
  number,
  color,
  copySurface,
  blendModes,
  filterPixels,
  textPixels,
  stroke,
} from './raster.js'

export { renderDocument, surface, blendModes }

export const typeNames = {
  group: '图层组',
  text: '文字',
  smart: '智能对象',
  vector: '矢量',
  adjustment: '调整图层',
  pixel: '像素',
}
const defaultLayer = {
  left: 0,
  top: 0,
  hidden: false,
  opacity: 1,
  blendMode: 'normal',
  type: 'pixel',
  source: null,
}
export function emptyDocument(width, height) {
  dimensions(width, height)
  return {
    width,
    height,
    layers: [],
    nextId: 1,
    depth: 8,
    mode: 'RGB',
    dirty: false,
    baseCount: 0,
    compatibility: { editable: true, warnings: [] },
  }
}
function nameOf(s) {
  check(
    typeof s === 'string' && s.trim().length && s.length <= 255 && !s.includes('\0'),
    '图层名称应为 1 到 255 个字符',
  )
  return s
}
// PSD layer IDs are unsigned 32-bit values. Reuse free low IDs if an imported
// file is already near the limit, including IDs of hidden folder dividers.
function allocateId(doc) {
  const id = doc.nextId
  check(Number.isSafeInteger(id) && id > 0 && id <= 0xffffffff, '无法分配有效的 PSD 图层 ID')
  do doc.nextId++
  while (doc.reservedIds?.has(doc.nextId))
  return id
}
function make(doc, name, props) {
  return { ...defaultLayer, id: allocateId(doc), name: nameOf(name), fields: [], ...props }
}
export function imageDocument(canvas, name = 'Image') {
  const d = emptyDocument(canvas.width, canvas.height)
  d.layers.push(make(d, name, { canvas }))
  return inheritRaster(d, canvas)
}
export function createDocument(w, h, background = null, options = {}) {
  const canvas = surface(w, h)
  if (background) {
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = color(background)
    ctx.fillRect(0, 0, w, h)
  }
  const doc = imageDocument(canvas, background ? '背景' : '图层 1')
  const { mode = 'RGB', depth = 8, psb = false, resolution = 72 } = options
  check(
    ['RGB', 'Grayscale', 'CMYK', 'Lab'].includes(mode) &&
      [8, 16, 32].includes(depth) &&
      !(['Lab', 'CMYK'].includes(mode) && depth === 32),
    '不支持的颜色模式与位深组合',
  )
  doc.mode = mode
  doc.depth = depth
  doc.psb = !!psb
  if (mode === 'RGB' && depth === 32) {
    doc.profile = profileOf('linear-srgb')
    doc.profileChanged = true
  }
  doc.resolution = number(resolution, 1, 32000)
  if (mode === 'CMYK') doc.compatibility.warnings.push('CMYK 转换使用近似色彩模型，交付印刷前请软打样。')
  return doc
}
export function flatten(layers) {
  return layers.flatMap((l) => (l.children ? [l, ...flatten(l.children)] : [l]))
}
function sourceType(l, r) {
  const includes = (...keys) => keys.some((k) => r?.keys.includes(k))
  if (l.children) return 'group'
  if (l.text || includes('TySh', 'tySh')) return 'text'
  if (l.placedLayer || includes('SoLd', 'SoLE', 'PlLd', 'plLd')) return 'smart'
  if (
    l.adjustment ||
    includes('brit', 'levl', 'curv', 'hue2', 'hue ', 'expA', 'mixr', 'vibA', 'blwh', 'CgEd')
  )
    return 'adjustment'
  if (l.vectorFill || includes('vscg', 'SoCo', 'GdFl', 'PtFl')) return 'vector'
  return 'pixel'
}
export function openDocument(input, fileOptions = {}) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.byteLength <= 512 * 1024 * 1024 && lightFormat(bytes)) return openLight(bytes, fileOptions.light)
  check(bytes.byteLength >= 26 && bytes.byteLength <= 512 * 1024 * 1024, '文件为空、截断或超过 512 MiB')
  if (isEpsArchive(bytes)) {
    const project = projectInZip(bytes)
    if (project) return importProject(bytes, project, openDocument)
    return openEps(bytes, fileOptions, openDocument)
  }
  if (isEps(bytes)) return openEps(bytes, fileOptions, openDocument)
  // Layered PDF and TIFF decode to PSD records first. Resolve an untagged
  // page in the chosen press space before building previews or rotating it.
  const openPage = fileOptions.workingProfile
    ? (data) => openDocument(data, { workingProfile: fileOptions.workingProfile })
    : openDocument
  if (isPdf(bytes)) return openPdfLayers(bytes, fileOptions.page ?? 1, openPage)
  if (isTiff(bytes))
    return openTiff(bytes, fileOptions.page ?? 1, { openDocument: openPage, applyOperation, saveDocument })
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  check(header.getUint32(0) === 0x38425053, '文件没有有效的 PSD 标识')
  const doc = emptyDocument(header.getUint32(18), header.getUint32(14))
  const { compatibility: compat } = doc
  const warn = (s) => {
    if (!compat.warnings.includes(s)) compat.warnings.push(s)
  }
  const lock = (s) => {
    compat.editable = false
    warn(s)
  }
  doc.original = bytes
  doc.psb = header.getUint16(4) === 2
  doc.depth = header.getUint16(22)
  doc.mode = modes[header.getUint16(24)] || 'Unknown'
  let scan
  try {
    scan = scanPSD(bytes)
    if (scan.depth === 32 && scan.resources === 30)
      warn('原稿缺少 HDR 色调设置，编辑或换版时会补入标准设置，原样另存仍保留原始字节。')
  } catch (e) {
    lock(e.message)
  }
  readColorProfile(doc, bytes, scan, warn)
  if (fileOptions.workingProfile && doc.mode === 'CMYK' && !doc.profile && !doc.profileIssue) {
    checkWorkingProfile(doc, fileOptions.workingProfile)
    doc.workingProfile = fileOptions.workingProfile
  }
  loadAnalysis(doc, bytes, scan, warn)
  loadLightSource(doc, bytes, scan, warn)
  loadDuotone(doc, bytes, scan, warn)
  doc.fixedChannels = ['Bitmap', 'Indexed', 'Multichannel'].includes(doc.mode)
  if (
    !doc.fixedChannels &&
    (!['RGB', 'Grayscale', 'CMYK', 'Lab', 'Duotone'].includes(doc.mode) ||
      ![8, 16, 32].includes(doc.depth) ||
      (['CMYK', 'Lab', 'Duotone'].includes(doc.mode) && doc.depth === 32))
  )
    lock('此颜色模式或位深保留原文件。')
  if (doc.mode === 'Lab') warn('Lab 使用 D50 白点转换到屏幕色彩空间，超出色域的颜色可能无法准确预览。')
  if (doc.fixedChannels) warn('此颜色模式不支持多图层。可直接编辑单通道或转为 RGB 副本使用图层。')
  if (doc.mode === 'Multichannel') warn('多通道模式默认显示第一张色版。')
  if (doc.depth > 8) warn('高位深样本会保留，屏幕预览与部分绘画、滤镜和 HDR 运算存在精度限制。')
  if (doc.mode === 'CMYK' && (!renderProfile(doc)?.canOutput || doc.profileIssue))
    warn(
      !doc.profile && !doc.profileIssue
        ? 'CMYK 未标记，当前按通用分色显示。知道原印刷条件时可用「编辑 → CMYK 工作空间」临时指定配置，印刷前请校样。'
        : 'CMYK 使用近似色彩转换，已编辑像素与合成图可能发生分色变化。印刷前请校样。',
    )
  if (scan) {
    doc.txtCache = scan.globalKeys.includes('Txt2')
    if (
      scan.records.length &&
      header.getUint16(scan.composite) === 0 &&
      scan.composite + 2 + Math.ceil((scan.width * scan.depth) / 8) * scan.height * scan.channels >
        bytes.length
    ) {
      doc.recompose = true
      doc.compositeIncomplete = true
      warn('原始合成图未达到文件头指定的长度，使用分层数据合成预览。')
    }
    if (scan.ambiguous) lock('存在多个不一致的图层区段，暂时只读。')
    const primary = colorCount(scan.mode) + Number(scan.hasMergedAlpha)
    if (scan.channels < primary) lock('原稿的颜色通道数异常。')
    if (scan.channels > primary) {
      doc.extraChannels = scan.channels - primary
      if (!doc.fixedChannels) warn('原稿包含额外 Alpha 或专色通道。将保留这些通道的原始数据。')
    }
    if (scan.globalKeys.some((k) => ['CAI ', 'GenI'].includes(k)))
      warn('文件可能包含内容凭证。修改副本会使原签名失效。')
  }
  const options = {
    skipThumbnail: true,
    skipLinkedFilesData: false,
    useImageData:
      doc.depth > 8 ||
      ['Lab', 'RGB', 'Grayscale'].includes(doc.mode) ||
      !!scan?.globalKeys.some((k) => ['FEid', 'FXid', 'FELS'].includes(k)),
    totalMemoryLimit: 600 * 1024 * 1024,
  }
  let psd,
    missingLayers = false
  try {
    psd = withInkCodec(doc, () => readPsd(bytes, options))
  } catch (e) {
    psd = withInkCodec(doc, () => readPsd(bytes, { ...options, skipLayerImageData: true }))
    missingLayers = true
    lock('图层解码失败，仅展示内嵌合成图。' + e.message)
  }
  if (options.useImageData) hydratePhotoshopPixels(psd)
  doc.composite = psd.canvas
  if (separatedMode(doc)) rememberInks(doc.composite, bytes, scan)
  loadPaths(doc, psd.imageResources)
  if (doc.savedPaths.length && missingPathOrigins(bytes, scan)) {
    doc.pathOriginGaps = true
    warn('检测到空的路径形状记录，Photoshop 可能无法打开。编辑后保存、换版或迁移项目时将修复，原样另存保留原始字节。')
  }
  const aspect = psd.imageResources?.pixelAspectRatio?.aspect
  if (Number.isFinite(aspect) && aspect > 0) doc.pixelAspectRatio = aspect
  const { lines: lineGaps, polygons } = shapeOriginGaps(bytes, scan, doc.pixelAspectRatio)
  if (polygons) {
    doc.polygonOriginGaps = polygons
    warn('发现 ' + polygons + ' 处多边形或星形的外框或像素比例缺失，Photoshop 打开时可能报错。编辑后保存、换版或迁移时将补齐。')
  }
  if (lineGaps) {
    doc.lineOriginGaps = lineGaps
    warn('发现 ' + lineGaps + ' 处直线形状的范围或箭头开关不完整，可能导致 Photoshop 拒绝打开。编辑后保存、换版或迁移时将补齐。')
  }
  doc.palette = psd.palette
  doc.transparencyIndex = psd.imageResources?.transparencyIndex
  doc.paletteSize = psd.imageResources?.indexedColorCount
  initPlates(doc, scan, psd.imageResources)
  doc.versionInfo = psd.imageResources?.versionInfo
  doc.globalAngle = psd.imageResources?.globalAngle
  doc.globalAltitude = psd.imageResources?.globalAltitude
  pageSettings(doc, psd)
  loadSlices(doc, scan, warn)
  doc.assets = doc.originalAssets = psd.linkedFiles || []
  readLinkTimes(doc.assets, bytes, scan)
  doc.patterns = supplementaryPatterns(bytes, scan, psd.patterns, warn)
  doc.missingLayers = missingLayers
  if (psd.imageResources?.versionInfo?.hasRealMergedData === false) {
    if (!missingLayers && psd.children?.length) {
      doc.recompose = true
      warn('原文件没有有效合成图，正在根据图层近似预览。')
    } else lock('原文件没有有效合成图，无法保证预览正确。')
  }
  if (psd.artboards) warn('画板的边界与背景按近似效果预览。')

  // Reserve orphaned template targets before assigning synthetic layer IDs.
  loadVariables(doc, scan, warn)
  if (!psd.children?.length) {
    check(doc.composite, '文档中没有可显示的像素')
    doc.layers.push(make(doc, '背景', { canvas: doc.composite }))
    doc.flattened = true
    doc.recompose = true
    if (compat.editable && !doc.fixedChannels) warn('原稿是合并文件。编辑后会增加背景图层，并保留原稿资源。')
  } else {
    const seen = new Set()
    let cursor = 0
    doc.reservedIds = new Set([...(scan?.records || []), ...flatten(psd.children)].map((l) => l.id || 0))
    for (const id of doc.missingVariableIds || []) doc.reservedIds.add(id)
    const maxId = Math.max(0, ...doc.reservedIds)
    doc.nextId = maxId >= 0x7fffffff ? 1 : maxId + 1
    while (doc.reservedIds.has(doc.nextId)) doc.nextId++
    function decode(l, ancestorLocked) {
      const locked = ancestorLocked || !!l.protected?.all
      const divider = l.children ? cursor++ : null
      if (l.children && scan && scan.records[divider]?.divider !== 3) lock('分组起始记录与解析结果不一致。')
      const children = l.children?.map((child) => decode(child, locked))
      const source = cursor++,
        r = scan?.records[source]
      const type = sourceType(l, r)
      if (l.vectorStroke) l.vectorStroke = strokeFromFile(l.vectorStroke)
      // Photoshop can trim a reveal-all pixel mask to zero pixels. A vector
      // mask with only density/feather also has an empty -2 placeholder.
      if (
        l.mask && !l.mask.canvas && !l.mask.fromVectorData &&
        (!l.vectorMask || l.mask.userMaskDensity != null || l.mask.userMaskFeather != null) &&
        r?.channels.some((c) => c.id === -2)
      )
        l.mask.channelPresent = true
      const knockoutBlock = r?.blocks.find((t) => t.key === 'knko')
      const knockoutDepth = knockoutBlock?.length ? bytes[knockoutBlock.data] : Number(!!l.knockout)
      if (scan && (!r || !!l.children !== !!r.divider || (l.id && r.id && l.id !== r.id)))
        lock('图层索引不一致，已切换为只读。')
      const id = l.id && !seen.has(l.id) ? l.id : allocateId(doc)
      seen.add(id)
      const textProtected =
        type === 'text' && (!r?.keys.includes('TySh') || r.keys.includes('tySh') || !textCapabilities(l.text))
      if (textProtected) warn('此文档有旧版或无法安全改写的文字记录。已保留原始文字数据。')
      if (type === 'smart') trackFilters(l, r, bytes, warn)
      if (l.placedLayer?.type === 'image stack') {
        const mode = readNativeStack(bytes, r)
        if (mode) l.placedLayer.stackMode = mode
        else warn('有无法识别的堆栈渲染器，已保护堆栈参数')
      }
      if (type === 'smart') warn('智能对象默认使用原稿渲染图。外部文件不会自动打开，请随稿携带。')
      const complexMask = !!(
        l.realMask ||
        l.mask?.fromVectorData ||
        l.mask?.userMaskFeather ||
        l.mask?.userMaskDensity != null ||
        l.mask?.positionRelativeToLayer
      )
      if (type === 'adjustment' && !makeColorTransform(l.adjustment, doc))
        warn('存在无法完整预览的调整图层，保存会保留原始参数。')
      const simpleAdjustment =
        type === 'adjustment' &&
        !l.mask &&
        !l.clipping &&
        !l.effects &&
        !l.vectorMask &&
        l.blendMode === 'normal' &&
        (l.adjustment?.type === 'invert' || !!adjustmentPoints(l.adjustment))
      const complex = !!(
        l.effects ||
        l.clipping ||
        l.vectorMask ||
        complexMask ||
        (type === 'adjustment' && !simpleAdjustment) ||
        type === 'vector' ||
        (l.blendMode && l.blendMode !== 'pass through' && !blendModes.includes(l.blendMode))
      )
      if (complex)
        warn(
          '有样式、调整、矢量、剪贴、特殊蒙版或混合。修改原图层后，合成预览和图片导出可能与 Photoshop 有差异。',
        )
      if (separatedMode(doc) && r) rememberInks(l.canvas, bytes, scan, r)
      const background =
        source === 0 &&
        type === 'pixel' &&
        !!r &&
        r.channels.length === colorCount(scan.mode) &&
        r.channels.every((c) => c.id >= 0 && c.id < colorCount(scan.mode)) &&
        !l.mask
      return {
        ...defaultLayer,
        ...l,
        children,
        id,
        nativeId: r?.id === id,
        styleOrigin: styleOrigin(l, r, bytes),
        adjustmentOrigin: adjustmentOrigin(l, r, bytes),
        type,
        source,
        divider,
        textProtected,
        ...(type === 'text' && legacyTypeLayer(bytes, r) ? { legacyType: true } : {}),
        extraLayerChannels: r?.channels.filter((c) => c.id >= colorCount(scan.mode)),
        maskSource: l.mask,
        realMaskSource: l.realMask,
        knockoutDepth,
        complex,
        complexMask,
        background,
        name: l.name ?? '未命名',
        fields: [],
        locked,
        opacity: l.opacity ?? 1,
        left: l.left || 0,
        top: l.top || 0,
      }
    }
    doc.layers = psd.children.map((l) => decode(l, false))
    loadFilterResources(doc, scan, flatten(doc.layers), warn)
    if (scan && cursor !== scan.records.length) lock('图层数与原始记录不符。')
  }
  const textLayers = flatten(doc.layers).filter((l) => l.type === 'text')
  for (const { text } of textLayers) {
    importTypeSize(text, doc.resolution)
    if (text?.implicitSize) warn('原稿有文字未指定字号，按 12 磅和文档分辨率排版。')
    if (text?.implicitFont) warn('原稿有文字未指定字体，暂用文档默认字体。其他电脑重排时可能更换字形。')
  }
  // Preserve an imported standalone TySh layout. A PSD with no text at
  // all can still receive a modern engine on the first paste or type edit.
  if (!doc.txtCache && textLayers.length) doc.localTextOnly = true
  if (doc.txtCache) {
    try {
      doc.textDocument = openTextDocument(bytes, scan, textLayers)
      warn(textLayoutNotice)
    } catch (e) {
      for (const l of textLayers) l.textProtected = true
      warn('全局文字索引无法核实，已保护文字内容。' + e.message)
    }
  }
  // A standalone TySh can keep a raster composited with modern text
  // gamma even if a third-party writer omitted the shared Txt2 block.
  if (textLayers.length) {
    const refresh = []
    const gamma = readTextGamma(doc, textLayers, refresh)
    if (refresh.length) doc.textBlendRefresh = refresh
    if (gamma != null) {
      doc.textGamma = gamma
      if (gamma !== 1.45)
        warn('此稿的文字边缘符合' + (gamma ? '伽马 ' + gamma : '常规混合') + '。已按此预览，交付前请核对 Photoshop 的文字颜色混合设置。')
    }
  }
  doc.baseCount = doc.layers.length
  const sampling = detectPatternSampling(doc)
  if (sampling) sampling.layer.patternSampling = sampling.hint
  detectGradientPhases(doc, scan, renderTile)
  restoreFloatComposite(doc, scan, warn)
  loadTimeline(doc, psd.imageResources, scan, warn)
  loadFrames(doc, psd.imageResources?.animations, warn, scan)
  loadComps(doc, psd.imageResources?.layerComps, warn, scan)
  resolveFilterPreviews(doc, renderRegion)
  detectGrayExposure(doc, renderRegion)
  const previewIssue = textLayers.some(missingTextPixels) && restorableText(doc).length
    ? 'text' : detectPreviewIssue(doc, renderRegion)
  if (previewIssue) doc.previewIssue = previewIssue
  return doc
}

// Each command builds a new lightweight tree. Pixel buffers are shared across
// history states until an operation writes a new canvas.
export function snapshot(d) {
  const clone = (l) => ({ ...l, fields: [...l.fields], children: l.children?.map(clone) })
  return { ...d, layers: d.layers.map(clone) }
}
// Folding a group is a view operation. Carry the current state with an
// edited document without changing undo history or untouched-file copies.
export function withGroupState(d, closed) {
  if (!closed || (d.original && !d.dirty)) return d
  const state = (l) => {
    if (!l.children) return l
    const opened = !closed.has(l.id)
    const fields = opened === l.opened ? l.fields : [...l.fields, 'opened']
    return { ...l, opened, fields, children: l.children.map(state) }
  }
  return { ...d, layers: d.layers.map(state) }
}
export function locate(d, id) {
  function walk(list) {
    for (const [index, l] of list.entries()) {
      if (l.id === id) return { l, index, list }
      if (l.children) {
        const found = walk(l.children)
        if (found) return found
      }
    }
  }
  const result = walk(d.layers)
  check(result, '找不到图层 ' + id)
  return result
}
export function inspectDocument(d) {
  const counts = new Map()
  for (const { placedLayer: p } of flatten(d.layers)) if (p) counts.set(p.id, (counts.get(p.id) || 0) + 1)
  const describe = (list) =>
    list
      .slice()
      .reverse()
      .map((l) => ({
        id: l.id,
        name: l.name,
        type: l.type,
        frameFlags: l.animationFrameFlags,
        timeline: describeClip(l),
        artboard: describeBoard(l),
        visible: !l.hidden,
        opacity: l.opacity,
        fillOpacity: l.fillOpacity ?? 1,
        clipping: !!l.clipping,
        blendMode: l.blendMode,
        x: l.left,
        y: l.top,
        width: l.canvas?.width || 0,
        height: l.canvas?.height || 0,
        hasMask: !!userMask(l),
        hasVectorMask: !!l.vectorMask,
        vector: shapeInfo(d, l),
        patternSampling: legacySampling(d, l),
        smart: smartInfo(d, l, counts),
        locked: l.locked || false,
        ...layerDetails(l),
        hasEffects: !!l.effects,
        effectsVisible: l.effects ? !l.effects.disabled : undefined,
        effectsScale: l.effects?.scale,
        effects: styleInfo(l),
        mask: userMask(l)
          ? {
              disabled: !!userMask(l).disabled,
              density: l.mask.userMaskDensity ?? 1,
              feather: l.mask.userMaskFeather ?? 0,
            }
          : undefined,
        text: l.text?.text,
        missingTextPixels: missingTextPixels(l) || undefined,
        typography: l.text
          ? {
              ...typeOptions(l.text),
              implicitSize: l.text.implicitSize || undefined,
              implicitFont: l.text.implicitFont || undefined,
              matrix: l.text.transform,
              box: l.text.boxBounds,
              runs: l.text.styleRuns?.map((r) => ({ length: r.length, style: r.style })),
              paragraphs: l.text.paragraphStyleRuns,
              path:
                l.text.textPath?.data?.type === 2 ? l.text.textPath.bezierCurve?.controlPoints : undefined,
              pathMatrix: l.text.textPath?.data?.type === 2 ? l.text.textPath.data.frameMatrix : undefined,
              pagePath: pagePathPoints(l.text),
              overset: typeOverset(l),
            }
          : undefined,
        adjustment: l.adjustment?.type,
        settings: readSettings(l.adjustment, d.mode, d),
        gradient: l.adjustment?.type === 'gradient map' ? mapRamp(l.adjustment, d) : undefined,
        points: adjustmentPoints(l.adjustment) ?? undefined,
        textEditable:
          l.type === 'text' ? !!(d.compatibility.editable && !l.textProtected && !l.locked) : undefined,
        children: l.children ? describe(l.children) : undefined,
      }))
  const { width, height, depth, mode, dirty } = d
  return {
    width,
    height,
    depth,
    mode,
    eps: d.eps,
    packageImport: d.packageImport,
    format:
      d.eps?.format ??
      (!d.original && d.lightSource ? d.lightSource.format.toUpperCase() : undefined) ??
      (d.pdf?.layered ? 'PDF' : d.tiff ? 'TIFF' : d.psb ? 'PSB' : 'PSD'),
    pdf: d.pdf,
    tiff: d.tiff,
    colorProfile: describeProfile(d),
    globalLight: { angle: d.globalAngle ?? 120, altitude: d.globalAltitude ?? 30 },
    metadata: describeMetadata(d),
    variables: variableInfo(d, flatten(d.layers)),
    analysis: analysisSummary(d),
    lightSource: lightSummary(d),
    duotone: describeDuotone(d.duotone),
    indexed:
      d.mode === 'Indexed' ? { colors: d.paletteSize || 256, transparent: d.transparencyIndex } : undefined,
    resolution: d.resolution,
    guides: d.guides || [],
    slices: describeSlices(d),
    artboards: describeBoards(d),
    layerComps: describeComps(d),
    animation: describeFrames(d),
    timeline: describeTimeline(d),
    extraChannels: d.extraChannels || 0,
    workPath: d.workPath?.paths,
    savedPaths: d.savedPaths?.map((p, index) => ({ index, name: p.name, paths: p.paths })),
    clippingPath: d.clippingPath,
    alphaNames: d.alphaNames,
    channels: describePlates(d),
    patterns: describePatterns(d),
    textGamma: d.textGamma,
    filterRepairs: d.filterRepairs,
    previewState: previewState(d),
    lineOriginGaps: d.lineOriginGaps,
    polygonOriginGaps: d.polygonOriginGaps,
    selection: describeSelection(d.selection),
    dirty: dirty || !!d.conversion,
    conversion: d.conversion,
    compatibility: compatibilityFor(d),
    layers: describe(d.layers),
  }
}

// Use the planar writer for translucent pixels. The byte-only fast writer
// truncates white-matte products (even 255 * 75/255 + 180 can land just
// below 255). A 16-bit normalized input selects rounded conversion while
// the on-disk mode and channel depth stay unchanged.
function compositeData(d) {
  if (separatedMode(d)) return renderPrecise(d, true)
  const { width, height } = d
  const p =
    d.depth > 8 ? renderPrecise(d) : renderDocument(d).getContext('2d').getImageData(0, 0, width, height)
  // An unchanged deep composite may still alias the source document.
  if (p === nativeData(d.composite)) return p
  // Only the merged PSD image is stored over white. Never change the
  // straight color samples on actual layers or in the document preview.
  const a = p.data
  const white = d.depth === 32 ? 1 : d.depth === 16 ? 65535 : 255
  let translucent = false
  for (let i = 3; i < a.length; i += 4) {
    if (a[i] === 0) a[i - 3] = a[i - 2] = a[i - 1] = white
    else if (a[i] < white) translucent = true
  }
  if (d.depth === 8 && translucent) {
    const data = new Uint16Array(a.length)
    for (let j = 0; j < data.length; j++) data[j] = a[j] * 257
    return { width, height, data }
  }
  return p
}
export function saveDocument(d, options = {}) {
  // A format-only conversion keeps private data byte for byte. For an
  // explicit repair, rewrite just the cache unless the composite is invalid.
  const repair = d.filterRepairs && d.compatibility.editable && (d.dirty || options.repairFilters)
  const patchOnly = repair && !d.dirty && d.original && !d.filterRepairs.recompose
  const encoding = repair && !patchOnly ? { ...d, dirty: true, layersChanged: true } : d
  const encoded = withInkCodec(encoding, () =>
    patchOnly ? saveFilterResources(d, d.original, flatten(d.layers)) : encodeDocument(encoding),
  )
  let bytes = encoding.dirty && d.depth === 32 ? restoreToning(encoded) : encoded
  if (d.dirty || options.repairPaths || (options.psb != null && options.psb !== !!d.psb)) {
    if (d.pathOriginGaps) bytes = repairPathOrigins(bytes)
    if (d.lineOriginGaps || d.polygonOriginGaps) bytes = repairShapeOrigins(bytes, d.pixelAspectRatio)
  }
  return options.psb === undefined || !!d.psb === options.psb ? bytes : convertVersion(bytes, options.psb)
}
function encodeDocument(d) {
  if (d.original && !d.dirty) return d.original
  check(d.compatibility.editable, '当前文档为只读')
  const finish = (bytes) =>
    saveVariables(
      d,
      saveLightSource(
        d,
        saveColorProfile(
          d,
          saveAnalysis(
            d,
            saveFileInfo(d, saveTransferredPatterns(d, saveSlices(d, savePageSettings(d, bytes)))),
          ),
        ),
      ),
    )
  if (
    d.original &&
    !d.layersChanged &&
    !d.pathsChanged &&
    (d.analysisChanged ||
      d.variableChanges ||
      d.metadataEdits?.size ||
      d.importedPatterns?.size ||
      d.platesDirty ||
      d.guidesChanged ||
      d.resolutionChanged ||
      d.slicesChanged ||
      d.profileChanged)
  )
    return finish(savePlates(d, d.original))
  if (d.fixedChannels) {
    const base = d.mode === 'Multichannel' ? savePlates(d, d.original) : writeFixed(d)
    return finish(base)
  }
  const plan = []
  const typePlan = prepareTextSave(d, flatten(d.layers))
  let separateMaskEdit = false
  function encode(l) {
    // A separate filter mask changes the merged image while preserving
    // every byte of the original unmasked effect bitmap.
    if (l.filterRecord?.separateMask && l.fields.includes('smartFilter')) separateMaskEdit = true
    if (l.children) plan.push({ source: l.divider ?? null, fields: [] })
    const children = l.children?.map(encode)
    const edit = l.prePaint
      ? {
          before: l.prePaint.canvas,
          after: l.canvas,
          dx: l.left - l.prePaint.left,
          dy: l.top - l.prePaint.top,
        }
      : null
    const textIndex = typePlan.index?.get(l.id)
    const reused = l.source != null || l.cloneSource != null
    const timeline = !reused || l.fields.includes('timelineData') ? l.timeline : undefined
    const animationFrames = !reused || l.fields.includes('frameData') ? framesForWriter(d, l) : undefined
    const comps = !reused || l.fields.includes('compData') ? compForWriter(d, l) : undefined
    const remapped = textIndex != null && reused && textIndex !== l.text?.index
    // Without an explicit shapes-layer flag, Adobe treats bare burn,
    // dodge and difference records as legacy layers. It can move their
    // Opacity to Fill and toggle the shape option on first open.
    const shapeDefault =
      l.transparencyShapesLayer == null &&
      ['color burn', 'color dodge', 'difference'].includes(l.blendMode) &&
      (!reused || l.fields.some((k) => k === 'blendMode' || k === 'opacity' || k === 'fillOpacity'))
    let fields = remapped ? [...l.fields, 'textIndex'] : l.fields
    if (reused && shapeDefault && !fields.includes('tsly')) fields = [...fields, 'tsly']
    plan.push({
      source: l.source,
      compRows: comps?.settings,
      timeline,
      frameRows: animationFrames,
      cloneSource: l.cloneSource,
      carried: l.carried,
      placedLayer: l.placedLayer,
      sampleMap: l.sampleMap?.canvas && l.sampleMap.canvas === l.canvas ? l.sampleMap : null,
      board: l.artboard,
      knockoutDepth: !reused || l.fields.includes('knko') ? l.knockoutDepth : undefined,
      extraLayerChannels: l.extraLayerChannels,
      fields,
      edit,
      device: editedPlanes(l.canvas, d),
      transform: l.text?.transform,
      sourceUnits: l.text?.sourceUnits,
      needsTypeStory: needsTypeStory(l.text),
      savedMasks: [l.mask, l.realMask].map(
        (m) =>
          m &&
          (m === l.maskSource || (m.canvas && m.canvas === l.maskSource?.canvas)
            ? -2
            : m === l.realMaskSource || (m.canvas && m.canvas === l.realMaskSource?.canvas)
              ? -3
              : null),
      ),
      textIndex,
    })
    const canvas =
      !reused || l.fields.some((k) => ['pixels', 'position', 'text'].includes(k)) ? l.canvas : undefined
    // Existing metadata comes from original record slices, not a lossy rewrite.
    // Only serialize the fields the splice writer actually needs.
    return {
      name: l.name,
      id: l.id,
      comps,
      timeline,
      animationFrames,
      animationFrameFlags: !reused || l.fields.includes('frameFlags') ? l.animationFrameFlags : undefined,
      opacity: l.opacity,
      blendMode: l.blendMode,
      hidden: l.hidden,
      opened: l.opened,
      fillOpacity: l.fillOpacity,
      clipping: l.clipping,
      left: l.left,
      top: l.top,
      canvas,
      imageData: colorData(canvas, d.mode, d.depth),
      children,
      artboard:
        !reused || l.fields.some((k) => ['boardData', 'boardGuides'].includes(k)) ? l.artboard : undefined,
      placedLayer: smartForWriter(l, reused),
      linkGroup: l.linkGroup,
      linkGroupEnabled: l.linkGroupEnabled,
      ...{
        transparencyShapesLayer: shapeDefault ? true : l.transparencyShapesLayer,
        protected: l.protected,
        transparencyProtected: l.transparencyProtected,
        layerColor: l.layerColor,
        blendingRanges: l.blendingRanges,
        blendClippendElements: l.blendClippendElements,
        blendInteriorElements: l.blendInteriorElements,
        knockout: l.knockout,
        layerMaskAsGlobalMask: l.layerMaskAsGlobalMask,
        vectorMaskAsGlobalMask: l.vectorMaskAsGlobalMask,
        channelBlendingRestrictions: l.channelBlendingRestrictions,
      },
      ...(!reused || l.fields.some((k) => k.startsWith('vector'))
        ? {
            vectorFill: l.vectorFill,
            vectorStroke: strokeForWriter(l.vectorStroke),
            vectorMask: l.vectorMask,
            vectorOrigination: l.vectorOrigination,
            usingAlignedRendering: l.usingAlignedRendering,
          }
        : {}),
      realMask:
        l.realMask && (!reused || l.fields.includes('mask'))
          ? { ...l.realMask, imageData: maskData(l.realMask.canvas, d.depth) }
          : undefined,
      styleOrigin: l.styleOrigin,
      adjustmentOrigin: l.adjustmentOrigin,
      effects: !reused || l.fields.includes('effects') ? l.effects : undefined,
      referencePoint: !reused || l.fields.includes('fxrp') ? l.referencePoint : undefined,
      mask:
        l.mask && (!reused || l.fields.includes('mask'))
          ? { ...l.mask, imageData: maskData(l.mask.canvas, d.depth) }
          : undefined,
      adjustment: !reused || l.fields.includes('adjustment') ? l.adjustment : undefined,
      text:
        l.text && (!reused || l.fields.includes('text'))
          ? { ...l.text, index: textIndex ?? l.text.index }
          : undefined,
    }
  }
  const psd = {
    width: d.width,
    height: d.height,
    colorMode: Number(Object.keys(modes).find((v) => modes[v] === d.mode)),
    bitsPerChannel: d.depth,
    imageResources: d.resolution
      ? {
          resolutionInfo: {
            horizontalResolution: d.resolution,
            verticalResolution: d.resolution,
            horizontalResolutionUnit: 'PPI',
            verticalResolutionUnit: 'PPI',
            widthUnit: 'Inches',
            heightUnit: 'Inches',
          },
        }
      : undefined,
    engineData: !d.original && typePlan.block ? byteArrayToBase64(typePlan.block) : undefined,
    children: d.layers.map(encode),
    imageData: compositeData(d),
  }
  if (!d.original && (d.globalAngle != null || d.globalAltitude != null))
    psd.imageResources = { ...psd.imageResources, globalAngle: d.globalAngle, globalAltitude: d.globalAltitude }
  if (!d.original && d.xmpPacket) psd.imageResources = { ...psd.imageResources, xmpMetadata: d.xmpPacket }
  if (d.boardsChanged && d.artboards) psd.artboards = d.artboards
  if (d.timelineChanged && d.timeline)
    psd.imageResources = { ...psd.imageResources, timelineInformation: d.timeline }
  if (d.onionChanged && d.onion) psd.imageResources = { ...psd.imageResources, onionSkins: d.onion }
  if (d.framesChanged && d.animation) psd.imageResources = { ...psd.imageResources, animations: d.animation }
  if (d.compIndexChanged && d.layerComps?.list.length)
    psd.imageResources = { ...psd.imageResources, layerComps: d.layerComps }
  if (d.pathsChanged)
    psd.imageResources = {
      ...psd.imageResources,
      workPath: d.workPathChanged ? d.workPath : undefined,
      savedPaths: d.savedPathsChanged ? d.savedPaths : undefined,
      clippingPath: d.clipChanged ? d.clippingPath : undefined,
    }
  const fresh = writePsdUint8Array(psd, {
    psb: !!d.psb,
    noBackground: true,
    trimImageData: false,
    invalidateTextLayers: !psd.engineData,
  })
  if (d.layersChanged && floatProjection(d)) writeFloatMatte(fresh, scanPSD(fresh), psd.imageData)
  if (d.depth === 16 && d.layersChanged && !psd.imageData.process)
    writeWordMatte(fresh, scanPSD(fresh), psd.imageData)
  prepareKnockouts(fresh, plan)
  preciseTimelineKeys(fresh, plan)
  const before =
    !psd.imageData.process &&
    d.composite &&
    !d.rebuiltComposite &&
    !d.filterRepairs?.recompose &&
    d.versionInfo?.hasRealMergedData !== false &&
    (d.depth > 8 || d.mode === 'CMYK' || d.mode === 'Lab')
      ? d.composite
      : null
  const base = d.original
    ? !d.layersChanged && d.pathsChanged
      ? d.original
      : preservePSD(d.original, fresh, plan, {
          before,
          forceComposite: separateMaskEdit || d.rebuiltComposite || d.timeRendered || d.filterRepairs?.recompose,
          after: psd.imageData,
          textData: typePlan.block,
          geometry: d.pageTransformed
            ? {
                width: d.width,
                height: d.height,
                map: !d.recompose && d.layers.length === d.baseCount ? d.compositeMap : null,
                plates: d.plates?.length || 0,
              }
            : null,
        })
    : plan.some((p) => p.carried || p.device)
      ? preservePSD(
          fresh,
          fresh,
          plan.map((p, source) => ({
            ...p,
            source,
            fields: p.carried ? p.fields : p.device ? ['pixels'] : [],
          })),
          { textData: typePlan.block },
        )
      : fresh
  const indexed = d.compIndexChanged ? saveCompIndex(d, base, scanPSD(base), fresh, scanPSD(fresh)) : base
  const assets = saveAssets(
    d,
    savePathResources(
      d,
      saveTimeline(d, saveFrames(d, saveBoardIndex(d, indexed, fresh), fresh), fresh),
      fresh,
    ),
  )
  const bytes = finish(saveLinks(d, savePlates(d, saveFilterResources(d, assets, flatten(d.layers)))))
  return refreshThumbnail(d, bytes, psd.imageData, scanPSD)
}
function mark(l, ...keys) {
  for (const key of keys) if (!l.fields.includes(key)) l.fields.push(key)
}
export function getTextOptions(l) {
  const t = l.text,
    { size, font, color } = typeOptions(t)
  return { text: t.text, x: t.transform[4], y: t.transform[5], size, font, color }
}
const pixelOnly = (l) =>
  check(
    l.type === 'pixel' && !l.protected?.composite && !l.protected?.transparency && !l.transparencyProtected,
    '请选择未锁定的像素图层，或新建一个像素图层',
  )
function assertText(d, l) {
  check((!d.txtCache || d.textDocument) && !l?.textProtected, '此稿含无法安全改写的文字记录，文字内容已保护')
}
function applyTextResult(l, { restoredText, ...rendered }) {
  Object.assign(l, rendered)
  if (restoredText) l.fields = l.fields.filter((key) => key !== 'text')
  else mark(l, 'text')
}
function rect(o) {
  const x = Math.round(number(o.x)),
    y = Math.round(number(o.y))
  dimensions(o.width, o.height)
  return [x, y, o.width, o.height]
}
function command(d, o) {
  const { op } = o
  if (op === 'cutStack') {
    // Cutting all root layers leaves a new, transparent layer in the same
    // transaction so a failure never clears an entire document.
    if (d.layers.every((l) => o.ids.includes(l.id))) command(d, { op: 'layer' })
    return command(d, { op: 'deleteLayers', ids: o.ids })
  }
  if (op === 'pasteStack') return pasteStack(d, o, { mark, make, nameOf, assertText })
  if (op === 'layerStyle') return layerStyle(d, o, { locate, mark, command })
  if (op === 'pattern') return patternCommand(d, o, { locate })
  if (op === 'patternLayer') return patternLayer(d, o, { command, locate })
  if (op === 'gradientLayer') return gradientLayer(d, o, { command, locate })
  if (op === 'contentScale') return editContentScale(d, o, { locate, mark, command })
  if (op === 'repair') return editRepair(d, o, { locate, mark, command })
  if (op === 'artboard') return editBoard(d, o, { locate, mark, make, command, nameOf })
  if (op === 'timeline') return editTimeline(d, o, { mark, locate })
  if (op === 'frame') return editFrame(d, o, { mark, smart: selectSmartComp })
  if (op === 'comp') return editComp(d, o, { mark, smart: selectSmartComp })
  const newLayer = (name, props) => {
    if (op === 'adjustment' && d.selection) props.mask = selectionMask(d.selection)
    const l = make(d, o.name ?? name, props)
    if (o.above != null) {
      const { list, index, parent } = topRows(d, [o.above])[0]
      check(!parent?.locked, '目标组已锁定')
      if (list !== d.layers || index + 1 < d.baseCount) d.recompose = true
      if (list[index]?.artboard) {
        check(!list[index].locked, '此画板已锁定')
        list[index].children.push(l)
        d.recompose = true
      } else list.splice(index + 1, 0, l)
    } else d.layers.push(l)
    return l.id
  }
  if (op === 'layerViaSelection') {
    if (!d.selection && o.duplicateIfNone && !o.merged && !o.cut)
      return command(d, { op: 'duplicate', id: o.id, name: o.name })
    const source = locate(d, o.id).l
    const contents = selectedLayer(d, source, o.merged)
    if (o.cut) {
      check(!o.merged, '通过剪切的图层只从单一像素层取样')
      applyOperation(d, { op: 'clear', id: o.id })
    }
    const { l, list, index } = locate(d, o.id)
    const copy = make(d, o.name ?? l.name + ' 选区', contents)
    if (o.deselect) editSelection(d, { kind: 'none' })
    list.splice(index + 1, 0, copy)
    if (list !== d.layers || index + 1 < d.baseCount) d.recompose = true
    return copy.id
  }
  if (op === 'path') {
    pathChange(d, o, o.id != null ? locate(d, o.id).l : null)
    return o.id
  }
  if (op === 'channel') {
    editChannel(d, o)
    return undefined
  }
  if (op === 'layer') return newLayer('图层 ' + d.nextId, { canvas: surface(d.width, d.height) })
  if (op === 'adjustment')
    return newLayer(adjustmentNames[o.kind], {
      type: 'adjustment',
      adjustment: editedAdjustment(null, toneParameters(d, o), d.mode, d),
    })
  if (op === 'placeSmart')
    return newLayer(cleanFilename(o.filename || '智能对象').replace(/\.[^.]+$/, ''), placeSmart(d, o))
  if (op === 'image') {
    dimensions(o.canvas?.width, o.canvas?.height)
    return newLayer('置入图像', {
      canvas: adaptCanvas(o.canvas, d.depth),
      left: Math.round(number(o.x ?? 0)),
      top: Math.round(number(o.y ?? 0)),
    })
  }
  if (op === 'replaceText' || op === 'replaceFont' || op === 'mapFonts') {
    assertText(d)
    const matches = typeChanges(flatten(d.layers), o)
    check(matches.length, '没有匹配的文字图层')
    for (const row of matches)
      check(!row.blocked, '#' + row.layer.id + ' ' + row.layer.name + ' · ' + row.blocked)
    const results = matches.map(({ layer, change, map, source }) =>
      textPixels(change, source ?? layer.text, { units: map, layer: source ? undefined : layer, doc: d }),
    )
    for (const [index, { layer }] of matches.entries()) {
      applyTextResult(layer, results[index])
      if (layer.source != null) d.recompose = true
    }
    return matches.at(-1).layer.id
  }
  if (op === 'shape') {
    const selection =
      o.maskSelection && o.selection ? packedSelection(d, o.selection) : o.maskSelection && d.selection
    if (o.maskSelection && o.selection) check(selection, '填充选区位于画布外')
    return newLayer(
      shapeLabels[o.kind] || '形状',
      newShape(d, o, selection ? selectionMask(selection) : undefined),
    )
  }
  if (op === 'text') {
    assertText(d)
    const info = textPixels(o, undefined, { doc: d })
    return newLayer(o.text.trim().slice(0, 80) || '文字', { type: 'text', ...info })
  }
  if (op === 'rect' || op === 'ellipse') {
    const [left, top, w, h] = rect(o)
    const canvas = rasterShape(d, o, w, h)
    return newLayer(op === 'rect' ? '矩形' : '椭圆', { left, top, canvas })
  }
  if (op === 'smartToLayers') return smartToLayers(d, o, { locate, make, mark, assertText, nameOf })
  if (op === 'convertSmart') return convertSmart(d, o, { make, mark, assertText })
  if (op === 'delete') return editStack(d, { op: 'deleteLayers', ids: [o.id] }, { locate, mark, make })
  if (op === 'layerOptions') return layerOptions(d, o, { locate, mark })
  if (stackOps.includes(op)) return editStack(d, o, { locate, mark, make })
  const { l, list, index } = locate(d, o.id)
  check(
    !l.locked ||
      (op === 'set' &&
        o.opacity === undefined &&
        o.fillOpacity === undefined &&
        o.clipping === undefined &&
        o.blendMode === undefined),
    '图层已锁定',
  )
  const original = l.source !== null
  if (op === 'set') {
    if (o.name !== undefined) {
      l.name = nameOf(o.name)
      mark(l, 'name')
    }
    if (o.visible !== undefined) {
      check(typeof o.visible === 'boolean', 'visible 应为布尔值')
      l.hidden = !o.visible
      mark(l, 'hidden')
    }
    if (o.opacity !== undefined) {
      l.opacity = number(o.opacity, 0, 1)
      mark(l, 'opacity')
    }
    if (o.fillOpacity !== undefined) {
      l.fillOpacity = number(o.fillOpacity, 0, 1)
      mark(l, 'fillOpacity')
    }
    if (o.clipping !== undefined) {
      check(typeof o.clipping === 'boolean', 'clipping 应为布尔值')
      check(!o.clipping || index > 0, '图层下方需要有可用作剪贴基底的图层')
      l.clipping = o.clipping
      mark(l, 'clipping')
      if (index === d.baseCount && list === d.layers && l.clipping) d.recompose = true
    }
    if (o.blendMode !== undefined) {
      check(
        blendModes.includes(o.blendMode) || (l.children && o.blendMode === 'pass through'),
        '不支持的混合模式',
      )
      l.blendMode = o.blendMode
      mark(l, 'blendMode')
    }
    if (original && l.fields.some((k) => !['name', 'label', 'protection', 'lockAlpha'].includes(k)))
      d.recompose = true
    return l.id
  }
  if (original || (op === 'lower' && index === d.baseCount && list === d.layers)) d.recompose = true
  if (op === 'component') {
    componentEdit(d, l, o)
    mark(l, 'pixels')
  } else if (op === 'blending') {
    advancedSettings(d, l, o, mark)
  } else if (op === 'maskFromSelection') {
    if (o.coverage === 'selection') check(d.selection, '该蒙版需要活动选区')
    const current = (o.coverage !== 'all' && d.selection) || { x: 0, y: 0, width: d.width, height: d.height }
    const selection = o.invert ? invertedSelection(d, current) : current
    const mask = selection
      ? selectionMask(selection)
      : selectionMask({ ...current, mask: new Uint8ClampedArray(current.width * current.height) })
    setUserMask(d, l, mask, mark)
    if (o.deselect !== false && d.selection) {
      d.previousSelection = d.selection
      d.selection = null
    }
  } else if (op === 'rasterSmart') {
    check(l.placedLayer && l.canvas, '请选择具有像素预览的智能对象')
    const old = { ...l }
    l.type = 'pixel'
    delete l.placedLayer
    delete l.filterEffectsMasks
    delete l.filterInput
    delete l.filterPixels
    delete l.filterRecord
    delete l.previewFromCache
    mark(l, 'smartConvert')
    pruneAssets(d, [old], flatten(d.layers))
  } else if (op === 'smartComp') {
    selectSmartComp(d, l, o, mark)
  } else if (op === 'replaceSmart') {
    replaceSmart(d, l, flatten(d.layers), o, mark)
  } else if (op === 'smartTransform') {
    transformSmart(d, l, o, mark)
  } else if (op === 'smartFilter' || op === 'filterMask') {
    editSmartFilter(d, l, o, mark, o.action === 'copyFrom' ? locate(d, o.from).l.placedLayer?.filter : null)
  } else if (op === 'editShape') {
    editShape(d, l, o, mark)
  } else if (op === 'vectorMask') {
    editVectorMask(d, l, o, mark)
  } else if (op === 'channelToMask') {
    const canvas = plateCanvas(d, o.index, true, o.component)
    setUserMask(d, l, { left: 0, top: 0, right: d.width, bottom: d.height, defaultColor: 0, canvas }, mark)
  } else if (op === 'effect') {
    applyEffect(d, l, o, mark)
  } else if (op === 'maskOptions') {
    const mask = userMask(l)
    check(mask, '请先创建像素蒙版')
    const m = { ...mask }
    if (o.density !== undefined) m.userMaskDensity = number(o.density, 0, 1)
    if (o.feather !== undefined) m.userMaskFeather = number(o.feather, 0, 1000)
    if (o.disabled !== undefined) {
      check(typeof o.disabled === 'boolean', 'disabled 应为布尔值')
      m.disabled = o.disabled
    }
    setUserMask(d, l, m, mark)
  } else if (op === 'editAdjustment') {
    check(l.type === 'adjustment' && l.adjustment, '请选择调整图层')
    l.adjustment = editedAdjustment(l.adjustment, toneParameters(d, o), d.mode, d)
    mark(l, 'adjustment')
  } else if (op === 'editCurves') {
    check(
      l.type === 'adjustment' && !l.complex && !l.mask && adjustmentPoints(l.adjustment),
      '请选择单一主曲线调整图层',
    )
    l.adjustment = makeAdjustment('curves', o.points)
    mark(l, 'adjustment')
  } else if (op === 'raise' || op === 'lower') {
    const to = index + (op === 'raise' ? 1 : -1)
    check(list[to], '已到达图层边界')
    check(!l.background && !list[to].background, '原始背景层必须保留在最底部，可复制后移动')
    list.splice(index, 1)
    list.splice(to, 0, l)
  } else if (op === 'duplicate') {
    const forks = new Map()
    const duplicate = (a, top) => {
      if (a.type === 'text') assertText(d, a)
      const cloned = {
        ...a,
        id: allocateId(d),
        source: null,
        cloneSource: a.source ?? a.cloneSource,
        background: false,
        linkGroup: 0,
        linkGroupEnabled: true,
        fields: [...a.fields],
        name: top ? nameOf(o.name ?? a.name.slice(0, 251) + ' 副本') : a.name,
      }
      if (cloned.cloneSource != null) mark(cloned, 'identity', 'name')
      if (a.type === 'smart') {
        cloned.placedLayer = copiedPlacement(d, a, !!o.independent, forks)
        mark(cloned, 'smartId')
      }
      if (a.children) {
        cloned.divider = null
        cloned.children = a.children.map((child) => duplicate(child, false))
      }
      return cloned
    }
    const copy = duplicate(l, true)
    list.splice(index + 1, 0, copy)
    return copy.id
  } else if (op === 'move') {
    check(
      !l.protected?.position && ['pixel', 'text', 'vector', 'smart'].includes(l.type),
      '该图层的位置或变换已保护',
    )
    const x = Math.round(number(o.x)),
      y = Math.round(number(o.y))
    const dx = x - l.left,
      dy = y - l.top
    if (l.type === 'vector' && hasPattern(l)) {
      check(!l.vectorMask?.notLink, '请在矢量蒙版属性中链接形状路径后移动')
      moveRecordedLayer(d, l, dx, dy, mark)
      return l.id
    }
    if (l.referencePoint && (dx || dy)) {
      l.referencePoint = { x: l.referencePoint.x + dx, y: l.referencePoint.y + dy }
      mark(l, 'fxrp')
    }
    if (l.type === 'smart') {
      l.placedLayer = moveSmart(l.placedLayer, dx, dy)
      moveFilterData(l, dx, dy)
      mark(l, 'smartTransform')
    }
    if (l.vectorMask && !l.vectorMask.notLink) {
      const m = [1, 0, 0, 1, dx, dy]
      l.vectorMask = { ...l.vectorMask, paths: validatePaths(d, transformPaths(l.vectorMask.paths, m)) }
      l.vectorOrigination = moveOrigins(l.vectorOrigination, m)
      mark(l, 'vectorMask', 'vectorOrigin')
    }
    if (l.type === 'vector' && (!l.canvas || l.vectorMask?.notLink)) {
      if (l.vectorMask?.notLink) throw Error('请在矢量蒙版属性中链接形状路径后移动')
      if (!l.vectorMask) throw Error('没有可移动的形状路径')
      Object.assign(l, shapePixels(d, l))
      mark(l, 'pixels')
      return l.id
    }
    if (l.type === 'text') {
      assertText(d, l)
      const t = [...l.text.transform]
      t[4] += dx
      t[5] += dy
      l.text = { ...l.text, transform: t }
      mark(l, 'position', 'textPosition')
    } else mark(l, 'position')
    if (l.mask && !(l.mask.fromVectorData && l.vectorMask?.notLink)) {
      for (const key of ['mask', 'realMask'])
        if (l[key])
          l[key] = {
            ...l[key],
            left: (l[key].left || 0) + dx,
            top: (l[key].top || 0) + dy,
            right: (l[key].right || 0) + dx,
            bottom: (l[key].bottom || 0) + dy,
          }
      mark(l, 'mask')
    }
    if (l.prePaint) l.prePaint = { ...l.prePaint, left: l.prePaint.left + dx, top: l.prePaint.top + dy }
    l.left = x
    l.top = y
    if (l.type === 'smart') refreshMovedFilters(d, l, mark)
  } else if (op === 'editText') {
    check(l.type === 'text', '请选择文字图层')
    assertText(d, l)
    applyTextResult(l, textPixels(o, l.text, { layer: l, doc: d }))
    if (['shape', 'orientation', 'path', 'boxWidth', 'boxHeight'].some((k) => o[k] !== undefined))
      l.frameChanged = true
  } else if (['mask', 'removeMask', 'invertMask', 'maskStroke'].includes(op)) {
    let mask = userMask(l)
    if (op === 'mask') {
      const [left, top, w, h] = rect(o)
      const canvas = surface(w, h),
        ctx = canvas.getContext('2d')
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, w, h)
      mask = { left, top, right: left + w, bottom: top + h, defaultColor: 0, canvas }
    } else {
      check(mask, '请先创建蒙版')
      if (op === 'maskStroke') {
        const m = mask
        check(!m.disabled, '请先启用蒙版')
        const left = m.canvas ? Math.min(0, m.left || 0) : 0,
          top = m.canvas ? Math.min(0, m.top || 0) : 0
        const right = m.canvas ? Math.max(d.width, (m.left || 0) + m.canvas.width) : d.width
        const bottom = m.canvas ? Math.max(d.height, (m.top || 0) + m.canvas.height) : d.height
        const canvas = surface(right - left, bottom - top),
          g = canvas.getContext('2d')
        const gray = m.defaultColor || 0
        g.fillStyle = 'rgb(' + [gray, gray, gray].join(',') + ')'
        g.fillRect(0, 0, canvas.width, canvas.height)
        g.translate(-left, -top)
        if (m.canvas) g.drawImage(m.canvas, m.left || 0, m.top || 0)
        const before =
          !o.paintArea && !hasBrush(o) && o.selection?.mask
            ? { canvas: copySurface(canvas), left, top }
            : null
        g.beginPath()
        g.rect(...(o.selection ? rect(o.selection) : [0, 0, d.width, d.height]))
        g.clip()
        const val = number(o.paintArea ? 0 : o.value, 0, 255, true)
          .toString(16)
          .padStart(2, '0')
        if (o.paintArea) o.paintArea(g, left, top, true)
        else if (hasBrush(o))
          inkStroke(
            d,
            {
              ...o,
              color: '#' + val.repeat(3),
              brush: {
                ...o.brush,
                hueJitter: 0,
                saturationJitter: 0,
                colorJitter: 0,
                brightnessJitter: 0,
                blendMode: 'normal',
              },
            },
            true,
          ).paint(g, left, top)
        else stroke(g, o.points, o.size, '#' + val.repeat(3))
        if (before) constrainChange(canvas, left, top, before, o.selection)
        mask = { ...m, left, top, right, bottom, canvas }
      } else if (op === 'removeMask') mask = undefined
      else if (!mask.canvas) mask = { ...mask, defaultColor: 255 - (mask.defaultColor || 0), channelPresent: true }
      else {
        const canvas = copySurface(mask.canvas)
        if (!invertMaskData(mask.canvas, canvas)) filterPixels(canvas, 'invert')
        mask = { ...mask, canvas, defaultColor: 255 - (mask.defaultColor || 0) }
      }
    }
    if (d.depth > 8 && op === 'maskStroke') retainNativeSamples(userMask(l), mask, true)
    setUserMask(d, l, mask, mark)
  } else if (op === 'pixelFilter') {
    pixelOnly(l)
    if (o.selection) rect(o.selection)
    Object.assign(l, filterPixelsInLayer(d, l, o))
    mark(l, 'pixels')
  } else if (op === 'filter') {
    pixelOnly(l)
    check(l.canvas, '图层没有像素')
    const original = { ...l }
    l.canvas = copySurface(l.canvas)
    filterPixels(l.canvas, o.filter, o.value)
    constrainChange(l.canvas, l.left, l.top, original, o.selection, true)
    mark(l, 'pixels')
  } else if (['retouch', 'stroke', 'fill', 'clear'].includes(op)) {
    const preserveAlpha = alphaLocked(l)
    if (preserveAlpha)
      check(
        l.type === 'pixel' && !l.protected?.composite && op !== 'clear' && !o.erase,
        '透明像素或图像像素已锁定',
      )
    else pixelOnly(l)
    const frame = paintFrame(d, l)
    const { left, top, width: w, height: h } = frame
    if (o.paintPixels) {
      const canvas = o.paintPixels(frame, preserveAlpha)
      Object.assign(l, { canvas, left, top, prePaint: null, sampleMap: null, resampled: true })
      mark(l, 'pixels')
      return l.id
    }
    const canvas = surface(w, h),
      ctx = canvas.getContext('2d')
    ctx.translate(-left, -top)
    if (l.canvas) ctx.drawImage(l.canvas, l.left, l.top)
    ctx.beginPath()
    ctx.rect(...(o.selection ? rect(o.selection) : [0, 0, d.width, d.height]))
    ctx.clip()
    if (preserveAlpha) ctx.globalCompositeOperation = 'source-atop'
    const advanced = !!o.paintArea || op === 'retouch' || (op === 'stroke' && hasBrush(o))
    if (o.paintArea) o.paintArea(ctx, left, top, preserveAlpha)
    else if (op === 'retouch') retouchStroke(d, l, o).paint(ctx, left, top)
    else if (advanced) inkStroke(d, o, preserveAlpha).paint(ctx, left, top)
    else if (op === 'stroke') stroke(ctx, o.points, o.size, o.color || '#000000', o.erase)
    if (op === 'clear') ctx.clearRect(0, 0, d.width, d.height)
    if (!advanced) constrainChange(canvas, left, top, l, o.selection)
    if (op === 'clear' && d.depth > 8) clearAlpha(l, canvas, left, top, d, o.selection)
    Object.assign(l, { canvas, left, top })
    mark(l, 'pixels')
  } else if (op === 'resizeLayer') {
    pixelOnly(l)
    check(!l.protected?.position, '该图层的位置或变换已保护')
    check(
      !l.mask && !l.realMask && !l.vectorMask,
      '缩放带蒙版的图层会改变蒙版对齐，请先移除蒙版或在副本中操作',
    )
    const [left, top, w, h] = rect(o)
    const canvas = surface(w, h),
      ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    if (l.canvas) ctx.drawImage(l.canvas, 0, 0, w, h)
    Object.assign(l, { canvas, left, top, prePaint: null, resampled: true })
    mark(l, 'pixels')
  } else throw new Error('未知操作 ' + op)
  return l.id
}
// Rebuild only absent type channels on request. Preserve TySh and Txt2,
// including the original coordinates, fonts, runs and private fields.
// Stage the whole change before touching any layer or history entry.
function restoreTextPreviews(d) {
  const pending = []
  let remaining = 40_000_000
  for (const layer of restorableText(d)) {
    assertText(d, layer)
    const { canvas, left, top, right, bottom } = textPixels({}, layer.text, { layer, doc: d, maxPixels: remaining })
    remaining -= canvas.width * canvas.height
    pending.push({ layer, cache: { canvas, left, top, right, bottom } })
  }
  check(pending.length, '没有可重绘的缺失文字。请检查图层锁定和文字保护状态。')
  for (const { layer, cache } of pending) {
    Object.assign(layer, cache)
    mark(layer, 'pixels', 'textPosition')
  }
}

// Move only recovered, clipped text and only at explicit request. Use
// the normal affine operation so linked masks, text matrices, undo and
// layer comps stay in sync. Never move another linked layer with it.
function fitTextPreviews(d) {
  const ids = restorableText(d).map(l => l.id)
  const next = snapshot(d)
  restoreTextPreviews(next)
  for (const id of ids) {
    const before = locate(next, id).l
    const matrix = fitMissingType(next, before)
    if (!matrix) continue
    applyOperation(next, { op: 'transform', id, linked: false, matrix })
    const layer = locate(next, id).l
    // Preserve the exact affine values instead of a numerical round-trip
    // through a four-corner transform.
    layer.text = { ...layer.text, transform: composeMatrix(matrix, before.text.transform) }
    if (matrix[0] < 1) {
      // Re-render the live glyphs instead of resampling their old pixels.
      const limit = Math.min(40_000_000, (before.canvas.width + 8) * (before.canvas.height + 8))
      const { canvas, left, top, right, bottom } = textPixels({}, layer.text, { doc: next, maxPixels: limit })
      Object.assign(layer, { canvas, left, top, right, bottom })
      mark(layer, 'pixels', 'textPosition')
    }
    check(!fitMissingType(next, layer), '文字仍超出画布，请按原位置重绘后调整字号或画布大小。')
  }
  Object.assign(d, next)
}

export function applyOperation(d, op, session) {
  if (op.unit && ['select', 'shape'].includes(op.op)) {
    check(['rectangle', 'ellipse'].includes(op.kind), '此单位只适用于矩形和椭圆')
    op = { ...op }
    for (const [i, key] of ['x', 'y', 'width', 'height'].entries())
      if (op[key] != null) op[key] = pixelDistance(d, op[key], i % 2, op.unit)
  }
  if (op.op === 'rebuildComposite') {
    const issue = rebuildIssue(d)
    check(!issue, issue)
    check(op.restoreText == null || typeof op.restoreText === 'boolean' || op.restoreText === 'fit',
      '文字补绘选项无效')
    if (op.restoreText === 'fit') fitTextPreviews(d)
    else if (op.restoreText) restoreTextPreviews(d)
    // The embedded canvas and all other source records remain immutable.
    // Force the writer to replace the merged planes even after metadata-only edits.
    d.recompose = d.rebuiltComposite = d.dirty = d.layersChanged = true
    return
  }
  if (op.op === 'checkpoint') return checkpoint(d, op, session, snapshot)
  if (op.op === 'targetLayer') {
    const l = targetLayer(d, op, { locate, flatten })
    if (op.reveal && l.hidden) applyOperation(d, { op: 'set', id: l.id, visible: true }, session)
    return l.id
  }
  if (op.op === 'pixelFilter' && op.liveWhenSmart && locate(d, op.id).l.type === 'smart')
    op = { ...op, op: 'smartFilter' }
  if (op.op === 'transform') {
    check(!op.offsetUnit || op.offset, '偏移单位需要相对位移')
    check(!op.quad || (!op.scalePercent && !op.offset), '四角变换不能同时指定比例或相对位移')
    if (op.offset) {
      check(!op.matrix, '矩阵变换不能同时指定相对位移')
      const [x, y] = op.offset.map((q, i) => pixelDistance(d, q, i, op.offsetUnit))
      op = { ...op, matrix: [1, 0, 0, 1, x, y] }
    }
  }
  if (['copy', 'cut', 'paste'].includes(op.op)) return transferCommand(d, op, session, applyOperation)
  if (op.gradientPreset != null) op = gradientPreset(op)
  if (op.brushPreset != null) op = presetStroke(op)
  if (op.op === 'select') {
    editSelection(d, op, op.id != null ? locate(d, op.id).l : null)
    return
  }
  if (op.op === 'selectionToPath') {
    op = {
      op: 'path',
      action: op.name ? 'save' : 'work',
      name: op.name,
      paths: pathsFromSelection(d.selection, op.tolerance),
    }
  } else if (op.op === 'saveSelection') {
    check(d.selection, '请先建立选区')
    op = { op: 'channel', action: 'add', name: op.name, selection: d.selection, value: 255 }
  }
  if (op.op === 'pattern' && op.action === 'smooth') {
    check(d.compatibility.editable && !d.fixedChannels, '此文档不能编辑图案图层')
    const next = snapshot(d)
    const change = smoothPattern(next, op, locate(next, op.id).l)
    applyOperation(next, change, session)
    Object.assign(d, next)
    return op.id
  }
  if (
    d.selection &&
    op.selection === undefined &&
    [
      'stroke',
      'retouch',
      'repair',
      ...areaOps,
      'clear',
      'gradientLayer',
      'pattern',
      'patternLayer',
      'pixelFilter',
      'filter',
      'maskStroke',
      'filterMask',
      'smartFilter',
      'component',
      'channel',
    ].includes(op.op)
  )
    op = { ...op, selection: d.selection }
  check(d.compatibility.editable, '该文件受保护，仅可查看或原样另存。可复制合成图到新文档后继续编辑。')
  if (op.op === 'stackMode') {
    const next = snapshot(d)
    const id = stackMode(next, op, mark, session)
    syncLayerSlices(d, next)
    Object.assign(d, next)
    return id
  }
  if (op.op === 'autoAlign' || op.op === 'autoBlend') {
    const next = snapshot(d)
    const id = (op.op === 'autoAlign' ? alignDocument : autoBlend)(
      next,
      op,
      { locate, applyOperation, mark, snapshot },
      session,
    )
    syncLayerSlices(d, next)
    Object.assign(d, next)
    return id
  }
  if (op.op === 'scaleMarker') {
    const next = snapshot(d)
    const id = scaleMarker(next, op, { applyOperation, locate })
    Object.assign(d, next)
    return id
  }
  if (['note', 'count', 'sampler', 'measurement'].includes(op.op)) return editAnalysis(d, op)
  if (op.op === 'metadata') return editMetadata(d, op)
  if (op.op === 'variable' || op.op === 'dataSet') {
    const next = snapshot(d)
    variableCommand(next, op, { locate, flatten, mark, applyOperation }, session)
    if (op.action === 'apply') syncLayerSlices(d, next)
    Object.assign(d, next)
    return
  }
  if (op.op === 'colorProfile' || op.op === 'convertMode' || op.op === 'colorTable') {
    const change =
      op.op === 'colorTable' ? tableChange : op.op === 'convertMode' ? convertMode : profileChange
    const next = change(d, op, { snapshot, flatten, mark, openDocument, saveDocument, createDocument })
    for (const key of Object.keys(d)) if (!Object.hasOwn(next, key)) delete d[key]
    Object.assign(d, next)
    return op.flatten ? d.layers.at(-1).id : undefined
  }
  if (op.op === 'contentScale' && op.resizeCanvas)
    return resizeWithScale(d, op, { locate, snapshot, applyOperation })
  // Resolve aliases before areaCommand captures its source in a callback.
  if (op.patternId === '@last' || op.strokePatternId === '@last') {
    const last = d.activePattern ?? d.patterns?.at(-1)?.id
    check(last, '请先定义或导入图案')
    op = { ...op }
    if (op.patternId === '@last') op.patternId = last
    if (op.strokePatternId === '@last') op.strokePatternId = last
  }
  if (areaOps.includes(op.op)) op = areaCommand(d, locate(d, op.id).l, op)
  if (op.op === 'clear' && nativePaint(d)) {
    const clear = { op: 'fill', blendMode: 'clear', selection: op.selection }
    op = { ...op, paintPixels: areaCommand(d, locate(d, op.id).l, clear).paintPixels }
  }
  if (op.op === 'stroke' && nativePaint(d)) {
    const l = locate(d, op.id).l, stroke = op
    op = { ...op, paintPixels: (frame, locked) => strokePixels(d, l, stroke, frame, locked, session?.strokeFrames) }
  }
  if (op.op === 'slice') {
    check(!d.sliceWarning, '无法安全改写旧切片')
    const next = snapshot(d)
    editSlices(next, op, locate)
    if (op.action === 'fromLayer' && next.original) {
      const layer = locate(next, op.id).l
      if (!layer.nativeId) {
        if (layer.source != null) mark(layer, 'identity')
        next.layersChanged = true
      }
    }
    Object.assign(d, next)
    return
  }
  if (geometryOperations.includes(op.op) || op.op === 'guide') {
    const next = snapshot(d)
    let result
    if (op.op === 'guide') editBoardGuides(next, op, mark)
    else {
      check(!d.fixedChannels || op.op !== 'transform', '该模式只能整体调整图像尺寸，不能单独变换图层')
      result = editGeometry(next, op, { locate, mark, make })
      if (op.op === 'transform') next.layersChanged = true
    }
    noteBoards(d, next, op, { locate, mark, make })
    syncLayerSlices(d, next)
    noteCompEdits(d, next, op, mark)
    noteFrameEdits(d, next, op, mark)
    noteTimelineEdits(d, next, op, mark)
    next.dirty = true
    if (op.op === 'transform') noteCompositeEdit(d, next, op)
    Object.assign(d, next)
    return result
  }
  if (d.fixedChannels)
    check(
      [
        'channel',
        'retouch',
        'repair',
        'stroke',
        'fill',
        'clear',
        'gradient',
        'pixelFilter',
        'filter',
      ].includes(op.op),
      '此颜色模式只能改像素，请先复制为 RGB 文档再使用图层',
    )
  const next = snapshot(d)
  const id = command(next, op)
  if (op.label && ['layer', 'emptyGroup', 'group', 'layerViaSelection'].includes(op.op))
    layerOptions(next, { op: 'layerOptions', id, label: op.label }, { locate, mark })
  if (d.fixedChannels && op.op !== 'channel')
    next.layers[0].canvas = quantizeFixed(next, next.layers[0].canvas)
  if (
    op.id &&
    (op.op !== 'repair' || id === op.id || op.output === 'duplicate') &&
    [
      'fill',
      'repair',
      'retouch',
      'stroke',
      'clear',
      'gradient',
      'pixelFilter',
      'filter',
      'maskStroke',
      'invertMask',
    ].includes(op.op)
  ) {
    const prev = locate(d, op.id).l,
      after = locate(next, op.op === 'repair' ? id : op.id).l
    if (op.op === 'maskStroke' || op.op === 'invertMask') {
      if (d.depth > 8) retainNativeSamples(userMask(prev), userMask(after), true)
    } else if (!op.paintPixels) {
      // The native writer already copied all untouched samples. Comparing
      // display colors there could undo changes to out-of-gamut inks.
      if (
        (prev.source != null || prev.cloneSource != null) &&
        !prev.resampled &&
        !prev.prePaint &&
        prev.canvas
      )
        after.prePaint = { canvas: prev.canvas, left: prev.left, top: prev.top }
      retainNativeSamples(prev, after)
      carryEdits(d, prev, after)
    }
  }
  if (op.op !== 'channel' && op.op !== 'path' && op.op !== 'pattern') {
    next.layersChanged = true
    if (next.mode === 'Multichannel') {
      next.plates = [...next.plates]
      next.plates[0] = { ...next.plates[0], samples: samplesFromGray(next, next.layers[0].canvas) }
      next.platesDirty = true
    }
  }
  noteBoards(d, next, op, { locate, mark, make })
  syncLayerSlices(d, next)
  noteCompEdits(d, next, op, mark)
  noteFrameEdits(d, next, op, mark)
  noteTimelineEdits(d, next, op, mark)
  next.dirty = true
  noteCompositeEdit(d, next, op)
  Object.assign(d, next)
  return id
}
