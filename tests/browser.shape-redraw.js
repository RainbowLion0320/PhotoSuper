async (page) => {
  // Run node tests/stale-shape.js output/playwright/shape-redraw before this test.
  const root = 'output/playwright/shape-redraw/'
  const q = (s) => page.locator(s),
    errors = [],
    key = (s) => page.keyboard.press(s)
  const check = (v, m) => {
    if (!v) throw Error(m)
  }
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(6000)
  await page.setViewportSize({ width: 350, height: 520 })
  await page.goto('http://127.0.0.1:4317/')
  await q('.layer.active').first().waitFor({ state: 'attached' })
  const open = async (file) => {
    await q('#files').setInputFiles(root + file)
    await q('.tab.active').filter({ hasText: file }).waitFor({ state: 'attached' })
  }
  const doIt = async (text) => {
    await key('Control+k')
    await q('.ps-finder input').fill(text)
    await q('.pf-item .pf-text').filter({ hasText: text }).first().click()
  }
  const fit = async (box) => {
    const dims = await box.evaluate((el) => [
      el.getBoundingClientRect().x,
      el.getBoundingClientRect().y,
      el.getBoundingClientRect().right - innerWidth,
      el.getBoundingClientRect().bottom - innerHeight,
      el.scrollWidth - el.clientWidth,
    ])
    check(dims[0] >= 0 && dims[1] >= 0 && dims.slice(2).every((x) => x <= 1), 'overflow ' + dims)
  }
  await open('stale.psb')
  const title = await q('.tab.active').innerText()
  await doIt('像素与结构对照')
  const proof = q('.proofPanel[open]')
  await proof.locator('select').selectOption('shapes')
  await proof.locator('.proofStats').filter({ hasText: '255 / 255' }).waitFor()
  await fit(proof)
  await proof.locator('[data-mode=delta]').click()
  await proof.screenshot({ path: root + 'difference.png' })
  let saved = page.waitForEvent('download')
  await proof.locator('[data-export]').click()
  await (await saved).saveAs(root + 'delta.png')
  await proof.locator('.actions [data-close]').click()
  check((await q('.tab.active').innerText()) === title, 'comparison dirtied document')
  const panel = q('.shapePanel[open]'),
    field = (n) => panel.locator('[name=' + n + ']'),
    section = (n) => panel.locator('[data-section=' + n + ']').click()
  const edit = async () => {
    await doIt('形状属性')
    await section('stroke')
  }
  const verify = async () => {
    await edit()
    check((await field('strokeWidth').inputValue()) === '6', 'stroke width')
    check((await field('dashUnit').inputValue()) === 'width', 'relative dash unit')
    check((await field('dashes').inputValue()) === '3 2', 'relative segments')
    await section('frame')
    check(await field('alignPixels').isChecked(), 'pixel alignment')
    await key('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
  await edit()
  await field('strokeEnabled').check()
  await field('strokeWidth').fill('4')
  await field('dashes').fill('12 8')
  await field('dashUnit').selectOption('width')
  check((await field('dashes').inputValue()) === '3 2', 'conversion')
  await field('strokeWidth').fill('6')
  await field('dashUnit').selectOption('pixels')
  check((await field('dashes').inputValue()) === '18 12', 'resize')
  await field('dashUnit').selectOption('width')
  await fit(panel)
  await panel.screenshot({ path: root + 'stroke.png' })
  await section('frame')
  await field('alignPixels').check()
  await fit(panel)
  await panel.locator('[data-commit]').click()
  await panel.waitFor({ state: 'hidden' })
  await key('Control+z')
  await edit()
  check(!(await field('strokeEnabled').isChecked()), 'undo')
  await key('Escape')
  await panel.waitFor({ state: 'hidden' })
  await key('Control+Shift+z')
  await verify()
  saved = page.waitForEvent('download')
  await doIt('存储 PSD 或 PSB 副本')
  await page.getByRole('button', { name: '继续保存', exact: true }).click()
  await (await saved).saveAs(root + 'edited.psb')
  await open('edited.psb')
  await verify()
  check(!errors.length, errors.join())
  return 'shape-redraw OK'
}
