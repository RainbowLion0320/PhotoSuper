async page=>{
 const q=s=>page.locator(s)
 const ok=(v,m)=>{if(!v)throw Error(m)}
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.setDefaultTimeout(6000)
 await page.goto('http://127.0.0.1:4317')
 await q('.layer.active').waitFor()
 const get=async(selector,name)=>{
  const evt=page.waitForEvent('download')
  await q(selector).click()
  await (await evt).saveAs('output/playwright/'+name)
 }
 await q('#files').setInputFiles('output/playwright/alpha-16.png')
 await q('.tab.active').filter({hasText:'alpha-16.png'}).waitFor()
 const info=await q('#status').innerText()
 await get('header [data-action=save]','alpha-back.psd')
 await q('#files').setInputFiles('output/playwright/alpha-back.psd')
 await q('.tab.active').filter({hasText:'alpha-back.psd'}).waitFor()
 await q('header [data-action=export]').click()
 const f=q('#modal[open] [name=format]')
 ok(await f.inputValue()==='png16','wrong PNG depth')
 await q('#modal [name=colorSpace]').selectOption('untagged')
 await get('#modal .primary','alpha-roundtrip.png')
 ok(!errors.length,errors.join(' '))
 return {info}
}
