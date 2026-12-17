async page=>{
 const q=s=>page.locator(s),click=s=>q(s).click(),key=k=>page.keyboard.press(k)
 page.setDefaultTimeout(9000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.setViewportSize({width:1460,height:870})
 await page.goto('http://127.0.0.1:4317/')
 await q('#rows .layer').first().waitFor()
 const ok=(v,m)=>{if(!v)throw Error(m+' '+errors.join(' '))}
 const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))
 const cmd=k=>page.evaluate(k=>window.photoSuperCommand(k),k)
 const act=async k=>{await cmd('arrange:'+k);await settle()}
 const pane=(i,k)=>q('.docView[data-index="'+i+'"] '+k)
 const item=(i,k)=>pane(i,'[data-pane-action="'+k+'"]')
 const compare=(i,k)=>item(i,'compare').selectOption(k)
 const link=k=>q('#viewControls select').selectOption(k)
 const active=async i=>ok(await q('.docView.active').getAttribute('data-index')===String(i),'focus '+i)
 const drag=async(t,dx,dy)=>{
  const box=await t.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2
  await page.mouse.move(x,y)
  await page.mouse.down()
  await page.mouse.move(x+dx,y+dy,{steps:4})
  await page.mouse.up()
  await settle()
 }
 const hash=async i=>{
  await settle()
  return pane(i,'.viewCopy').evaluate(canvas=>{
    const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
    let h=0
    for(let i=0;i<data.length;i+=37)h=(h*131+data[i])>>>0
    return h
  })
 }
 const delta=async i=>{
  await settle()
  return pane(i,'.viewCopy').evaluate(canvas=>{
    const data=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data
    let n=0,peak=0
    for(let i=0;i<data.length;i+=4)if(data[i]||data[i+1]||data[i+2]){n++;peak=Math.max(peak,data[i],data[i+1],data[i+2])}
    return {n,peak}
  })
 }
 const eye='#rows .layer:first-child [data-action^=eye-]'
 await click('[data-menu=窗口]')
 await click('#menu [data-action="menu:排列"]')
 await click('#menu [data-action="arrange:window"]')
 await cmd('actual')
 await settle()
 await active(0)
 ok(await q('.tab').count()===1,'one tab for multiple views')
 ok(await item(0,'actual').innerText()==='100%'&&await item(1,'actual').innerText()!=='100%','independent zoom')
 const a=await hash(1)
 await click(eye)
 ok(await hash(1)!==a,'the live display follows edits')
 await pane(1,'.viewCopy').click()
 await active(1)
 await key('Control+z')
 await pane(0,'.viewCopy').click()
 await active(0)
 ok(await hash(1)===a,'undo from another view')
 await link('all')
 await settle()
 ok(await item(1,'actual').innerText()==='100%','matched zoom')
 const first=await q('#paper').boundingBox()
 await drag(pane(1,'.viewCopy'),-28,30)
 const second=await q('#paper').boundingBox()
 ok(Math.abs(first.x-second.x-28)<2&&Math.abs(second.y-first.y-30)<2,'matched pan from other view')
 await drag(q('.viewResize[data-resize=x]'),60,0)
 ok((await q('#viewport').boundingBox()).width>550,'resized')
 await click('#arrange')
 await click('#menu [data-action="arrange:detail"]')
 await pane(1,'.viewPortion').waitFor()
 const before=await q('#paper').boundingBox()
 await pane(1,'.viewCopy').click()
 const after=await q('#paper').boundingBox()
 ok(Math.abs(before.x-after.x)>40,'overview moved edit surface')
 await active(0)
 await q('#viewDeck').screenshot({path:'output/playwright/views-detail.png'})
 await cmd('fit')
 await act('saved')
 ok(await item(1,'pin').getAttribute('aria-pressed')==='true','pinned')
 const ref=await hash(1)
 await click(eye)
 ok(await hash(1)===ref,'reference held')
 await compare(1,'difference')
 ok((await delta(1)).n>500,'changes visible')
 await key('Control+z')
 const reverted=await delta(1)
 ok(!reverted.n,'undo difference '+JSON.stringify(reverted))
 await click(eye)
 await compare(1,'wipe')
 const divider=pane(1,'.viewWipe')
 await divider.waitFor()
 const oldX=(await divider.boundingBox()).x
 await drag(divider,-72,0)
 ok(Math.abs((await divider.boundingBox()).x-oldX+72)<2,'wipe handle')
 await q('#viewDeck').screenshot({path:'output/playwright/views-compare.png'})
 await key('Control+z')
 await act('single')
 await page.evaluate(async()=>{
  const c=document.createElement('canvas')
  c.width=241;c.height=173
  const g=c.getContext('2d')
  g.fillStyle='rgba(154,112,87,.41)'
  g.fillRect(4,2,230,170)
  g.fillStyle='#59eded'
  g.fillRect(117,44,16,25)
  const png=await new Promise(resolve=>c.toBlob(resolve))
  await window.photoSuperOpen(new File([png],'Glass.png',{type:'image/png'}))
 })
 await page.waitForFunction(()=>document.title.includes('Glass'))
 await act('saved')
 await compare(1,'difference')
 const glass=await delta(1)
 ok(!glass.n,'transparent difference '+JSON.stringify(glass))
 await click(eye)
 ok((await delta(1)).n>20000,'alpha differs')
 await key('Control+z')
 await act('single')
 await act('columns')
 ok(await item(1,'document').inputValue()==='0','other tab')
 ok(await item(1,'compare').isDisabled(),'unequal dimensions')
 await pane(1,'.viewCopy').click()
 await active(1)
 ok((await page.title()).includes('Dolomiti'),'switched to the correct document')
 await act('next')
 await active(0)
 await act('four')
 await act('six')
 ok(await q('.docView').count()===6,'six panes')
 await act('rows')
 await item(1,'remove').click()
 ok(!await q('.docView').count()&&await q('.tab').count()===2,'remove leaves documents open')
 await act('tile')
 await cmd('closeTab')
 await settle()
 ok(!await q('.docView').count()&&await q('.tab').count()===1,'close freed all references')
 ok((await page.title()).includes('Dolomiti'),'remaining document')
 ok(!errors.length,errors.join(' '))
 return {errors,reverted,glass}
}
