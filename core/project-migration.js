// Migrate only the caller's explicit selection. Each input is opened from
// a pinned source or an immutable File. Linked paths inside it are not I/O.
import { openDocument, saveDocument, applyOperation, renderDocument, flatten, locate } from './document.js'
import { verifySaved } from './audit.js'
import { photoshopRisks, riskSummary } from './adjustment-risk.js'
import { protectedCopy, protectedReport } from './protected-copy.js'
import { checkWorkingProfile } from './color-profile.js'
import { assetById } from './linked-data.js'
import { embedPlacement, embedSource } from './packed-project.js'
import { linkTargets, matchProjectLinks, linkOperations } from './link-package.js'
import { compareCanvases } from './difference.js'
import { previewState, rebuildIssue, restorableText, missingTextPixels, textPlacement } from './preview-source.js'
import { deformationMesh } from './deformation.js'
import { sourceComp } from './layer-comps.js'
import { typeChanges, readFontPreset } from './type-search.js'
import { characterUsage } from './font-coverage.js'
import { usedFonts } from './migration.js'
import { readHeader, requiresWindow } from './psd-header.js'
import { photoshopPath } from './project-path.js'
import { scanPSD } from './preserve.js'
import { thumbnailBytes, thumbnailPixels, readThumbnail, thumbIds } from './thumbnail.js'
import { resources, replaceResources } from './resources.js'
import { fileSource, readRange, cancelled } from './large-source.js'
import { largeIndex, largeInfo } from './large-index.js'
import { previewCopy } from './large-output.js'
import { privatePages } from './pdf-import.js'
import { attachedSource } from './pdf-write.js'
import { readTiffIndex } from './tiff-ifd.js'
import { migrationZip, pathAllocator, plainSourcePath } from './migration-zip.js'
import { check } from './surface.js'

const limit = 512 * 1048576
const identical = (a, b) => a.length === b.length && a.every((n, i) => n === b[i])
const normal = (s) => s.normalize('NFC').toLowerCase()
const descriptions = {
  missing: '未找到同名原件',
  size: '文件大小与原记录不同',
  locked: '源图层或素材已锁定',
  ambiguous: '同名素材无法唯一匹配',
  unknown: '原件大小未知',
  dimensions: '原件像素尺寸不一致',
  unsupported: '无法安全嵌入此格式',
  different: '内容与当前图层缓存不符，保留原链接',
  budget: '原件超出可编辑副本大小',
}
function thumbnail(d, bytes) {
  const s = scanPSD(bytes)
  const ids = resources(bytes, s)
    .filter((r) => r.standard && thumbIds.includes(r.id))
    .map((r) => r.id)
  check(new Set(ids).size === ids.length, '存在重复的缩略图记录')
  const canvas = renderDocument(d)
  const image = thumbnailPixels(d, canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height))
  const edits = new Map((ids.length ? ids : [1036]).map((id) => [id, thumbnailBytes(image, id)]))
  const updated = replaceResources(bytes, s, edits)
  const result = scanPSD(updated)
  check(
    identical(bytes.subarray(s.layerMask), updated.subarray(result.layerMask)),
    '缩略图更新改变了图层或合成数据',
  )
  const list = resources(updated, result)
  for (const id of edits.keys()) {
    const t = readThumbnail(list.find((r) => r.standard && r.id === id)?.payload, id)
    check(t.width === image.width && t.height === image.height, '缩略图回读尺寸有差异')
  }
  return { data: updated, thumbnail: ids.length ? 'refreshed' : 'added' }
}

// A same-size replacement is not necessarily the same revision. For an
// unfiltered, pixel-aligned 1:1 placement, compare the original RGB cache
// before rebinding. A transformed or filtered preview is not a checksum.
function checkPlacementCache(layers, canvas) {
  let compared = 0
  for (const l of layers) {
    const p = l.placedLayer,
      { width: w, height: h } = canvas
    if (
      !l.canvas ||
      l.canvas.width !== w ||
      l.canvas.height !== h ||
      p.filter?.list?.length ||
      p.stackMode ||
      sourceComp(p) > 0
    )
      continue
    const { left: x, top: y } = l
    const bounds = [x, y, x + w, y, x + w, y + h, x, y + h]
    const quad = p.nonAffineTransform || p.transform
    if (quad?.length !== 8 || !bounds.every((v, i) => Math.abs(quad[i] - v) < 1e-5)) continue
    try {
      if (deformationMesh(p)) continue
    } catch {
      continue
    }
    const diff = compareCanvases(l.canvas, canvas)
    if (diff.changed || diff.alphaMax > 2) return 'different'
    compared++
  }
  return compared ? 'matched' : 'unverified'
}

async function embed(doc, assets, record, options) {
  const targets = linkTargets(doc)
  record.linked = targets.length
  record.embedded = 0
  if (!targets.length) return
  if (!assets?.length) {
    record.warnings.push('保留原文档的外部链接，需另带原件')
    return
  }
  const matches = matchProjectLinks(doc, targets, assets)
  let budget = limit - (doc.original?.length || 0)
  record.links = []
  for (const [i, target] of targets.entries()) {
    cancelled(options.signal)
    const row = matches[i]
    const ref = locate(doc, target.id).l.placedLayer
    const source = assetById(doc, ref.id)
    const detail = { name: target.name, layer: target.id, instances: target.ids.length }
    record.links.push(detail)
    const issue = (reason) => {
      detail.status = reason
      record.warnings.push('链接 ' + target.name + ' · ' + descriptions[reason])
    }
    if (row.index < 0) {
      issue(row.reason)
      continue
    }
    if (!source?.linkedFile || !target.size) {
      issue('unknown')
      continue
    }
    if (target.size > budget) {
      issue('budget')
      continue
    }
    const file = assets[row.index]
    let step
    try {
      const plan = await linkOperations(doc, [{ id: target.id, file }], 'embed', options.decode, {
        signal: options.signal,
      })
      step = plan.steps[0]
    } catch (e) {
      if (e.name === 'AbortError') throw e
      issue('unsupported')
      continue
    }
    if (normal(step.filename) !== normal(target.name)) {
      issue('unsupported')
      continue
    }
    const layers = target.ids.map((id) => locate(doc, id).l)
    if (
      !layers.every(
        (l) => l.placedLayer.width === step.canvas.width && l.placedLayer.height === step.canvas.height,
      )
    ) {
      issue('dimensions')
      continue
    }
    check(
      normal(file.name) === normal(target.name) && step.data.length === target.size,
      '链接文件在读取时发生了变化',
    )
    detail.cache = checkPlacementCache(layers, step.canvas)
    if (detail.cache === 'different') {
      issue('different')
      continue
    }
    if (detail.cache === 'unverified')
      record.warnings.push('链接 ' + target.name + ' · 变换或滤镜影响外观，请核对嵌入的原件')
    embedSource(doc, source, step.data)
    for (const l of layers) embedPlacement(l)
    budget -= step.data.length
    detail.status = 'embedded'
    detail.byFolder = !!row.byFolder
    record.embedded++
    doc.dirty = doc.layersChanged = true
  }
}

async function remap(doc, preset, record, settings) {
  record.fonts = usedFonts(doc)
  record.typeLayers = 0
  if (!preset) return
  const matches = typeChanges(flatten(doc.layers), preset)
  const available = matches.filter((m) => !m.blocked)
  if (available.length < matches.length)
    record.warnings.push('跳过 ' + (matches.length - available.length) + ' 个锁定或受保护的文字层')
  if (!available.length) return
  const skip = new Set()
  if (settings.checkFonts) {
    // Repainting a mixed run may require faces other than the replacement.
    // Check the final grapheme ranges before applying any change.
    const usage = characterUsage(available.map((m) => ({ id: m.layer.id, text: m.source })))
    const found = await settings.checkFonts(usage)
    cancelled(settings.signal)
    record.fontChecks = []
    for (const [name, layers] of usage) {
      const info = found.get(name) || { status: 'unchecked' }
      const missing = info.missing || 0
      const unavailable = info.status === 'missing'
      const blocked = unavailable ? [...layers.keys()] : [...(info.byLayer?.keys() || [])]
      record.fontChecks.push({
        name,
        match: info.status,
        checked: info.checked || 0,
        missing,
        skipped: blocked,
      })
      for (const id of blocked) skip.add(id)
      if (blocked.length)
        record.warnings.push(
          name +
            (unavailable ? ' 未安装' : ' 缺少 ' + missing + ' 个字符') +
            '，保留 ' +
            blocked.length +
            ' 个文字层',
        )
      else if (info.status === 'unchecked' || info.unbound)
        record.warnings.push('无法确认 ' + name + ' 的本机预览，请核对换行与字体')
    }
  }
  const selected = available.filter((m) => !skip.has(m.layer.id))
  if (!selected.length) return
  const ids = selected.map((m) => m.layer.id)
  applyOperation(doc, { ...preset, ids })
  record.typeLayers = ids.length
  record.ranges = selected.reduce((n, m) => n + m.count, 0)
  record.afterFonts = usedFonts(doc)
}

// Keep the incoming diagnosis even if a font replacement later marks
// the document for recomposition. Only explicit copy requests rebuild.
function planPreview(d, record, settings) {
  const state = previewState(d)
  if (state) record.previewIssue = state
  const choice = settings.rebuildPreviews
  if (!choice) {
    if (state) record.warnings.push('原稿预览可能不完整，建议核对图层后重建。')
    return
  }
  const blocked = rebuildIssue(d)
  if (blocked) {
    if (choice === 'all') record.warnings.push('未重建预览。' + blocked)
    return
  }
  const absent = flatten(d.layers).filter(missingTextPixels).length
  if (choice === 'flagged' && !state && !(absent && settings.restoreText)) return
  if (absent && !settings.restoreText) {
    record.warnings.push('文字图层缺少画面，未重建预览。可开启「补绘缺失文字」后再试。')
    return
  }
  if (absent > restorableText(d).length) {
    record.warnings.push('有缺失画面的文字受保护，未重建此页预览。')
    return
  }
  return { original: state === 'missing' ? undefined : d.composite, state: state || 'requested' }
}

function verifyPreview(d, reopened, plan, record) {
  check(reopened.composite && !reopened.compositeIncomplete && reopened.versionInfo?.hasRealMergedData !== false,
    '副本未能写入完整预览')
  const result = renderDocument(d)
  const readback = compareCanvases(result, reopened.composite)
  const change = plan.original && compareCanvases(plan.original, result)
  record.previewRepair = { state: plan.state, restoredText: plan.restoredText, ...(change && { change }), readback }
  if (plan.restoredText) {
    const { moved, clipped, outside } = plan.placement
    const layers = flatten(d.layers)
    if (layers.some(l => l.text?.implicitSize)) record.warnings.push('缺省字号按 12 磅和文档分辨率排版。')
    if (layers.some(l => l.text?.implicitFont)) record.warnings.push('原稿有文字未指定字体，重排时可能更换字形。')
    record.previewRepair.placement = plan.placement
    record.warnings.push('已补绘 ' + plan.restoredText + ' 个文字层。' +
      (moved ? moved + ' 个文字层已适配画布。' : '保留原位置。') +
      (outside ? outside + ' 个文字层完全在画布外，可选择「移入画布」。'
        : clipped ? clipped + ' 个文字层仍有字超出画布，可选择「移入画布」。' : '请核对字体和基线。'))
  }
  if (change?.affected)
    record.warnings.push('副本预览有 ' + change.affected + ' 个像素变化超过 2 级，请核对画面。')
  if (readback.affected)
    record.warnings.push('重开后的预览与重绘结果最大相差 ' + readback.max + ' 级。')
}

async function migratePage(d, record, settings) {
  const { assets, preset, previews, signal } = settings
  const preview = planPreview(d, record, settings)
  if (d.workingProfile) record.workingProfile = d.workingProfile.name
  const risks = photoshopRisks(d)
  if (risks.length) {
    record.photoshop = risks
    if (!settings.protectAdjustments) record.warnings.push(riskSummary(risks))
  }
  Object.assign(record, {
    width: d.width,
    height: d.height,
    depth: d.depth,
    mode: d.mode,
    format: d.psb ? 'PSB' : 'PSD',
    layers: flatten(d.layers).length,
  })
  if (!d.compatibility.editable) {
    check(!settings.protectAdjustments || !d.missingLayers, '未能完整读取图层，无法安全保护调整层和渐变')
    record.warnings.push('只读文稿，未执行字体和外链修改')
    record.linked = linkTargets(d).length
    record.embedded = record.typeLayers = 0
  } else {
    await embed(d, assets, record, settings)
    await remap(d, preset, record, settings)
    if (preview) {
      cancelled(signal)
      const text = settings.restoreText ? restorableText(d) : []
      preview.restoredText = text.length
      if (text.length && settings.checkFonts) {
        const fonts = await settings.checkFonts(characterUsage(text))
        cancelled(signal)
        for (const [name, match] of fonts) {
          if (match.status === 'missing' || match.missing)
            record.warnings.push(name + (match.missing ? ' 缺少部分字符' : ' 未安装') +
              '，补绘使用替代字形。原字体名保留。')
          else if (match.status === 'unchecked' || match.unbound)
            record.warnings.push('请核对补绘文字的本机字体 ' + name)
        }
      }
      applyOperation(d, { op: 'rebuildComposite', restoreText: text.length ? settings.restoreText : false })
      if (text.length) preview.placement = textPlacement(text, d)
    }
  }
  cancelled(signal)
  const repairPaths = !!(d.pathOriginGaps || d.lineOriginGaps || d.polygonOriginGaps) && d.compatibility.editable
  const repairFilters = !!d.filterRepairs && d.compatibility.editable
  let bytes = saveDocument(d, { repairPaths, repairFilters })
  let reopened = verifySaved(d, bytes)
  if (preview) verifyPreview(d, reopened, preview, record)
  if (repairPaths && d.lineOriginGaps) {
    check(!reopened.lineOriginGaps, '未能补齐直线形状的范围或箭头开关')
    record.warnings.push('已补齐 ' + d.lineOriginGaps + ' 处直线形状的范围或箭头开关')
  }
  if (repairPaths && d.polygonOriginGaps) {
    check(!reopened.polygonOriginGaps, '未能补齐多边形或星形的外框和像素比例')
    record.warnings.push('已补齐 ' + d.polygonOriginGaps + ' 处多边形或星形的外框和像素比例')
  }
  if (repairPaths && d.pathOriginGaps) {
    check(!reopened.pathOriginGaps, '未能修复路径形状记录')
    record.warnings.push('修复了旧版空路径形状记录，已保留工作路径与轮廓')
  }
  if (repairFilters) {
    check(!reopened.filterRepairs, '未能修复智能滤镜的输入缓存')
    record.warnings.push('已修复智能滤镜输入缓存' + (d.filterRepairs.recompose ? '及无效的 HDR 合成图' : ''))
  }
  if (!preview && !record.typeLayers && d.original && !d.tiff && !d.pdf && !d.filterRepairs?.recompose) {
    const old = scanPSD(d.original),
      fresh = scanPSD(bytes)
    check(
      identical(d.original.subarray(old.composite), bytes.subarray(fresh.composite)),
      '仅迁移链接时合成图出现变化',
    )
  }
  check(linkTargets(reopened).length === record.linked - record.embedded, '外链数量与预期不符')
  // Finish the ordinary migration first. Links or text can move into the
  // protected object. Package the repaired, reopened layers and validate
  // the final copy separately, including refreshed thumbnails.
  let delivery, migrated
  let reference = d
  if (settings.protectAdjustments && risks.length) {
    cancelled(signal)
    migrated = reopened
    delivery = protectedCopy(migrated)
    reference = delivery.doc
    bytes = saveDocument(reference)
    check(bytes.length <= limit, '分层兼容副本超过 512 MiB，请单独处理')
    reopened = verifySaved(reference, bytes)
  }
  if (previews) {
    cancelled(signal)
    const output = thumbnail(reopened, bytes)
    bytes = output.data
    record.thumbnail = output.thumbnail
    reopened = verifySaved(reference, bytes)
  }
  check(bytes.length <= limit, '副本超过 512 MiB，请分别迁移原稿与素材')
  check(reopened.psb === d.psb, '迁移后的文档版本发生变化')
  if (delivery) {
    cancelled(signal)
    check(!photoshopRisks(reopened).length, '兼容副本还含有未保护的图层')
    const { photoshop, ...protection } = protectedReport(migrated, reopened, delivery.report)
    check(
      photoshop.length === risks.length &&
        photoshop.every(
          (item, i) => item.id === risks[i].id && item.kind === risks[i].kind && item.code === risks[i].code,
        ),
      '保护的图层与预检清单不符',
    )
    record.protection = protection
    const { changed, max, alphaMax } = protection.display
    if (changed || alphaMax)
      record.warnings.push('兼容副本与迁移稿的屏幕预览有差异，最大色阶差 ' + max + '，透明度差 ' + alphaMax)
  }
  record.check = 'reopened'
  record.unchanged = !d.tiff && !d.pdf && !record.attachment &&
    (bytes === d.original || (!!preview && !!d.original && identical(bytes, d.original)))
  return { psb: d.psb, size: bytes.length, produce: (push) => push(bytes) }
}

async function largeCopy(
  source,
  record,
  { previews, signal, preset, assets, protectAdjustments, workingProfile, rebuildPreviews },
) {
  const index = await largeIndex(source, signal)
  const { format, width, height, mode, depth, layerCount, ambiguous, composite } = largeInfo(index, 0, 0)
  Object.assign(record, {
    format,
    width,
    height,
    mode,
    depth,
    layers: layerCount,
    check: 'indexed',
    unchanged: true,
  })
  record.warnings.push(
    '大文档仅按分区检查结构，未整图重开' + (preset || assets?.length ? '，未替换字体和外链' : ''),
  )
  if (rebuildPreviews) record.warnings.push('分区读取的文稿保留原预览。')
  check(!protectAdjustments, '分区检查无法确认全部调整层和渐变，已跳过此大文档，请单独处理')
  if (workingProfile && mode === 'CMYK') record.warnings.push('分区检查未使用临时 CMYK 工作空间')
  let output = source
  if (previews) {
    if (ambiguous || !composite) record.warnings.push('未找到可安全使用的合成图，保留原稿')
    else
      try {
        const result = await previewCopy(index, signal)
        output = result.output
        record.unchanged = false
        record.thumbnail = result.thumbnail
      } catch (e) {
        cancelled(signal)
        record.warnings.push('缩略图未更新，原样复制 · ' + e.message)
      }
  }
  return {
    psb: index.psb,
    size: output.size,
    produce: async (push) => {
      for (let off = 0; off < output.size; off += 4194304) {
        cancelled(signal)
        const data = await readRange(output, off, Math.min(4194304, output.size - off), signal)
        await push(data)
      }
    },
  }
}
async function readFull(source, signal) {
  check(source.size > 0 && source.size <= limit, '文档超过 512 MiB 或为空')
  if (source.size <= 128 * 1048576) return readRange(source, 0, source.size, signal)
  const bytes = new Uint8Array(source.size)
  for (let i = 0; i < bytes.length; i += 16777216)
    bytes.set(await readRange(source, i, Math.min(16777216, bytes.length - i), signal), i)
  return bytes
}
const withSource = (file, task) => (file.withSource ? file.withSource(task) : task(fileSource(file)))
const text = new TextEncoder()
export async function migrateProjects(files, settings = {}, hooks = {}) {
  check(files.length, '请先选择要迁移的文稿')
  if (settings.preset) readFontPreset(settings.preset)
  check(settings.previews == null || typeof settings.previews === 'boolean', '缩略图选项无效')
  check(settings.rebuildPreviews == null || ['flagged', 'all'].includes(settings.rebuildPreviews),
    '请选择仅重建异常预览或全部重建')
  check(settings.restoreText == null || typeof settings.restoreText === 'boolean' || settings.restoreText === 'fit',
    '文字补绘选项无效')
  check(!settings.restoreText || settings.rebuildPreviews, '请先选择重建预览的范围，再补绘缺失文字')
  check(
    settings.protectAdjustments == null || typeof settings.protectAdjustments === 'boolean',
    '图层保护选项无效',
  )
  const { workingProfile } = settings
  if (workingProfile) checkWorkingProfile({ mode: 'CMYK' }, workingProfile)
  const { signal, progress } = hooks
  const options = { ...settings, signal, decode: hooks.decode, checkFonts: hooks.checkFonts }
  const rows = [],
    nameFor = pathAllocator()
  let current,
    committing = false
  const zip = migrationZip(hooks.write || (() => {}), {
    signal,
    digest: hooks.digest,
    progress: (done, size) => current && progress?.({ ...current, done, size }),
  })
  function failure(record, error) {
    if (committing || error.name === 'AbortError') throw error
    record.status = 'failed'
    record.error =
      error.code && typeof error.code === 'string' ? error.code : String(error.message || error).slice(0, 512)
    rows.push(record)
    hooks.row?.(record)
  }
  for (const [i, file] of files.entries()) {
    cancelled(signal)
    const sourceName = plainSourcePath(file)
    const start = rows.length
    current = { source: sourceName, index: i, total: files.length }
    progress?.(current)
    await hooks.pause?.()
    try {
      await withSource(file, async (source) => {
        const native = photoshopPath(file.name)
        if (native) check(source.size >= 26, 'PSD 文件头过短')
        const header = native ? readHeader(await readRange(source, 0, 26, signal)) : null
        const large = native && requiresWindow(header, source.size)
        const bytes = large ? null : await readFull(source, signal)
        const pdf = !native && /\.pdf$/i.test(file.name) ? privatePages(bytes) : null
        if (pdf) check(pdf.file, pdf.error || '无法读取 PDF')
        const tiff = !native && !pdf ? readTiffIndex(bytes) : null
        const pages = native ? 1 : pdf ? pdf.file.pages : tiff.pages.length
        check(pages > 0, '未找到可迁移的页面')
        for (let page = 1; page <= pages; page++) {
          cancelled(signal)
          const record = { source: sourceName, warnings: [], ...(pages > 1 && { page, pages }) }
          let copy
          try {
            if (large) copy = await largeCopy(source, record, options)
            else {
              const info = pdf?.info(page)
              let document
              if (pdf && !info.layered && info.attachment) {
                record.attachment = true
                document = openDocument(attachedSource(pdf.file, page), { workingProfile })
              } else {
                if (pdf) check(info.layered, '此 PDF 页面没有分层数据，需在导入时选择栅格化设置')
                document = openDocument(bytes, { page, workingProfile })
              }
              if (tiff) {
                const tags = tiff.pages[page - 1].tags
                if (!document.tiff?.layered && tags.has(37724))
                  record.warnings.push('此页包含 Photoshop 数据，未识别到可编辑图层，需核对原稿')
                if (tags.has(330)) record.warnings.push('TIFF 含附属图像，副本只包含本页主图和图层')
              }
              copy = await migratePage(document, record, options)
            }
          } catch (e) {
            failure(record, e)
            continue
          }
          cancelled(signal)
          const output = nameFor(sourceName, copy.psb, pages > 1 ? page : 0)
          committing = true
          const sha256 = await zip.add(
            output,
            copy.size,
            copy.produce,
            record.unchanged ? file.lastModified : undefined,
          )
          Object.assign(record, {
            output,
            bytes: copy.size,
            sha256,
            status: record.warnings.length ? 'review' : 'ok',
          })
          rows.push(record)
          hooks.row?.(record)
          committing = false
          await hooks.pause?.()
        }
      })
    } catch (e) {
      // A failed last source check invalidates all of its already streamed entries.
      if (rows.slice(start).some((r) => r.output) || e.code === 'OUTSIDE_ROOT') throw e
      failure({ source: sourceName, warnings: [] }, e)
    }
  }
  cancelled(signal)
  current = undefined
  const count = (status) => rows.filter((row) => row.status === status).length
  const sum = (k) => rows.reduce((n, row) => n + (row.status === 'failed' ? 0 : row[k] || 0), 0)
  const summary = {
    inputs: files.length,
    copies: rows.length - count('failed'),
    review: count('review'),
    failed: count('failed'),
    embedded: sum('embedded'),
    typeLayers: sum('typeLayers'),
    thumbnails: rows.filter((r) => r.thumbnail && r.output).length,
  }
  const atRisk = rows.reduce((n, row) => n + (row.photoshop?.length || 0), 0)
  if (settings.rebuildPreviews) {
    const repairs = rows.filter((r) => r.output && r.previewRepair)
    summary.rebuiltPreviews = repairs.length
    summary.restoredText = repairs.reduce((n, row) => n + row.previewRepair.restoredText, 0)
  }
  if (atRisk || settings.protectAdjustments) {
    summary.atRisk = atRisk
    summary.protectedAdjustments = rows.reduce(
      (n, row) => n + (row.output && row.protection ? row.photoshop.length : 0),
      0,
    )
  }
  const report = { schema: 'PhotoSuper.migration/1', summary, files: rows }
  const json = text.encode(JSON.stringify(report, null, 2) + '\n')
  await zip.add('migration.json', json.length, (push) => push(json))
  const bytes = await zip.finish()
  return { summary, files: rows, bytes }
}
