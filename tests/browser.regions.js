async page=>{
 page.setDefaultTimeout(30000)
 await page.setViewportSize({width:1450,height:905})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 const q=s=>page.locator(s),click=s=>q(s).click()
 const assert=(v,k)=>{if(!v)throw Error(k+' '+errors.join(', '))}
 const field=k=>q('#modal [name="'+k+'"]')
 const set=async(k,v)=>{await field(k).fill(String(v));await field(k).press('Tab')}
 const ready=()=>q('.largePanel [data-large-loading]').waitFor({state:'hidden'})
 const save=async name=>{
  const download=page.waitForEvent('download')
  await click('#modal .primary')
  const entry=await Promise.race([download,q('#formerror:not(:empty)').waitFor({state:'visible'}).then(()=>null)])
  if(!entry)throw Error(await q('#formerror').innerText())
  assert(entry.suggestedFilename().endsWith(name.slice(-4)),'file extension')
  await entry.saveAs('output/playwright/'+name)
  await q('#modal').waitFor({state:'hidden'})
 }
 await page.goto('http://127.0.0.1:4317/')
 await q('.layer.active').waitFor()
 await q('#files').setInputFiles('output/playwright/panorama.psb')
 await q('.largePanel').waitFor()
 await ready()
 const coords=async obj=>{for(const [k,v] of Object.entries(obj))await set(k,v)}
 const apply=async op=>{
   const ui=k=>q('.ps-console [data-ui="'+k+'"]')
   await click('header [data-action=console]')
   await ui('source').fill(JSON.stringify([op]))
   await ui('run').click()
   await q('[data-ui=apply]:enabled').waitFor()
   await ui('apply').click()
   await q('.ps-console').waitFor({state:'detached'})
 }
 const open=async()=>{
   await click('#modal .primary')
   await q('#modal').waitFor({state:'hidden'})
   await q('#saveLarge').waitFor()
 }
 const next=async()=>{
   await click('#saveLarge')
   await click('[data-large=next]')
   await q('.largeStage').waitFor()
   await ready()
 }
 await field('target').selectOption('0')
 await ready()
 await coords({width:148,height:84,x:140,y:806})
 await open()
 const op={op:'rect',x:37,y:23,width:28,height:15,color:'#28364a'}
 await apply(op)
 await next()
 assert(await field('target').inputValue()==='0','continue on layer')
 assert(await field('x').inputValue()==='288','maintain crop size and move right')
 await page.keyboard.press('Escape')
 await q('#modal').waitFor({state:'hidden'})
 assert(await q('.tab').count()===2,'cancel retains earlier tab')
 await next()
 await set('x',160)
 await open()
 assert((await q('#saveLarge').innerText()).includes('2 处'),'two-region label')
 for (const width of [1450,1421,1366,1280,1241,1121,1024,961,880,620,390]){
  await page.setViewportSize({width,height:650})
  const clipped=await page.evaluate(()=>[...document.querySelectorAll('header button')].filter(b=>{
   if(!b.clientWidth)return false
   const r=b.getBoundingClientRect()
   return r.right>innerWidth||r.left<0||!b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))
  }).map(b=>b.dataset.action||b.dataset.menu))
  assert(!clipped.length,'regional editor header at '+width+' '+clipped.join('/'))
  assert((await q('#saveLarge').getAttribute('aria-label')).includes('2 处'),'missing full save label')
 }
 await page.setViewportSize({width:1450,height:905})
 await click('.tab.active [data-action^="close-"]')
 await q('#modal .primary').filter({hasText:'存回大稿'}).waitFor()
 await page.keyboard.press('Escape')
 await apply({...op,x:20,y:28,width:34,height:25,color:'#de8050'})
 await next()
 await field('target').selectOption('merged')
 await ready()
 await coords({width:126,height:92,x:420,y:341})
 await open()
 await apply({...op,x:12,y:17,width:57,height:30,color:'#22bb88'})
 await q('.tab').nth(1).click()
 await page.keyboard.press('Control+z')
 await q('.tab').last().click()
 await click('#saveLarge')
 const check=field('keepStage')
 await check.waitFor()
 assert(!await check.isChecked(),'stale source warning')
 await click('#modal .primary')
 assert(await q('#modal').isVisible(),'block silent stale merge')
 await check.check()
 await click('.largeStages summary')
 assert(await q('.largeStages li').count()===2,'staging history')
 await set('name','共享校样')
 await q('#modal').screenshot({path:'output/playwright/large-chain.png'})
 await save('large-chain.psb')
 assert(!errors.length,'uncaught')
 return {errors,tabs:await q('.tab').count(),summary:await q('#saveLarge').innerText()}
}
