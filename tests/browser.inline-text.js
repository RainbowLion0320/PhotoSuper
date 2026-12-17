async page=>{
 page.setDefaultTimeout(11000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const q=s=>page.locator(s),key=s=>page.keyboard.press(s)
 const assert=(ok,msg)=>{if(!ok)throw Error(msg)}
 const folder='output/playwright/'
 await page.setViewportSize({width:1440,height:920})
 await page.goto('http://127.0.0.1:4317')
 await q('.layer.active').waitFor()
 const open=async name=>{
  await q('#files').setInputFiles(folder+name+'.psd')
  await q('.tab.active:has-text("'+name+'.psd")').waitFor()
 }
 const snap=name=>page.screenshot({path:folder+'inline-'+name+'.png'})
 const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))
 const info=()=>q('#picture').evaluate(c=>{
  const g=c.getContext('2d'),p=g.getImageData(0,0,c.width,c.height).data
  let n=0,max=0,right=0,bottom=0,first=null
  for(let i=0;i<p.length;i+=4){
    const x=i/4%c.width,y=Math.floor(i/4/c.width)
    if(p[i]>35){
      n++
      max=Math.max(max,p[i])
      right=Math.max(right,x)
      bottom=Math.max(bottom,y)
      if(!first&&p[i]>100)first={x,y}
    }
  }
  return {n,max,right,bottom,first,hash:c.toDataURL()}
 })
 const tap=async (x,y)=>{
  const b=await q('#picture').boundingBox()
  await page.mouse.click(b.x+b.width*x/720,b.y+b.height*y/264)
 }
 const box=q('dialog.inlineText'),field=q('.inlineText textarea'),font=q('.inlineText select'),size=q('.inlineText [type=number]')
 const closed=()=>box.waitFor({state:'detached'})
 const inside=async sel=>q(sel).evaluate(e=>{
  const r=e.getBoundingClientRect()
  return r.left>=0&&r.top>=0&&r.right<=innerWidth+.1&&r.bottom<=innerHeight+.1&&e.scrollWidth<=e.clientWidth+1
 })
 await open('inline')
 const base=await info()
 assert(base.first && base.max<225,'fixture '+JSON.stringify([base.n,base.max]))
 await key('t')
 const launch=async()=>{
   await tap(base.first.x,base.first.y)
   await field.waitFor()
   assert(await field.inputValue()==='春日 19.90','source text')
   assert(await font.inputValue()==='MicrosoftYaHei','source font')
   assert(+await size.inputValue()===68.5,'fractional size')
 }
 await launch()
 assert((await info()).hash===base.hash,'opening the editor hid type')
 const next='春日 29.80 extra'
 await field.fill(next)
 await frame()
 const live=await info()
 assert(live.hash!==base.hash&&live.n>0,'no preview')
 assert(live.max===base.max&&live.right<=410&&live.bottom<=150,'mask and opacity')
 await snap('live')
 assert(await box.evaluate(e=>e.classList.contains('detached')),'readable input for masked text')
 await q('.inlineText [data-panel]').click()
 assert(await box.evaluate(e=>!e.classList.contains('detached')),'canvas input')
 assert(await field.inputValue()===next,'toggle lost input')
 await q('.inlineText [data-panel]').click()
 await size.fill('4097')
 await q('.inlineText [data-ok]').click()
 await q('.inlineText [role=status]').waitFor()
 assert(await box.isVisible(),'invalid size was accepted')
 await size.fill('68.5')
 await field.focus()
 await key('Escape')
 await closed()
 assert((await info()).hash===base.hash,'cancel changed document')
 await launch()
 await field.evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'春'})))
 await field.fill(next)
 await key('Control+Enter')
 assert(await box.isVisible(),'committed during composition')
 await field.evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'春日'})))
 await key('Control+Enter')
 await closed()
 assert((await info()).hash===live.hash,'commit differs from preview')
 await key('Control+z')
 assert((await info()).hash===base.hash,'history has preview entries')
 await q('#options [data-action=redo]').click()
 assert((await info()).hash===live.hash,'redo differs from preview')
 const save=page.waitForEvent('download',{timeout:20000})
 await q('header [data-action=save]').click()
 await q('#modal .primary').click()
 await (await save).saveAs(folder+'inline-edited.psd')
 await open('inline-edited')
 assert((await info()).hash===live.hash,'reopen differs from preview')
 await key('t')
 await tap(590,215)
 await field.waitFor()
 assert(await field.inputValue()==='新文字','new layer')
 const win=await page.evaluate(()=>/^Win/.test(navigator.platform))
 if(win)assert(await font.inputValue()==='MicrosoftYaHei','Windows default')
 await field.fill('限时特价 29.80')
 await page.setViewportSize({width:390,height:700})
 await frame()
 await snap('small')
 assert(await inside('.inlineBar'),'toolbar overflows')
 assert(await box.evaluate(e=>e.classList.contains('detached')),'small screen did not use panel')
 assert(await field.inputValue()==='限时特价 29.80','resize lost text')
 await page.setViewportSize({width:320,height:600})
 await frame()
 assert(await inside('.inlineBar'),'toolbar exceeds 320px')
 await q('.inlineText [data-advanced]').click()
 await closed()
 assert(await q('.typePanel [name=text]').inputValue()==='限时特价 29.80','advanced lost text')
 assert(!errors.length,errors.join(','))
 return {pixels:live.n,mask:[live.right,live.bottom],peak:live.max,win,errors}
}
