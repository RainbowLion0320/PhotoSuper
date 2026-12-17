import { exportGroup, groupItems } from '../core/bulk-export.js'
import { check } from '../core/surface.js'
import { choose, showDialog, toast } from './ui.js'
export async function encode(c, format) {
  const type = 'image/' + (format === 'jpg' ? 'jpeg' : format)
  const b = await new Promise((resolve) => c.toBlob(resolve, type, 0.94))
  check(b?.type === type, '当前浏览器不支持此编码，请选 PNG 或 JPEG')
  return new Uint8Array(await b.arrayBuffer())
}
export function exportDialog(tab, group, title, download, selection = []) {
  const slices = group === 'slices'
  const doc = tab.doc
  const items = groupItems(doc, group, slices ? { html: true } : {})
  check(items.length, '请先创建' + title)
  const types = {
    png: 'PNG · 保留透明',
    jpg: 'JPEG · 白色背景',
    webp: 'WebP',
    psd: 'PSD · 保留图层',
    psb: 'PSB · 保留图层',
  }
  let form,
    busy = false
  showDialog(
    title + '导出到文件',
    `${slices ? choose('范围', 'scope', { users: '用户和图层切片', all: '包含自动切片', ...(selection.length ? { selected: '所选切片 · ' + selection.length } : {}) }, 'users') : ''}
 ${choose('格式', 'format', types, 'png')}
 ${choose('图像尺寸', 'maxSize', { 0: '原始尺寸', 4096: '长边至多 4096 px', 2048: '长边至多 2048 px', 1024: '长边至多 1024 px' }, '0')}
 ${slices ? '<label class="pageFlag"><input type="checkbox" name="html">生成 HTML，并包含自动切片</label><p class="muted">网页使用本地图片，保留基础文本格式和网页链接。分层稿会保留画布外的图层数据。</p>' : ''}
 <div class="muted" data-progress aria-live="polite">${slices ? '无图像切片只在 HTML 中显示。' : '按顺序将 ' + items.length + ' 个文件打包成 ZIP。导出不改变画布。'}</div>`,
    '导出 ZIP',
    async (v) => {
      check(!busy, '正在导出')
      busy = true
      const button = form.querySelector('.primary')
      button.disabled = true
      try {
        const { bytes, files } = await exportGroup(
          doc,
          {
            group,
            format: v.format,
            maxSize: +v.maxSize || undefined,
            ...(slices
              ? {
                  html: !!v.html,
                  includeAuto: v.scope === 'all',
                  sliceIds: v.scope === 'selected' ? selection : undefined,
                }
              : {}),
          },
          encode,
          async (i, total) => {
            if (!form.isConnected || !form.closest('dialog')?.open) throw Error('已取消导出')
            form.querySelector('[data-progress]').textContent =
              i < total ? '正在处理 ' + (i + 1) + ' / ' + total : '正在打包…'
            await new Promise((r) => requestAnimationFrame(r))
          },
        )
        if (!form.isConnected || !form.closest('dialog')?.open) return false
        if (await download(tab.name.replace(/\.[^.]+$/, '') + '-' + title + '.zip', bytes, 'application/zip'))
          toast('已导出 ' + files.length + ' 个文件')
      } catch (e) {
        if (!form.isConnected || !form.closest('dialog')?.open) return false
        throw e
      } finally {
        busy = false
        button.disabled = false
      }
    },
    (f) => {
      form = f
      const sync = () => {
        const v = f.elements,
          ps = ['psd', 'psb'].includes(v.format.value)
        v.maxSize.disabled = ps
        if (!slices) return
        if (ps) v.html.checked = false
        v.html.disabled = ps
        if (v.html.checked) v.scope.value = 'all'
        v.scope.disabled = v.html.checked
        const params = {
          html: v.html.checked,
          includeAuto: v.scope.value === 'all',
          sliceIds: v.scope.value === 'selected' ? selection : undefined,
        }
        const items = groupItems(doc, 'slices', params)
        const count = items.filter((s) => s.type === 'image').length
        f.querySelector('[data-progress]').textContent =
          count + ' 个图像文件' + (params.html ? '和一个静态网页' : '，无图像切片仅在网页中显示。')
        f.querySelector('.primary').disabled = !count && !params.html
      }
      f.elements.format.onchange = sync
      if (slices) {
        f.elements.scope.onchange = sync
        f.elements.html.onchange = sync
        sync()
      }
    },
  )
}
