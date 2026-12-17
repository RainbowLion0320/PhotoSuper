async page=>{
 page.setDefaultTimeout(45000)
 const q=s=>page.locator(s),click=s=>q(s).click()
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const assert=(ok,message)=>{if(!ok)throw Error(message)}
 await page.setViewportSize({width:1440,height:930})
 await q('#brand svg').waitFor()
 await page.screenshot({path:'output/playwright/interop-welcome.png'})
 await q('#files').setInputFiles('output/playwright/interop-mock')
 await q('#report:not([hidden])').waitFor()
 assert(await q('.testcase').count()===53,'outbound cases')
 assert((await q('#host').innerText()).includes('SIMULATION ONLY'),'simulation must be labeled')
 assert((await q('#next').innerText()).includes('54'),'including Photoshop origin file')
 await click('[data-scope=pixels]')
 // Browser premultiplication can round a translucent sample by one.
 // Keep the exact comparison visible and check the 56-pixel change separately.
 const mismatch=q('.testcase').filter({hasText:'layers.psd'})
 assert(await mismatch.count()===1 && (await mismatch.innerText()).includes('56 px'),'one deliberate 7x8 mismatch')
 for(const other of await q('.testcase').filter({hasNotText:'layers.psd'}).all()){
  const cells=await other.locator(':scope > span').allInnerTexts()
  assert(cells[0].includes('region-alpha.psd') && cells[3]==='1' && cells[4]==='0 px','unexpected pixel difference '+cells.join(' '))
 }
 await mismatch.click()
 assert(await q('.gallery img').count()===3,'source, Photoshop preview and visible difference')
 await page.screenshot({path:'output/playwright/interop-report.png'})
 const save=async(sel,file)=>{
  const task=page.waitForEvent('download')
  await click(sel)
  await (await task).saveAs('output/playwright/'+file)
 }
 await q('[data-note]').fill('Manual test <marker> & warning')
 await mismatch.click()
 await mismatch.click()
 assert(await q('[data-note]').inputValue()==='Manual test <marker> & warning','manual record')
 await save('#save-report','interop-local.json')
 await save('#illustrated','interop-local.html')
 await save('#return','interop-return.zip')
 await click('[data-scope=above]')
 assert(await q('.testcase').count()===1 && await mismatch.isVisible(),'separate visible difference from rounding')
 await click('[data-scope=all]')
 await q('input[type=search]').fill('画板')
 assert(await q('.testcase').count()===1,'search')
 await q('input[type=search]').fill('手绘')
 await click('.testcase')
 assert((await q('.detail').innerText()).includes('128 处应为 143'),'specific return check')
 await q('input[type=search]').fill('杂色渐变')
 assert(await q('.testcase').count()===2,'noise controls')
 await q('input[type=search]').fill('焦点堆叠')
 await click('.testcase')
 assert((await q('.detail').innerText()).includes('Front'),'focus stack check')
 assert(!errors.length,errors.join('; '))
 return {stats:await q('#stats').innerText(),errors}
}
