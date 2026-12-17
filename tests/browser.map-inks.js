async page=>{
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(10500)
 const root='output/map-inks/'
 const q=s=>page.locator(s),click=s=>q(s).click()
 const check=(ok,msg)=>{if(!ok)throw Error(msg+' '+errors.join(' '))}
 const panel=q('.mapPanel')
 const field=k=>panel.locator('[name="'+k+'"]')
 const axis=k=>panel.locator('[data-ink-axis="'+k+'"]')
 const edit=async()=>{
   await click('[data-menu=图层]')
   await click('#menu [data-action=editAdjustment]')
   await panel.waitFor()
 }
 const set=async(f,v)=>{await f.fill(String(v));await f.blur()}
 const open=async file=>{
   await q('#files').setInputFiles(root+(file.includes('rgb32')?'direct-rgb32.psd':'input/'+file))
   await q('.tab.active').filter({hasText:file.includes('rgb32')?'direct-rgb32.psd':file}).waitFor()
   await q('#rows .layer .name').filter({hasText:/^Ramp$/}).click()
   await edit()
 }
 const save=async f=>{
   const wait=page.waitForEvent('download',{timeout:18000})
   await click('header [data-action=save]')
   if(await q('#modal .primary').isVisible())await click('#modal .primary')
   await(await wait).saveAs(root+f)
 }
 const result=[]
 await page.goto('http://127.0.0.1:4317/')
 await q('.layer.active').waitFor()
 for(const mode of ['cmyk16','lab8','rgb16','rgb32','cmyk8','lab16','rgb8']){
   const ext=mode.endsWith('16')?'.psb':'.psd'
   const rgb=mode.startsWith('rgb')
   const press=mode.startsWith('cmyk')
   const k=press?'k':'a'
   const target=press?17.36:-89.31
   await open('edge-map-ink-'+mode+ext)
   const original=await field('color').inputValue()
   if(!rgb){
     check(+await axis(k).inputValue()===(press?1.23:72.84),'axis '+mode)
     await set(axis(k),150)
     await click('.mapPanel [data-commit]')
     check(await panel.isVisible(),'bad range')
     await set(axis(k),press?1.23:72.84)
   }
   await set(field('location'),75)
   await set(field('midpoint'),37)
   if(rgb){
     await set(field('color'),'#af5248')
     const color=await field('color').inputValue()
     check(Math.abs(parseInt(color.slice(1,3),16)-175)<=2,'profile '+mode+' '+color)
   }else{
     await set(axis(k),target)
     await click('.mapPanel [data-rampact=previous]')
     check(+await axis(k).inputValue()===(press?1.24:1.28),'neighbour '+mode)
     await click('.mapPanel [data-rampact=next]')
     check(+await axis(k).inputValue()===target,'edit retained '+mode)
   }
   const after=await field('color').inputValue()
   if(['cmyk16','rgb16','lab8'].includes(mode))await panel.screenshot({path:root+'panel-'+mode+'.png'})
   await click('.mapPanel [data-commit]')
   await panel.waitFor({state:'detached'})
   await edit()
   await click('.mapPanel [data-rampact=next]')
   check(+await field('midpoint').inputValue()===37,'midpoint '+mode)
   if(!rgb)check(+await axis(k).inputValue()===target,'reopen '+mode)
   await click('.mapPanel .actions [data-dismiss]')
   await save('browser-'+mode+ext)
   result.push({mode,original,after})
 }
 check(!errors.length,'browser')
 return result
}
