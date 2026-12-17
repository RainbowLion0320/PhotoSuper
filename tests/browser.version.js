async page=>{
 page.setDefaultTimeout(25000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.setViewportSize({width:1440,height:900})
 await page.goto('http://127.0.0.1:4317/')
 const q=s=>page.locator(s),click=s=>q(s).click()
 const field=k=>q('#modal [name="'+k+'"]')
 const assert=(ok,msg)=>{if(!ok)throw Error(msg+' '+errors.join(' '))}
 const saveAs=async ext=>{
  await click('[data-menu="文件"]')
  await click('#menu [data-action="smart-saveCopy"]')
  await field('format').selectOption('alternate')
  assert((await q('#modal [data-summary]').innerText()).includes(ext.toUpperCase()+' 副本'),'version summary')
  if(ext==='psb')await q('#modal').screenshot({path:'output/playwright/version.png'})
  const event=page.waitForEvent('download')
  await click('#modal .primary')
  const outcome=await Promise.race([event,q('#formerror:not(:empty)').waitFor({state:'visible'}).then(()=>null)])
  if(!outcome)throw Error(await q('#formerror').innerText())
  assert(outcome.suggestedFilename().endsWith('.'+ext),'download extension')
  await outcome.saveAs('output/playwright/version.'+ext)
  await q('#modal').waitFor({state:'hidden'})
 }
 const open=async path=>{
  await q('#files').setInputFiles(path)
  await q('.tab.active').filter({hasText:path.split('/').pop()}).waitFor()
 }
 const format=async ext=>assert((await q('header [data-action=save]').innerText()).includes(ext),'active format '+ext)
 await q('.layer').first().waitFor()
 await open('validation/photoshop/cases/embedded.psd')
 const count=await q('.layer').count()
 const title='移交 01'
 await click('[data-menu="图层"]')
 await click('#menu [data-action="rename"]')
 await field('name').fill(title)
 await click('#modal .primary')
 await q('.layer .name').filter({hasText:title}).waitFor()
 await saveAs('psb')
 await format('PSD')
 await open('output/playwright/version.psb')
 await format('PSB')
 await saveAs('psd')
 await format('PSB')
 await open('output/playwright/version.psd')
 await format('PSD')
 await q('.layer .name').filter({hasText:title}).waitFor()
 assert(await q('.layer').count()===count,'lost a layer')
 assert(!errors.length,'page exception')
 return {errors,count}
}
