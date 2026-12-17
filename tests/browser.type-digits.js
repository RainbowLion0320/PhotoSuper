async page=>{
  page.setDefaultTimeout(14000)
  await page.setViewportSize({width:1440,height:930})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.goto('http://127.0.0.1:4317/')
  const q=s=>page.locator(s)
  const key=s=>page.keyboard.press(s)
  const expect=(ok,label)=>{if(!ok)throw Error(label)}
  const root='output/playwright/'
  const load=async name=>{
    await q('#files').setInputFiles(root+name+'.psd')
    await q('.tab.active:has-text("'+name+'.psd")').waitFor()
    expect(await q('#stack .layer').count()===2,'layer count')
  }
  await q('.layer.active').waitFor()
  for(const [depth,label,before,after]of [[8,'Figure165','1,100.11','100.11'],[16,'Figure104','Price $38.83','Price $83.38']]){
    const name='price-'+depth
    await load(name)
    const row=q('#stack .layer .name').filter({hasText:new RegExp('^'+label+'$')})
    const field=q('.typePanel [name=text]')
    const examine=async value=>{
      await row.dblclick()
      expect(await field.inputValue()===value,label+' expected '+value)
    }
    await examine(before)
    await field.fill(after)
    await q('.typePanel [data-commit]').click()
    await key('Control+z')
    await examine(before)
    await key('Escape')
    await field.waitFor({state:'hidden'})
    await q('#options [data-action=redo]').click()
    await page.screenshot({path:root+name+'.png'})
    const download=page.waitForEvent('download',{timeout:20000})
    await q('header [data-action=save]').click()
    await q('#modal .primary').click()
    await (await download).saveAs(root+name+'-edited.psd')
    await load(name+'-edited')
    await examine(after)
    await key('Escape')
    await field.waitFor({state:'hidden'})
  }
  expect(!errors.length,errors.join(','))
  return {depths:[8,16],errors}
}
