import { surface } from '../core/surface.js'
import { selectionOverlay } from '../core/selection-preview.js'
import { shapeSelection } from '../core/selection-shape.js'
import { combineSelection } from '../core/selection-mask.js'

// A view onto the document, never a scaled source of editing coordinates.
// Overlay textures are tight to the selection. Pointer input paints only the
// viewport until release, even for large artwork.
export function inpaintView(canvas, base, events) {
  const ctx = canvas.getContext('2d')
  let source = base, selection, overlay, shown, crop, result, original = false, packet
  let tool = 'smart', size = 44, drag, locked = false, keyPan = false, over
  let x, y, scale, fit, w, h, dpr, raf
  const divider = canvas.parentElement.querySelector('.ip-divider')
  let split = false, fraction = .5
  const clamp = (v,a,b) => Math.max(a,Math.min(b,v))
  const zone = e => {
    const bounds = canvas.getBoundingClientRect()
    return [e.clientX-bounds.left,e.clientY-bounds.top]
  }
  const map = ([u,v]) => [
    clamp((u-x)/scale,0,source.width-.001),
    clamp((v-y)/scale,0,source.height-.001),
  ]
  const brush = k => k==='add'||k==='subtract'
  function rect(points) {
    const [a,b] = points[0], [c,d] = points.at(-1)
    const x=Math.floor(Math.min(a,c)), y=Math.floor(Math.min(b,d))
    return {x,y,width:Math.ceil(Math.max(a,c))-x,height:Math.ceil(Math.max(b,d))-y}
  }
  function layout() {
    const r = canvas.getBoundingClientRect()
    if (!r.width || !r.height) return
    w=r.width; h=r.height
    dpr = Math.min(2,window.devicePixelRatio || 1)
    canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr)
    fit=Math.min((w-30)/source.width,(h-30)/source.height)
    reset()
  }
  function reset() {
    scale=fit
    x=(w-source.width*scale)/2
    y=(h-source.height*scale)/2
    draw()
  }
  function moveDivider(value) {
    fraction=clamp(value,0,1)
    divider.style.left=(100*fraction)+'%'
    divider.setAttribute('aria-valuenow',Math.round(fraction*100))
    draw()
  }
  const placeDivider = e => moveDivider(zone(e)[0]/w)
  divider.onpointerdown = e => {
    if(e.button!==0)return
    e.stopPropagation()
    divider.setPointerCapture(e.pointerId)
    placeDivider(e)
  }
  divider.onpointermove = e => { if(divider.hasPointerCapture(e.pointerId))placeDivider(e) }
  divider.ondblclick = () => moveDivider(.5)
  divider.onkeydown = e => {
    const n=e.shiftKey ? .1 : .01
    const targets={Home:0,End:1,ArrowLeft:fraction-n,ArrowRight:fraction+n}
    if(!Object.hasOwn(targets,e.key))return
    e.preventDefault();e.stopPropagation()
    moveDivider(targets[e.key])
  }
  function zoom(value, u=w/2,v=h/2) {
    const next=clamp(value,fit*.65,Math.max(12,fit*3))
    x=u-(u-x)*next/scale; y=v-(v-y)*next/scale; scale=next
    contain()
    draw()
  }
  function contain() {
    x=clamp(x, Math.min(24,w/3)-source.width*scale,w-24)
    y=clamp(y, Math.min(24,h/3)-source.height*scale,h-24)
  }
  function dash(r,tint=false) {
    const {x,y,width,height} = r
    ctx.lineWidth=1.5/scale
    ctx.strokeStyle='#071713c9'
    ctx.strokeRect(x,y,width,height)
    ctx.strokeStyle=tint?'#8fffd7':'#fff'
    ctx.setLineDash([5/scale,4/scale])
    ctx.strokeRect(x,y,width,height)
    ctx.setLineDash([])
    if(tint){
      ctx.fillStyle='#46edb536'
      ctx.fillRect(x,y,width,height)
    }
  }
  function draw() {
    if (!w || raf) return
    raf=requestAnimationFrame(()=>{
      raf=0
      events.zoom(Math.round(scale*100))
      ctx.setTransform(dpr,0,0,dpr,0,0)
      ctx.clearRect(0,0,w,h)
      ctx.save()
      ctx.translate(x,y); ctx.scale(scale,scale)
      ctx.imageSmoothingEnabled=scale < 3
      ctx.imageSmoothingQuality='high'
      ctx.beginPath()
      ctx.rect(0,0,source.width,source.height)
      ctx.clip()
      ctx.drawImage(original ? base : source,0,0)
      if (split && result && !original) {
        const line = clamp((fraction*w-x)/scale,0,base.width)
        ctx.save()
        ctx.beginPath();ctx.rect(0,0,line,base.height);ctx.clip()
        ctx.clearRect(0,0,base.width,base.height)
        ctx.drawImage(base,0,0)
        ctx.restore()
      }
      if (!original && !result && !packet) {
        if (crop) {
          ctx.fillStyle='rgba(12,15,17,.5)'
          ctx.beginPath()
          ctx.rect(0,0,base.width,base.height)
          ctx.rect(crop.x,crop.y,crop.width,crop.height)
          ctx.fill('evenodd')
          dash(crop)
        }
        if (shown && overlay) {
          ctx.drawImage(overlay,shown.x,shown.y)
          if (!shown.mask) dash(shown)
        }
        if (drag && !drag.pan) {
          const {points,kind}=drag
          if (brush(kind)) {
            ctx.lineWidth=size
            ctx.strokeStyle=kind==='subtract'?'#ef957cc4':'#78ebc4b5'
            ctx.lineCap=ctx.lineJoin='round'
            ctx.beginPath();ctx.moveTo(...points[0])
            for (const p of points)ctx.lineTo(...p)
            ctx.stroke()
          } else dash(rect(points),true)
        }
        if (over && brush(tool) && !locked) {
          ctx.beginPath();ctx.arc(...map(over),size/2,0,Math.PI*2)
          ctx.lineWidth=2.6/scale;ctx.strokeStyle='#101817aa';ctx.stroke()
          ctx.lineWidth=1.2/scale;ctx.strokeStyle='#fff';ctx.stroke()
        }
      }
      ctx.restore()
    })
  }
  canvas.onwheel = e => {
    e.preventDefault()
    if(!drag)zoom(scale*Math.exp(-Math.sign(e.deltaY)*.18),...zone(e))
  }
  canvas.onpointerdown = e => {
    if (drag || ![0,1].includes(e.button)) return
    const p=zone(e), u=(p[0]-x)/scale, v=(p[1]-y)/scale
    const pan = keyPan || e.button===1 || locked || result || packet || tool==='pan'
    if(!pan && (u<0||v<0||u>=base.width||v>=base.height))return
    e.preventDefault()
    canvas.setPointerCapture(e.pointerId)
    const kind = e.altKey ? 'subtract' : e.shiftKey ? 'add' : tool
    drag={id:e.pointerId,pan,kind,points:[map(p)],dx:p[0]-x,dy:p[1]-y}
    draw()
  }
  canvas.onpointermove = e => {
    over=zone(e)
    if (!drag || e.pointerId!==drag.id) { if(brush(tool))draw();return }
    if(drag.pan){ x=over[0]-drag.dx;y=over[1]-drag.dy;contain() }
    else if(drag.points.length<9999)drag.points.push(map(over))
    draw()
  }
  canvas.onpointerleave = () => { over=null;draw() }
  canvas.onlostpointercapture = canvas.onpointercancel = () => {drag=null;draw()}
  canvas.onpointerup = e => {
    if (!drag || e.pointerId!==drag.id) return
    const {pan,points,kind}=drag
    drag=null;draw()
    if(pan || locked || result || packet)return
    const end = map(zone(e))
    if(points.length>1 || end[0]!==points[0][0] || end[1]!==points[0][1])points.push(end)
    try {
      if (brush(kind)) {
        const stroke=shapeSelection(base,{kind:'brush',points,size})
        events.change(combineSelection(base,selection,stroke,kind))
        return
      }
      const box=rect(points)
      if (box.width*scale<4 && box.height*scale<4) {
        if(kind==='smart') events.identify({x:box.x,y:box.y})
        return
      }
      if (!box.width || !box.height) return
      if (kind==='smart') events.identify(box)
      else events.change(box)
    } catch(error) {events.error(error)}
  }
  const observer = new ResizeObserver(layout)
  observer.observe(canvas)
  function cursor() {
    canvas.style.cursor=locked||keyPan||tool==='pan'||packet||result?'grab':'crosshair'
  }
  return {
    set(s,boundary,display=s) {
      crop=boundary
      selection=s
      if(shown!==display) {
        shown=display
        overlay=shown && selectionOverlay(shown,{...shown,x:0,y:0},{color:'#42efbd',opacity:.54,invert:true})
      }
      draw()
    },
    preview(image) {
      split=false;divider.hidden=true;original=false
      result=image
      source=image||base
      if(packet){packet=null;layout()}
      draw();cursor()
    },
    packet(plan) {
      if(plan){
        packet=surface(plan.width,plan.height)
        const g=packet.getContext('2d'), frame=g.createImageData(plan.width,plan.height)
        frame.data.set(plan.rgba);g.putImageData(frame,0,0)
      } else packet=null
      source=packet||result||base
      layout();cursor()
    },
    split(value) {
      split=value && !!result
      divider.hidden=!split
      const center=selection ? (x+(selection.x+selection.width/2)*scale)/w : .5
      moveDivider(center>.05 && center<.95 ? center : .5)
    },
    compare(value) {
      if(!packet){
        original=value
        divider.hidden=!split || value
        draw()
      }
    },
    reset, zoom:factor=>zoom(scale*factor),
    brush(n){size=n;draw()},
    tool(key){tool=key;cursor();draw()},
    lock(flag){locked=flag;cursor()},
    pan(flag){keyPan=flag;cursor()},
    close(){observer.disconnect();cancelAnimationFrame(raf);canvas.width=canvas.height=1},
  }
}
