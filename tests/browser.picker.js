async page=>{
 page.setDefaultTimeout(9500)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const root='output/picker-native/'
 const q=s=>page.locator(s),click=s=>q(s).click(),key=k=>page.keyboard.press(k)
 const code=q('.paintPicker [data-code]'),panel=q('.paintPicker')
 const field=axis=>q('.paintPicker [data-axis="'+axis+'"]')
 const channels=()=>panel.locator('[data-channel]').evaluateAll(fields=>fields.map(i=>Number(i.value)))
 const assert=(ok,why)=>{if(!ok)throw Error(why+' '+errors.join(' '))}
 const open=async f=>{
   await q('#files').setInputFiles(root+'source/'+f)
   await q('.tab.active').filter({hasText:f}).waitFor()
   await q('#rows .layer .name').filter({hasText:/^Canvas$/}).click()
 }
 const save=async file=>{
   const promise=page.waitForEvent('download',{timeout:18000})
   await click('header [data-action=save]')
   if(await q('#modal').isVisible())await click('#modal .primary')
   await(await promise).saveAs(root+file)
 }
 const start=async()=>{
  await click('#colors [data-action=foreColor]')
  await panel.waitFor()
 }
 const ok=async()=>{
  await click('.paintPicker [data-commit]')
  await panel.waitFor({state:'detached'})
 }
 const cancel=()=>click('.paintPicker .actions [data-dismiss]')
 const pickup=async()=>{
  await click('.paintPicker [data-canvas-pick]')
  await q('.paintPicker.sampling').waitFor()
  const p=await q('#picture').boundingBox()
  await page.mouse.move(p.x+p.width/2,p.y+p.height/2)
  await page.mouse.click(p.x+p.width/2,p.y+p.height/2)
  await q('.paintPicker.sampling').waitFor({state:'hidden'})
  assert((await q('.paintPicker .deviceNote').innerText()).includes('原始通道值'),'sampling precision')
 }
 await page.goto('http://127.0.0.1:4317/')
 await q('.layer.active').waitFor()
 await start()
 await code.fill('000000')
 await field('h').fill('210')
 await field('s').fill('100')
 await field('v').fill('100')
 assert((await code.inputValue()).toUpperCase()==='#0080FF','HSB '+await code.inputValue())
 for(const axis of ['r','g','b','s','v','h']){
   await click('.paintPicker [data-fixed="'+axis+'"]')
   const rail=q('[data-map=rail]'),square=q('[data-map=square]')
   await rail.click({position:{x:9,y:112}})
   const r=await square.boundingBox()
   await page.mouse.move(r.x+20,r.y+20)
   await page.mouse.down()
   await page.mouse.move(r.x+r.width*.48,r.y+r.height*.27,{steps:6})
   await page.mouse.up()
   const before=Number(await field(axis).inputValue())
   await rail.press('Shift+ArrowUp')
   assert(Number(await field(axis).inputValue())===before+10,'rail key '+axis)
   await square.press('ArrowLeft')
 }
 await field('r').fill('300')
 await click('.paintPicker [data-commit]')
 assert(await q('.paintPicker .warn').isVisible(),'invalid screen channel')
 await click('.paintPicker [data-original]')
 assert((await code.inputValue()).toUpperCase()==='#FF8354','restore')
 await click('.paintPicker [data-canvas-pick]')
 await key('Escape')
 assert(await code.isVisible(),'cancel sampling without closing')
 await cancel()
 const cases=['display-p3-8','adobe-rgb-8','display-p3-16','srgb-32','display-p3-32','sgray-16']
 for(const name of cases){
  const ext=name.endsWith('16')?'.psb':'.psd'
  const file='edge-picker-'+name+ext
  await open(file)
  await start()
  if(name==='adobe-rgb-8')assert(String(await channels())==='154,83,74','adapt foreground across profiles '+await channels())
  await pickup()
  const original=await channels()
  if(name.endsWith('32'))assert(original[0]<0&&original[2]>1,'preserve HDR '+original)
  await code.fill('af5248')
  if(name==='display-p3-8')assert(String(await channels())==='163,87,76','P3 '+await channels())
  await click('.paintPicker [data-original]')
  await pickup()
  await ok()
  await start()
  assert(String(await channels())===String(original),'restore raw '+name)
  await code.fill('#af5248')
  if(name==='display-p3-16'){
    await panel.screenshot({path:root+'profile.png'})
    await page.setViewportSize({width:1080,height:720})
    const clipped=await panel.evaluate(el=>[el.scrollHeight-el.clientHeight,el.scrollWidth-el.clientWidth])
    assert(Math.max(...clipped)<=1,'picker clipping '+clipped)
    await page.setViewportSize({width:1440,height:930})
  }
  await ok()
  await key('Alt+Backspace')
  await save('browser-'+name+ext)
 }
 assert(!errors.length,'errors')
 return {modes:cases.length,errors}
}
