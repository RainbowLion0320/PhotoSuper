import { adjustmentDifference } from './adjustment-audit.js'
import { styleDifference } from './style-audit.js'
import { equalBytes } from './info-iptc.js'
import { verifyVariables } from './variable-resource.js'
import { verifyAnalysis } from './analysis-record.js'
import { verifyMetadata } from './file-info.js'
import { sameProfile } from './color-profile.js'
import { describeSlices } from './slices.js'
import { describeBoard, describeBoards } from './artboards.js'
import { describeTimeline, describeClip } from './timeline.js'
import { applyOperation, openDocument, renderDocument, saveDocument, snapshot, surface } from './document.js'
import { layerLocks, advancedKeys } from './layer-options.js'
import { verifyPatterns } from './pattern-tool.js'
import { verifyAssets } from './linked-data.js'
import { verifyFilters } from './filter-resources.js'
import { smartDifference } from './smart-record.js'
import { pathDifference, vectorDifference } from './vector-audit.js'
import { shapeView } from './shape-redraw.js'
import { typeDifference } from './type-audit.js'
import { check } from './surface.js'
import { compareCanvases } from './difference.js'
import { restorableText, textPlacement } from './preview-source.js'

// Native time and angle values are rational or doubles. Key objects can
// be decoded in a different field order and include defaults.
function sameTimeline(a, b) {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-6
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const k of keys) if (!sameTimeline(a[k], b[k])) return false
  return true
}
const lineBreak = (s) => s?.replace(/\r\n?/g, '\n')
export function structureDifferences(before, after, limit = 100) {
  const issues = []
  let count = 0
  function test(ok, path, field) {
    if (!ok) {
      count++
      if (issues.length < limit) issues.push({ path, field })
    }
  }
  test(sameProfile(before.profile, after.profile) && !!before.untagged === !!after.untagged, '', 'ICC')
  if (before.lightChanged) {
    test((before.globalAngle ?? 120) === (after.globalAngle ?? 120), '', 'globalAngle')
    test((before.globalAltitude ?? 30) === (after.globalAltitude ?? 30), '', 'globalAltitude')
  }
  test(sameTimeline(describeSlices(before), describeSlices(after)), '', 'slices')
  test(sameTimeline(describeBoards(before), describeBoards(after)), '', 'artboards')
  test(sameTimeline(describeTimeline(before), describeTimeline(after)), '', 'timeline')
  const near = (x, y) => Math.abs(x - y) <= 1 / 255 + 0.000001
  function compare(a, b, path) {
    test(a.length === b.length, path, 'layerCount')
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const l = a[i],
        r = b[i],
        at = path + '/' + i
      test(sameTimeline(describeClip(l), describeClip(r)), at, 'clip')
      if (before.frameMode || l.fields.includes('frameData')) {
        const states = l.frameStates || {},
          saved = r.frameStates || {}
        test(Object.keys(states).length === Object.keys(saved).length, at, 'frameCount')
        for (const [id, state] of Object.entries(states)) {
          const v = saved[id],
            path = at + '/frame/' + id
          test(!!v, path, 'state')
          if (!v) continue
          test((state.enabled ?? true) === (v.enabled ?? true), path, 'visibility')
          for (const k of ['x', 'y'])
            test(near(state.offset?.[k] || 0, v.offset?.[k] || 0), path, 'offset.' + k)
          for (const k of ['opacity', 'fillOpacity']) test(near(state[k] ?? 1, v[k] ?? 1), path, k)
          test((state.blendMode || 'normal') === (v.blendMode || 'normal'), path, 'blendMode')
          test((state.placedLayerCompId ?? -1) === (v.placedLayerCompId ?? -1), path, 'placedLayerCompId')
        }
        for (const k of [
          'unifyLayerPosition',
          'unifyLayerVisibility',
          'unifyLayerStyle',
          'propagateFrameOne',
        ])
          test(!!l.animationFrameFlags?.[k] === !!r.animationFrameFlags?.[k], at, 'frameFlag.' + k)
      }
      if (before.layerComps?.list.length || l.fields.includes('compData')) {
        const list = before.layerComps?.list || []
        for (const { id, capturedInfo: bits } of [
          ...list,
          ...(list.length ? [{ id: 0, capturedInfo: 15 }] : []),
        ]) {
          const a = l.compStates?.[id],
            b = r.compStates?.[id]
          const path = at + '/comp/' + id
          test(!!a === !!b, path, 'state')
          if (!a || !b) continue
          if (bits & 1) test((a.enabled ?? true) === (b.enabled ?? true), path, 'visibility')
          if (bits & 2)
            for (const k of ['x', 'y'])
              test(near(a.offset?.[k] || 0, b.offset?.[k] || 0), path, 'offset.' + k)
          if (bits & 4) {
            for (const k of ['opacity', 'fillOpacity']) test(near(a[k] ?? 1, b[k] ?? 1), path, k)
            test((a.blendMode || 'normal') === (b.blendMode || 'normal'), path, 'blendMode')
            test((a.knockout || 'none') === (b.knockout || 'none'), path, 'knockout')
            const effects = (v) =>
              Object.keys(v.effects || {})
                .filter((k) => !['disabled', 'scale'].includes(k) && v.effects[k] !== undefined)
                .sort()
                .join(',')
            test(effects(a) === effects(b), path, 'effects')
            if (a.text?.warp) test(a.text.warp.style === b.text?.warp?.style, path, 'warp')
          }
          if (bits & 8 && l.placedLayer)
            test((a.placedLayerCompId ?? -1) === (b.placedLayerCompId ?? -1), path, 'smartComp')
        }
      }
      test(l.type === r.type, at, 'type')
      test(l.name === r.name, at, 'name')
      test(!!l.hidden === !!r.hidden, at, 'visibility')
      test(near(l.opacity ?? 1, r.opacity ?? 1), at, 'opacity')
      test(near(l.fillOpacity ?? 1, r.fillOpacity ?? 1), at, 'fillOpacity')
      test(l.blendMode === r.blendMode, at, 'blendMode')
      test(!!l.clipping === !!r.clipping, at, 'clipping')
      if (before.linksChanged || l.linkGroup) {
        test((l.linkGroup || 0) === (r.linkGroup || 0), at, 'linkGroup')
        if (l.linkGroup)
          test((l.linkGroupEnabled !== false) === (r.linkGroupEnabled !== false), at, 'linkGroupEnabled')
      }
      if (l.fields.includes('label') || l.layerColor)
        test((l.layerColor || 'none') === (r.layerColor || 'none'), at, 'layerColor')
      if (l.fields.includes('protection') || l.protected) {
        const a = layerLocks(l),
          b = layerLocks(r)
        for (const key of ['transparency', 'position', 'composite', 'artboards', 'all'])
          test(!!a[key] === !!b[key], at, 'protected.' + key)
      }
      for (const [key, tag] of Object.entries(advancedKeys))
        if (l.fields.includes(tag)) test(l[key] === r[key], at, key)
      if (l.fields.includes('knko')) test(l.knockoutDepth === r.knockoutDepth, at, 'knockout')
      if (l.fields.includes('brst'))
        test(
          JSON.stringify(l.channelBlendingRestrictions || []) ===
            JSON.stringify(r.channelBlendingRestrictions || []),
          at,
          'channelBlendingRestrictions',
        )
      if (l.fields.includes('blendingRanges'))
        test(JSON.stringify(l.blendingRanges) === JSON.stringify(r.blendingRanges), at, 'blendingRanges')
      test(!!l.mask === !!r.mask, at, 'mask')
      test(!!l.realMask === !!r.realMask, at, 'realMask')
      test(!!l.vectorMask === !!r.vectorMask, at, 'vectorMask')
      test(sameTimeline(describeBoard(l), describeBoard(r)), at, 'artboard')
      if (l.artboard)
        for (const k of ['left', 'top', 'right', 'bottom'])
          test(near(l.artboard.rect[k], r.artboard?.rect?.[k]), at, 'artboard.' + k)
      const difference = vectorDifference(before, l, r)
      if (difference) test(false, at, 'vector.' + difference)
      const fx = styleDifference(l.effects, r.effects)
      if (fx) test(false, at, fx)
      if (l.fields.includes('fxrp') || l.referencePoint)
        test(sameTimeline(l.referencePoint, r.referencePoint), at, 'referencePoint')
      const adjust = adjustmentDifference(before.mode, l.adjustment, r.adjustment)
      if (adjust) test(false, at, 'adjustment.' + adjust)
      test(lineBreak(l.text?.text) === lineBreak(r.text?.text), at, 'text')
      if (l.text && r.text) {
        const field = typeDifference(l.text, r.text)
        if (field) test(false, at, 'text.' + field)
      }
      try {
        verifyFilters(l, r)
      } catch (e) {
        test(false, at, e.message)
      }
      const smart = smartDifference(l.placedLayer, r.placedLayer)
      if (smart) test(false, at, 'smart.' + smart)
      if (l.children && r.children) compare(l.children, r.children, at)
    }
  }
  for (const k of ['width', 'height', 'mode', 'depth']) test(before[k] === after[k], '', k)
  const comps = before.layerComps?.list || [],
    output = after.layerComps?.list || []
  test(comps.length === output.length, '', 'compCount')
  test(before.layerComps?.lastApplied === after.layerComps?.lastApplied, '', 'lastAppliedComp')
  for (let i = 0; i < comps.length; i++)
    for (const k of ['id', 'name', 'capturedInfo', 'comment', 'expanded']) {
      test(comps[i][k] === output[i]?.[k], 'comp/' + i, k)
    }
  const anim = before.animation,
    other = after.animation
  test(!!anim === !!other, '', 'frameAnimation')
  if (anim && other) {
    test((anim.activeAnimation ?? 0) === (other.activeAnimation ?? 0), '', 'activeAnimation')
    test(
      anim.frames.length === other.frames.length && anim.animations.length === other.animations.length,
      '',
      'animationCount',
    )
    for (const [i, f] of anim.frames.entries()) {
      const saved = other.frames[i]
      for (const key of ['id', 'delay', 'dispose', 'globalAngle', 'globalAltitude'])
        test(f[key] === saved?.[key], 'frames/' + i, key)
    }
    for (const [i, s] of anim.animations.entries()) {
      const saved = other.animations[i]
      test(s.frames.join(',') === saved?.frames.join(','), 'animation/' + i, 'order')
      for (const key of ['id', 'activeFrame', 'repeats'])
        test((s[key] || 0) === (saved?.[key] || 0), 'animation/' + i, key)
    }
  }
  if (before.resolutionChanged) {
    test(
      near(before.resolution, after.resolution) && near(before.resolution, after.resolutionY),
      '',
      'resolution',
    )
  }
  if (before.guidesChanged) {
    test(before.guides.length === after.guides?.length, '', 'guideCount')
    before.guides.forEach((g, i) => {
      const v = after.guides?.[i]
      test(
        v &&
          v.direction === g.direction &&
          near(g.location, v.location) &&
          (!g.color || g.color.toLowerCase() === v.color?.toLowerCase()),
        'guide/' + i,
        'location',
      )
    })
  }
  const paths = before.savedPaths || [],
    saved = after.savedPaths || []
  test(paths.length === saved.length, '', 'savedPathCount')
  for (let i = 0; i < paths.length; i++) {
    test(paths[i].name === saved[i]?.name, 'path/' + i, 'name')
    const diff = pathDifference(before, paths[i], saved[i])
    if (diff) test(false, 'path/' + i, diff)
  }
  const work = pathDifference(before, before.workPath, after.workPath)
  if (work) test(false, 'workPath', work)
  test(
    Math.abs((before.clippingPath?.flatness ?? 0) - (after.clippingPath?.flatness ?? 0)) <= 1 / 65536,
    '',
    'clippingPath.flatness',
  )
  test(before.clippingPath?.name === after.clippingPath?.name, '', 'clippingPath')
  const a = before.plates || [],
    b = after.plates || []
  test(a.length === b.length, '', 'channelCount')
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    test(a[i].name === b[i].name, 'channel/' + i, 'name')
    test(a[i].kind === b[i].kind, 'channel/' + i, 'kind')
    test(Math.abs(a[i].opacity - b[i].opacity) <= 0.005001, 'channel/' + i, 'opacity')
  }
  compare(before.layers, after.layers, '')
  return { count, issues }
}
export function verifySaved(doc, bytes) {
  return verifyReopened(doc, openDocument(bytes, { workingProfile: doc.workingProfile }))
}
export function verifyReopened(doc, reopened) {
  if (doc.original && doc.original === reopened.original && !doc.dirty) return reopened
  if (doc.textDocument || (!doc.original && reopened.txtCache))
    check(!reopened.txtCache || reopened.textDocument, '保存前无法核实全局文字索引。已保留原稿。')
  verifyAssets(doc, reopened)
  verifyMetadata(doc, reopened)
  verifyAnalysis(doc, reopened)
  verifyVariables(doc, reopened)
  if (doc.lightSource?.settings.embed)
    check(
      reopened.lightSource &&
        sameTimeline(doc.lightSource.settings, reopened.lightSource.settings) &&
        equalBytes(doc.lightSource.bytes, reopened.lightSource.bytes),
      '保存后 HDR 原件或导入设置不一致，保留原稿',
    )
  verifyPatterns(doc, reopened)
  const { issues } = structureDifferences(doc, reopened)
  check(
    !issues.length,
    '保存前回读发现差异，已保留原稿。' +
      issues
        .slice(0, 4)
        .map((e) => (e.path || '文档') + ' ' + e.field)
        .join('、'),
  )
  return reopened
}

export function auditCanvases(doc, kind = 'layers', other = null, restoreText = false) {
  if (kind === 'shapes') {
    check(!doc.missingLayers, '原稿缺少图层数据，无法对照形状。')
    const { view, shapes } = shapeView(doc)
    check(shapes.layers, '文稿没有形状或填充图层。')
    check(shapes.visible, '形状和填充图层都已隐藏，请先显示要对照的图层。')
    return {
      a: renderDocument({ ...doc, recompose: true }),
      b: renderDocument(view),
      labels: ['常规图层合成', '形状和填充重绘'],
      shapes,
    }
  }
  if (kind === 'rebuild') {
    const next = snapshot(doc)
    applyOperation(next, { op: 'rebuildComposite', restoreText })
    const placement = restoreText ? textPlacement(restorableText(doc), next) : undefined
    return { a: renderDocument(doc), b: renderDocument(next), labels: ['当前预览', '按图层重绘'], placement }
  }
  if (kind === 'compare') {
    check(other, '请指定第二份文档')
    return {
      a: renderDocument(doc),
      b: renderDocument(other),
      structure: doc.original && other.original ? structureDifferences(doc, other) : undefined,
      labels: ['参照', '对照'],
    }
  }
  if (kind === 'save') {
    const saved = openDocument(saveDocument(doc), { workingProfile: doc.workingProfile })
    return {
      a: renderDocument(doc),
      b: renderDocument(saved),
      structure: structureDifferences(doc, saved),
      labels: ['当前预览', '保存后读回'],
    }
  }
  if (kind === 'edits') {
    check(doc.original, '该文档没有 PSD 原件')
    const original = openDocument(doc.inputOriginal ?? doc.original, { workingProfile: doc.workingProfile })
    return {
      a: renderDocument(original),
      b: renderDocument(doc),
      structure: structureDifferences(original, doc),
      labels: ['原稿', '当前编辑'],
    }
  }
  const original = doc.original && doc.dirty ? openDocument(doc.original, { workingProfile: doc.workingProfile }) : doc
  check(original.composite && original.versionInfo?.hasRealMergedData !== false, '原稿没有可用的内嵌合成图')
  check(
    !original.missingLayers && original.layers.some((l) => l.source != null),
    '原稿缺少可独立重绘的图层数据',
  )
  return {
    a: original.composite,
    b: renderDocument({ ...original, recompose: true }),
    labels: ['内嵌合成图', '按图层重绘'],
  }
}

export function compareDocument(doc, options = {}) {
  const { kind, other, tolerance = 2, gain = 4 } = options
  const pair = auditCanvases(doc, kind, other, options.restoreText)
  const difference = options.difference === false ? undefined : surface(pair.a.width, pair.a.height)
  const metrics = compareCanvases(pair.a, pair.b, { difference, gain, tolerance })
  return { ...pair, difference, metrics }
}
