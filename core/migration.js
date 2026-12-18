import { fontRanges } from './type-search.js'
import { missingTextPixels, previewState } from './preview-source.js'
import { typeOverset } from './type-layout.js'
import { fontFamily } from './text-style.js'
import { assetFormat } from './smart.js'
import { makeColorTransform } from './tone.js'
import { userMask } from './user-mask.js'
import { adjustmentRisk, compatibilityFor, gradientRisk } from './adjustment-risk.js'
import { patternTargets } from './pattern-resample.js'
import { legacySampling } from './pattern-origin.js'

const key = (s) => String(s).normalize('NFKC').toLowerCase().replace(/[\s._-]/g, '')
const basename = (s) => String(s ?? '').split(/[\\/:]/).at(-1).replace(/\0/g, '')
export function fontLookup(names, families = [], exact = new Map(), checked = false) {
  const installed = new Map(families.filter((f) => typeof f === 'string').map((f) => [key(f), f]))
  const found = new Map()
  for (const name of names) {
    const guess = fontFamily(name)
    const family = installed.get(key(name)) || installed.get(key(guess))
    found.set(name, {
      status: exact.has(name) ? 'exact' : family ? 'family' : checked ? 'missing' : 'unchecked',
      family: exact.get(name) || family || guess,
    })
  }
  return found
}
function fontsOf(layer) {
  if (!layer.text || !layer.text.text) return []
  try {
    return [...new Set(fontRanges(layer.text).map((r) => r.font).filter(Boolean))]
  } catch {
    return [layer.text.style?.font?.name].filter(Boolean)
  }
}
export function usedFonts(doc) {
  const names = new Set()
  function walk(list) {
    for (const l of list) {
      for (const name of fontsOf(l)) names.add(name)
      if (l.children) walk(l.children)
    }
  }
  walk(doc.layers)
  return [...names]
}
function sourceFormat(d) {
  return d.pdf ? 'PDF' : d.tiff ? 'TIFF' : d.eps?.format || (d.psb ? 'PSB' : 'PSD')
}
function canAdjust(d, layer) {
  try { return !!makeColorTransform(layer.adjustment, d) } catch { return false }
}
// Inspect only in-memory document records. No path or URL from an imported
// document is resolved. External assets remain unverified until relinked.
export function migrationReport(doc, matches = new Map()) {
  const layers = [], fonts = new Map(), assets = new Map()
  const source = new Map((doc.assets || []).map((asset) => [asset.id, asset]))
  const editable = !!doc.compatibility.editable
  const stats = {
    layers: 0, ready: 0, review: 0, protected: 0, linked: 0, embedded: 0, unavailable: 0,
    fonts: 0, missingFonts: 0, text: 0, masks: 0, groups: 0,
  }
  function walk(list, parents, ancestorLocked, ancestorVisible) {
    for (let i = list.length - 1; i >= 0; i--) {
      const l = list[i], p = l.placedLayer
      const locked = ancestorLocked || !!l.locked || !!l.protected?.all
      const visible = ancestorVisible && !l.hidden
      const notes = []
      const protect = (code, message) => notes.push({ code, message, level: 'protected' })
      const review = (code, message) => notes.push({ code, message, level: 'review' })
      if (!editable) protect('document', '文档只读，保留原稿')
      else if (locked) protect('lock', ancestorLocked ? '上级图层组已锁定' : '图层已锁定')
      if (l.textProtected) protect('legacyText', '排版记录受保护，暂不能直接改字')
      const names = fontsOf(l)
      if (l.type === 'text') {
        stats.text++
        if (l.text?.implicitSize) review('implicitSize', '未指定的字号按 12 磅排版')
        if (l.text?.implicitFont) review('implicitFont', '有文字未指定字体，重排时请确认本机字形')
        if (missingTextPixels(l)) review('missingTextPixels', '文字缺少像素。重建预览时可按原位置重绘未锁定的文字，请核对字体与基线。')
        if (typeOverset(l)) review('overset', '本机排版显示有文字溢出，请检查文字框尺寸与字号')
        if (l.text?.textPath?.data?.type === 2 || (l.text?.warp?.style && l.text.warp.style !== 'none'))
          review('typesetting', '检查路径或变形文字的字距与位置')
        if (doc.txtCache && !doc.textDocument && !l.textProtected)
          protect('typeEngine', '全局排版记录受保护')
      }
      for (const name of names) {
        const match = matches.get(name) || { family: fontFamily(name), status: 'unchecked' }
        if (!fonts.has(name)) fonts.set(name, { name, ...match, ids: [], editable: 0 })
        const row = fonts.get(name)
        row.ids.push(l.id)
        if (!notes.some((n) => n.level === 'protected')) row.editable++
        if (row.status === 'missing') review('missingFont', '本机未匹配到字体 ' + name)
        if (row.status === 'family') review('fontStyle', '已匹配字体家族，请检查字重和字形')
        if (row.status === 'unchecked') review('unknownFont', '尚未确认本机字体 ' + name)
        const missing = match.glyphsByLayer?.get(l.id)
        if (missing) review('missingGlyphs', name + ' 缺少 ' + missing + ' 个字符，请检查替代字形')
      }
      if (p) {
        const asset = source.get(p.id)
        const linked = !!p.external || !!asset?.linkedFile
        const embedded = !!asset?.data?.length
        const kind = linked ? 'linked' : embedded ? 'embedded' : 'unavailable'
        const ref = p.id || 'layer-' + l.id
        if (!assets.has(ref)) {
          const name = basename(asset?.name) || basename(l.name)
          const format = asset ? assetFormat(asset) : 'bin'
          assets.set(ref, { name, kind, format: /^[a-z\d]{1,10}$/i.test(format) ? format : 'bin',
            bytes: asset?.data?.length ?? asset?.linkedFile?.fileSize ?? null, ids: [] })
          stats[kind]++
        }
        assets.get(ref).ids.push(l.id)
        if (linked) review('link', '链接素材需随稿携带，在本机重新指定来源')
        else if (!embedded) protect('source', '缺少可编辑的嵌入原件，保留图层缓存')
        if (p.filter?.list?.some((f) => f.enabled !== false)) review('smartFilter', '检查智能滤镜效果和混合选项')
        if (p.warp?.style && p.warp.style !== 'none') review('warp', '检查智能对象变形')
      }
      if (l.type === 'adjustment' && !canAdjust(doc, l)) protect('adjustment', '保留原调整参数，无法完整预览')
      const risk = adjustmentRisk(doc, l) || gradientRisk(l)
      if (risk) protect(risk.code, risk.message)
      if (l.blendMode === 'dissolve') review('dissolve', '溶解颗粒的位置可能不同')
      if (l.effects && !l.effects.disabled) review('effects', '检查图层样式的轮廓、光照和纹理')
      if (l.vectorMask?.paths?.length || l.vectorStroke?.strokeEnabled) review('vector', '检查矢量边缘和描边')
      if (l.complexMask || l.realMask) review('mask', '检查复合蒙版、羽化和浓度')
      if (l.clipping) review('clip', '检查剪贴范围和底层透明度')
      if (l.vectorFill?.type === 'pattern' && !doc.patterns?.some((pt) => pt.id === l.vectorFill.id))
        protect('pattern', '缺少图案资源，请保留原稿')
      const sampling = legacySampling(doc, l)
      if (sampling) {
        const label = sampling.target === 'overlay' ? '图案叠加' : '图案填充'
        review('patternScale', label + '使用旧版取样预览，' + sampling.matched + ' / ' +
          sampling.samples + ' 个采样点与原稿吻合。交给新版 Photoshop 前可转换副本')
      } else if (patternTargets(l).some(({ paint }) => {
        const scale = Math.round((paint.scale ?? 1) * 100)
        return paint.angle == null && scale > 0 && scale < 100 && ![25, 50].includes(scale)
      })) review('patternScale', '缩小的图案可能使用旧版取样，可比较原稿后选择是否转换')
      if (l.complex && !notes.length) review('composite', '检查重绘结果与原稿的差异')
      if (l.children) stats.groups++
      if (userMask(l) || l.vectorMask) stats.masks++
      const level = notes.some((n) => n.level === 'protected') ? 'protected' : notes.length ? 'review' : 'ready'
      stats[level]++
      stats.layers++
      layers.push({ id: l.id, name: l.name, type: l.type, parents, visible, locked, fonts: names, level, notes,
        box: l.canvas ? { x: l.left ?? 0, y: l.top ?? 0, w: l.canvas.width, h: l.canvas.height } : null })
      if (l.children) walk(l.children, [...parents, l.id], locked, visible)
    }
  }
  walk(doc.layers, [], false, true)
  stats.fonts = fonts.size
  stats.missingFonts = [...fonts.values()].filter((f) => f.status === 'missing').length
  return {
    format: sourceFormat(doc), width: doc.width, height: doc.height, depth: doc.depth, mode: doc.mode,
    profile: doc.profile?.name || null, editable,
    merged: !!doc.composite && doc.versionInfo?.hasRealMergedData !== false && !doc.missingLayers,
    previewState: previewState(doc),
    originalBytes: !!doc.original && !doc.dirty && !doc.conversion && !doc.pdf && !doc.tiff && !doc.eps,
    handoff16: doc.depth === 16 && !doc.fixedChannels,
    warnings: [...compatibilityFor(doc).warnings], stats, layers, fonts: [...fonts.values()], assets: [...assets.values()],
  }
}
