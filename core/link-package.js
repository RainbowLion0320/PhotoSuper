import { zipSync } from 'fflate'
import { flatten, snapshot, applyOperation, saveDocument, locate } from './document.js'
import { verifySaved } from './audit.js'
import { assetById, putAsset, saveAssets } from './linked-data.js'
import { cleanFilename, assetFormat } from './smart.js'
import { decodeMaterial } from './smart-contents.js'
import { placementBox } from './pdf-placement.js'
import { projectStamp } from './packed-project.js'
import { check } from './surface.js'

const fold = (s) => s.normalize('NFC').toLowerCase()
const maxBytes = 512 * 1024 * 1024
const maxLinks = 2048
// Match the timestamp in the PSD to the ZIP's two-second DOS precision,
// even when the original file has a fractional millisecond timestamp.
function zipTime(value) {
  const ms = Number(value), year = new Date(ms).getFullYear()
  const usable = Number.isFinite(ms) && year >= 1981 && year < 2099
  return Math.floor((usable ? ms : Date.now()) / 2000) * 2000
}
function zipStamp(mtime) {
  const raw = new Uint8Array(5)
  raw[0] = 1
  new DataView(raw.buffer).setUint32(1, mtime / 1000, true)
  return { mtime, extra: { 0x5455: raw } }
}
function portableName(value) {
  const normal = cleanFilename(value).normalize('NFC').replace(/[. ]+$/, '')
  const safe = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(normal) ? '_' + normal : normal
  check(safe.length > 0 && !/[\\/:]/.test(safe), '请选择带有有效文件名的素材')
  return safe
}
function available(name, used) {
  const safe = portableName(name)
  const ext = safe.match(/\.[^.]+$/)?.[0] || ''
  const stem = safe.slice(0, safe.length - ext.length).slice(0, 155)
  let next = stem + ext
  for (let i = 2; used.has(fold(next)); i++) next = stem + '-' + i + ext
  used.add(fold(next))
  return next
}

// One row per smart-object source, not per visible instance. The PSD path
// is deliberately never passed to any filesystem or network API.
export function linkTargets(doc) {
  const refs = new Map()
  for (const layer of flatten(doc.layers).reverse()) {
    const p = layer.placedLayer
    if (!p) continue
    const file = assetById(doc, p.id)
    if (!p.external && !file?.linkedFile) continue
    const name = cleanFilename(file?.name || file?.linkedFile?.name || layer.name)
    if (!refs.has(p.id)) refs.set(p.id, {
      id: layer.id, name, size: Number(file?.linkedFile?.fileSize || 0), ids: [], locked: false,
      width: p.width, height: p.height, labels: [],
    })
    const row = refs.get(p.id)
    row.ids.push(layer.id)
    row.labels.push(layer.name)
    row.locked ||= !!(layer.locked || layer.protected?.composite || file?.assetLockedState)
  }
  return [...refs.values()]
}

// Names by themselves cannot distinguish files in two old source folders.
// Require a unique assignment in both directions. A size change always
// requires a deliberate choice; it can also be a new revision.
export function matchLinks(targets, files, packaging = false) {
  const byName = new Map()
  files.forEach((file, index) => {
    const key = fold(file.name)
    if (!byName.has(key)) byName.set(key, { sizes: new Map(), count: 0, refs: 0 })
    const row = byName.get(key)
    row.count++
    row.index = index
    if (!row.sizes.has(file.size)) row.sizes.set(file.size, { count: 0, refs: 0 })
    const size = row.sizes.get(file.size)
    size.count++
    size.index = index
  })
  // For repeated filenames, count claims once per bucket. A source of
  // unknown size overlaps every size bucket with the same basename.
  const rows = targets.map((target) => {
    const row = byName.get(fold(target.name))
    const candidate = target.size ? row?.sizes.get(target.size) : row
    if (candidate) candidate.refs++
    const reason = target.locked && !packaging ? 'locked' : !row ? 'missing' : !candidate ? 'size' : 'ambiguous'
    return { target, candidate, row, reason }
  })
  return rows.map(({ target, candidate, row, reason }) => {
    let index = -1
    if (reason !== 'locked' && candidate?.count === 1) {
      const size = row.sizes.get(files[candidate.index].size)
      if (size.refs + row.refs === 1) index = candidate.index
    }
    return { id: target.id, index, reason: index < 0 ? reason : 'matched' }
  })
}

// Treat recorded paths only as *hints*. Do not send them to a file API,
// do not put them into the public link inventory and never relax the size
// check to disambiguate different revisions. A second unresolved claim to
// the same physical file keeps both targets unbound.
function folders(name, expected) {
  const parts = String(name || '')
    .split(/[\\/]/)
    .filter(Boolean)
  if (fold(parts.pop() || '') !== fold(expected)) return []
  const result = []
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]
    if (part === '..' || part === '.' || part.includes(':')) break
    result.push(fold(part))
  }
  return result
}
export function matchProjectLinks(doc, targets, files, packaging = false) {
  const rows = matchLinks(targets, files, packaging)
  if (!rows.some((r) => r.reason === 'ambiguous')) return rows
  const key = (name, size) => size + '/' + fold(name)
  const roots = new Map()
  for (const [i, file] of files.entries()) {
    const id = key(file.name, file.size)
    const path = folders(file.webkitRelativePath || file.relativePath, file.name)
    if (!path.length) continue
    if (!roots.has(id)) roots.set(id, new Map())
    let branch = roots.get(id)
    for (const part of path) {
      if (!branch.has(part)) branch.set(part, { index: i, next: new Map() })
      else branch.get(part).index = -1
      branch = branch.get(part).next
    }
  }
  const claims = new Map()
  const candidates = rows.map((r, i) => {
    const t = targets[i]
    if (!['ambiguous', 'locked'].includes(r.reason) || !t.size) return null
    const root = roots.get(key(t.name, t.size))
    if (!root) return null
    const ref = locate(doc, t.id).l.placedLayer
    const link = assetById(doc, ref.id)?.linkedFile
    const choices = new Map()
    for (const stored of [link?.relativePath, link?.originalPath, link?.fullPath]) {
      if (!stored) continue
      let raw = stored
      if (/^file:/i.test(raw))
        try {
          raw = decodeURI(raw)
        } catch {
          continue
        }
      let branch = root, depth = 0
      for (const part of folders(raw, t.name)) {
        const next = branch.get(part)
        if (!next) break
        depth++
        if (next.index >= 0)
          choices.set(next.index, Math.max(depth, choices.get(next.index) || 0))
        branch = next.next
      }
    }
    // A locked reference still has a claim. A stronger directory match
    // outranks a generic "Assets" suffix, but ties remain unresolved.
    for (const [index, depth] of choices) {
      const prior = claims.get(index)
      if (!prior || depth > prior.depth) claims.set(index, { depth, owner: i })
      else if (depth === prior.depth) prior.owner = -1
    }
    return choices.size === 1 ? choices.keys().next().value : null
  })
  return rows.map((row, i) =>
    row.reason === 'ambiguous' && claims.get(candidates[i])?.owner === i
      ? { id: row.id, index: candidates[i], reason: 'matched', byFolder: true }
      : row,
  )
}

export async function linkOperations(doc, bindings, mode, decode, options = {}) {
  check(['link', 'embed', 'package'].includes(mode), '未知的素材处理方式')
  const targets = linkTargets(doc)
  if (mode === 'package') check(targets.length <= maxLinks, '单份素材包最多支持 2048 份链接原件')
  const byId = new Map()
  for (const row of targets) for (const id of row.ids) byId.set(id, row)
  check(bindings.length || mode === 'package' && !targets.length, '请先为链接对象选择素材')
  const used = new Set(), mapped = new Set(), steps = [], entries = []
  const project = available(cleanFilename(options.name || 'PhotoSuper').replace(/\.[^.]+$/, '') +
    ((options.psb ?? doc.psb) ? '.psb' : '.psd'), used)
  let bytes = 0
  for (const { id, file } of bindings) {
    if (options.signal?.aborted) throw new DOMException('已取消', 'AbortError')
    const target = byId.get(id)
    check(target, '图层 #' + id + ' 不是可重连的外部智能对象')
    check(!target.locked || mode === 'package', '请先解除与「' + target.name + '」相关的图层或素材锁定')
    check(!mapped.has(target), '多个图层引用同一原件，请只指定一次「' + target.name + '」')
    mapped.add(target)
    check(file && file.size > 0 && file.size + bytes <= maxBytes, '素材为空或本次处理的素材超过 512 MiB')
    const name = file.name
    options.progress?.(name, steps.length, bindings.length)
    const data = new Uint8Array(await file.arrayBuffer())
    check(data.length === file.size, '素材大小有变化，请重新选择「' + name + '」')
    bytes += data.length
    const p = locate(doc, id).l.placedLayer
    let pdf
    if (assetFormat({ data }) === 'pdf') {
      const placement = (layer) => [layer.pageNumber || 1, layer.crop ?? 0, layer.width, layer.height].join('/')
      check(target.ids.every((other) => placement(locate(doc, other).l.placedLayer) === placement(p)),
        '同一 PDF 的实例使用了不同页面或边界，请逐个指定')
      pdf = { page: p.pageNumber || 1, box: placementBox(p.crop), resolution: p.resolution?.value || 72 }
    }
    const content = await decodeMaterial(data, name, decode, pdf)
    check(content.data === data, '该格式需先转换为 PSD 或 PSB，请使用置入命令')
    const linked = mode !== 'embed'
    const filename = mode === 'package' ? available(content.filename, used) : content.filename
    if (mode === 'link') {
      check(filename === name && portableName(name) === name, '文件名无法直接用于相对链接，请改用打包或嵌入')
      check(!used.has(fold(name)), '有同名素材，不能在同一文件夹直接链接，请改用打包或嵌入')
      used.add(fold(name))
    }
    // Equal name, extent and byte count identify a relocation candidate.
    // Keep the authored cache and all filters in the exported copy.
    const relocate = mode === 'package' && !!assetById(doc, p.id)?.linkedFile &&
      fold(name) === fold(target.name) && target.size === file.size &&
      target.width === content.canvas.width && target.height === content.canvas.height
    check(!target.locked || relocate, '锁定的「' + target.name + '」仅能按原文件名、大小和尺寸打包')
    steps.push({ op: 'replaceSmart', id, scope: 'all', ...content, filename,
      linked, ...(linked ? { linkPath: filename, modified: mode === 'package' ? zipTime(file.lastModified) : file.lastModified } : {}) })
    entries.push({ id, name: filename, bytes: data.length, instances: target.ids.length, relocate })
  }
  if (mode === 'package') check(mapped.size === targets.length, '打包前请补齐全部链接素材')
  return { project, steps, entries }
}

// Serialize a working copy and reopen it before exposing any archive. The
// project and external files are siblings so neither absolute directories
// nor path traversal components are needed on the destination computer.
export function linkArchive(doc, plan, psb = !!doc.psb) {
  const next = snapshot(doc)
  const moves = []
  for (const [index, step] of plan.steps.entries()) {
    if (plan.entries[index].relocate) moves.push(step)
    else applyOperation(next, step)
  }
  let data = saveDocument(next, { psb })
  let copy = verifySaved(next, data)
  if (moves.length) {
    const relocated = snapshot(copy)
    for (const step of moves) {
      const p = locate(relocated, step.id).l.placedLayer
      const asset = assetById(relocated, p.id)
      putAsset(relocated, {
        ...asset, name: step.filename, time: step.modified, relocated: true,
        linkedFile: { name: step.filename, fileSize: step.data.length,
          relativePath: step.filename, originalPath: step.filename, fullPath: '' },
      })
    }
    data = saveAssets(relocated, data)
    copy = verifySaved(relocated, data)
  }
  const packageFiles = Object.create(null), used = new Set()
  const add = (name, bytes, modified) => {
    check(portableName(name) === name && !used.has(fold(name)), '打包文件名不安全或重复')
    used.add(fold(name))
    packageFiles[name] = [bytes, modified ? zipStamp(modified) : projectStamp()]
  }
  check(!!copy.psb === psb && plan.project.toLowerCase().endsWith(psb ? '.psb' : '.psd'), '打包文档版本不一致')
  add(plan.project, data)
  const links = linkTargets(copy)
  check(links.length === plan.steps.length, '打包后仍有未核对的外链')
  for (const step of plan.steps) {
    const p = locate(copy, step.id).l.placedLayer
    const f = assetById(copy, p.id)
    check(p.external && f?.linkedFile?.relativePath === step.filename && f.linkedFile.fileSize === step.data.length,
      '未能验证「' + step.filename + '」的相对链接')
    check(new Date(f.time).getTime() === step.modified, '打包链接日期与原件不一致')
    add(step.filename, step.data, step.modified)
  }
  // Include both directory records, filenames and timestamp fields in the
  // stored ZIP budget, so a successful package can always be opened again.
  const encoder = new TextEncoder()
  const size = Object.entries(packageFiles).reduce((total, [name, [file, options]]) => {
    const extra = Object.values(options.extra).reduce((n, b) => n + 4 + b.length, 0)
    return total + file.length + 76 + 2 * (encoder.encode(name).length + extra)
  }, 22)
  check(plan.steps.length <= maxLinks && size <= maxBytes,
    '主文档和素材包合计超过 512 MiB 或 2048 份，请分开保存并保留链接')
  const bytes = zipSync(packageFiles, { level: 0 })
  check(bytes.length <= maxBytes, '素材包超过 512 MiB，请分开保存并保留链接')
  return { bytes, project: plan.project, size: data.length, entries: plan.entries }
}
