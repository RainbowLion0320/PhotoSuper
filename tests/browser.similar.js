async page=>{
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(9500)
 const root='output/similar-native/'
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
 const menu=async k=>{
  await click('[data-menu="选择"]')
  await click('#menu [data-action="sel:'+k+'"]')
 }
 const seed=async()=>{
  await menu('load')
  await q('#modal [name=src]').selectOption('channel:0')
  await click('#modal .primary')
  await q('#selStatus').waitFor()
 }
 const selected=()=>q('#selStatus').innerText()
 const panel=q('.selectionPanel')
 const field=k=>panel.locator('[name='+k+']')
 const action=k=>panel.locator('[data-action='+k+']')
 const ready=()=>panel.locator('[data-action=apply]:enabled').waitFor()
 const start=async()=>{await menu('match');await ready()}
 const set=async(method,tol,aa,output='selection')=>{
  await field('method').selectOption(method)
  await field('colorMatch').selectOption('photoshop')
  await field('merged').uncheck()
  await field('antialias').setChecked(aa)
  await field('output').selectOption(output)
  await field('tolerance').fill(String(tol))
  await ready()
 }
 const ok=async()=>{
  await action('apply').click()
  await panel.waitFor({state:'detached'})
 }
 const store=async label=>{
  await menu('save')
  await q('#modal [name=name]').fill(label)
  await click('#modal .primary')
 }
 await page.goto('http://127.0.0.1:4317/')
 await q('.layer.active').waitFor()
 const modes=['rgb8','rgb32','grayscale16','lab16','cmyk8','cmyk16']
 for(const mode of modes){
  const ext=mode.endsWith('16')?'.psb':'.psd'
  await open('edge-similar-'+mode+ext)
  await seed()
  const before=await selected()
  await start()
  if(mode==='rgb8'){
   await field('colorMatch').selectOption('channels')
   await field('tolerance').fill('0')
   await ready()
   assert(await field('antialias').isDisabled(),'exact AA')
   await field('tolerance').fill('300')
   assert(await action('apply').isDisabled(),'bad tolerance')
   await field('view').selectOption('mask')
   assert(await action('apply').isDisabled(),'view must not bypass validation')
   await action('reset').click()
   await ready()
   await field('size').fill('0')
   await action('apply').and(panel.locator(':disabled')).waitFor()
   await field('size').fill('32')
   await ready()
   const beforeView=await q('.selStats').innerText()
   await field('opacity').fill('70')
   await field('view').selectOption('mask')
   assert(await q('.selStats').innerText()===beforeView,'view retains the selection')
   await field('view').selectOption('overlay')
   const hint=await action('seed').boundingBox()
   await page.mouse.move(hint.x+12,hint.y+8)
   await page.mouse.down()
   assert((await q('.selStats').innerText()).includes(before),'seed comparison')
   await page.mouse.up()
   const stats=await q('.selStats').innerText()
   await action('add').click()
   const art=await q('.selArt canvas').boundingBox()
   await page.mouse.click(art.x+art.width/8,art.y+art.height/8)
   await ready()
   assert(!(await action('undo').isDisabled()),'painted seed')
   await action('undo').click()
   assert(await q('.selStats').innerText()===stats,'undo sampling')
   await key('Escape')
   assert(await selected()===before,'cancel')
   await start()
  }
  await set('similar',25,false)
  const stats=await q('.selStats').innerText()
  await ok()
  assert(stats.includes(await selected()),'preview selection '+mode)
  await key('Control+z')
  assert(await selected()===before,'undo '+mode)
  await menu('similar')
  assert(stats.includes(await selected()),'same settings '+mode)
  await store('Direct')
  await seed()
  await start()
  await set('grow',32,true,'channel')
  if(mode==='cmyk8')await panel.screenshot({path:root+'match.png'})
  await ok()
  await seed()
  await start()
  await set('similar',25,false,'mask')
  await ok()
  await save('browser-'+mode+ext)
 }
 assert(!errors.length,'errors')
 return {modes:modes.length}
}
