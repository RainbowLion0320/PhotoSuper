// Optional screen acceleration. Saved files, exports and the document
// model always use the reference compositor. Keep the scope deliberately
// narrow. A feature we cannot prove local goes through the usual path.
import { straightData, capturedData } from '../core/precision.js'
import { boxFor, intersection, readPixels, maskPlane } from '../core/planes.js'
import { styleReach, hasStyles } from '../core/styles.js'
import { renderRegion } from '../core/compositor.js'
import { blendIf } from '../core/blend.js'
import { sourceProfile } from '../core/color-view.js'
import { profileOf, sameProfile } from '../core/color-profile.js'

function bounded(l, allowShadow = false) {
  return l.id != null && l.canvas && Number.isInteger(l.left) && Number.isInteger(l.top) &&
    !l.children && (!l.effects || allowShadow) && !l.knockout && !l.artboard && !l.clipping && !l.vectorMask &&
    !l.vectorStroke && !l.vectorFill && !l.adjustment && !l.placedLayer && !l.effectMaskPart &&
    !l.pageGrain && !l.gradientPhase && !l.patternSampling && !l.channelBlendingRestrictions?.length &&
    !l.realMask && !l.mask?.fromVectorData && !l.mask?.userMaskFeather && !l.mask?.readCoverage &&
    !l.forceVector && (l.blendMode === 'normal' || l.blendMode === 'multiply') &&
    !blendIf(l.blendingRanges, false, false, 8) && (l.type === 'pixel' || l.type === 'text')
}
const bounds = l => boxFor(l.left,l.top,l.canvas.width,l.canvas.height)
const round = n => Math.round(n/255)
// Source-over for byte samples. Round the alpha before normalizing the
// visible source. Multiply rounds its overlap before the exposed part.
function paintBytes(target, src, pitch, offset, box, hit, mask, weight, multiply) {
  for (let y = 0; y < hit.h; y++) {
    let i = offset + y * pitch * 4
    let j = ((hit.y - box.y + y) * box.w + hit.x - box.x) * 4
    let m = y * hit.w
    for (let x = 0; x < hit.w; x++, i+=4, j+=4, m++) {
      let s = src[i+3]
      if (!s) continue
      if (mask) s = Math.round(mask[m] * s)
      if (weight!==255) s = round(s * weight)
      if (!s) continue
      if (s === 255 && !multiply) {
        target[j] = src[i]; target[j+1] = src[i+1]; target[j+2] = src[i+2]; target[j+3] = 255
        continue
      }
      const d = target[j+3], a = s + round(d * (255-s))
      if (multiply && d) {
        let t = Math.round(255 * (a-d) / a)
        for(let k=0;k<3;k++){
          let b=target[j+k],v=src[i+k],c=round(b*v)
          const mid=round(b*(255-s) + c*s)
          target[j+k]=round(mid*(255-t)+v*t)
        }
      } else {
        let t = Math.round(255 * s / a)
        for(let k=0;k<3;k++)target[j+k]=round(target[j+k]*(255-t)+src[i+k]*t)
      }
      target[j+3]=a
    }
  }
}

function pixels(doc, layer, dst, b, hit) {
  const data = straightData(layer.canvas) || capturedData(layer.canvas)
  const offset = data ? ((hit.y-layer.top)*data.width+hit.x-layer.left)*4 : 0
  const src = data?.data || readPixels(layer.canvas,layer.left,layer.top,hit).data
  const ma = layer.mask && maskPlane(layer, {...hit,depth:8,typeDoc:doc})
  const opacity = Math.round((layer.opacity??1)*255), fill = Math.round((layer.fillOpacity??1)*255)
  const weight = round(opacity*fill)
  const multiply = layer.blendMode==='multiply'
  if(!weight)return
  paintBytes(dst,src,data?.width??hit.w,offset,b,hit,ma,weight,multiply)
}

// A full-opacity pass-through group without masks has no compositing
// boundary. Only flatten it when *all* children qualify for byte blending.
function collect(rows, list) {
  for (const layer of rows) {
    if (layer.children) {
      if (layer.blendMode!=='pass through'||layer.opacity!==1||(layer.fillOpacity??1)!==1||
        layer.clipping||layer.mask||layer.realMask||layer.vectorMask||layer.knockout||
        layer.effects||layer.artboard||layer.channelBlendingRestrictions?.length) return false
      if (!layer.hidden && !layer.outsideClip && !collect(layer.children,list)) return false
    } else if (bounded(layer)) list.push(layer)
    else return false
  }
  return true
}
function draw(doc,ctx,b,rows,cache) {
  const overlap=[]
  let native=!rows
  if (rows) for (const l of rows) {
    if (l.hidden || l.opacity===0 || l.outsideClip) continue
    const r=intersection(b,bounds(l))
    if (!r)continue
    if (l.type!=='pixel') {native=true;break}
    overlap.push([l,r])
  }
  if(native){
    const patch=renderRegion(doc,{x:b.x,y:b.y,width:b.w,height:b.h})
    ctx.clearRect(b.x,b.y,b.w,b.h)
    ctx.drawImage(patch,b.x,b.y)
    return
  }
  const p=ctx.createImageData(b.w,b.h)
  if (cache) {
    for (let y=0; y<b.h; y++) {
      const a=((b.y+y)*doc.width+b.x)*4
      p.data.set(cache.subarray(a,a+b.w*4),y*b.w*4)
    }
  }
  for (const [l,r] of overlap) pixels(doc,l,p.data,b,r)
  ctx.putImageData(p,b.x,b.y)
}

// Hold a single lower stack for the lifetime of one drag on a dense
// raster. Byte samples retain exact RGB at translucent boundaries.
function below(doc, rows, gesture, page) {
  if (!gesture || rows.at(-1)?.id!==gesture.src.id || rows.length<3 ||
      page.w*page.h>12_000_000 || rows.some(l=>l.type!=='pixel')) return
  if (gesture.lowerPixels) return gesture.lowerPixels
  const stack=rows.slice(0,-1)
  const work=stack.reduce((sum,l)=>sum+l.canvas.width*l.canvas.height,0)
  if(work<2*page.w*page.h)return
  const data=new Uint8ClampedArray(page.w*page.h*4)
  for(const l of stack){
    if(l.hidden || l.opacity===0 || l.outsideClip) continue
    const hit=intersection(page,bounds(l))
    if(hit)pixels(doc,l,data,page,hit)
  }
  gesture.lowerPixels=data
  return data
}

// Translation does not move unrelated pixels. Include the full area in
// which a drop shadow can read its source. Other layer styles, displaced
// masks and linked layers with additional movement take the reference path.
function movingBounds(l,doc) {
  if (!l || !l.canvas || !['pixel','text'].includes(l.type) || l.vectorFill ||
      l.forceVector || l.vectorStroke || l.placedLayer || l.knockout || l.clipping ||
      l.patternSampling || l.gradientPhase || l.pageGrain || !Number.isInteger(l.left) ||
      !Number.isInteger(l.top)) return
  let pad=0
  if(hasStyles(l.effects)){
    if(Object.keys(l.effects).some(k=>!['scale','dropShadow','disabled'].includes(k)))return
    pad=styleReach(l.effects,doc)+2
  }
  return boxFor(l.left-pad,l.top-pad,l.canvas.width+2*pad,l.canvas.height+2*pad)
}
function stationary(a,b){
  return a.length===b.length && a.every((l,i)=>{
    const other=b[i]
    return l.id===other.id && l.canvas===other.canvas && l.left===other.left && l.top===other.top &&
      l.hidden===other.hidden && l.mask===other.mask && l.vectorMask===other.vectorMask &&
      l.opacity===other.opacity && l.blendMode===other.blendMode && l.fillOpacity===other.fillOpacity &&
      l.effects===other.effects && l.adjustment===other.adjustment &&
      (!l.children || (other.children && stationary(l.children,other.children)))
  })
}
function localStack(rows){
  return rows.every(l=>!l.clipping && !l.knockout && !l.artboard && !l.pageGrain &&
    (!l.adjustment || ['vibrance','invert','brightness/contrast','hue/saturation','levels','curves'].includes(l.adjustment.type)) &&
    (!l.children || (!hasStyles(l.effects) && localStack(l.children))))
}
function strokeTiles(doc, stroke) {
  const source = stroke.sourceDoc
  if (source?.recompose !== true || doc.recompose !== true || !stroke.stream?.map.size ||
      stroke.opInk.op !== 'stroke' || stroke.mask || stroke.alpha >= 0 || !localStack(doc.layers)) return
  const id = stroke.opInk.id
  const before = source.layers.find(l => l.id === id), after = doc.layers.find(l => l.id === id)
  if (!before || !after || !bounded(before,true) || !bounded(after,true) ||
      before.type !== 'pixel' || before.mask !== after.mask || before.effects !== after.effects ||
      !stationary(source.layers.filter(l=>l!==before),doc.layers.filter(l=>l!==after))) return
  if (hasStyles(after.effects)) {
    if (!movingBounds(after,doc)) return
    // Adjacent shadow footprints overlap. Render one padded rectangle to
    // avoid computing their shared blur repeatedly while a pen lifts.
    const pad = styleReach(after.effects,doc)+2
    let x=doc.width,y=doc.height,right=0,bottom=0
    for(const t of stroke.stream.map.values()) {
      x=Math.min(x,t.x-pad); y=Math.min(y,t.y-pad)
      right=Math.max(right,t.x+t.w+pad); bottom=Math.max(bottom,t.y+t.h+pad)
    }
    const hit=intersection(boxFor(0,0,doc.width,doc.height),boxFor(x,y,right-x,bottom-y))
    if(!hit || hit.w*hit.h>4_000_000)return
    return [hit]
  }
  return stroke.stream.map.values()
}
function moveFrame(doc,gesture,page) {
  if (!gesture) return
  const prev=gesture.previousFrame
  gesture.previousFrame=undefined
  const op=gesture.op?.[0]
  if (gesture.kind!=='move' || op?.target!=='layers' || op.copy ||
      op.ids && (op.ids.length!==1 || op.ids[0]!==gesture.src.id)) return
  const l=doc.layers.find(layer=>layer.id===gesture.src.id)
  const current=movingBounds(l,doc)
  if (!current || !localStack(doc.layers)) return
  const others=doc.layers.filter(row=>row!==l)
  gesture.previousFrame={bounds:current,others}
  if(!prev || !stationary(others,prev.others)){
    gesture.lowerPixels=null
    return page
  }
  const last=prev.bounds
  const x=Math.min(last.x,current.x),y=Math.min(last.y,current.y)
  return intersection(page,boxFor(x,y,Math.max(last.x+last.w,current.x+current.w)-x,
    Math.max(last.y+last.h,current.y+current.h)-y))
}

export function editPreview(doc,picture,gesture) {
  if (doc.mode!=='RGB' || ![8,16].includes(doc.depth) || !doc.recompose ||
      picture.width!==doc.width || picture.height!==doc.height || doc.duotone ||
      doc.fixedChannels || doc.artboards || doc.flattened || doc.missingLayers ||
      !sameProfile(sourceProfile(doc),profileOf('srgb'))) return false
  const rows=[]
  const flat=collect(doc.layers,rows)
  if (doc.recompose.areas) {
    if (!flat || !doc.composite || doc.layers.length!==doc.baseCount || doc.depth!==8) return false
    const {width,height}=doc
    let x=width,y=height,right=0,bottom=0
    for (const rect of doc.recompose.areas) {
      x=Math.min(x,rect.x);y=Math.min(y,rect.y)
      right=Math.max(right,rect.x+rect.w);bottom=Math.max(bottom,rect.y+rect.h)
    }
    const ctx=picture.getContext('2d')
    ctx.clearRect(0,0,width,height)
    ctx.drawImage(doc.composite,0,0)
    if(right>x && bottom>y) draw(doc,ctx,boxFor(x,y,right-x,bottom-y))
    return true
  }
  // A single raster has the same display pixels as its own canvas. Avoid
  // allocating a full-size intermediate just to draw it a second time.
  // Use the canvas directly so translucent edges round like the compositor.
  const single=doc.layers.length===1 && doc.layers[0]
  const page=boxFor(0,0,doc.width,doc.height)
  const tiles=gesture?.painting && strokeTiles(doc,gesture)
  if(single && !single.mask && single.blendMode==='normal' &&
      single.opacity===1 && (single.fillOpacity??1)===1 && doc.depth===8) {
    if(!flat || single.type!=='pixel' || !bounded(single) || single.canvas===picture)return false
    const ctx=picture.getContext('2d')
    for(const b of tiles || [page]) {
      ctx.clearRect(b.x,b.y,b.w,b.h)
      const r=intersection(b,bounds(single))
      if(r && !single.hidden && !single.outsideClip)
        ctx.drawImage(single.canvas,r.x-single.left,r.y-single.top,r.w,r.h,r.x,r.y,r.w,r.h)
    }
    return true
  }
  const fast=flat && doc.depth===8 && rows.every(l=>{
    const p=straightData(l.canvas)||capturedData(l.canvas)
    return !p || (p.data.BYTES_PER_ELEMENT===1 && p.width===l.canvas.width && p.height===l.canvas.height)
  })
  if(tiles) {
    const ctx=picture.getContext('2d')
    for(const tile of tiles) draw(doc,ctx,tile,fast ? rows : null)
    return true
  }
  const region=moveFrame(doc,gesture,page)
  if(!fast && (!region || region===page))return false
  const r=region||page
  const ctx=picture.getContext('2d')
  const cache=fast && region && below(doc,rows,gesture,page)
  const list=fast ? (cache ? [rows.at(-1)] : rows) : null
  const step=512
  for(let y=r.y;y<r.y+r.h;y+=step)for(let x=r.x;x<r.x+r.w;x+=step)
    draw(doc,ctx,boxFor(x,y, Math.min(r.x+r.w-x,step),Math.min(r.y+r.h-y,step)),list,cache)
  return true
}
