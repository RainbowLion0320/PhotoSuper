import { menus, submenus, tools, escape, displayKey } from './ui.js'
import { icon } from './icons.js'
import { typeNames } from '../core/document.js'

const commands = {
  foreColor: ['Pipette', '拾色器 前景色 颜色分量 单黑 CMYK Lab HDR foreground color picker'],
  backColor: ['Pipette', '拾色器 背景色 颜色分量 CMYK Lab HDR background color picker'],
  swap: ['ArrowLeftRight', 'swap colors 交换颜色'],
  protectedCopy: ['ShieldCheck', 'PSD PSB smart object protect adjustments gradients 保护调整层 渐变 色标 保留分层 兼容副本 智能对象 交付 Photoshop'],
  appearanceCopy: ['Copy', 'export merged appearance copy PSD PSB flatten 导出外观 合并图层 拼合副本 交付 Photoshop'],
  library: ['Grid2x2', 'project browser folder search browse 文稿浏览器 文件夹 搜索 迁移'],
  compatibility: ['ShieldCheck', 'psd compatibility check report migration audit inspect fonts links roundtrip 兼容性报告 迁移检查 缺失字体 链接 读回'],
  linkPackage: ['FolderOpen', 'package relink assets zip 打包 收集素材 更新链接'],
  largeOpen: ['Frame', 'large region window PSB crop 超大文件 选区 分区打开'],
  largeSave: ['Save', 'write back region batch original mask channel PSB 存回 蒙版 通道 原尺寸 连续编辑 暂存 下一处'],
  'workspace:manage': ['Settings2', 'workspace preferences panels settings 工作区 设置 面板 停靠'],
  'workspace:new': ['PanelRight', 'save new workspace 新建工作区 保存 布局'],
  'workspace:tools': ['GripVertical', 'customize toolbar 自定工具栏 隐藏 排序 更多工具'],
  'workspace:reset': ['PanelLeft', 'reset workspace restore default 重置工作区 默认布局 找回面板'],
  'workspace:export': ['Download', 'export workspace 导出工作区 换机'],
  'workspace:import': ['FolderOpen', 'import workspace 导入工作区 布局'],
  'arrange:window': ['Columns2', 'new window 第二视图 新窗口'],
  'arrange:columns': ['Columns2', 'arrange vertical 双联 分屏 多窗口'],
  'arrange:rows': ['Columns2', 'arrange horizontal 上下 分屏 多窗口'],
  'arrange:detail': ['Maximize', 'detail navigator 导航器 局部 放大 全图 缩略图'],
  'arrange:saved': ['Columns2', 'before after 对照 改前 改后 差值 划分 版本'],
  'arrange:pin': ['LockKeyhole', 'reference freeze 固定参考 版本 快照'],
  'arrange:link': ['Link2', 'match all linked 联动 多窗口'],
  'arrange:single': ['PanelLeft', 'consolidate tabs 回到单窗口'],

  'variables:define': ['Layers', 'variables define 变量 定义模板 像素替换 可见性 文字替换'],
  'variables:sets': ['Grid2x2', 'data sets datasets 变量 数据组 模板'],
  'variables:apply': ['Play', 'apply data set 应用数据组'],
  'variables:import': ['Grid2x2', 'import variable csv tsv data sets 导入表格'],
  'variables:export': ['Download', 'data sets as files export 批量 模板 数据组 导出文件'],
  histogram: ['SlidersHorizontal', 'histogram channels pixels counts 统计 明度 亮度 色阶 分布'],
  'tone:curves': ['SlidersHorizontal', 'curves acv amp 手绘曲线 铅笔 吸管'],
  'tone:color balance': ['SlidersHorizontal', 'color balance blnc 色彩平衡 色调 阴影 中间调 高光 校正偏色'],
  'tone:photo filter': ['SlidersHorizontal', 'photo filter warming cooling sepia 加温 冷却 棕褐色 中和偏色 白平衡'],
  'tone:levels': ['SlidersHorizontal', 'levels alv 色阶 黑场 中间调 白场'],
  'autoTone:tone': ['Contrast', 'auto tone stretch 自动色调'],
  'autoTone:color': ['Pipette', 'auto color 自动颜色 去偏色'],
  'autoTone:contrast': ['Contrast', 'auto contrast 自动对比度'],
  'autoTone:equalize': ['Contrast', 'equalize 匀化 直方图均衡化'],
  'action:togglePanel': ['Play', 'actions replay record action 动作 录制 回放'],
  'action:create': ['Circle', 'record action 开始录制新动作'],
  'action:batch': ['Layers', 'batch actions 自动 批处理 表格 数据集 variables csv'],
  'slice:archive': ['CodeXml', 'export slices html web 导出切图 网页'],
  'slice:fromLayer': ['Layers', 'slice from layer 图层切图'],
  'slice:fromGuides': ['Scissors', 'slices from guides 自动切图'],
  'slice:grid': ['Grid2x2', 'slice grid 等分 网格切片'],
  'board:variants': [
    'RectangleHorizontal',
    'resize design for formats adaptive 批量尺寸适配 智能排版 多尺寸 版式',
  ],
  'brush:source': ['Stamp', 'clone source panel 取样 仿制源'],
  'brush:panel': ['Brush', 'brush settings brushes import abr paint pressure 压感 笔刷 预设'],
  'brush:capture': ['Pencil', 'define brush preset 采样 选区 笔尖'],
  'board:create': ['Frame', 'artboard 新建 多画布 屏幕'],
  'board:fromLayers': ['Layers', 'new artboard from layers 图层转画板'],
  'board:layout': ['Grid2x2', 'arrange artboards 整理画板 间距 网格'],
  'board:update': ['Frame', 'artboard resize 修改尺寸 样式'],
  'board:archive': ['Download', 'export artboards files 导出所有画板'],
  new: ['FilePlus2', 'new document canvas 新建画布'],
  open: ['FolderOpen', 'open file 打开图片'],
  'frame:toggle': ['Film', 'timeline animation 动画 帧动画'],
  'video:create': ['Clapperboard', 'video timeline 动画 时间轴 关键帧'],
  'video:export': ['Download', 'render mp4 webm 视频 渲染 输出'],
  'video:addAudio': ['AudioLines', 'audio sound track 音轨 声音 音频'],
  'frame:tween': ['Blend', 'tween transition 补间'],
  'frame:export': ['Download', 'animated gif apng 动图 导出动画'],
  'upper:comps': ['Layers', 'layer comps 方案 变体'],
  'comp:add': ['SquarePlus', 'new layer comp 保存方案'],
  'comp:sheet': ['Grid2x2', 'contact sheet compare variants 方案对比拼图'],
  'smart-comp': ['Box', 'smart object layer comp 切换智能对象方案'],
  'smart-place': ['Box', 'place embedded smart object 置入智能对象'],
  'smart-link': ['Box', 'place linked file 外部链接'],
  'smart-edit': ['Box', 'edit contents 编辑智能对象源文件'],
  'smart-replace': ['ImagePlus', 'replace contents 替换素材 批量替换智能对象'],
  'clip:copy': ['Copy', 'copy layer 复制 拷贝图层'],
  'clip:merged': ['Copy', 'copy merged visible 合并复制'],
  'clip:cut': ['Scissors', 'cut'],
  'clip:center': ['Copy', 'paste'],
  'clip:inPlace': ['Copy', 'paste in place 粘贴到原位'],
  'clip:inside': ['Copy', 'paste into 选区内粘贴'],
  'clip:outside': ['Copy', 'paste outside 选区外粘贴'],
  'clip:history': ['History', 'clipboard history 剪贴板'],
  'clip:pixels': ['Copy', 'paste pixels'],
  'clip:new': ['FilePlus2', 'new from clipboard'],
  'smart-copy': ['Copy', 'new smart object via copy 独立副本'],
  'smart-convert': ['Box', 'convert to smart object 按图层范围转换 转为智能对象'],
  'smart-full': ['Box', 'convert to smart object entire canvas 保持画布边距'],
  'smart-layers': ['Layers', 'convert to layers unpack smart object 拆开智能对象 展开图层 还原图层'],
  'smart-transform': ['Scan', 'transform warp 透视 扭曲 网格变形'],
  'smart-adjustmentSource': ['Download', 'extract adjustment source 保护调整层 兼容副本 原始分层源稿'],
  'smart-extract': ['Download', 'extract export smart object 提取原始文件'],
  place: ['ImagePlus', 'place import image 导入 添加图片'],
  demo: ['Image', 'open demo sample'],
  save: ['Save', 'save as copy psd 另存 储存'],
  saveCopy: ['Save', 'photoshop psd psb 存储副本 交付 对齐 16 位 渐变映射 墨量校正 cmyk'],
  export: ['Download', 'export image png jpg jpeg webp'],
  versions: ['History', 'local versions auto recovery 恢复 自动保存 备份 草稿'],
  checkpoint: ['Save', 'local named snapshot 保存 快照 命名版本'],
  'pattern:define': ['Grid2x2', 'define pattern from selection 从选区定义图案'],
  'pattern:library': ['Grid2x2', 'patterns library import pat gimp 图案库'],
  'pattern:layer': ['Grid2x2', 'pattern fill layer 图案填充'],
  'pattern:smooth': ['Grid2x2', 'legacy pattern scale cs6 旧版图案 缩放 平滑 纹理 叠加 描边'],
  proof: ['Scan', 'proof compare diff before after 对照 差异 检查 读回 重新合成'],

  closeTab: ['X', 'close document tab'],
  undo: ['Undo2', 'undo 回退'],
  redo: ['Redo2', 'redo 恢复'],
  resizeLayer: ['Scan', 'free transform resize scale layer 自由变换 缩放图层'],
  'area:fill': ['PaintBucket', 'fill color background paint selection 填充 图案'],
  contentScale: ['Maximize', 'content aware scale seam carving 内容感知缩放 智能缩放 保护主体'],
  'area:stroke': ['Square', 'stroke selection 描边 外框'],
  'area:back': ['PaintBucket', 'fill background color 背景色'],
  repair: ['Sparkles', 'content aware fill intelligent remove heal 内容感知填充 移除'],
  fill: ['PaintBucket', 'fill foreground color'],
  clear: ['Scissors', 'clear selection delete pixels'],
  rename: ['Layers', 'rename layer 更名'],
  console: ['Terminal', 'ai console cli mcp json 终端 自动化'],
  imageSize: ['Maximize', 'image size resize canvas resolution 尺寸 分辨率'],
  crop: ['Crop', 'crop to selection'],
  canvasSize: ['Maximize', 'canvas size 扩展画布'],
  trim: ['Scissors', 'trim transparent 修剪透明'],
  revealAll: ['Scan', 'reveal all 还原裁剪'],
  'guide:add': ['ScanLine', 'new guide 参考线'],
  'guide:layout': ['Grid2x2', 'guide layout columns 行 列 间距'],
  flattenCopy: ['Copy', 'flatten merged copy 合并副本'],
  brightness: ['Sun', 'brightness 光亮'],
  contrast: ['Contrast', 'contrast'],
  saturate: ['Palette', 'saturation'],
  grayscale: ['Blend', 'grayscale desaturate 黑白 灰度'],
  invert: ['ArrowLeftRight', 'invert negative 反色'],
  newLayer: ['SquarePlus', 'new pixel layer 新建图层'],
  addText: ['Type', 'new text type layer 添加文字 文本'],
  editText: ['Type', 'edit text type kerning optical 编辑文本 字偶距 字距 光学字距'],
  duplicate: ['Copy', 'duplicate copy layer 图层副本'],
  group: ['FolderPlus', 'group layers 新建组'],
  'layers:ungroup': ['FolderOpen', 'ungroup layers 取消编组 解组'],
  'layers:blend': ['SlidersHorizontal', 'advanced blending options blend if knockout 混合颜色带 挖空'],
  'layers:merge': ['Layers', 'merge down 合并图层'],
  'layers:stamp': ['Copy', 'stamp visible 盖印'],
  'layers:link': ['Link2', 'link layers 链接图层'],
  'layers:protect': ['LockKeyhole', 'lock pixels transparency position 锁定'],
  'style:library': ['FolderOpen', 'ASL styles presets 样式库 导入 导出 保存 预设'],
  'style:paste': ['Copy', 'paste style apply 粘贴样式'],
  'style:light': ['Sun', 'global light 全局光'],
  styles: ['SlidersHorizontal', 'effects style fx 图层样式 投影 描边 光泽 外发光 内阴影 颜色叠加 渐变 浮雕'],
  'path-show': ['PenTool', 'paths 工作路径 剪贴路径 钢笔 锚点'],
  'path-edit': ['Square', 'shape vector fill stroke CMYK Lab 分色 总墨量 单黑 填充颜色 描边颜色 渐变描边 图案描边 圆角 矢量'],
  'path-mask': ['PenTool', 'add vector mask 矢量蒙版'],
  'path-maskOptions': ['SlidersHorizontal', 'vector mask properties 羽化 反相 浓度'],
  'path-fill': ['PaintBucket', 'fill layer solid gradient pattern 纯色 渐变 图案'],
  maskOptions: ['SquareSplitVertical', 'layer mask properties 蒙版属性 羽化 浓度 停用'],
  clipLayer: ['SquareSplitVertical', 'clip clipping mask 剪切 剪贴蒙版 释放'],
  raise: ['ArrowUp', 'raise bring forward 上移图层'],
  lower: ['ArrowDown', 'lower send backward 下移图层'],
  mask: ['SquareDashed', 'add layer mask 添加蒙版'],
  invertMask: ['Blend', 'invert mask'],
  removeMask: ['X', 'remove delete mask 删除蒙版'],
  delete: ['Trash2', 'delete layer'],
  selectAll: ['SquareDashed', 'select all'],
  deselect: ['X', 'deselect clear selection 取消选区'],
  selectLayer: ['SquareDashedMousePointer', 'select layer bounds 选中图层'],
  blur: ['Blend', 'gaussian blur'],
  zoomIn: ['ZoomIn', 'zoom in'],
  zoomOut: ['ZoomOut', 'zoom out'],
  actual: ['Scan', 'actual size 100%'],
  fit: ['Maximize', 'fit screen window 全图 适应屏幕'],
  rulers: ['AlignHorizontalJustifyCenter', 'rulers'],
  grid: ['Grid2x2', 'grid'],
  panels: ['PanelRight', 'panels sidebar 侧栏'],
  shortcuts: ['Keyboard', 'keyboard shortcuts hotkeys KYS 快捷键'],
  editMenus: ['Menu', 'customize menus 菜单设置 隐藏 颜色'],
  checkUpdates: ['Download', 'check for updates software version 更新 升级 自动更新 检查新版本'],
  about: ['Info', 'about photosuper'],
}
const toolAliases = {
  move: 'move 移动图层',
  select: 'rectangular marquee selection 选区',
  lasso: 'polygon magnetic lasso 套索',
  wand: 'magic wand quick object selection 快速选择 魔棒 颜色匹配 原始通道 取样大小 容差',
  'sel:subject': ['Scan', 'select subject automatic 主体'],
  'sel:refine': ['Lasso', 'select and mask refine edge 调整边缘'],
  'sel:colorRange': ['Pipette', 'color range 色彩范围'],
  'sel:grow': ['Wand', 'grow tolerance 连续 扩大选取'],
  'sel:similar': ['Wand', 'similar 非连续 选取相似'],
  'sel:match': ['Wand', 'preview similar grow 颜色匹配 原始通道 容差 扩大选取 选取相似'],
  'sel:removeBackground': ['SquareDashed', 'remove background 抠图 去背景'],
  crop: 'crop',
  pipette: 'eyedropper pipette pick color 取色器',
  brush: 'brush paint pen 画刷',
  pencil: 'pencil 铅笔 像素画',
  clone: 'clone stamp 仿制图章',
  pattern: 'pattern stamp',
  history: 'history brush',
  artHistory: 'art history brush',
  replaceColor: 'color replacement 换色',
  mixer: 'mixer brush',
  backgroundErase: 'background eraser 擦除背景',
  spotHeal: 'spot healing 修复 去痘',
  heal: 'healing brush',
  patch: 'patch repair 修补 修复',
  contentMove: 'content aware move extend 内容感知移动 扩展',
  remove: 'remove repair 去除 杂物',
  redEye: 'red eye',
  blur: 'blur tool',
  sharpen: 'sharpen tool',
  smudge: 'smudge tool',
  sponge: 'sponge saturation',
  dodge: 'dodge exposure',
  burn: 'burn exposure',
  erase: 'eraser 橡皮',
  fill: 'paint bucket fill 油漆桶 颜色匹配 原始通道 容差',
  gradient: 'gradient 渐变填充 预设 渐变色',
  magicErase: 'magic eraser 魔术橡皮擦 颜色匹配 原始通道 容差',
  text: 'type text paragraph area text 文本 点文字 拖动绘制段落文字框 输入文字',
  pen: 'pen path 贝塞尔 曲线 钢笔工具',
  direct: 'direct selection anchor 直接选择 路径选择 锚点',
  rect: 'rectangle shape rounded line polygon star 圆角 直线 多边形 星形',
  ellipse: 'ellipse circle 圆形',
  hand: 'hand pan 平移',
  zoom: 'zoom 放大镜',
}
const layerIcons = {
  group: 'FolderClosed',
  text: 'Type',
  smart: 'Box',
  pixel: 'Image',
  adjustment: 'SlidersHorizontal',
  vector: 'PenTool',
}
const quick = ['newLayer', 'resizeLayer', 'place', 'addText', 'console', 'compatibility', 'shortcuts']
const normal = (s) => s.normalize('NFKC').toLowerCase().trim()

function catalog(doc) {
  const actions = new Map()
  for (const [category, items] of Object.entries({ ...menus, ...submenus })) {
    for (const [key, title, shortcut] of items.filter(Boolean)) {
      if (key === 'palette' || key.startsWith('menu:')) continue
      if (actions.has(key)) {
        const action = actions.get(key)
        action.aliases += ' ' + title + ' ' + category
        if (action.title !== title)
          action.variants.push({ title, category, label: normal(title.replace(/…$/, '')) })
        continue
      }
      const [glyph, alt] =
        commands[key] ||
        (key.startsWith('fx:')
          ? ['SlidersHorizontal', key.slice(3) + ' 滤镜 smart filter']
          : ['Settings2', ''])
      const words = key.replace(/([A-Z])/g, ' $1')
      actions.set(key, {
        kind: '命令',
        key,
        title,
        shortcut: displayKey(key, shortcut),
        glyph,
        category,
        aliases: alt + ' ' + words + ' ' + key,
        variants: [],
      })
    }
  }
  const items = quick.map((k) => actions.get(k)).filter(Boolean)
  for (const [tool, glyph, label, shortcut] of tools.filter(Boolean)) {
    items.push({
      kind: '工具',
      key: 'tool-' + tool,
      glyph,
      title: label + '工具',
      shortcut: displayKey('tool-' + tool, shortcut),
      category: '工具',
      aliases: [tool, toolAliases[tool], label, 'tool'].join(' '),
    })
  }
  items.push(...Array.from(actions.values()).filter((item) => !quick.includes(item.key)))
  function addLayers(layers, path = [], hidden = false) {
    for (const l of layers.slice().reverse()) {
      const type = typeNames[l.type] || '图层'
      const parents = path.join(' › ')
      const title = l.name || '未命名图层'
      const muted = hidden || l.hidden
      items.push({
        kind: '图层',
        id: l.id,
        glyph: layerIcons[l.type] || 'Layers',
        title,
        parents,
        muted,
        category: type,
        aliases: [
          l.type,
          'layer',
          parents,
          muted ? '隐藏 hidden' : '可见 visible',
          l.type === 'smart' ? 'smart object' : '',
          l.mask ? '蒙版 mask' : '',
        ].join(' '),
      })
      if (l.children) addLayers(l.children, [...path, title], muted)
    }
  }
  addLayers(doc.layers)
  return items.map((item) => ({
    ...item,
    label: normal(item.title.replace(/…$/, '')),
    words: normal([item.title, item.kind, item.category, item.aliases, item.shortcut].join(' ')),
  }))
}

// A command may appear under two menu names. Show and rank the one the
// user actually searched for, without duplicating the command.
function ranked(item, query, tokens) {
  let best = score(item, query, tokens)
  let choice = item
  if (best && query && item.variants?.length)
    for (const variant of item.variants) {
      const candidate = { ...item, ...variant }
      const value = score(candidate, query, tokens)
      if (value > best) {
        best = value
        choice = candidate
      }
    }
  return { item: choice, score: best }
}

function score(item, query, tokens) {
  if (!query) return 1
  if (
    !tokens.every((t) =>
      t.startsWith('#')
        ? item.kind === '图层' && (t === '#' || String(item.id) === t.slice(1))
        : item.words.includes(t),
    )
  )
    return 0
  if (item.label === query || item.shortcut?.toLowerCase() === query) return 6
  if (item.label.startsWith(query)) return 5
  if (item.label.includes(query)) return 4
  if (item.key?.toLowerCase() === query) return 3
  return 1
}

const styles = `
dialog.ps-finder{width:min(600px,calc(100vw - 30px));margin:clamp(18px,14vh,148px) auto auto;padding:0;overflow:hidden;color:#f1f2f4;background:#252629;border:1px solid #4d5055;border-radius:14px;box-shadow:0 23px 87px #000a,0 2px 14px #0003;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}
.ps-finder::backdrop{background:#090b0f73}
.ps-finder .pf-query,.ps-finder .pf-tabs,.ps-finder .pf-foot,.ps-finder .pf-item{display:flex;align-items:center}
.ps-finder .pf-query{gap:12px;padding:11px 16px 8px;color:#86e5c4}
.ps-finder .pf-query input{background:none;color:#f2f3f4;font-size:17px;caret-color:#86e5c4;border:none;border-radius:0;outline:none;flex:1;padding:0;height:35px;-webkit-user-select:text;user-select:text}
.ps-finder input::placeholder{color:#9ca0a8}
.ps-finder .pf-tabs{gap:4px;padding:0 13px 11px;border-bottom:1px solid #414347}
.ps-finder .pf-tabs button{color:#b2b6be;font-size:12px;min-height:26px;border-radius:6px;padding:2px 11px}
.ps-finder .pf-tabs button[aria-pressed=true]{background:#394c46;color:#a8f5dc}
.ps-finder .pf-count{margin-left:auto;font-size:11px;color:#a8adb6;font-variant-numeric:tabular-nums;padding-right:4px}
.ps-finder .pf-list{padding:7px;height:min(356px,calc(76dvh - 146px));min-height:90px;overflow:auto;scroll-padding:7px;scrollbar-width:thin;scrollbar-color:#56585d transparent;overscroll-behavior:contain}
.ps-finder .pf-item{height:38px;padding:0 11px;gap:12px;border-radius:7px;cursor:pointer;color:#edeff2}
.ps-finder .pf-item svg{color:#b9bec6;flex:none}
.ps-finder .pf-item[aria-selected=true]{background:#394c46;color:white}
.ps-finder .pf-item[aria-selected=true] svg{color:#96e8cb}
.ps-finder .pf-text,.ps-finder .pf-path{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ps-finder .pf-text{flex:0 1 auto}
.ps-finder .pf-path{flex:1;color:#9499a2;font-size:11px}
.ps-finder .pf-type{font-size:12px;flex:none;color:#a9aeb6}
.ps-finder .pf-muted .pf-text{color:#aaaeb5}
.ps-finder kbd{color:#c5c9d1;padding:1px 6px;border:1px solid #ffffff18;border-radius:5px;background:#ffffff08;font:12px/17px -apple-system,sans-serif;flex:none}
.ps-finder .pf-item[aria-selected=true] kbd{background:#86e5c41a;border-color:#86e5c42b;color:#c2fae7}
.ps-finder .pf-foot{gap:6px;font-size:11px;color:#aaaeb5;border-top:1px solid #414347;padding:10px 17px;background:#222326}
.ps-finder .pf-foot span{margin-right:10px}
.ps-finder .pf-foot span:last-child{margin-left:auto;margin-right:0}
.ps-finder .pf-close{padding:2px 3px;background:none}
.ps-finder .pf-empty{height:100%;display:grid;place-content:center;text-align:center;gap:5px;color:#b1b5bc}
.ps-finder .pf-empty b{font-size:14px;color:#e7e9ea}
`

export function showPalette({ doc, select, run }) {
  const items = catalog(doc)
  const dialog = document.createElement('dialog')
  dialog.className = 'ps-finder'
  dialog.setAttribute('aria-label', '快速查找')
  dialog.innerHTML =
    '<style>' +
    styles +
    '</style>' +
    `
    <div class="pf-query">${icon('Search', 21)}
      <input type="text" role="combobox" aria-label="查找命令、工具或图层" aria-expanded="true" aria-controls="pf-options" aria-autocomplete="list" placeholder="查找命令、工具或图层…" spellcheck="false" autocomplete="off" autocorrect="off" autofocus>
      <button class="pf-close" aria-label="关闭"><kbd>Esc</kbd></button>
    </div>
    <div class="pf-tabs">${['全部', '命令', '工具', '图层'].map((kind) => '<button data-kind="' + kind + '">' + kind + '</button>').join('')}<span class="pf-count" role="status"></span></div>
    <div class="pf-list" role="listbox" id="pf-options"></div>
    <div class="pf-foot"><kbd>↑</kbd><kbd>↓</kbd><span>选择</span><kbd>↵</kbd><span>确认</span><span>输入 #ID 定位图层</span></div>`
  const input = dialog.querySelector('input')
  const list = dialog.querySelector('.pf-list')
  const count = dialog.querySelector('.pf-count')
  const tabs = dialog.querySelectorAll('[data-kind]')
  let kind = '全部',
    results = [],
    index = -1,
    loaded = 0

  function appendRows() {
    const start = loaded
    loaded = Math.min(loaded + 80, results.length)
    const lines = results.slice(start, loaded).map((item, i) => {
      const number = start + i
      const badge = item.kind === '图层' ? '#' + item.id : item.shortcut
      return `<div class="pf-item${item.muted ? ' pf-muted' : ''}" role="option" aria-selected="false" data-index="${number}" id="pf-opt-${number}">
        ${icon(item.glyph, 16)}<span class="pf-text">${escape(item.title)}</span>
        <span class="pf-path">${escape(item.parents)}</span>
        ${item.muted ? icon('EyeOff', 13) : ''}<span class="pf-type">${escape(item.category)}</span>
        ${badge ? '<kbd>' + escape(badge) + '</kbd>' : ''}</div>`
    })
    list.insertAdjacentHTML('beforeend', lines.join(''))
  }
  function highlight(next, scroll = true) {
    if (!results.length) return
    list.children[index]?.setAttribute('aria-selected', 'false')
    index = (next + results.length) % results.length
    while (loaded <= index) appendRows()
    const row = list.children[index]
    row.setAttribute('aria-selected', 'true')
    input.setAttribute('aria-activedescendant', row.id)
    if (scroll) row.scrollIntoView({ block: 'nearest' })
  }
  function search() {
    const query = normal(input.value),
      tokens = query.split(/\s+/)
    results = items
      .filter((item) => kind === '全部' || item.kind === kind)
      .map((item) => ranked(item, query, tokens))
      .filter((v) => v.score)
      .sort((a, b) => b.score - a.score)
      .map((v) => v.item)
    tabs.forEach((t) => t.setAttribute('aria-pressed', String(t.dataset.kind === kind)))
    count.textContent = results.length + ' 项'
    list.replaceChildren()
    list.scrollTop = loaded = 0
    index = -1
    input.removeAttribute('aria-activedescendant')
    if (!results.length) {
      list.innerHTML = '<div class="pf-empty"><b>没有匹配项</b>试试其他名称，或切换到全部</div>'
      return
    }
    appendRows()
    highlight(0, false)
  }
  function choose(item) {
    if (!item) return
    dialog.close()
    if (item.kind === '图层') select(item.id)
    else run(item.key)
  }

  tabs.forEach(
    (t) =>
      (t.onclick = () => {
        kind = t.dataset.kind
        search()
        input.focus()
      }),
  )
  input.oninput = search
  list.onscroll = () => {
    if (loaded < results.length && list.scrollTop + list.clientHeight > list.scrollHeight - 140) appendRows()
  }
  list.onpointermove = (e) => {
    const row = e.target.closest('[data-index]')
    if (row && Number(row.dataset.index) !== index && e.pointerType === 'mouse')
      highlight(+row.dataset.index, false)
  }
  list.onmousedown = (e) => e.preventDefault()
  list.onclick = (e) => {
    const row = e.target.closest('[data-index]')
    if (row) choose(results[+row.dataset.index])
  }
  dialog.querySelector('.pf-close').onclick = () => dialog.close()
  dialog.onkeydown = (e) => {
    e.stopPropagation()
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      dialog.close()
      return
    }
    if (e.target !== input) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      highlight(index + (e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (!e.repeat) choose(results[index])
    }
  }
  dialog.onpaste = (e) => e.stopPropagation()
  dialog.onclick = (e) => {
    e.stopPropagation()
    if (e.target !== dialog) return
    const r = dialog.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close()
  }
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  search()
  input.focus()
  return dialog
}
