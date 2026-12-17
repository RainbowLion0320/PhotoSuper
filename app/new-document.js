import { choose, field, showDialog } from './ui.js'
import { icon } from './icons.js'

export function newDocumentDialog(name, clip, create) {
  const presets = {
    ...(clip && { clipboard: ['剪贴板 · ' + clip.box.width + ' × ' + clip.box.height, clip.box.width, clip.box.height, 72] }),
    wide: ['高清横屏', 1920, 1080, 72],
    square: ['方形', 1080, 1080, 72],
    phone: ['手机竖屏', 1080, 1920, 72],
    print: ['A4 · 2480 × 3508', 2480, 3508, 300],
  }
  const initial = clip ? 'clipboard' : 'wide'
  const choices = Object.fromEntries(Object.entries(presets).map(([key, [label]]) => [key, label]))
  const limits = 'min="1" max="16384"'
  showDialog(
    '新建文档',
    `<div class="newDocHead">
      <div class="paperPreview" aria-hidden="true"><div><i></i></div><span></span></div>
      <div class="newDocFields">
        ${field('名称', 'name', name, 'text', 'autofocus maxlength="120"')}
        ${choose('预设', 'preset', { ...choices, custom: '自定义' }, initial)}
        <div class="newDocSize">
          ${field('宽度 px', 'w', presets[initial][1], 'number', limits)}
          <button type="button" data-swap-size title="交换宽度和高度" aria-label="交换宽度和高度">${icon('ArrowLeftRight', 17)}</button>
          ${field('高度 px', 'h', presets[initial][2], 'number', limits)}
        </div>
      </div>
    </div>
    <div class="newDocDetails">
      ${choose('背景', 'bg', { '#ffffff': '白色', transparent: '透明', '#000000': '黑色' }, '#ffffff')}
      <label class="pageFlag"><input type="checkbox" name="board">使用画板</label>
      ${choose('颜色模式', 'mode', { RGB: 'RGB 颜色', Grayscale: '灰度', CMYK: 'CMYK 颜色', Lab: 'Lab 颜色' }, 'RGB')}
      ${choose('位深', 'depth', { 8: '8 位 / 通道', 16: '16 位 / 通道', 32: '32 位 / 通道' }, '8')}
      ${field('分辨率 PPI', 'resolution', 72, 'number', 'min="1" max="32000"')}
      ${choose('文件格式', 'format', { PSD: 'PSD', PSB: 'PSB' }, 'PSD')}
    </div>`,
    '创建',
    create,
    (form) => {
      const { preset, w, h, bg, mode, depth, resolution } = form.elements
      const paper = form.querySelector('.paperPreview i')
      const caption = form.querySelector('.paperPreview span')
      const swap = form.querySelector('[data-swap-size]')
      const refresh = () => {
        const width = +w.value, height = +h.value
        const matches = ([, x, y, ppi]) => width === x && height === y && +resolution.value === ppi
        if (!presets[preset.value] || !matches(presets[preset.value]))
          preset.value = Object.keys(presets).find((key) => matches(presets[key])) || 'custom'
        swap.disabled = width === height || !w.validity.valid || !h.validity.valid
        paper.hidden = !w.validity.valid || !h.validity.valid
        if (paper.hidden) {
          caption.textContent = '请检查尺寸'
          return
        }
        const scale = Math.min(112 / width, 90 / height)
        paper.style.width = Math.max(1, Math.round(width * scale)) + 'px'
        paper.style.height = Math.max(1, Math.round(height * scale)) + 'px'
        paper.classList.toggle('checked', bg.value === 'transparent')
        paper.style.backgroundColor = bg.value
        caption.textContent = width + ' × ' + height + ' px'
      }
      mode.onchange = () => {
        const noHDR = ['CMYK', 'Lab'].includes(mode.value)
        depth.querySelector('[value="32"]').disabled = noHDR
        if (noHDR && depth.value === '32') depth.value = '16'
      }
      preset.onchange = () => {
        if (preset.value === 'custom') {
          w.select()
          return
        }
        const [, x, y, ppi] = presets[preset.value]
        w.value = x
        h.value = y
        resolution.value = ppi
        refresh()
      }
      swap.onclick = () => {
        const width = w.value
        w.value = h.value
        h.value = width
        refresh()
      }
      for (const input of [w, h, resolution]) input.oninput = refresh
      bg.onchange = refresh
      refresh()
    },
  )
}
