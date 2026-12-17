async page=>{
 page.setDefaultTimeout(10000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const q=s=>page.locator(s),click=s=>q(s).click(),press=k=>page.keyboard.press(k)
 const root='output/area-native/'
 const assert=(ok,why)=>{if(!ok)throw Error(why+' '+errors.join(' '))}
 const show=async file=>{
  await q('#files').setInputFiles(root+file)
  await q('.tab.active').filter({hasText:file.split('/').at(-1)}).waitFor()
  await q('#rows .layer .name').filter({hasText:/^Pixels$/}).click()
 }
 const save=async file=>{
  const req=page.waitForEvent('download',{timeout:18000})
  await click('header [data-action=save]')
  if(await q('#modal .primary').isVisible())await click('#modal .primary')
  await(await req).saveAs(root+file)
 }
 const channel=(panel,key)=>q('.'+panel+'Panel [data-ink-axis="'+key+'"]')
 const set=async(panel,k,v)=>channel(panel,k).fill(String(v))
 const commit=panel=>click('.'+panel+'Panel [data-commit]')
 await page.goto('http://127.0.0.1:4317/')
 await q('.layer.active').waitFor()
 for(const mode of ['cmyk','lab']){
  const pressMode=mode==='cmyk', axis=pressMode?'k':'a'
  await show('edited/input/edge-area-'+mode+'16-classic.psd')
  await press('Shift+F5')
  await q('.fillPanel [name=content]').selectOption('color')
  await set('fill',axis,148)
  await commit('fill')
  assert(await q('.fillPanel .warn').isVisible(),'must reject invalid channel')
  await click('.fillPanel [data-ink-preset]')
  if(!pressMode)await set('fill','l',52.73)
  await set('fill',axis,pressMode?78.42:103.85)
  await q('.fillPanel').screenshot({path:root+'paint-'+mode+'.png'})
  await commit('fill')
  await q('.fillPanel').waitFor({state:'hidden'})
  await press('Control+z')
  await press('Control+Shift+z')
  await save('fill-'+mode+'.psd')
  await show('fill-'+mode+'.psd')
  await press('g')
  await q('[data-area=mode]').selectOption('raster')
  await click('.gradientSwatch')
  await click('.gradientPanel [data-ramp="0"]')
  await click('.gradientPanel [data-ink-preset]')
  if(!pressMode)await set('gradient','l',52)
  await set('gradient',axis,pressMode?94.5:105)
  await click('.gradientPanel [data-rampact=next]')
  await click('.gradientPanel [data-ink-preset]')
  if(!pressMode)await set('gradient','l',88)
  await set('gradient',axis,pressMode?5.5:-105)
  await commit('gradient')
  await q('[data-area=method]').selectOption('classic')
  await q('[data-area=dither]').uncheck()
  const p=await q('#picture').boundingBox(),y=p.y+p.height/2
  await page.mouse.move(p.x+p.width*.15,y)
  await page.mouse.down()
  await page.mouse.move(p.x+p.width*.85,y,{steps:8})
  await page.mouse.up()
  await press('v')
  assert(await q('#rows .layer').count()===3,'raster should not add a layer')
  await save('ramp-'+mode+'.psd')
  await show('ramp-'+mode+'.psd')
 }
 assert(errors.length===0,'page errors')
 return {errors}
}
