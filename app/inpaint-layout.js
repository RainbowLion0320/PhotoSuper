import { escape } from './ui.js'
import { icon } from './icons.js'
import { nativeEditing } from './edit-service.js'

function action(id,glyph,title,label='') {
  return '<button type="button" data-ip="'+id+'" title="'+title+'" aria-label="'+title+'">'+
    icon(glyph,16)+(label ? '<span>'+label+'</span>' : '')+'</button>'
}
export function panelMarkup(name,hasSelection) {
  return `<header>
    <i>${icon('Sparkles',18)}</i><strong id="ip-title">局部重绘</strong>
    <span class="ip-filename">${escape(name)}</span>
    ${action('close','X','关闭')}
  </header>
  <section class="ip-work">
    <div class="ip-left">
      <div class="ip-tools ip-select-tools">
        ${action('smart','Wand','单击对象或拖框识别','智能框选')}
        ${action('rect','SquareDashed','拖框指定精确范围','选框')}
        <i></i>
        ${action('add','Brush','画笔加选（Shift）','加选')}
        ${action('subtract','Eraser','画笔减选（Alt）','减选')}
        ${action('pan','Hand','移动视图（空格）')}
        <span></span>${action('undo','Undo2','撤销范围更改')}
      </div>
      <div class="ip-tools ip-review-tools" hidden>
        ${action('after','Image','只看重绘结果','重绘后')}
        ${action('split','Columns2','左右拖动分界线对比原图和结果','左右对比')}
        <span></span><small>拖动画面平移 · 滚轮缩放</small>
      </div>
      <div class="ip-stage">
        <canvas tabindex="0" aria-label="选择局部重绘范围"></canvas>
        <div class="ip-divider" role="slider" aria-label="原图与重绘分界线" tabindex="0"
          aria-valuenow="50" aria-valuemin="0" aria-valuemax="100" hidden>
          <span>${icon('ArrowLeftRight',17)}</span>
        </div>
        <div class="ip-tip"></div>
        <div class="ip-progress" hidden><i></i><span></span></div>
        <div class="ip-mode-label" hidden></div>
        <div class="ip-mode-label ip-right-label" hidden>重绘后</div>
      </div>
      <div class="ip-viewbar">
        ${action('smaller','ZoomOut','缩小')}
        <button data-ip="fit" title="适合窗口">100%</button>
        ${action('larger','ZoomIn','放大')}
        ${action('fitIcon','Maximize','适合窗口')}
        <div class="ip-brush" hidden><span>大小</span><input type="range" aria-label="画笔大小" min="2" max="300" value="44"><output>44 px</output></div>
        <span class="ip-legend"><i></i>重绘范围</span>
        ${action('compare','Eye','按住对比原图','按住看原图')}
      </div>
    </div>
    <aside class="ip-side">
      <div class="ip-scroll">
        <div class="ip-tabs" aria-label="处理方式">
          ${action('local','Eraser','智能消除','智能消除')}
          ${action('ai','Sparkles','AI 重绘','AI 重绘')}
        </div>
        <div class="ip-edit">
          <p class="ip-desc">圈住想移除的内容，自动用周围的纹理补上。</p>
          <div class="ip-label"><b>重绘范围</b><span class="ip-count"></span></div>
          <div class="ip-short">
            ${hasSelection?action('restore','SquareDashed','恢复打开时的选区','原选区'):''}
            ${action('layer','Layers','取当前图层轮廓，可与选区取交集','图层轮廓')}
            ${action('identify','Wand','在选区内识别对象','识别主体')}
          </div>
          <div class="ip-range"><label for="ip-feather">向内柔化</label><input id="ip-feather" type="range" min="0" max="32" value="0"><output>0 px</output></div>
          <section class="ip-remote" hidden>
            <label class="ip-label" for="ip-provider"><b>图像服务</b><span>每次 1 张</span></label>
            <div class="ip-choose">
              <select id="ip-provider">
                <option value="openai">OpenAI · GPT Image 2.6 Flare</option>
                ${nativeEditing?'<option value="compatible">自定义兼容服务</option>':''}
                <option value="file">手动导出与导入</option>
              </select>
              ${action('settings','Settings2','服务设置')}
            </div>
            <div class="ip-settings" hidden>
              <div class="ip-custom" hidden>
                <label>服务地址<input type="url" autocomplete="off" spellcheck="false" id="ip-endpoint" placeholder="https://…/v1/images/edits"></label>
                <label>模型名称<input autocomplete="off" spellcheck="false" id="ip-model" placeholder="服务提供的模型名"></label>
              </div>
              <label>API 密钥<input type="password" id="ip-key" maxlength="2048" autocomplete="new-password" spellcheck="false" placeholder="粘贴此服务的密钥"></label>
              <div class="ip-key-actions">
                ${nativeEditing?'<label><input id="ip-remember" type="checkbox">记在本机（当前用户）</label>'+action('forget','Trash2','清除本机密钥','清除'):'<span>仅本次使用，关闭后清空</span>'}
              </div>
            </div>
            <div class="ip-generate">
              <label class="ip-label" for="ip-prompt"><b>想改成什么？</b></label>
              <textarea id="ip-prompt" maxlength="4000" spellcheck="false" placeholder="例如，把红宝石换成蓝色月光石，保留原来的光影"></textarea>
              <div class="ip-quality"><span>画质</span><select aria-label="生成画质"><option value="low">快速</option><option value="medium">标准</option><option value="high">精细</option></select></div>
            </div>
            <div class="ip-manual" hidden>
              <p>将裁切图和蒙版交给其他工具，导入同尺寸 PNG。只有蒙版范围内的结果会显示。</p>
              ${action('export','Download','导出图片和蒙版','导出重绘素材')}
              <input type="file" accept="image/png,.png" hidden>
            </div>
            <div class="ip-request">${action('packet','Eye','查看 1024 × 1024 裁切图','查看发送图片')}
              <label title="背景参考范围，按原稿像素留边。留空自动计算">留边<input id="ip-context" type="number" min="0" max="2048" step="1" placeholder="自动" aria-label="参考留边像素">px</label>
            </div>
          </section>
        </div>
        <div class="ip-result" hidden>
          ${icon('Check',20)}
          <h3>查看重绘结果</h3>
          <p>按住「看原图」对比效果。应用后新增带蒙版的图层，原来的图层都会保留。</p>
          <div class="ip-metrics"><span>新图层</span><b></b><span>受保护像素</span><b></b></div>
          ${action('revise','Brush','只在原范围内修改蒙版，不重复生成','调整蒙版')}
          ${action('back','RotateCcw','返回设置，不自动重新生成','返回设置')}
        </div>
        <div class="ip-revise" hidden>
          <h3>调整蒙版</h3><p>用减选隐藏不满意的部分。加选可以在本次重绘范围内恢复，不会再次请求服务。</p>
          ${action('all','RotateCcw','恢复全部重绘范围','恢复范围')}
        </div>
      </div>
      <div class="ip-submit">
        <p class="ip-error" role="alert" hidden></p>
        <div class="ip-summary">${icon('ShieldCheck',15)}<span></span></div>
        <button type="button" class="primary" data-ip="go"></button>
        <div class="ip-busy" hidden>
          ${action('cancel','X','停止处理','停止')}${action('minimize','Minus','转到后台继续处理','后台处理')}
        </div>
      </div>
    </aside>
  </section>`
}
