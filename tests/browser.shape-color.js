async page=>{
 const root='output/shape-color/ui/'
 const errors=[]
 page.setDefaultTimeout(5500)
 page.on('pageerror',e=>errors.push(e.message))
 await page.setViewportSize({width:1440,height:900})
 await page.goto('http://127.0.0.1:4317/')
 const q=sel=>page.locator(sel)
 const click=sel=>q(sel).click()
 const check=(ok,why)=>{if(!ok)throw Error(why+' '+errors.join(' '))}
 const panel=q('.shapePanel')
 const open=async file=>{
  await q('#files').setInputFiles(root+file)
  await q('.tab.active:has-text("'+file+'")').waitFor()
 }
 const edit=async name=>{
  await q('#rows .layer .name').filter({hasText:name}).dblclick()
  await panel.waitFor()
 }
 const stroke=()=>click('.shapePanel [data-section=stroke]')
 const field=k=>q('.shapePanel [data-shape-ink]:visible [data-ink-axis='+k+']')
 const val=async k=>+(await field(k).inputValue())
 const set=(k,v)=>field(k).fill(String(v))
 const commit=async()=>{
  await click('.shapePanel [data-commit]')
  await panel.waitFor({state:'hidden'})
 }
 const cancel=()=>click('.shapePanel .actions [data-dismiss]')
 const preset=()=>click('.shapePanel [data-ink-preset]:visible')
 const snapshot=name=>panel.screenshot({path:root+name+'.png'})
 const save=async file=>{
  const req=page.waitForEvent('download')
  await click('header [data-action=save]')
  if(await q('#modal .primary').isVisible())await click('#modal .primary')
  await (await req).saveAs(root+file)
 }
 await q('.layer.active').waitFor()
 for(const mode of ['CMYK','Lab']){
  const press=mode==='CMYK',axis=press?'c':'a',prior=press?83:-33.17,next=press?77.45:-66.19
  await open(mode+'.psd')
  await edit('Legacy')
  const convert=q('.shapePanel [data-ink-convert]:visible button')
  await convert.click()
  check(!(await convert.count()),'conversion still available')
  await commit()
  await edit('Sample')
  check(await val(axis)===prior,'native input')
  await set(axis,press?101:-129)
  await click('.shapePanel [data-commit]')
  check((await q('.shapePanel .warn').textContent()).includes(press?'100':'-128'),'range error')
  await set(axis,next)
  if(press)check((await q('.shapeInks:visible output').textContent()).includes('149.55'),'ink total')
  await snapshot(mode+'-values')
  await q('.shapePanel [name=method]').selectOption('gradient')
  await q('.shapePanel [name=method]').selectOption('color')
  check(await val(axis)===next,'changing tabs altered draft')
  await stroke()
  await preset()
  check(press?await val('k')===100:await val('a')===0&&await val('b')===0,'preset')
  await snapshot(mode+'-stroke')
  await commit()
  await click('#options [data-action=undo]')
  await edit('Sample')
  check(await val(axis)===prior,'undo')
  await cancel()
  await click('#options [data-action=redo]')
  await edit('Sample')
  check(await val(axis)===next,'redo')
  await q('.shapePanel [name=color]').fill('#447766')
  check(await val(axis)!==next,'picker did not update values')
  await cancel()
  const copy=mode+'-edited.psd'
  await save(copy)
  await open(copy)
  await edit('Sample')
  check(await val(axis)===next,'reopen fill')
  await stroke()
  check(press?await val('k')===100:await val('l')===65&&await val('b')===0,'reopen stroke')
  await cancel()
  await edit('Legacy')
  check(!(await convert.count()),'lost legacy conversion')
  await cancel()
 }
 check(!errors.length,'page error')
 return {errors,documents:2}
}
