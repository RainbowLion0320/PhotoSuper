async page => {
  page.setDefaultTimeout(7500)
  const q = s => page.locator(s), click = s => q(s).click()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const check = (x, why) => { if (!x) throw Error(why) }
  const size = async (width, height) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  }
  const opened = async (key, action) => {
    await click('nav [data-menu="' + key + '"]')
    await click('#menu [data-action="' + action + '"]')
    await q('dialog[open]').last().waitFor()
  }
  const controls = async msg => {
    const visible = await q('dialog[open]').last().evaluate(dialog => {
      const r = dialog.getBoundingClientRect()
      const found = [...dialog.querySelectorAll('.dialog-title button, .actions button.primary')].filter(b => b.clientWidth)
      return found.length >= 2 && r.left >= 0 && r.top >= 0 && r.bottom <= innerHeight + 1 && r.right <= innerWidth + 1 &&
        dialog.scrollWidth <= dialog.clientWidth + 1 && found.every(b => {
          const u = b.getBoundingClientRect()
          return b.contains(document.elementFromPoint(u.left + u.width / 2, u.top + u.height / 2))
        })
    })
    check(visible, msg)
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await q('dialog[open]').waitFor({state:'hidden'})
  }
  await size(1430, 860)
  await page.goto('http://127.0.0.1:4317/')
  await q('.layer.active').first().waitFor()
  await opened('图层', 'layers:blend')
  const bar = await q('.blendingPanel .dialog-title').boundingBox()
  await page.mouse.move(bar.x + 30, bar.y + 17)
  await page.mouse.down()
  await page.mouse.move(1400, 783, {steps:6})
  await page.mouse.up()
  await size(880, 520)
  await controls('Dragged dialog lost after resize')
  await q('.blendingPanel').evaluate(el => { el.scrollTop = el.scrollHeight })
  await controls('Scrolled panel lost controls')
  await close()
  for (const [key, action] of [['文件','proof'], ['文件','export'], ['编辑','shortcuts'], ['图像','adjustColors']]) {
    await size(880, 520)
    await opened(key, action)
    for (const [w, h] of [[880,520], [640,400], [390,680], [350,440]]) {
      await size(w,h)
      await controls(action + ' @ ' + w)
    }
    await close()
  }
  await size(880, 520)
  await opened('文件','new')
  const field = name => q('#modal [name="' + name + '"]')
  const swap = '#modal [data-swap-size]'
  const dimensions = async (w,h) => check((await field('w').inputValue()) === String(w) &&
    (await field('h').inputValue()) === String(h), 'Dimensions ' + w + 'x' + h)
  await dimensions(1920,1080)
  await controls('New document at 880')
  await page.screenshot({path:'output/playwright/menu-new-document.png'})
  await click(swap)
  await dimensions(1080,1920)
  check(await field('preset').inputValue() === 'phone', 'Preset did not follow rotation')
  await field('preset').selectOption('print')
  await dimensions(2480,3508)
  check(await field('resolution').inputValue() === '300', 'A4 resolution')
  await field('bg').selectOption('transparent')
  const paper = await q('.paperPreview .checked').boundingBox()
  check(paper.height > paper.width, 'Preview aspect')
  await field('preset').selectOption('square')
  check(await q(swap).isDisabled(), 'Square swap')
  await field('depth').selectOption('32')
  await field('mode').selectOption('CMYK')
  check(await field('depth').inputValue() === '16', 'CMYK cannot use 32-bit')
  await field('mode').selectOption('RGB')
  await field('depth').selectOption('8')
  await size(350, 440)
  await controls('New document on narrow screens')
  for (const k of ['h','w','depth','mode','resolution','format'])
    check((await field(k).boundingBox()).width > 95, 'Truncated input ' + k)
  await field('name').fill('Size Test')
  await field('w').fill('111')
  await field('h').fill('75')
  check(await field('preset').inputValue() === 'custom', 'Unmatched size should have a custom preset')
  await field('format').selectOption('PSB')
  await click(swap)
  await click('#modal .primary')
  await q('.tab.active').filter({hasText:'Size Test.psb'}).waitFor()
  check((await q('#dimensions').textContent()).includes('75 × 111'), 'Wrong actual dimensions')
  check(!errors.length, errors.join(' / '))
  return 'Dialog actions, drag and resize, presets, custom PSB and rotated canvas passed'
}
