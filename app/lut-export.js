import { flatten } from '../core/document.js'
import { lutText, lookupOutputs } from '../core/lut-write.js'
import { check } from '../core/surface.js'
import { writeLookups } from './background-save.js'
import { field, choose, showDialog, onDialogClose, escape, toast } from './ui.js'
import { toggle } from './styles-panel.js'

const quality = { 7: '低 · 7', 16: '中 · 16', 32: '高 · 32', 64: '最高 · 64', custom: '自定' }
export function exportLookup(tab, download, validate) {
  const doc = tab.doc,
    base = tab.name.replace(/\.[^.]+$/, '') || 'PhotoSuper'
  const layers = flatten(doc.layers).filter((l) => l.adjustment)
  check(layers.length, '请先新建调整图层')
  const size = doc.mode === 'CMYK' ? 17 : 32
  const left = `<div class="lutExport">
 ${field('描述', 'title', base, 'text', 'maxlength="240"')}
 <label class="field"><span>版权信息</span><input name="copyright" maxlength="512" placeholder="可选"></label>
 <div class="lutPair">${choose('品质', 'quality', quality, String(size) in quality ? String(size) : 'custom')}${field('网格点', 'grid', size, 'number', 'min="2" max="129"')}</div>
 <section class="lutChecks">${lookupOutputs.map((k) => toggle(k.toUpperCase(), 'fmt-' + k, doc.mode === 'RGB' ? k === 'cube' : k === 'icc')).join('')}</section>
 ${choose('3DL 输出位深', 'outputBits', { 8: '8 位', 10: '10 位', 12: '12 位', 16: '16 位' }, '12')}
 <small>${doc.mode === 'Lab' ? 'ICC 使用抽象配置文件，其余格式转为 RGB。' : doc.mode === 'CMYK' ? 'ICC 使用四色设备链接，建议 17 或 33 点。其余格式转为 RGB。' : '多个格式打包为 ZIP。'} 仅包含所选的可见调整，局部蒙版无法导出。</small>
 <details><summary>调整图层（${layers.length}）</summary>
 <div class="lutList">${layers.map((l) => `<label><input type="checkbox" data-id="${l.id}" ${l.hidden || l.opacity === 0 ? 'disabled' : 'checked'}>${escape(l.name)}</label>`).join('')}</div></details>
 <div class="lutBar"><button type="button" data-test>计算并检查</button><span data-status role="status"></span></div>
 <div data-reports></div></div>`
  let ready,
    run,
    busy = false
  showDialog(
    '导出颜色查找表',
    left,
    '存储',
    async () => {
      if (busy) return false
      if (!ready && !(await run())) return false
      if (!ready) return false
      check(tab.doc === doc, '文档发生了变化，请重新导出')
      validate(tab)
      const title =
        lutText(ready.title)
          .replace(/[\\/:*?"<>|]/g, '_')
          .replace(/^\.+/, '') || 'grade'
      const name = title + '.' + ready.extension
      if (!(await download(name, ready.bytes, 'application/octet-stream'))) return false
      toast('颜色查找表已存储 · ' + name)
    },
    (form) => {
      const q = (s) => form.querySelector(s),
        el = (k) => form.elements.namedItem(k)
      const status = q('[data-status]'),
        reports = q('[data-reports]'),
        test = q('[data-test]'),
        submit = q('[type=submit]')
      let controller
      const formats = () => lookupOutputs.filter((k) => el('fmt-' + k).checked)
      function reset() {
        controller?.abort()
        busy = false
        ready = null
        submit.disabled = test.disabled = false
        reports.replaceChildren()
        el('outputBits').closest('label').hidden = !el('fmt-3dl').checked
        status.textContent = formats().length > 1 ? '打包为 ZIP' : ''
        q('#formerror').textContent = ''
      }
      form.oninput = (e) => {
        if (e.target === el('grid')) el('quality').value = 'custom'
        if (e.target === el('quality') && e.target.value !== 'custom') el('grid').value = e.target.value
        reset()
      }
      run = async () => {
        if (!form.reportValidity()) return false
        reset()
        controller = new AbortController()
        const { signal } = controller
        busy = submit.disabled = test.disabled = true
        try {
          const selected = [...form.querySelectorAll('[data-id]:checked')].map((c) => +c.dataset.id)
          const all = form.querySelectorAll('[data-id]:enabled').length === selected.length
          const options = {
            title: el('title').value,
            copyright: el('copyright').value,
            grid: +el('grid').value,
            outputBits: +el('outputBits').value,
            formats: formats(),
            ids: all ? undefined : selected,
          }
          check(options.formats.length, '至少选择一种格式')
          check(selected.length, '至少需要一个可见的调整图层')
          status.textContent = '正在计算与读回…'
          const product = await writeLookups(doc, signal, options)
          if (signal.aborted) return false
          ready = { ...product, title: options.title }
          const rows = product.reports
          status.textContent =
            rows[0].items.length +
            ' 个调整 · ' +
            (ready.bytes.length / 1024).toFixed(1) +
            ' KB' +
            (product.worker ? ' · 后台' : '')
          reports.innerHTML =
            '<div>网格读回 · 平均与最大通道偏差</div>' +
            rows
              .map(
                (r) =>
                  `<div class="lutMetrics"><b>${r.format.toUpperCase()} · ${r.mode}</b><span>${r.readback.mae.toPrecision(3)} / ${r.readback.max.toPrecision(3)}</span></div>${r.clipped ? '<div class="warn">已限制 ' + r.clipped + ' 个超范围通道值</div>' : ''}`,
              )
              .join('')
          return true
        } catch (e) {
          if (!signal.aborted) {
            status.textContent = ''
            q('#formerror').textContent = e.message
          }
          return false
        } finally {
          if (!signal.aborted) busy = submit.disabled = test.disabled = false
        }
      }
      test.onclick = run
      onDialogClose(form, () => {
        controller?.abort()
        ready = null
      })
      reset()
    },
  )
}
