async page=>{
 page.setDefaultTimeout(11000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const root='output/ellipse-native/'
 const q=s=>page.locator(s),key=k=>page.keyboard.press(k)
 const choose=(k,v)=>q('[data-style='+k+']').selectOption(v)
 const count=()=>q('#rows .layer').count()
 const assert=(ok,why)=>{if(!ok)throw Error(why+' '+errors.join(' '))}
 const cases=['rgb8','rgb16','rgb32','grayscale32','cmyk8','cmyk16','lab16']
 await page.goto('http://127.0.0.1:4317/')
 await q('#rows .layer.active').waitFor()
 for(const name of cases){
  const ext=name.endsWith('16')?'.psb':'.psd'
  const file='edge-ellipse-'+name+ext
  await q('#files').setInputFiles(root+'input/'+file)
  await q('.tab.active').filter({hasText:file}).waitFor()
  await q('#rows .layer .name').filter({hasText:/^Swatch$/}).click()
  const p=await q('#picture').boundingBox()
  const point=(x,y)=>[p.x+x*p.width/362,p.y+y*p.height/249]
  const draw=async(x,y,w,h)=>{
   await page.mouse.move(...point(x,y))
   await page.mouse.down()
   await page.mouse.move(...point(x+w,y+h),{steps:5})
   await page.mouse.up()
  }
  const n=await count()
  await key('i')
  await page.mouse.click(...point(346,24))
  await key('u')
  await choose('mode','pixel')
  await choose('kind','rectangle')
  await draw(15,18,87,51)
  assert(await count()===n+1,name+' rectangle')
  await choose('kind','ellipse')
  const aa=q('[data-style=antialias]')
  await aa.check()
  await draw(14,43,153,80)
  assert(await count()===n+2,name+' smooth')
  await aa.uncheck()
  await draw(101,2,228,242)
  assert(await count()===n+3,name+' hard')
  await key('Control+z')
  assert(await count()===n+2,name+' undo')
  await key('Control+Shift+z')
  assert(await count()===n+3,name+' redo')
  const promise=page.waitForEvent('download',{timeout:18000})
  await q('header [data-action=save]').click()
  if(await q('#modal').isVisible())await q('#modal .primary').click()
  await(await promise).saveAs(root+'browser-'+name+ext)
 }
 assert(!errors.length,'errors')
 return {modes:cases.length,errors}
}
