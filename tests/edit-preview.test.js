import { test } from 'node:test'
import assert from 'node:assert/strict'
import '../cli/engine.js'
import { surface } from '../core/surface.js'
import { applyOperation, createDocument, renderDocument, snapshot } from '../core/document.js'
import { attachData, retainNativeSamples, straightData } from '../core/precision.js'
import { inkStroke } from '../core/ink.js'
import { editPreview } from '../app/edit-preview.js'

const rgba = c => c.getContext('2d').getImageData(0,0,c.width,c.height).data
function generator() {
  let seed = 0x3481b
  const rnd = () => (seed=seed*16807%2147483647)/2147483647
  return (width,height,opaque=false,raw=false) => {
    const c = surface(width,height), ctx=c.getContext('2d')
    const image = ctx.createImageData(width,height)
    for(let i=0;i<image.data.length;i++)
      image.data[i] = i%4===3 && opaque ? 255 : Math.floor(rnd()*256)
    ctx.putImageData(image,0,0)
    if(raw) attachData(c,image)
    return c
  }
}
const identical = (doc,picture,context) => {
  const expected = rgba(renderDocument(doc)), seen = rgba(picture)
  const at = seen.findIndex((v,i)=>v!==expected[i])
  assert.equal(at,-1,context+' at '+at+' got '+seen[at]+' expected '+expected[at])
}

test('accelerated display matches the reference for clipped extents, mask density, fill, opacity and Multiply', () => {
  const samples=generator()
  for (let i=0;i<32;i++) {
    const w = i===0 ? 529 : 41, h = i===1 ? 519 : 27
    const d=createDocument(w,h)
    d.layers[0].canvas=samples(w,h,i%3===0,i%5===0)
    for(let j=0;j<3;j++) {
      applyOperation(d,{op:'image',x:(i+j)%19-9,y:(i+j)%7-3,canvas:samples(w+3,h+2,false,i%3===0)})
      const l=d.layers.at(-1)
      l.blendMode=(i+j)%2 ? 'multiply':'normal'
      if(i%5!==1) l.opacity=((i*89+j*17)%256)/255
      if(i%4) l.fillOpacity=((i*23+j*35)%256)/255
      if(j===1) l.mask={canvas:samples(w-3,h-2,true),left:5,top:-6,
        defaultColor:i%2 ? 0:255,userMaskDensity:i%4 ? 1:.44}
    }
    d.recompose=true
    const pic=surface(w,h)
    assert.equal(editPreview(d,pic),true)
    identical(d,pic,'random '+i)
  }
})

test('drag repaint clears old positions, uses the current lower stack and includes effect reach', () => {
  for (const type of ['dense','group','shadow','adjustment','screen','16bit']) {
    const pixels=generator(), w=328,h=145
    const d=createDocument(w,h,'#2c3440',{depth:type==='16bit'?16:8})
    const middle=applyOperation(d,{op:'image',x:0,y:0,canvas:pixels(w,h,false,true)})
    const id=applyOperation(d,{op:'image',x:183,y:33,canvas:pixels(62,57)})
    if (type==='group') applyOperation(d,{op:'group',ids:[middle],name:'G'})
    if (type==='shadow') applyOperation(d,{op:'effect',id,kind:'dropShadow',size:9,distance:12,opacity:.54})
    if (type==='adjustment') applyOperation(d,{op:'adjustment',kind:'vibrance',settings:{vibrance:55}})
    if (type==='screen') applyOperation(d,{op:'set',id:middle,blendMode:'screen',opacity:.85})
    d.recompose=true
    const gesture={kind:'move',op:[{target:'layers',ids:[id]}],src:d.layers.find(l=>l.id===id)}
    const pic=surface(w,h)
    let rendered=0
    for (const dx of [7, 56, 148, -18, -230, -75, -5]) {
      const next=snapshot(d)
      applyOperation(next,{op:'transform',target:'layers',ids:[id],matrix:[1,0,0,1,dx,Math.round(dx/4)]})
      if(dx===-5) applyOperation(next,{op:'set',id:middle,visible:false})
      if(!editPreview(next,pic,gesture)) {
        const ctx=pic.getContext('2d')
        ctx.clearRect(0,0,w,h)
        ctx.drawImage(renderDocument(next),0,0)
      } else rendered++
      identical(next,pic,type+' dx='+dx)
    }
    assert.ok(rendered>=3,type+' did not exercise partial frames')
    if(type==='dense')assert.ok(gesture.lowerPixels)
  }
})

test('stroke commit repaints every touched tile including the smoothing tail and erasure', () => {
  const samples=generator(),w=520,h=273
  const source=createDocument(w,h,'#132437')
  const id=applyOperation(source,{op:'image',x:0,y:0,canvas:samples(w,h,false,true)})
  source.recompose=true
  for(const kind of ['paint','erase','shadow']) {
    const erase = kind==='erase'
    if(kind==='shadow') applyOperation(source,{op:'effect',id,kind:'dropShadow',size:7,distance:12,opacity:.65})
    const pic=renderDocument(source)
    const opInk={op:'stroke',id,size:34,color:'#359acf',erase,
      points:[[90,42],[130,75],[242,115],[282,140]],brush:{seed:43,smoothing:.75}}
    const stream=inkStroke(source,opInk,false)
    for(const point of opInk.points)stream.add(point)
    stream.finish()
    assert.ok(stream.map.size>=4 && stream.map.size<12)
    const next=snapshot(source)
    applyOperation(next,opInk)
    const stroke={sourceDoc:source,painting:true,stream,opInk,alpha:-1}
    assert.equal(editPreview(next,pic,stroke),true)
    identical(next,pic,kind)
  }
})

test('single-layer display and stroke tiles preserve transparency after a translated raster expands', () => {
  const samples=generator(), w=533, h=265
  for (const [x,y] of [[-3,11],[22,-13],[0,0],[610,0]]) {
    const doc=createDocument(w,h,'#193746')
    const layer=doc.layers[0]
    Object.assign(layer,{left:x,top:y,canvas:samples(w,h,false,true)})
    doc.recompose=true
    const pic=surface(w,h)
    assert.equal(editPreview(doc,pic),true)
    identical(doc,pic,'single '+x)
    for (const erase of [false,true]) {
      const opInk={op:'stroke',id:layer.id,size:25,color:'#ab29cd',erase,
        points:[[84,73],[124,110],[153,117]],brush:{seed:53,smoothing:.36}}
      const stream=inkStroke(doc,opInk,false)
      for (const point of opInk.points) stream.add(point)
      stream.finish()
      const next=snapshot(doc)
      applyOperation(next,opInk)
      assert.equal(editPreview(next,pic,{sourceDoc:doc,painting:true,stream,opInk,alpha:-1}),true)
      identical(next,pic,'one-layer stroke '+x+' '+erase)
    }
    layer.hidden=true
    assert.equal(editPreview(doc,pic),true)
    identical(doc,pic,'hidden single layer')
  }
})

test('untouched merged pixels and unhandled color modes bypass the display shortcut', () => {
  const d=createDocument(26,14,'#254371')
  const pic=renderDocument(d)
  for(const patch of [{recompose:false},{mode:'Lab'},{depth:32},{artboards:true},{fixedChannels:true}])
    assert.equal(editPreview({...d,recompose:true,...patch},pic),false)
})

test('packed sample retention is exact across offsets, expansion, row chunks and translucent edges', () => {
  const before=generator()(517,530,false,true)
  const ctx=before.getContext('2d'), original=straightData(before)
  for (const [x,y] of [[9,5],[-7,-19],[620,0]]) {
    const after=surface(540,539),c=after.getContext('2d')
    c.drawImage(before,x,y)
    c.clearRect(50,48,86,9)
    c.fillStyle='#e2395d'
    c.fillRect(75,44,45,16)
    const expected=rgba(after)
    const visible=ctx.getImageData(0,0,before.width,before.height).data
    for(let v=0;v<before.height;v++)for(let u=0;u<before.width;u++){
      if(u+x<0 || u+x>=after.width || v+y<0 || v+y>=after.height)continue
      const p=4*(v*before.width+u),q=4*((v+y)*after.width+u+x)
      if(visible[p]===expected[q] && visible[p+1]===expected[q+1] &&
        visible[p+2]===expected[q+2] && visible[p+3]===expected[q+3])
        expected.set(original.data.subarray(p,p+4),q)
    }
    retainNativeSamples({canvas:before,left:x,top:y},{canvas:after,left:0,top:0})
    assert.equal(Buffer.compare(Buffer.from(expected),Buffer.from(straightData(after).data)),0)
  }
})
