// GUI, CLI and MCP share the same crop, immutable selection and layer commit.
// Network access is deliberately outside the document and action languages.
import { check, number, surface } from './surface.js'
import { snapshot, applyOperation, renderDocument, locate } from './document.js'
import { describeSelection, packedSelection, coverageBytes, distanceField } from './selection-mask.js'
import { prepareSubject } from './subject.js'
import { sourceProfile, transformCanvas } from './color-view.js'
import { profileOf } from './color-profile.js'
import { decodePng, encodePng, isPng } from './png-pixels.js'

const view = c => c.getContext('2d')
const pixels = c => view(c).getImageData(0, 0, c.width, c.height)
const clamp = (v, min, max) => Math.max(min, Math.min(v, max))
const boxOf = ({ x, y, width, height }) => ({ x, y, width, height })
const side = 1024
export const inpaintKinds = ['rectangle','ellipse','lasso','polygon','brush','transparency','mask','filterMask','vector','channel','object','subject','people']

export function checkInpaintDocument(doc) {
  check(doc?.compatibility?.editable !== false && !doc?.fixedChannels && !doc?.artboards &&
    doc?.mode === 'RGB' && [8, 16].includes(doc.depth),
    '局部重绘需要可编辑的 RGB 8 位或 16 位文档。请先在副本中转换模式或移出画板')
  const profile = sourceProfile(doc)
  check(!doc.profileIssue && profile.canInput && profile.canOutput, '此颜色配置不支持往返转换，请先将副本转换为 sRGB')
}

// A recognition result is only allowed to reduce a user-supplied boundary.
// Keep the lower coverage so a soft edge does not get multiplied twice.
export function insideSelection(doc, limit, found) {
  check(found, '没有识别到对象，请试用手动选区')
  if (!limit) return found
  const mask = coverageBytes(found, limit)
  if (limit.mask) for (let i=0; i<mask.length; i++) mask[i] = Math.min(mask[i], limit.mask[i])
  const s = packedSelection(doc, { ...boxOf(limit), mask })
  check(s, '目标与选区没有重叠，请调整选区')
  return s
}

export async function selectForEdit(doc, ops, provider) {
  checkInpaintDocument(doc)
  const next = snapshot(doc)
  next.selection = null
  check(Array.isArray(ops) && ops.length && ops.length <= 32, '请用 1 至 32 个选区步骤指定重绘范围')
  for (const o of ops) {
    check(o.op === 'select' && inpaintKinds.includes(o.kind) && !o.invert && !o.path,
      '局部重绘只接受选区操作，请用框选、套索、对象或图层蒙版指定范围')
    check(!o.engine || o.engine !== 'photocraft' || o.kind === 'object', '智能框选请用对象选择')
    check(!o.mode || o.mode === 'replace' || next.selection, '请先建立选区，再增加或减去范围')
    const layer = o.id == null ? undefined : locate(next, o.id).l
    const step = await prepareSubject(next, o, layer, provider)
    applyOperation(next, step)
    check(next.selection, '选区为空，请调整范围')
  }
  return next.selection
}

export function editSelection(doc, selection, feather = 0) {
  check(selection, '请先画出要修改的范围')
  number(feather, 0, 64)
  const s = describeSelection(selection)
  check(s.area > 0 && s.area < doc.width*doc.height, '请只选择要修改的部分，并保留一些背景')
  check(Math.max(s.width, s.height) <= 4096 && s.width*s.height <= 12_000_000,
    '选区太大，请分区重绘（最长边 4096 像素，最多 1200 万像素）')
  const mask = coverageBytes(selection, s)
  if (feather) {
    const w = s.width, h = s.height
    const distances = distanceField(mask, w, h, false)
    for (let j=0, i=0; j<h; j++) for (let k=0; k<w; k++,i++) {
      const d = Math.min(k+1, j+1, w-k, h-j, Math.sqrt(distances[i]))
      const t = clamp((d-.5)/feather, 0, 1)
      mask[i] = Math.min(mask[i], Math.round(255*t*t*(3-2*t)))
    }
  }
  const result = packedSelection(doc, { ...boxOf(s), mask })
  check(result, '边缘柔化后没有可重绘的区域，请调低柔化值')
  return result
}

// Only a bounded patch with a visible context ring goes to a provider.
// An image smaller than the square is edge-padded, never stretched.
export function inpaintRegion(doc, s, local = false, context) {
  const longest = Math.max(s.width, s.height)
  const pad = context == null ? Math.max(24, Math.round(longest * (local ? .45 : .25))) : number(context, 0, 2048, true)
  const span = Math.min(4096, longest + 2 * pad)
  const w = Math.min(doc.width, local ? s.width + 2*pad : span, 4096)
  const h = Math.min(doc.height, local ? s.height + 2*pad : span, 4096)
  const x = clamp(Math.round(s.x + (s.width-w)/2), 0, doc.width-w)
  const y = clamp(Math.round(s.y + (s.height-h)/2), 0, doc.height-h)
  return { x, y, width:w, height:h }
}
function scaled(source, width, height, from) {
  const out = surface(width, height), ctx = view(out)
  ctx.imageSmoothingQuality = 'high'
  if (from) ctx.drawImage(source, from.x, from.y, from.width, from.height, 0, 0, width, height)
  else ctx.drawImage(source, 0, 0, width, height)
  return out
}
function asCanvas({width, height, data}) {
  const canvas = surface(width, height), ctx = view(canvas)
  const p = ctx.createImageData(width, height)
  p.data.set(data)
  ctx.putImageData(p,0,0)
  return canvas
}
export function editSource(doc) {
  checkInpaintDocument(doc)
  const original = doc.composite && !doc.recompose && doc.depth===8 && doc.layers.length===doc.baseCount
  return transformCanvas(original ? doc.composite : renderDocument(doc), 8, sourceProfile(doc), profileOf('srgb'))
}

export function inpaintPlan(doc, limit, { local=false, feather=0, context, source } = {}) {
  checkInpaintDocument(doc)
  const selection = editSelection(doc, limit, feather)
  const region = inpaintRegion(doc, selection, local, context)
  const {width:w, height:h} = region
  check(w >= 2 && h >= 2, '此画布太小，无法局部重绘')
  const ratio = local ? Math.min(1, 768/Math.max(w,h)) : side/Math.max(w,h)
  const mw = Math.max(1, Math.round(w*ratio)), mh = Math.max(1, Math.round(h*ratio))
  check(!local || Math.min(mw, mh) >= 8, '参考区域太窄，请扩大背景')
  const width = local ? mw : side, height = local ? mh : side
  const fit = { x: Math.floor((width-mw)/2), y:Math.floor((height-mh)/2), width:mw, height:mh }
  const base = source || editSource(doc)
  check(base.width === doc.width && base.height === doc.height, '原稿尺寸已变更，请重新预览')
  const samples = pixels(scaled(base, mw, mh, region)).data
  const coverage = coverageBytes(selection, region)
  const cut = new Uint8ClampedArray(width*height)
  const rgba = new Uint8ClampedArray(width*height*4)
  let transparent = false, count = 0, protectedPixels = 0
  for(let j=0,i=0; j<height; j++) {
    const v = clamp(j-fit.y,0,mh-1)
    const y = Math.min(h-1,Math.floor((v+.5)*h/mh))
    for(let k=0; k<width; k++,i++) {
      const u = clamp(k-fit.x,0,mw-1)
      const p = (v*mw+u)*4
      const a = samples[p+3]/255
      transparent ||= a !== 1
      for(let c=0;c<3;c++) rgba[i*4+c] = samples[p+c]*a + 128*(1-a)
      rgba[i*4+3] = 255
      if (u !== k-fit.x || v !== j-fit.y) continue
      const x = Math.min(w-1,Math.floor((u+.5)*w/mw))
      cut[i] = coverage[y*w+x]
    }
  }
  // Conservative coverage for fine wires and one-pixel strokes when reducing.
  for(let j=0,i=0; j<h; j++) for(let k=0; k<w; k++,i++){
    if(!coverage[i]) continue
    count++
    if(ratio < 1) {
      const target = (fit.y+Math.floor((j+.5)*mh/h))*width + fit.x+Math.floor((k+.5)*mw/w)
      cut[target] = Math.max(cut[target], coverage[i])
    }
  }
  let peak = 0
  for (let i=0;i<cut.length;i++) peak = Math.max(peak,cut[i])
  check(peak > 0 && count, '没有可用的蒙版')
  const threshold = Math.min(128, peak)
  for(let i=0;i<cut.length;i++){
    if (cut[i] < threshold) protectedPixels++
    cut[i] = cut[i] >= threshold ? 255 : 0
  }
  check(protectedPixels > 0, '裁切范围内缺少参考背景，请缩小选区')
  return { source:doc, selection, region, fit, width, height, rgba, cut, local, transparent, count,
    outside:doc.width*doc.height-count }
}
export function editPacket(plan) {
  const {width, height, rgba, cut} = plan
  const alpha = new Uint8ClampedArray(rgba.length)
  for (let i=0; i<cut.length; i++) alpha[i*4+3]=255-cut[i]
  return { image: encodePng({width, height, data:rgba}), mask:encodePng({width, height, data:alpha}) }
}
export function editOverlay(plan) {
  const {width,height,cut} = plan
  const data = plan.rgba.slice()
  for (let i = 0; i < cut.length; i++) if (cut[i]) {
    data[4*i] = data[4*i]*.46 + 22
    data[4*i+1] = data[4*i+1]*.46 + 125
    data[4*i+2] = data[4*i+2]*.46 + 100
  }
  return {width,height,data}
}

// Check rendered pixels in strips to bound temporary memory even for a 4K
// document. A base image may contain an irreplaceable Photoshop preview.
export function verifyEdit(plan, after) {
  const {source, selection:s} = plan
  const {width, height} = source
  check(after.width === width && after.height === height && after.layers.length === source.layers.length+1 &&
    after.layers.at(-1).mask, '重开后未保留图层或蒙版，已取消写入')
  const a = view(renderDocument(source)), b = view(renderDocument(after))
  let changed = 0
  for(let y=0; y<height; y+=128) {
    const h = Math.min(height-y,128)
    const first = a.getImageData(0,y,width,h).data, last = b.getImageData(0,y,width,h).data
    const mask = coverageBytes(s, {x:0,y,width,height:h})
    for (let p=0,i=0;i<mask.length;i++,p+=4) {
      if (first[p+3] === last[p+3] && (first[p+3] === 0 ||
        (first[p]===last[p] && first[p+1]===last[p+1] && first[p+2]===last[p+2]))) continue
      check(mask[i]>0, '重开后发现选区外画面变化，已停止出稿')
      changed++
    }
  }
  return {changed, protectedPixels:plan.outside, changedOutside:0}
}
export async function eraseLocally(plan, provider) {
  check(plan.local && provider?.offline, '未加载本地消除组件')
  const { width, height, cut } = plan, pixels = plan.rgba.slice()
  for (let i=0;i<cut.length;i++) pixels[i*4+3] = cut[i]
  const image = await provider.offline({kind:'erase',width,height,pixels})
  check(!provider.obsolete, '已取消消除')
  return image
}
export function readEditPng(bytes, plan) {
  check(isPng(bytes) && bytes.length >= 33 && bytes.length <= 16*1024*1024, '需要 16 MB 以内的 PNG 结果图')
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  check(header.getUint32(16) === plan.width && header.getUint32(20) === plan.height && bytes[24] === 8,
    '结果应为与发送图片相同尺寸的 8 位 PNG')
  return decodePng(bytes)
}

// Assemble on a snapshot. The caller commits this exact preview as one
// undo step. A late response cannot switch the destination document.
export function applyEdit(plan, image, name) {
  const {source, width, height, region, fit, selection, cut} = plan
  check(image.width===width && image.height===height && image.data?.length===width*height*4 &&
    image.data.BYTES_PER_ELEMENT===1, '重绘结果与预览尺寸不一致，请重试')
  const data = new Uint8ClampedArray(image.data)
  for(let i=0;i<cut.length;i++){
    check(!cut[i] || data[4*i+3], '生成图片在选区中出现全透明像素，已保留原稿')
    // Only the user's original coverage controls the opacity of the patch.
    data[i*4+3] = 255
  }
  const edited = scaled(asCanvas({width,height,data}),region.width,region.height,fit)
  const canvas = transformCanvas(edited, 8, profileOf('srgb'), sourceProfile(source))
  const doc = snapshot(source)
  const select = { op:'select',kind:'coverage',coverage:selection }
  const insert = { op:'image', canvas, name:name || (plan.local ? '智能消除' : 'AI 局部重绘'), x:region.x, y:region.y }
  applyOperation(doc,select)
  const id = applyOperation(doc,insert)
  const mask = { op:'maskFromSelection', id, coverage:'selection', deselect:true }
  applyOperation(doc,mask)
  check(doc.layers.length===source.layers.length+1 && doc.layers.at(-1).id===id &&
    doc.layers.at(-1).mask && doc.layers.at(-1).mask.defaultColor===0,'未能创建独立蒙版图层')
  return {source, doc, id, steps:[select,insert,mask],results:[undefined,id,id]}
}
