import { choose, field, escape, showDialog } from './ui.js'
import { sliceInfo } from '../core/slices.js'
import { isLayerSlice, automatic } from '../core/slice-layout.js'
import { boardOf } from '../core/artboards.js'

export const orderNames = { front: '置于顶层', forward: '上移一层', backward: '下移一层', back: '置于底层' }
const positions = {
  left: '左边缘',
  centerX: '水平居中',
  right: '右边缘',
  top: '顶边缘',
  centerY: '垂直居中',
  bottom: '底边缘',
}
const fieldText = (label, name, s, attrs = '') =>
  field(label, name, s, 'text', attrs).replace(' required', '')
const number = (label, name, n, from = 1, to = 16384) =>
  field(label, name, n, 'number', 'min="' + from + '" max="' + to + '"')
const flag = (label, name, on) =>
  `<label class="pageFlag"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}>${label}</label>`
export function sliceOptions(row, save) {
  const s = sliceInfo(row)
  const xy = (k, label, min) => number(label, k, s[k], min, 1000000)
  const type = automatic(row)
    ? '编辑时提升为用户切片'
    : isLayerSlice(row)
      ? '跟随图层 #' + row.associatedLayerId
      : '用户切片'
  const bg = s.background.startsWith('#')
  showDialog(
    '切片选项',
    `<div class="sliceOptions">
 <div class="sliceInfo">#${s.sliceId}　${type}</div>
 ${choose('切片类型', 'type', { image: '图像', noImage: '无图像' }, s.type)}
 ${fieldText('名称', 'name', s.name, 'autofocus maxlength="255"')}
 <fieldset class="slicePair" ${isLayerSlice(row) ? 'disabled' : ''}>
 ${xy('x', 'X', -1000000) + xy('y', 'Y', -1000000) + xy('width', '宽') + xy('height', '高')}
 </fieldset>
 ${fieldText('网址', 'url', s.url, 'placeholder="https://…"')}
 ${fieldText('目标', 'target', s.target, 'list="sliceTargets" placeholder="_self"')}
 <datalist id="sliceTargets"><option>_blank</option><option>_self</option><option>_parent</option><option>_top</option></datalist>
 ${fieldText('消息', 'message', s.message)}
 ${fieldText('替代文本', 'altTag', s.altTag)}
 <div data-slice-text>
 <label class="field"><span>单元格文字</span><textarea name="cellText" maxlength="65535">${escape(s.cellText)}</textarea></label>
 ${flag('文字为 HTML', 'cellTextIsHTML', s.cellTextIsHTML)}
 ${choose('水平对齐', 'horizontalAlignment', { default: '默认', left: '左', center: '居中', right: '右' }, s.horizontalAlignment)}
 ${choose('垂直对齐', 'verticalAlignment', { default: '默认', top: '顶部', middle: '居中', bottom: '底部', baseline: '基线' }, s.verticalAlignment)}
 </div>
 ${choose('背景色', 'background', { none: '无', matte: '消除锯齿底色', color: '自定颜色' }, bg ? 'color' : s.background)}
 ${field('颜色', 'color', bg ? s.background : '#ffffff', 'color')}
 </div>`,
    '确定',
    (v) => {
      const settings = {
        sliceId: s.sliceId,
        type: v.type,
        name: v.name,
        url: v.url,
        target: v.target,
        message: v.message,
        altTag: v.altTag,
        cellText: v.cellText,
        cellTextIsHTML: !!v.cellTextIsHTML,
        horizontalAlignment: v.horizontalAlignment,
        verticalAlignment: v.verticalAlignment,
        background: v.background === 'color' ? v.color : v.background,
      }
      if (!isLayerSlice(row))
        Object.assign(settings, { x: +v.x, y: +v.y, width: +v.width, height: +v.height })
      save('update', settings)
    },
    (f) => {
      const v = f.elements
      const show = () => {
        f.querySelector('[data-slice-text]').hidden = v.type.value === 'image'
        v.color.closest('label').hidden = v.background.value !== 'color'
      }
      v.type.onchange = v.background.onchange = show
      show()
    },
  )
}
export function sliceDivision(t, k, ids, save) {
  const guide = k === 'fromGuides',
    divide = k === 'divide'
  const b = guide && boardOf(t.doc, t.id)
  const title = divide ? '划分切片' : guide ? '基于参考线新建切片' : '网格切片'
  showDialog(
    title,
    (guide
      ? b
        ? choose('范围', 'scope', { whole: '整个画布', board: b.name }, 'board')
        : ''
      : number('纵向列数', 'columns', 2, 1, 4096) + number('横向行数', 'rows', 2, 1, 4096)) +
      (divide
        ? ''
        : fieldText('名称前缀', 'name', t.doc.slices?.[0].groupName || '', 'maxlength="240"') +
          flag('替换现有切片', 'replace', true) +
          '<p class="muted">替换操作会移除原切片的名称、网址和链接。可通过历史记录撤销。</p>'),
    divide ? '划分' : '建立',
    (v) =>
      save(k, {
        ...(divide ? { sliceIds: ids } : { name: v.name, replace: !!v.replace }),
        ...(guide ? (v.scope === 'board' ? { boardId: b.id } : {}) : { columns: +v.columns, rows: +v.rows }),
      }),
  )
}
export function sliceArrange(ids, save) {
  const dist = { ...positions, gapX: '水平等间距', gapY: '垂直等间距' }
  const choices =
    ids.length === 1
      ? orderNames
      : {
          ...Object.fromEntries(Object.entries(positions).map(([k, v]) => ['align-' + k, '对齐 · ' + v])),
          ...(ids.length < 3
            ? {}
            : Object.fromEntries(Object.entries(dist).map(([k, v]) => ['distribute-' + k, '分布 · ' + v]))),
        }
  showDialog('排列与对齐', choose('方式', 'mode', choices, Object.keys(choices)[0]), '确定', (v) => {
    if (ids.length === 1) save('order', { sliceId: ids[0], where: v.mode })
    else {
      const [k, edge] = v.mode.split('-')
      save(k, { sliceIds: ids, edge })
    }
  })
}
