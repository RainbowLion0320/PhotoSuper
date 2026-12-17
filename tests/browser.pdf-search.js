async page=>{
 page.setDefaultTimeout(12000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.setViewportSize({width:1440,height:900})
 await page.goto('http://127.0.0.1:4317/')
 const q=s=>page.locator(s),click=s=>q(s).click()
 const snap=name=>page.screenshot({path:'output/playwright/'+name+'.png'})
 const assert=(ok,msg)=>{if(!ok)throw Error(msg+' '+errors.join(' '))}
 const menu=async cmd=>{
  await click('[data-menu="文件"]')
  if (['eps','tiff','tiffBook','pdf','pdfBook'].includes(cmd)) await click('#menu [data-action="menu:更多存储格式"]')
  await click('#menu [data-action="'+cmd+'"]')
  await q('#modal[open]').waitFor()
 }
 const field=k=>q('#modal [name="'+k+'"]')
 const save=async name=>{
  const downloading=page.waitForEvent('download')
  await click('#modal .primary')
  const outcome=await Promise.race([downloading,q('#formerror:not(:empty)').waitFor({state:'visible'}).then(()=>null)])
  if(!outcome)throw Error(await q('#formerror').innerText())
  await outcome.saveAs('output/playwright/'+name)
  await q('#modal').waitFor({state:'hidden'})
 }
 const open=async name=>q('#files').setInputFiles('output/playwright/'+name)
 await q('.layer').first().waitFor()

 const results=[]
 for (const key of ['search-card','search-private']){
   await open(key+'.psd')
   await q('.tab.active').filter({hasText:key}).waitFor()
   await menu('pdf')
   const search=field('searchable')
   assert(!(await search.isChecked()),'search must be opt in')
   await field('source').selectOption('flat')
   await search.check()
   await field('clip').check()
   assert(await search.isDisabled(),'clip path search gating')
   await field('clip').uncheck()
   assert(!(await search.isDisabled()),'search not restored')
   if(key==='search-card')await snap('pdf-search-options')
   await save(key+'-browser.pdf')
   const msg=await q('#toast').innerText()
   assert(msg.includes(key==='search-card'?'可搜索文字 5 层 · 跳过 0 层':'可搜索文字 1 层 · 跳过 7 层'),msg)
   results.push(msg)
 }
 await menu('pdfBook')
 await q('[data-item="0"] input').uncheck()
 await field('searchable').check()
 await save('search-book.pdf')
 const msg=await q('#toast').innerText()
 assert(msg.includes('可搜索文字 6 层 · 跳过 7 层'),msg)
 assert(!errors.length,'page error')
 return {results,msg}
}
