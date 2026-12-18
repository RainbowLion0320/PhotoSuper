async page => {
  // Use the originals from tests/preview-recovery.js, including the PSB set.
  const fixture = 'output/playwright/preview-recovery/'
  const q = (selector) => page.locator(selector)
  const errors = []
  const check = (ok, message) => { if (!ok) throw Error(message) }
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(20000)
  await page.setViewportSize({ width: 1290, height: 874 })
  await page.goto('http://127.0.0.1:4317/')
  await q('.layer.active').first().waitFor()
  await page.keyboard.press('Control+Alt+o')
  const lib = q('.projectLibrary[open]')
  await lib.locator('[data-tree]').setInputFiles(fixture + 'original')
  await lib.locator('.libGrid button').nth(21).waitFor()
  await lib.locator('[data-migrate]').click()
  const box = q('.projectMigrate[open]'), b = (s) => box.locator(s)
  const rebuild = b('[data-rebuild]'), restore = b('[data-restore]')
  const ready = (text) => b('[data-info]').filter({ hasText: text }).waitFor()
  check(await rebuild.inputValue() === '' && !await restore.isVisible(), 'initial settings')
  await b('[data-dry]').click()
  await ready('预检完成')
  check(await b('[data-preview-result]').count() === 22, 'unrepaired diagnosis')
  await rebuild.selectOption('flagged')
  check(await b('[data-preview-result]').count() === 0 && !await restore.isChecked(), 'reset preflight')
  await b('[data-dry]').click()
  await ready('重建 18 份预览')
  check(await b('li').filter({ hasText: '未重建预览' }).count() === 4, 'leave type caches alone')
  await restore.check()
  const placement = b('[data-placement]')
  check(await placement.inputValue() === 'keep', 'Placement must preserve positions by default')
  await placement.selectOption('fit')
  await b('[data-dry]').click()
  await ready('补绘 4 个文字层')
  check(await b('li').filter({ hasText: '已适配画布' }).count() === 2, 'Fit only two clipped titles')
  await rebuild.selectOption('')
  await rebuild.selectOption('all')
  check(!await restore.isChecked() && !await placement.isVisible() &&
    await placement.inputValue() === 'keep', 'restoration needs explicit opt-in')
  await restore.check()
  await b('[data-preview]').check()
  const saving = page.waitForEvent('download')
  await b('[data-save]').click()
  await (await saving).saveAs(fixture + 'migration.zip')
  await ready('补绘 4 个文字层')
  check(await b('li.review').count() === 22, await b('[data-summary]').innerText())
  const detail = b('[data-preview-result]').first()
  await detail.locator('summary').click()
  check((await detail.innerText()).includes('逐像素一致'), 'reopened preview details')
  for (const [width, height] of [[1290, 874], [720, 580], [440, 720]]) {
    await page.setViewportSize({ width, height })
    await b('fieldset').evaluate((node) => { node.scrollTop = 0 })
    check(await box.evaluate((node) => [node, ...node.querySelectorAll('fieldset, .pmBody, footer, .pmResults')]
      .every((item) => item.scrollWidth <= item.clientWidth + 2)), 'horizontal overflow ' + width)
    check(await b('[data-info]').isVisible() && await b('[data-summary]').evaluate((el) =>
      el.getBoundingClientRect().bottom <= el.closest('.pmBody').getBoundingClientRect().bottom),
    'hidden migration results ' + width)
    await box.screenshot({ path: fixture + 'migration-' + width + '.png' })
  }
  await b('[data-close]').click()
  await lib.locator('[data-clear]').click()
  await lib.locator('[data-close]').click()
  await q('#files').setInputFiles(fixture + 'migration.zip')
  await lib.locator('[data-archive-result]').filter({ hasText: '已校验 22 份' }).waitFor()
  check(!errors.length, errors.join(' | '))
  return '22 preview copies verified, 4 text layers restored'
}
