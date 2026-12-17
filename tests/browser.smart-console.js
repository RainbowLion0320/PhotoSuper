async page=>{
 page.setDefaultTimeout(16000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.setViewportSize({width:1440,height:900})
 await page.goto('http://127.0.0.1:4317/')
 const q=sel=>page.locator(sel)
 const click=sel=>q(sel).click()
 const assert=(v,s)=>{if(!v)throw Error(s)}
 const ui=name=>q('.ps-console [data-ui="'+name+'"]')
 const preview=async ops=>{
   await ui('source').fill(JSON.stringify(ops,null,2))
   await ui('run').click()
   await q('.ps-console [data-ui=run]:enabled').waitFor()
 }
 await q('.layer.active').waitFor()
 const n=await q('.layer').count()
 await click('header [data-action=console]')
 await preview([{op:'text',text:'Discard',x:50,y:100,size:42},{op:'convertSmart',id:'$1'},{op:'editContents',id:'$2',ops:[{op:'image',path:'../file.png'}]}])
 assert(await ui('apply').isDisabled()&&(await ui('status').textContent()).includes('第 3 步'),'erroneous nested operation')
 assert(await q('.layer').count()===n,'previews do not touch host')
 const restore=[
   {op:'text',text:'Sky',x:42,y:200,font:'ArialMT',size:72,color:'#feecb8'},
   {op:'convertSmart',id:'$1'},
   {op:'smartToLayers',id:'$2',placement:'original',keepOriginal:false},
   {op:'editText',id:'$3',text:'Sunlight'}
 ]
 await preview(restore)
 assert(await ui('apply').isEnabled(),await ui('status').textContent())
 assert(await q('.layer').count()===n,'conversion preview must be isolated')
 const ops=[
  {op:'text',text:'Sky',x:42,y:200,font:'ArialMT',size:160,color:'#feecb8'},
  {op:'convertSmart',id:'$1',name:'Title'},
  {op:'duplicate',id:'$2',name:'Reflection'},
  {op:'smartTransform',id:'$3',matrix:[1,0,0,-1,0,465]},
  {op:'editContents',id:'$2',ops:[{op:'replaceText',find:'Sky',replacement:'Light'}]},
  {op:'smartFilter',id:'$3',kind:'gaussian blur',params:{radius:6}},
  {op:'filterMask',id:'$3',action:'selection',selection:{x:0,y:255,width:225,height:300}}
 ]
 await preview(ops)
 assert(await ui('apply').isEnabled(),await ui('status').textContent())
 await ui('source').fill(JSON.stringify(ops))
 assert(await ui('apply').isDisabled(),'stale preview')
 await preview(ops)
 await page.screenshot({path:'output/playwright/smart-console.png'})
 await ui('apply').click()
 await q('.ps-console').waitFor({state:'detached'})
 assert(await q('.layer').count()===n+2,'new placements')
 await click('#options [data-action=undo]')
 assert(await q('.layer').count()===n,'one undo')
 await page.keyboard.press('Control+Shift+z')
 await q('[data-fx]').first().waitFor()
 const download=page.waitForEvent('download')
 await click('header [data-action=save]')
 await (await download).saveAs('output/playwright/smart-console.psd')
 assert(errors.length===0,errors.join(' '))
 return {errors,total:await q('.layer').count()}
}
