async page => {
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const q = s => page.locator(s)
  const click = s => q(s).click()
  const ready = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  const size = async (width, height) => {
    await page.setViewportSize({width, height})
    await ready()
  }
  const check = (ok, msg) => { if (!ok) throw Error(msg) }
  const left = '#options .stripArrow[data-step="-1"]'
  const right = '#options .stripArrow[data-step="1"]'
  const tabLeft = '#tabbar .stripArrow[data-step="-1"]'
  const tabRight = '#tabbar .stripArrow[data-step="1"]'
  const x = s => q(s).evaluate(el => el.scrollLeft)
  await size(1720, 870)
  await page.goto('http://127.0.0.1:4317/')
  await q('.layer.active').first().waitFor()
  await ready()
  check(await q(left).isHidden() && await q(tabLeft).isHidden(), 'Arrows should be hidden')
  const before = await page.evaluate(() => localStorage.getItem('PhotoSuper.Workspace.1'))
  for (const [w, h] of [[1090,550], [880,520], [880,655], [782,412], [640,400], [390,680], [350,400]]) {
    await size(w, h)
    const report = await page.evaluate(() => {
      const tools = document.querySelector('#tools'), panel = document.querySelector('#panel')
      const rows = document.querySelector('#rows'), mask = document.querySelector('#quickMode')
      const colors = document.querySelector('#colors')
      return {
        tools: tools.scrollWidth <= tools.clientWidth + 1 && tools.scrollHeight <= tools.clientHeight + 1 &&
          [colors,mask].every(el => el.getBoundingClientRect().bottom <= innerHeight),
        layers: panel.scrollHeight <= panel.clientHeight + 1 &&
          (rows.clientHeight >= 38 || !document.querySelector('#wsCompact').hidden)
      }
    })
    check(report.tools && report.layers, 'Short workspace ' + w + ' ' + JSON.stringify(report))
  }
  await size(800, 580)
  await q(right).waitFor()
  check(await q(left).isDisabled(), 'Already at left edge')
  await click(right)
  check(await x('#context') > 0, 'Right arrow')
  await click('#alignActions [data-action="menu:对齐与分布"]')
  await q('#menuPane-0').waitFor()
  await click(left)
  check(await q('#menu').isHidden() && await x('#context') === 0, 'Left arrow and outside dismissal')
  await q('#context').hover()
  await page.mouse.wheel(0, 150)
  await page.waitForFunction(() => document.querySelector('#context').scrollLeft > 0)
  await click('#tools [data-group=move]')
  await page.keyboard.press('t')
  await ready()
  check(await x('#context') === 0, 'New tool keeps old scroll position')
  await page.keyboard.press('v')
  for (const name of ['layers', 'brush', 'analysis', 'masks', 'effects', 'type']) {
    await q('#files').setInputFiles('validation/photoshop/cases/' + name + '.psd')
    await q('.tab.active').filter({ hasText: name + '.psd' }).waitFor()
  }
  await ready()
  await q(tabLeft).waitFor()
  check(await x('#tabs') > 0 && await q(tabRight).isDisabled(), 'Last tab clipped')
  for (let i = 0; i < 7 && await q(tabLeft).isEnabled(); i++) await click(tabLeft)
  check(await x('#tabs') === 0, 'First tab clipped')
  await click(tabRight)
  check(await x('#tabs') > 0, 'Tab navigation failed')
  await size(390, 680)
  const visibleTabs = () => q('#tabs').evaluate(el => {
    const r = el.getBoundingClientRect()
    return [...el.children].filter(tab => {
      const t = tab.getBoundingClientRect()
      return t.left < r.right - 1 && t.right > r.left + 1
    }).map(tab => tab.querySelector('span').textContent)
  })
  const finalTab = await visibleTabs()
  check(finalTab.length === 1 && finalTab[0].includes('type.psd'), 'Partial document tab ' + finalTab)
  await click(tabLeft)
  const previous = await visibleTabs()
  check(previous.length === 1 && previous[0].includes('effects.psd'), 'Wrong tab ' + previous)
  await click(tabRight)
  check(await q(tabRight).isDisabled(), 'Tab should be fully in view')
  await page.screenshot({path: 'output/playwright/menu-overflow.png'})
  const overlaps = await page.evaluate(() => {
    const controls = document.querySelectorAll('#tabbar > button, #options > button, #status, #tabs')
    return [...controls].filter(el => {
      const b = el.getBoundingClientRect()
      return b.width && (b.left < -0.5 || b.right > innerWidth + 0.5)
    }).map(el => el.outerHTML.slice(0, 50))
  })
  check(!overlaps.length, overlaps.join())
  await click('#wsCompact [data-action="page:layers"]')
  await q('#wsFold').waitFor()
  await click('#wsFold')
  await size(1897, 960)
  await ready()
  check(await q(tabLeft).isHidden() && await q(left).isHidden(), 'Unneeded arrows after expansion')
  check(await q('#desk').getAttribute('data-columns') === '1', 'Temporary toolbar columns persisted')
  check(await page.evaluate(() => localStorage.getItem('PhotoSuper.Workspace.1')) === before, 'Layout changed')
  check(!errors.length, errors.join(' / '))
  return 'Options, wheel, seven documents, overflow arrows and restored layout passed'
}
