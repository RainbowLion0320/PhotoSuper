// This file runs inside the isolated WebView2 editor.
window.trial = (() => {
  const q = selector => document.querySelector(selector)
  const cmd = key => window.photoSuperCommand(key)
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
  let error
  addEventListener('pointermove', e => { if (e.buttons === 1) trial.moves++ },true)
  addEventListener('error', e => { error = e.message })
  async function step(key) {
    if (key === 'prepare') {
      cmd('deselect')
      const name = [...document.querySelectorAll('#rows .layer .name')].find(i => i.textContent === 'Target')
      if (!name) throw Error('Target layer missing')
      name.click()
    } else if (key === 'history') {
      for (const action of ['undo','redo']) {
        cmd(action)
        await frame()
        await frame()
      }
    } else if (key !== 'settle') {
      cmd('fit')
      cmd('tool-'+key)
      await frame()
      await frame()
      if (key === 'move' && q('#auto')?.checked) q('#auto').click()
    }
    await frame()
    await frame()
    if (error || q('dialog[open]')) throw Error(error || 'Unexpected modal')
    if (q('#rows .layer.active .name')?.textContent !== 'Target') throw Error('Wrong target')
  }
  return {
    state:null,
    moves:0,
    point(row) {
      const r = q('#picture').getBoundingClientRect()
      return [Math.round(r.x+r.width/2-33),Math.round(r.y+r.height/2+row*19)]
    },
    run(key) {
      this.state = null
      step(key).then(() => { this.state = 'ok' },e => { this.state = String(e.stack || e) })
    },
  }
})()
