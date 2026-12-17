async page=>{
 const q=s=>page.locator(s)
 const ok=(v,m)=>{if(!v)throw Error(m)}
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(10000)
 await page.goto('http://127.0.0.1:4317')
 await q('.layer.active').waitFor()
 const dir='output/playwright/'
 const get=async (selector,name)=>{
  const evt=page.waitForEvent('download')
  await q(selector).click()
  await (await evt).saveAs(dir+name)
 }
 const open=async file=>{
  await q('#files').setInputFiles(dir+file)
  await q('.tab.active').filter({hasText:file}).waitFor()
 }
 await open('jpeg-orient.jpg')
 const info=await q('#status').innerText()
 await get('header [data-action=save]','jpeg-oriented.psd')
 await open('jpeg-print.jpg')
 await q('header [data-action=export]').click()
 const f=k=>q('#modal [name='+k+']')
 ok(await f('format').inputValue()==='jpg','JPEG source')
 ok(await f('colorSpace').inputValue()==='document','process space')
 ok(!await f('sampling').isVisible(),'four channel subsampling')
 await f('scale').selectOption('0.5')
 await f('progressive').selectOption('progressive')
 await f('quality').fill('98')
 await f('paths').selectOption('all')
 await page.screenshot({path:dir+'jpeg-dialog.png'})
 await get('#modal .primary','jpeg-cmyk.jpg')
 await open('jpeg-cmyk.jpg')
 await get('header [data-action=save]','jpeg-cmyk.psd')
 await q('[data-menu="文件"]').click()
 await q('#menu [data-action="menu:更多存储格式"]').click()
 await q('#menu [data-action="tiff"]').click()
 await f('compression').selectOption('jpeg')
 ok(await f('layout').isDisabled() && await f('layout').inputValue()==='chunky','TIFF sample order')
 await f('segments').selectOption('64')
 await f('quality').fill('97')
 await get('#modal .primary','jpeg-press.tif')
 await open('jpeg-press.tif')
 ok(await q('header [data-action=save]').innerText().then(x=>x.includes('TIFF')),'reopened TIFF')
 await q('header [data-action=export]').click()
 await f('format').selectOption('jpg')
 await f('colorSpace').selectOption('srgb')
 ok(await f('sampling').isVisible(),'RGB subsampling')
 await f('sampling').selectOption('420')
 await get('#modal .primary','jpeg-web.jpg')
 ok(!errors.length,errors.join(' '))
 return {info}
}
