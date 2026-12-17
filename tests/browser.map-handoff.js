async page=>{
 page.setDefaultTimeout(9000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const root='output/map-inks/'
 const q=s=>page.locator(s),click=s=>q(s).click(),key=k=>page.keyboard.press(k)
 const check=(v,m)=>{if(!v)throw Error(m+' '+errors.join(' '))}
 const f=k=>q('#modal [name='+k+']')
 const save=async(name,trigger)=>{
  const response=page.waitForEvent('download',{timeout:18000})
  await trigger()
  const dl=await response
  await dl.saveAs(root+name)
 }
 const open=async(label)=>{
  const file='edge-map-ink-'+label+'.psd'
  await q('#files').setInputFiles(root+'returned/'+file)
  await q('.tab.active').filter({hasText:file}).waitFor()
 }
 const copy=async()=>{
   await key('Control+Shift+s')
   await q('.tiffLayout').waitFor()
 }
 await page.goto('http://127.0.0.1:4317/')
 await q('.layer.active').waitFor()
 for(const m of ['cmyk8','cmyk16']){
   await open(m)
   await click('#layerActions [data-action=newLayer]')
   if(m==='cmyk8'){
     await key('Control+s')
     await click('#modal [data-ink-copy]')
     await q('.tiffLayout').waitFor()
   }else await copy()
   const checkbox=f('photoshopInks')
   check(!(await checkbox.isChecked()),'off by default')
   check((await q('[data-ink-copy]').innerText()).includes('3 个分量'),'impact')
   await checkbox.check()
   await f('appearance').check()
   check(!await checkbox.isVisible(),'flat')
   await f('appearance').uncheck()
   await f('format').selectOption('tif')
   check(!await checkbox.isVisible(),'TIFF')
   await f('format').selectOption('alternate')
   check(await checkbox.isChecked(),'retain choice')
   if(m==='cmyk16'){
     await f('photoshop16').check()
     await q('#modal').screenshot({path:root+'handoff.png'})
   }
   check((await q('[data-summary]').innerText()).includes('0.01%'),'scope')
   await save('browser-aligned-'+m+'.psb',()=>click('#modal [type=submit]'))
   await q('#modal[open]').waitFor({state:'hidden'})
   check((await q('.tab.active').innerText()).includes('•'),'unsaved master')
   await save('browser-original-'+m+'.psd',async()=>{
     await key('Control+s')
     if(await q('#modal[open] .primary').isVisible())await click('#modal .primary')
   })
 }
 await open('rgb8')
 await copy()
 check(!(await f('photoshopInks').count()),'RGB')
 await key('Escape')
 check(!errors.length,'page errors')
 return {errors}
}
