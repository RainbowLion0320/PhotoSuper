async page=>{
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(9500)
 const root='output/wand-native/'
 const q=s=>page.locator(s),click=s=>q(s).click(),key=k=>page.keyboard.press(k)
 const assert=(ok,msg)=>{if(!ok)throw Error(msg+' '+errors.join(' '))}
 const open=async file=>{
  await q('#files').setInputFiles(root+'input/'+file)
  await q('.tab.active').filter({hasText:file}).waitFor()
  await q('#rows .layer .name').filter({hasText:/^Canvas$/}).click()
 }
 const save=async file=>{
  const pending=page.waitForEvent('download',{timeout:18000})
  await click('header [data-action=save]')
  if(await q('#modal .primary').isVisible())await click('#modal .primary')
  await(await pending).saveAs(root+file)
 }
 const point=async(x,y)=>{
  const b=await q('#picture').boundingBox()
  await page.mouse.click(b.x+b.width*(x+.5)/337,b.y+b.height*(y+.5)/233)
 }
 const field=async(selector,value)=>{
  await q(selector).fill(String(value))
  await q(selector).press('Tab')
 }
 const wand=key=>'#context [data-sel="'+key+'"]'
 const paint=key=>'#context [data-area="'+key+'"]'
 const exact=async lookup=>{
  await q(lookup('colorMatch')).selectOption('channels')
  await field(lookup('tolerance'),0)
  await q(lookup('contiguous')).check()
  await q(lookup('antialias')).check()
 }
 const size=()=>q('#selStatus').innerText()
 const active=()=>q('#rows .layer .name').filter({hasText:/^Canvas$/}).click()
 await page.goto('http://127.0.0.1:4317/')
 await q('.layer.active').waitFor()
 const modes=['cmyk8','lab16','rgb16','grayscale32','rgb8','grayscale8']
 for(const mode of modes){
  const ext=mode.endsWith('16')?'.psb':'.psd'
  await open('edge-wand-'+mode+ext)
  await key('w')
  await q(wand('kind')).selectOption('wand')
  await exact(wand)
  await q(wand('sampleSize')).selectOption('3')
  await q(wand('merged')).check()
  await point(12,13)
  assert(await size()==='60 × 56',mode+' native selection '+await size())
  await click('[data-menu="选择"]')
  await click('#menu [data-action="sel:save"]')
  await q('#modal [name=name]').fill('Browser')
  await click('#modal .primary')
  await key('Control+d')
  await click('[data-page=layers]')
  await active()
  await key('e')
  await key('Shift+e')
  await key('Shift+e')
  assert((await q('#currentTool').innerText()).includes('魔术橡皮擦'),'eraser')
  await exact(paint)
  await point(12,13)
  await key('Control+z')
  await key('Control+Shift+z')
  await key('Shift+g')
  await exact(paint)
  await key('d')
  await key('x')
  await point(85,13)
  await save('browser-'+mode+ext)
 }
 assert(!errors.length,'errors')
 return {modes:modes.length}
}
