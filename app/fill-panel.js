import { builtinPatterns } from '../core/paint-samples.js'
import { floating, live, livePreview } from './adjust.js'
import { choose, field } from './ui.js'
import { toggle } from './styles-panel.js'
import { inkModes } from './brush-panel.js'
import { shapeInks } from './shape-inks.js'
import { paintColor } from './color.js'

export function patternOptions(doc) {
  return { ...builtinPatterns, ...Object.fromEntries((doc.patterns || []).map((p) => [p.id, p.name])) }
}
export function fillPanel({ doc, ink, apply, paint, pixels, stroke, prepare, repair }) {
  const inks = pixels && shapeInks(doc, null, {color: paintColor(doc,'fg',false)})
  const content = {
    foreground: '前景色',
    background: '背景色',
    color: '颜色…',
    black: '黑色',
    gray: '50% 灰色',
    white: '白色',
    pattern: '图案',
  }
  if (repair && !stroke && doc.selection) content.repair = '内容识别…'
  const { box, q } = floating(
    stroke ? '描边' : '填充',
    `
  ${stroke ? field('宽度', 'width', 3, 'number', 'min="1" max="1000"') + choose('位置', 'position', { inside: '内部', center: '居中', outside: '外部' }, 'center') : ''}
  ${choose('内容', 'content', content, stroke ? 'color' : 'foreground')}
  <div class="fillSwatch">${field('颜色', 'color', ink.fg, 'color')}${inks ? inks.html('color', ink.fg) : ''}</div>
  <div class="fillPattern">
    ${choose('自定图案', 'patternId', patternOptions(doc), '@checker')}
    ${field('缩放 %', 'patternScale', 100, 'number', 'min="1" max="10000"')}
    ${field('角度 °', 'patternAngle', 0, 'number', 'min="-360" max="360"')}
  </div>
  <div class="fillBlend">
    ${choose('混合模式', 'blendMode', inkModes, 'normal')}
    ${field('不透明度 %', 'opacity', 100, 'number', 'min="0" max="100"')}
    <div class="row">${toggle('保留透明区域', 'preserveAlpha', false)}${live}</div>
  </div>`,
    () => {
      if (value('content') === 'repair') setTimeout(repair, 0)
      else apply(op(), stroke ? '描边' : '填充')
    },
    () => paint(),
  )
  box.classList.add('fillPanel')
  if (inks) inks.connect(box)
  const input = (k) => q('[name=' + k + ']')
  const value = (k) => input(k).value
  function op() {
    const mode = value('content')
    const color = {
      foreground: pixels ? paintColor(doc) : ink.fg,
      background: pixels ? paintColor(doc, 'bg') : ink.bg,
      color: inks ? inks.get('color', value('color')) : value('color'),
      black: '#000000',
      gray: '#808080',
      white: '#ffffff',
      pattern: ink.fg,
    }[mode]
    return prepare({
      op: stroke ? 'strokeSelection' : 'fill',
      color,
      blendMode: value('blendMode'),
      opacity: +value('opacity') / 100,
      preserveAlpha: input('preserveAlpha').checked,
      ...(stroke ? { position: value('position'), width: +value('width') } : {}),
      ...(mode === 'pattern'
        ? {
            background: ink.bg,
            patternId: value('patternId'),
            patternScale: +value('patternScale') / 100,
            patternAngle: +value('patternAngle'),
          }
        : {}),
    })
  }
  const preview = livePreview(doc, q, paint, op)
  const update = () => {
    const mode = value('content')
    q('.fillSwatch').hidden = mode !== 'color'
    q('.fillPattern').hidden = mode !== 'pattern'
    q('.fillBlend').hidden = mode === 'repair'
    q('[data-commit]').textContent = mode === 'repair' ? '继续…' : '确定'
    if (mode === 'repair') {
      q('.warn').hidden = true
      paint()
    } else preview()
  }
  box.oninput = update
  update()
}
