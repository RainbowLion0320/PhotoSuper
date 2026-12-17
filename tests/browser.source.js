async (page) => {
  const base = 'output/native-source/'
  const q = (s) => page.locator(s),
    errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(18000)
  await page.setViewportSize({ width: 1520, height: 940 })
  await page.goto('http://127.0.0.1:4317')
  await q('.layer.active').waitFor()
  const stats = []
  for (const f of [
    'RGB8-72.psd',
    'RGB16-300.psb',
    'CMYK8-300.psd',
    'CMYK16-72.psb',
    'GRAYSCALE8-72.psd',
    'GRAYSCALE16-300.psb',
    'LAB8-300.psd',
    'LAB16-72.psb',
    'RGB32-72.psd',
  ]) {
    await q('#files').setInputFiles(base + 'source/' + f)
    await q('.tab.active').filter({ hasText: f }).waitFor()
    const heading = q('#stack .layer .name').filter({ hasText: 'Heading' })
    await heading.first().waitFor()
    await q('.layer').filter({ hasText: 'Labels' }).locator('.fold').click()
    await heading.first().waitFor({ state: 'hidden' })
    await q('#status').click()
    await q('.migration [data-do=export]:enabled').waitFor()
    await q('.mgTabs [data-tab=all]').click()
    await q('.mgFilter input').fill('Heading')
    await q('.mgRows [data-row]').filter({ hasText: 'Heading' }).first().click()
    await q('.mgTools [data-do=jump]').click()
    if ((await q('#stack .layer.active .name').first().innerText()) !== 'Heading') throw Error('locate')
    for (const [name, text] of [
      ['Heading', 'Nord 27'],
      ['Body', 'First edition.\nStudio 27.'],
      ['Note', 'Local notes'],
    ]) {
      await q('#stack .layer .name').filter({ hasText: name }).first().dblclick()
      const panel = q('.typePanel [name=text]')
      await panel.waitFor()
      await panel.fill(text)
      await q('.typePanel [data-commit]').click()
      await q('.typePanel').waitFor({ state: 'hidden' })
    }
    if (f.startsWith('LAB8')) await page.screenshot({ path: 'output/playwright/edited-lab.png' })
    const saved = page.waitForEvent('download')
    await q('header [data-action=save]').click()
    if (await q('#modal[open] .primary').count()) await q('#modal[open] .primary').click()
    await (await saved).saveAs(base + 'browser/' + f)
    stats.push(f)
  }
  if (errors.length) throw Error(errors.join('\n'))
  return { errors, stats }
}
