async page => {
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const assert = (ok, message) => { if (!ok) throw Error(message + ' ' + errors.join(' / ')) }
  const q = s => page.locator(s)
  const url = 'http://127.0.0.1:4317/'
  await page.addInitScript(() => {
    window.log = []
    window.mode = 'available'
    window.photoSuperWindows = {
      status(title, dirty) { window.dirty = dirty },
      recovery: async step => step === 'list' ? [] : true,
      fonts: async () => [],
      saveProject: async () => window.cancelSave ? false : {token:'test',name:'已保存.psd',psb:false},
      forgetProject: async () => {},
      update: async step => {
        window.log.push(step)
        if (step === 'check') {
          if (window.mode === 'slow') await new Promise(resolve => {window.unblock = resolve})
          if (window.mode === 'offline') throw Error('无法连接 GitHub。请检查网络，稍后重试。')
          return {
            current:window.mode === 'current' ? '0.1.3' : '0.1.2', version:'0.1.3', available:window.mode !== 'current', platform:'installed',
            size:51573660, notes:[
              '启动后自动检查新版本，保存作品后即可一键更新。',
              '修复菜单过宽、再次点击不收起和小窗口中按钮被遮挡的问题。',
              '打开旧 PSD 时，可对比原预览与图层画面，再按图层重建预览。',
            ],
          }
        }
        if (step === 'download') {
          window.dispatchEvent(new CustomEvent('photosuper-update-progress', {detail:48}))
          if (window.mode === 'error') throw Error('下载文件校验失败，已停止更新。请重新下载。')
          if (window.mode === 'delay') await new Promise(resolve => {window.ready = resolve})
        }
        if (step === 'install') throw Error('已抵达交接点')
        return true
      },
    }
  })
  const stage = phase => q('#updateDialog[open][data-phase="'+phase+'"]').waitFor()
  const info = () => page.evaluate(() => window.log.join(','))
  const menu = async () => {
    await q('nav [data-menu="帮助"]').click()
    await q('#menu [data-action="checkUpdates"]').click()
  }
  const btn = key => q('#updateDialog [data-'+key+']')
  const go = () => btn('go').click()
  const dismiss = async () => {
    await page.keyboard.press('Escape')
    await q('#updateDialog').waitFor({state:'hidden'})
  }
  await page.setViewportSize({width:1366,height:768})
  await page.goto(url)
  await q('.layer').first().waitFor()
  await q('#updateNotice').waitFor()
  assert(await info()==='check','unexpected startup request')
  assert(await q('#updateDialog').isHidden(), 'startup interrupted the editor')
  await page.screenshot({path:'output/playwright/update-notice.png'})
  await q('#updateNotice [data-more]').click()
  await stage('available')
  await q('#updateDialog').screenshot({path:'output/playwright/update-available.png'})
  for (const [width,height] of [[1897,983],[880,520],[615,380],[420,292],[320,245]]) {
    await page.setViewportSize({width,height})
    const ok = await q('#updateDialog').evaluate(d => {
      const f = d.querySelector('.updateBody'), b = d.querySelector('[data-go]').getBoundingClientRect()
      return f.scrollWidth <= f.clientWidth+1 && b.bottom <= innerHeight && b.right <= innerWidth &&
        d.scrollWidth <= d.clientWidth + 1 && d.scrollHeight <= d.clientHeight + 1 && f.clientHeight >= 65
    })
    assert(ok, 'dialog overflow ' + width)
    if (width === 420) await page.screenshot({path:'output/playwright/update-small.png'})
  }
  await page.setViewportSize({width:1280,height:768})
  await btn('later').click()
  assert(await info()==='check','deferral triggered a download')
  await page.evaluate(() => {window.mode = 'current'})
  await page.keyboard.press('Control+k')
  await q('.ps-finder input').fill('检查更新')
  await q('.ps-finder [role=option]').filter({hasText:'检查更新'}).first().click()
  await stage('current')
  await q('#updateDialog summary').click()
  await q('#updateDialog details .updateNotes').waitFor()
  await q('#updateDialog input').uncheck()
  await dismiss()
  await page.reload()
  await q('.layer').first().waitFor()
  await page.waitForTimeout(2200)
  assert(await info()==='', 'disabled startup still checked')
  await page.evaluate(() => {window.mode='offline'})
  await menu()
  await stage('error')
  await q('#updateDialog input').check()
  await page.evaluate(() => {window.mode='available'})
  await go()
  await stage('available')
  assert(await info()==='check,check','retry did not check exactly once')
  await dismiss()
  await page.evaluate(() => {window.mode='delay'})
  await menu()
  await go()
  await stage('download')
  await q('#updateDialog').screenshot({path:'output/playwright/update-download.png'})
  await dismiss()
  await page.evaluate(() => window.ready())
  assert((await info()).endsWith('download,cancel') && !(await info()).includes('install'), 'cancel raced install')
  await page.evaluate(() => {window.mode='error'})
  await menu()
  await go()
  await stage('error')
  assert(!(await info()).includes('install'),'failed verification launched installer')
  await dismiss()
  await page.evaluate(() => {window.mode='available'; window.log=[];return window.photoSuperCommand('newLayer')})
  await page.waitForFunction(() => window.dirty === true)
  await menu()
  await go()
  await q('#modal[open]').waitFor()
  assert(await q('#modal [data-discard]').count()===0,'unsafe discard offered')
  await q('#modal').screenshot({path:'output/playwright/update-save.png'})
  await page.evaluate(() => {window.cancelSave=true})
  await q('#modal .primary').click()
  await q('#modal .primary:enabled').waitFor()
  assert(await info()==='check' && await page.evaluate(() => window.dirty),'save cancellation ignored')
  await q('#modal .actions .cancel').click()
  await page.evaluate(() => {window.cancelSave=false})
  await menu()
  await go()
  await q('#modal .primary').click()
  await stage('error')
  assert((await info()).includes('check,download,install') && !await page.evaluate(() => window.dirty),'save and resume failed '+await info())
  assert((await q('#tabs').innerText()).includes('已保存.psd'), 'failed update closed the saved tab')
  await dismiss()
  await page.reload()
  await q('.layer').first().waitFor()
  await page.evaluate(() => {window.mode='slow'})
  await page.waitForFunction(() => !!window.unblock)
  await menu()
  await stage('check')
  await page.evaluate(() => window.unblock())
  await stage('available')
  assert(await info()==='check','simultaneous requests')
  await dismiss()
  await page.reload()
  await q('#updateNotice').waitFor()
  await q('#updateNotice [data-now]').click()
  await stage('error')
  assert((await info())==='check,download,install,cancel','one click did not hand off exactly once')
  assert(!errors.length,'client errors')
  return 'Passed startup, check, opt-out, coalescing, deferral, retry, progress, cancel, invalid package, save protection and one-click handoff across 5 sizes'
}
