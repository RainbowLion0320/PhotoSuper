import { icon } from './icons.js'
import { rawBtn as b, tools } from './raw-controls.js'
import { escape, options } from './ui.js'
import { rawProfiles } from '../core/raw-options.js'

export function rawLayout(entries, mode) {
  const single = entries.length === 1,
    editing = mode === 'edit',
    placing = mode === 'place' || mode === 'smart'
  return `<div class="crTop">
    <span class="crMark">${icon('Camera', 19)} 相机 RAW</span>
    <div class="crButtons">
     ${b('undo', '撤销 ⌘Z', 'Undo2')}${b('redo', '重做 ⇧⌘Z', 'Redo2')}${b('reset', '还原到打开时的参数', 'RotateCcw')}
    </div>
    <div class="crHeading"><b id="rawName"></b><small id="rawModel"></small></div>
    <div class="crButtons">
     ${b('picker', '白平衡取样 I', 'Pipette')}${b('hand', '抓手 H', 'Hand')}
     ${b('compare', '分割对比 \\', 'Columns2', '对比')}${b('saveXmp', '保存显影设置', 'Download', 'XMP')}
     ${b('close', '关闭 Esc', 'X')}
    </div>
  </div>
  <div class="crMain">
  <div class="crLeft">
    <div id="rawStage">
      <div id="rawFrame" hidden><canvas id="rawCanvas"></canvas><div id="rawSplit" hidden><i>原始调色</i><i>调整后</i></div></div>
      <canvas id="rawGuides"></canvas><div class="crLoading" id="rawBusy" hidden></div>
    </div>
    <div class="crBar">
      ${b('fit', '适合屏幕', null, '适合')}${b('minus', '缩小', 'Minus')}<output id="rawZoom">—</output>${b('plus', '放大', 'Plus')}${b('actual', '实际像素', null, '100%')}
      <span id="rawSize"></span><span class="grow"></span><span id="rawValues"></span>
    </div>
    ${
      single
        ? ''
        : `<div class="crStrip">
     <div id="rawFilm">${entries
       .map(
         (entry, i) => `<div data-file="${i}">
        <button data-raw="switch:${i}" title="${escape(entry.filename)}">
        <canvas width="112" height="76"></canvas><span>${escape(entry.filename)}</span></button>
        <input type="checkbox" checked aria-label="选取 ${escape(entry.filename)}" data-select="${i}">
       </div>`,
       )
       .join('')}</div>
     <div>${b('all', '全选或仅选当前', null, '全选 / 当前')}${b('sync', '同步当前参数到所选文件', null, '同步设置')}</div>
    </div>`
    }
  </div>
  <section class="crRight">
   <div class="crHistogram">
    <canvas id="rawHistogram" width="640" height="180" aria-label="RGB 直方图"></canvas>
    ${b('shadows', '显示阴影剪切 J', null, '◢')}${b('highlights', '显示高光剪切 J', null, '◣')}
    <div id="rawReadout"></div>
   </div>
   <div id="rawTitle"></div>
   <div id="rawControls"></div>
  </section>
  <div class="crTools">
    ${Object.entries(tools)
      .map(([id, [glyph, title, key]]) =>
        b('mode:' + id, title + (key ? ' ' + key : ''), glyph, title.length > 2 ? title.slice(0, 2) : title),
      )
      .join('')}
  </div>
  </div>
  <div id="rawStatus" role="status"></div>
  <div class="crBottom">
    <select aria-label="工作空间" id="rawProfile" data-choice="profile">${options(rawProfiles)}</select>
    <select aria-label="位深" id="rawDepth" data-choice="depth">${options({ 8: '8 位', 16: '16 位', 32: '32 位浮点' })}</select>
    <label>长边<input id="rawMax" title="留空保留原始尺寸" type="number" min="1" max="16384" step="1" placeholder="原大">px</label>
    <label class="crRes"><input id="rawResolution" type="number" min="1" max="32000" aria-label="分辨率">ppi</label>
    <span class="grow"></span>
    ${editing ? `<select id="rawScope" aria-label="更新范围">${options({ all: '全部关联实例', instance: '仅当前实例' })}</select>` : placing ? '' : `<label title="作为可重新显影的 PSB 智能对象打开，内嵌原始文件及其中的元数据"><input type="checkbox" id="rawEmbed" data-switch="embedOriginal">嵌入原稿</label>`}
    ${b('cancel', '取消', null, '取消')}<button type="button" class="primary" data-raw="apply" id="rawOpen">${editing ? '更新对象' : placing ? '置入' : '打开'}</button>
  </div>
  <input type="file" hidden id="rawPicker">`
}
