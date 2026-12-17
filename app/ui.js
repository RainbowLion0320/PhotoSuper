import { rawExtensions } from '../core/raw-options.js'
import { layerMenus } from './layer-menu.js'
import { filterCatalog, filterTypes, filterGroups } from '../core/filter-catalog.js'
import { adjustmentNames } from '../core/adjustment-edit.js'
import { blendNames } from '../core/blend.js'
import { icon, logo } from './icons.js'
import { keyLabel, shortcutKey } from '../core/shortcut-key.js'
export const $ = (s) => document.querySelector(s)
export const escape = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const macKeys = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '')
export const hintKey = (key) => keyLabel(shortcutKey(key), macKeys) || key
export const confirmKey = keyLabel('Mod+Enter', macKeys)
export const btn = (action, ico, label, caption = '', size = 16, extra = '') => {
  const title = escape(label).replace(/[⌥⇧⌘]+[A-Z0-9]$/, hintKey)
  return `<button data-action="${action}" title="${title}" aria-label="${title}" ${extra}>${ico ? icon(ico, size) : ''}${caption}</button>`
}
export const line = '<i class="divider"></i>'
export const tools = [
  ['move', 'Move', '移动', 'V'],
  ['artboard', 'Frame', '画板', '⇧V', 'move'],
  ['select', 'SquareDashed', '矩形选框', 'M'],
  ['lasso', 'Lasso', '套索', 'L'],
  ['wand', 'Wand', '魔棒', 'W'],
  ['crop', 'Crop', '裁剪', 'C'],
  ['slice', 'Scissors', '切片', '⇧C', 'crop'],
  ['sliceSelect', 'SquareMousePointer', '切片选择', '⇧C', 'crop'],
  ['pipette', 'Pipette', '吸管', 'I'],
  ['sampler', 'Crosshair', '颜色取样器', '⇧I', 'pipette'],
  ['rulerTool', 'Ruler', '标尺', '⇧I', 'pipette'],
  ['note', 'StickyNote', '注释', '⇧I', 'pipette'],
  ['count', 'ListOrdered', '计数', '⇧I', 'pipette'],
  null,
  ['spotHeal', 'Bandage', '污点修复画笔', 'J'],
  ['remove', 'Sparkles', '移除', '⇧J', 'spotHeal'],
  ['heal', 'Crosshair', '修复画笔', '⇧J', 'spotHeal'],
  ['patch', 'SquareDashed', '修补', '⇧J', 'spotHeal'],
  ['contentMove', 'Move', '内容感知移动', '⇧J', 'spotHeal'],
  ['redEye', 'Eye', '红眼', '⇧J', 'spotHeal'],
  ['brush', 'Brush', '画笔', 'B'],
  ['pencil', 'Pencil', '铅笔', '⇧B', 'brush'],
  ['replaceColor', 'SprayCan', '颜色替换', '⇧B', 'brush'],
  ['mixer', 'Palette', '混合器画笔', '⇧B', 'brush'],
  ['clone', 'Stamp', '仿制图章', 'S'],
  ['pattern', 'Grid2x2', '图案图章', '⇧S', 'clone'],
  ['history', 'History', '历史记录画笔', 'Y'],
  ['artHistory', 'PaintbrushVertical', '历史记录艺术画笔', '⇧Y', 'history'],
  ['erase', 'Eraser', '橡皮擦', 'E'],
  ['backgroundErase', 'Eraser', '背景橡皮擦', '⇧E', 'erase'],
  ['magicErase', 'Wand', '魔术橡皮擦', '⇧E', 'erase'],
  ['gradient', 'Blend', '渐变', 'G'],
  ['fill', 'PaintBucket', '油漆桶', '⇧G', 'gradient'],
  ['blur', 'Droplet', '模糊', ''],
  ['sharpen', 'Scan', '锐化', '', 'blur'],
  ['smudge', 'Fingerprint', '涂抹', '', 'blur'],
  ['dodge', 'Eclipse', '减淡', 'O'],
  ['burn', 'Flame', '加深', '⇧O', 'dodge'],
  ['sponge', 'Contrast', '海绵', '⇧O', 'dodge'],
  null,
  ['pen', 'PenTool', '钢笔', 'P'],
  ['text', 'Type', '文字', 'T'],
  ['direct', 'MousePointer2', '直接选择', 'A'],
  ['rect', 'Square', '矩形', 'U'],
  ['ellipse', 'Circle', '椭圆', '⇧U', 'rect'],
  null,
  ['hand', 'Hand', '抓手', 'H'],
  ['zoom', 'ZoomIn', '缩放', 'Z'],
]
export const names = { ...blendNames, 'pass through': '穿透' }
export const submenus = {
  排列: [
    ['arrange:window', '为当前文档新建窗口'],
    ['arrange:columns', '双联垂直'],
    ['arrange:rows', '双联水平'],
    ['arrange:three', '三联'],
    ['arrange:four', '四联'],
    ['arrange:six', '六联'],
    ['arrange:tile', '平铺所有文档'],
    ['arrange:single', '将全部合并到选项卡'],
    null,
    ['arrange:fitAll', '全部适合窗口'],
    ['arrange:zoom', '匹配缩放'],
    ['arrange:position', '匹配位置'],
    ['arrange:all', '全部匹配'],
    ['arrange:link', '联动视图 / 恢复独立'],
    null,
    ['arrange:detail', '放大编辑与全图导航'],
    ['arrange:saved', '与上次保存对照'],
    ['arrange:pin', '固定当前画面作参考'],
    ['arrange:next', '下一文档', 'Ctrl Tab'],
    ['arrange:previous', '上一文档', 'Ctrl ⇧Tab'],
  ],
  变量: [
    ['variables:define', '定义…'],
    ['variables:sets', '数据组…'],
  ],
  自动: [
    ['menu:文件', '‹　文件'],
    null,
    ['action:batch', '批处理…'],
    ['combine:panorama', 'Photomerge 全景图…'],
    ['combine:hdr', '合并到 HDR Pro…'],
    ['combine:focus', '景深合成…'],
    ['combine:exposure', '曝光融合…'],
  ],
  脚本: [
    ['menu:文件', '‹　文件'],
    null,
    ['combine:layers', '将文件载入堆栈…'],
    ['combine:statistics', '统计…'],
  ],
  管理样式: [
    ['style:library', '样式库…'],
    ['style:copy', '拷贝图层样式'],
    ['style:paste', '粘贴图层样式'],
    ['style:clear', '清除图层样式'],
    ['style:visible', '显示或隐藏效果'],
    null,
    ['style:scale', '缩放效果…'],
    ['style:light', '全局光…'],
  ],
  拾色器: [
    ['menu:编辑', '‹　编辑'],
    ['foreColor', '设置前景色…'],
    ['backColor', '设置背景色…'],
    ['swap', '交换前景色和背景色', 'X'],
    ['defaultColors', '恢复默认前景色和背景色', 'D'],
  ],
  分析: [
    ['menu:图像', '‹　图像'],
    ['analysis:scale', '设置测量比例…'],
    ['analysis:marker', '置入比例标记…'],
    ['analysis:record', '记录测量…'],
    ['analysis:table', '查看测量日志…'],
    ['analysis:export', '导出测量数据…'],
    null,
    ['tool-sampler', '颜色取样器工具'],
    ['tool-rulerTool', '标尺工具'],
    ['tool-note', '注释工具'],
    ['tool-count', '计数工具'],
    ['analysis:auto', '从选区自动计数…'],
  ],
  ...layerMenus,
  选择性粘贴: [
    ['menu:编辑', '‹　编辑'],
    null,
    ['clip:inPlace', '原位粘贴', '⇧⌘V'],
    ['clip:inside', '贴入', '⇧⌥⌘V'],
    ['clip:outside', '贴入外部'],
    ['clip:pixels', '粘贴为像素'],
  ],
  'tool:select': [
    ['selTool:rectangle', '矩形选框', 'M'],
    ['selTool:ellipse', '椭圆选框', '⇧M'],
    ['selTool:row', '单行选框'],
    ['selTool:column', '单列选框'],
  ],
  'tool:lasso': [
    ['selTool:lasso', '套索', 'L'],
    ['selTool:polygon', '多边形套索', '⇧L'],
    ['selTool:magnetic', '磁性套索'],
  ],
  'tool:wand': [
    ['selTool:wand', '魔棒', 'W'],
    ['selTool:quick', '快速选择', '⇧W'],
    ['selTool:object', '对象选择'],
  ],
  修改选区: [
    ['menu:选择', '‹　选择'],
    null,
    ['sel:border', '边界…'],
    ['sel:smooth', '平滑…'],
    ['sel:expand', '扩展…'],
    ['sel:contract', '收缩…'],
    ['sel:feather', '羽化…', '⇧F6'],
  ],
  ...Object.fromEntries(
    filterGroups.map((g) => [
      '滤镜 · ' + g,
      [
        ['menu:滤镜', '‹　滤镜'],
        null,
        ...filterTypes
          .filter((kind) => filterCatalog[kind].group === g && kind !== 'liquify')
          .map((kind) => ['fx:' + kind, filterCatalog[kind].label + '…']),
      ],
    ]),
  ),
  模式: [
    ['menu:图像', '‹　图像'],
    ['mode:Bitmap', '位图…'],
    ['mode:Duotone', '双色调…'],
    ['mode:Indexed', '索引颜色…'],
    ['mode:RGB', 'RGB 颜色…'],
    ['mode:CMYK', 'CMYK 颜色…'],
    ['mode:Lab', 'Lab 颜色…'],
    ['mode:Grayscale', '灰度模式…'],
    ['mode:Multichannel', '多通道…'],
    null,
    ['mode:8', '8 位/通道…'],
    ['mode:16', '16 位/通道…'],
    ['mode:32', '32 位/通道…'],
    ['mode:dialog', '颜色模式与位深…'],
    ['mode:table', '颜色表…'],
  ],
  图像旋转: [
    ['menu:图像', '‹　图像'],
    null,
    ['rotate180', '180°'],
    ['rotateCW', '90° 顺时针'],
    ['rotateCCW', '90° 逆时针'],
    ['rotateCustom', '任意角度…'],
    null,
    ['flipCanvasX', '水平翻转画布'],
    ['flipCanvasY', '垂直翻转画布'],
  ],
  切片: [
    ['tool-slice', '切片工具', '⇧C'],
    ['tool-sliceSelect', '切片选择工具', '⇧C'],
    ['slice:fromLayer', '基于图层新建切片'],
    ['slice:fromGuides', '基于参考线新建切片…'],
    ['slice:grid', '网格切片…'],
    ['slice:update', '切片选项…'],
    ['slice:promote', '提升为用户切片'],
    ['slice:divide', '划分切片…'],
    ['slice:combine', '组合切片'],
    ['slice:link', '链接切片'],
    ['slice:unlink', '取消链接'],
    ['slice:arrange', '排列与对齐…'],
    ['slice:lock', '锁定或解锁切片'],
    ['slice:autos', '显示或隐藏自动切片'],
    ['slice:clear', '清除切片…'],
    ['slice:archive', '导出切片与网页…'],
  ],
  画板: [
    ['tool-artboard', '画板工具', '⇧V'],
    ['board:create', '新建画板…'],
    ['board:fromLayers', '从图层建立画板…'],
    ['board:convert', '将组转换为画板…'],
    ['board:duplicate', '复制画板…'],
    ['board:variants', '生成多尺寸画板…'],
    ['board:update', '画板属性…'],
    ['board:release', '将画板转为组'],
    null,
    ['board:guide', '当前画板参考线版面…'],
    ['board:clear', '清除当前画板参考线'],
    ['board:layout', '排列画板…'],
    ['board:fit', '画布贴合所有画板'],
    ['board:settings', '画板首选项…'],
    null,
    ['board:sheet', '导出画板联系表…'],
    ['board:archive', '画板导出到文件…'],
  ],
  视频时间轴: [
    ['video:create', '创建视频时间轴…'],
    ['video:settings', '时间轴设置…'],
    ['video:seek', '定位播放头…'],
    ['video:clip', '修剪剪辑…'],
    ['video:key', '添加或移除关键帧'],
    ['video:onionSettings', '洋葱皮设置…'],
    ['video:addAudio', '添加音频…'],
    null,
    ['frame:archive', '导出图像序列…'],
    ['frame:sheet', '导出分镜表…'],
    ['video:export', '渲染视频…'],
    null,
    ['video:clear', '清空视频时间轴…'],
  ],
  时间轴: [
    ['frame:prev', '上一帧'],
    ['frame:next', '下一帧'],
    ['frame:fromLayers', '从图层建立帧…'],
    ['frame:duplicate', '复制当前帧'],
    ['frame:tween', '过渡…'],
    ['frame:timing', '帧延迟与处置…'],
    ['frame:reverse', '反转帧'],
    ['frame:unify', '统一图层属性…'],
    ['frame:loop', '循环次数…'],
    null,
    ['frame:archive', '将帧导出到文件…'],
    ['frame:sheet', '导出分镜表…'],
    ['frame:export', '导出动画…'],
    null,
    ['frame:clear', '清空帧动画…'],
  ],
  图层复合: [
    ['comp:add', '新建图层复合…'],
    ['comp:update', '更新图层复合'],
    ['comp:partial', '仅重新捕捉所选图层…'],
    ['comp:options', '图层复合选项…'],
    ['comp:duplicate', '复制图层复合'],
    ['comp:remove', '删除图层复合…'],
    null,
    ['comp:prev', '上一个图层复合'],
    ['comp:next', '下一个图层复合'],
    ['comp:restore', '还原上一个文档状态'],
    ['comp:sheet', '导出复合联系表…'],
    ['comp:archive', '图层复合导出到文件…'],
  ],
  智能对象: [
    ['smart-convert', '转换为智能对象'],
    ['smart-full', '按完整画布转换为智能对象'],
    ['smart-layers', '转换为图层…'],
    ['stackMode', '堆栈模式…'],
    ['smart-edit', '编辑内容…'],
    ['smart-pixels', '编辑已显影的 PSB…'],
    ['smart-rawSource', '提取相机原稿…'],
    ['smart-comp', '选择图层复合…'],
    ['smart-replace', '替换内容…'],
    ['smart-extract', '导出内容…'],
    ['smart-adjustmentSource', '提取调整源稿…'],
    ['smart-copy', '通过拷贝新建智能对象'],
    ['smart-transform', '自由变换…', '⌘T'],
    null,
    ['smart-relink', '重新链接到文件…'],
    ['linkBatch', '批量整理链接素材…'],
    ['smart-embed', '嵌入外部文件…'],
    ['fx:gaussian blur', '添加智能滤镜…'],
    ['smart-raster', '栅格化智能对象'],
  ],
  调整: Object.entries(adjustmentNames).map(([k, name]) => [
    'tone:' + k,
    name + (k === 'invert' ? '' : '…'),
    { curves: '⌘M', levels: '⌘L', 'hue/saturation': '⌘U', 'color balance': '⌘B', 'black & white': '⌥⇧⌘B' }[k],
  ]),
}
export const menus = {
  文件: [
    ['new', '新建文档…', '⌘N'],
    ['clip:new', '从剪贴板新建文档'],
    ['open', '打开文件…', '⌘O'],
    ['recent', '打开最近使用的文件…', '⇧⌥⌘O'],
    ['library', '文稿浏览器…', '⌥⌘O'],
    ['largeOpen', '分区打开大文档…'],
    ['rawOpen', '打开相机 RAW…'],
    ['place', '置入图片…'],
    ['smart-place', '置入嵌入对象…'],
    ['smart-link', '置入链接对象…'],
    ['demo', '打开示例'],
    null,
    ['save', '保存或更新智能对象…', '⌘S'],
    ['smart-saveCopy', '另存为…', '⇧⌘S'],
    ['saveCopy', '存储 PSD 或 PSB 副本…', '⌥⌘S'],
    ['protectedCopy', '另存分层兼容副本…'],
    ['appearanceCopy', '另存外观副本…'],
    ['migration', 'PSD 迁移检查…'],
    ['linkPackage', '打包文档与素材…'],
    ['largeSave', '存回大文档副本…'],
    ['eps', '存储 EPS / DCS 副本…'],
    ['lightWrite', '存储 OpenEXR / HDR / PFM 副本…'],
    ['pdf', '存储 Photoshop PDF 副本…'],
    ['pdfBook', '导出多页 PDF…'],
    ['tiff', '存储 TIFF 副本…'],
    ['tiffBook', '导出多页 TIFF…'],
    ['checkpoint', '保存命名版本…'],
    ['menu:自动', '自动', '›'],
    ['menu:脚本', '脚本', '›'],
    ['versions', '版本与恢复…'],
    ['export', '导出图像…', '⇧⌥⌘W'],
    ['variables:import', '导入变量数据组…'],
    ['variables:export', '数据组作为文件…'],
    ['lutExport', '导出颜色查找表…'],
    ['slice:archive', '导出切片与网页…'],
    ['board:archive', '画板导出到文件…'],
    ['comp:archive', '图层复合导出到文件…'],
    ['frame:export', '导出动画…'],
    ['fileInfo', '文件简介…', '⇧⌥⌘I'],
    ['compatibility', 'PSD 兼容性检查'],
    ['proof', '像素与结构对照…'],
    null,
    ['closeTab', '关闭当前文档', '⌘W'],
    ['closeAll', '全部关闭', '⌥⌘W'],
  ],
  编辑: [
    ['undo', '撤销', '⌘Z'],
    ['redo', '重做', '⇧⌘Z'],
    null,
    ['clip:cut', '剪切', '⌘X'],
    ['clip:copy', '拷贝', '⌘C'],
    ['clip:merged', '合并拷贝', '⇧⌘C'],
    ['clip:center', '粘贴', '⌘V'],
    ['menu:选择性粘贴', '选择性粘贴', '›'],
    ['clip:history', '剪贴板历史…', '⌥⌘V'],
    null,
    ['resizeLayer', '变换图层…', '⌘T'],
    ['autoAlign', '自动对齐图层…'],
    ['autoBlend', '自动混合图层…'],
    ['area:fill', '填充…', '⇧F5'],
    ['area:stroke', '描边…'],
    ['repair', '内容识别填充…'],
    ['contentScale', '内容识别缩放…', '⇧⌥⌘C'],
    ['menu:拾色器', '拾色器', '›'],
    ['fill', '填充前景色', '⌥⌫'],
    ['area:back', '填充背景色', '⌘⌫'],
    ['clear', '清除选区', '⌫'],
    ['brush:capture', '定义画笔预设…'],
    ['pattern:define', '定义图案…'],
    null,
    ['profile:assign', '指定配置文件…'],
    ['profile:working', 'CMYK 工作空间…'],
    ['profile:convert', '转换为配置文件…'],
    ['rename', '重命名图层…'],
    ['shortcuts', '键盘快捷键…', '⇧⌥⌘K'],
    ['editMenus', '菜单…', '⇧⌥⌘M'],
    ['workspace:tools', '工具栏…'],
    ['console', 'AI 控制台…'],
  ],
  图像: [
    ['menu:模式', '模式', '›'],
    ['menu:调整', '调整', '›'],
    ['adjustColors', '调整颜色…'],
    ['autoTone:tone', '自动色调', '⇧⌘L'],
    ['autoTone:contrast', '自动对比度', '⌥⇧⌘L'],
    ['autoTone:color', '自动颜色', '⇧⌘B'],
    ['imageSize', '图像大小…', '⌥⌘I'],
    ['canvasSize', '画布大小…', '⌥⌘C'],
    ['menu:图像旋转', '图像旋转', '›'],
    ['crop', '裁剪到选区'],
    ['trim', '修边…'],
    ['revealAll', '显示全部'],
    ['menu:变量', '变量', '›'],
    ['variables:apply', '应用数据组…'],
    ['menu:分析', '分析', '›'],
    ['flattenCopy', '复制合成图到新文档'],
    null,
    ['curves', '曲线调整图层…', '⇧⌘M'],
    ['autoTone:equalize', '色调均化'],
    ['brightness', '亮度…'],
    ['contrast', '对比度…'],
    ['saturate', '饱和度…'],
    ['grayscale', '去色'],
    ['invert', '反相', '⌘I'],
  ],
  图层: [
    ['newLayer', '新建像素图层', '⇧⌘N'],
    ['menu:管理图层', '排列、编组与链接', '›'],
    ['menu:对齐与分布', '对齐与分布', '›'],
    ['menu:图层标记', '颜色标记', '›'],
    ['layers:blend', '混合选项…'],
    ['menu:画板', '画板', '›'],
    ['slice:fromLayer', '基于图层新建切片'],
    ['menu:智能对象', '智能对象', '›'],
    ['menu:调整', '新建调整图层', '›'],
    ['editAdjustment', '编辑调整图层…'],
    ['curves', '新建曲线图层…', '⇧⌘M'],
    ['editCurves', '编辑曲线…'],
    ['invertLayer', '新建反相调整图层'],
    ['path-fill', '新建填充图层…'],
    ['pattern:layer', '新建图案填充…'],
    ['pattern:edit', '编辑图案填充…'],
    ['pattern:smooth', '旧版图案缩放…'],
    ['path-edit', '形状属性…'],
    ['path-mask', '添加矢量蒙版'],
    ['path-maskOptions', '矢量蒙版属性…'],
    ['path-removeMask', '移除矢量蒙版'],
    ['addText', '新建文字图层…'],
    ['editText', '编辑文字…'],
    ['duplicateLayer', '复制图层'],
    ['duplicate', '通过拷贝的图层', '⌘J'],
    ['sel:cut', '通过剪切的图层', '⇧⌘J'],
    ['sel:copyMerged', '从选区拷贝所有可见图层'],
    ['group', '编组', '⌘G'],
    ['layers:ungroup', '取消编组', '⇧⌘G'],
    ['menu:合并与盖印', '合并与盖印', '›'],
    ['clipLayer', '创建或释放剪贴蒙版', '⌥⌘G'],
    ['styles', '图层样式…'],
    ['menu:管理样式', '管理样式', '›'],
    ['rename', '重命名…'],
    null,
    ['raise', '上移一层', '⌘]'],
    ['lower', '下移一层', '⌘['],
    ['mask', '从选区添加蒙版'],
    ['maskOptions', '蒙版属性…'],
    ['invertMask', '反相蒙版'],
    ['removeMask', '移除蒙版'],
    null,
    ['delete', '删除图层'],
  ],
  文字: [
    ['addText', '新建文字图层…'],
    ['editText', '字符…'],
    ['paragraph', '段落…'],
    ['typeWarp', '变形与路径…'],
    null,
    ['replaceText', '查找与替换文字…'],
    ['replaceFont', '替换字体…'],
    ['mapFonts', '批量替换字体…'],
  ],
  选择: [
    ['selectAll', '全选', '⌘A'],
    ['deselect', '取消选择', '⌘D'],
    ['sel:reselect', '重新选择', '⇧⌘D'],
    ['sel:invert', '反向', '⇧⌘I'],
    null,
    ['sel:colorRange', '色彩范围…'],
    ['sel:subject', '主体'],
    ['sel:people', '人物'],
    ['sel:background', '背景'],
    ['sel:sky', '天空'],
    ['sel:removeBackground', '移除背景'],
    null,
    ['sel:refine', '选择并遮住…', '⌥⌘R'],
    ['menu:修改选区', '修改', '›'],
    ['sel:grow', '扩大选取'],
    ['sel:similar', '选取相似'],
    ['sel:match', '相似颜色预览…'],
    ['sel:transform', '变换选区…'],
    ['sel:quickMask', '使用快速蒙版编辑', 'Q'],
    null,
    ['selectLayer', '载入图层透明度'],
    ['sel:load', '载入选区…'],
    ['sel:save', '存储选区…'],
    ['sel:pathOut', '从选区建立工作路径…'],
    ['crop', '裁剪到选区'],
  ],
  滤镜: [
    ['fx-repeat', '重复上次滤镜', '⌥⌘F'],
    ['smart-convert', '转换为智能滤镜'],
    ['fx:gaussian blur', '高斯模糊…'],
    ['fx:camera raw', 'Camera Raw 滤镜…', '⇧⌘A'],
    ['fx:liquify', '液化…', '⇧⌘X'],
    null,
    ...filterGroups.map((g) => ['menu:滤镜 · ' + g, g, '›']),
  ],
  视图: [
    ['lightView', '32 位预览选项…'],
    ['profile:proof', '校样设置…'],
    ['profile:toggle', '校样颜色', '⌘Y'],
    ['profile:gamut', '色域警告', '⇧⌘Y'],
    null,
    ['channels', '通道面板'],
    ['path-show', '路径面板'],
    ['zoomIn', '放大', '⌘+'],
    ['zoomOut', '缩小', '⌘−'],
    ['actual', '实际大小', '⌘1'],
    ['fit', '适合窗口', '⌘0'],
    null,
    ['rulers', '显示 / 隐藏标尺', '⌘R'],
    ['grid', '显示 / 隐藏网格'],
    ['guide:show', '显示 / 隐藏参考线', '⌘;'],
    ['guide:smart', '智能参考线'],
    ['guide:snap', '对齐', '⇧⌘;'],
    ['guide:locked', '锁定参考线', '⌥⌘;'],
    ['guide:add', '新建参考线…'],
    ['guide:layout', '新建参考线版面…'],
    ['guide:clear', '清除参考线'],
    ['analysis:showNotes', '显示 / 隐藏注释'],
    ['analysis:showCount', '显示 / 隐藏计数'],
    ['analysis:showSamples', '显示 / 隐藏颜色取样点'],
    ['slice:show', '显示 / 隐藏切片'],
    ['menu:切片', '切片', '›'],
    ['panels', '显示 / 隐藏面板', 'Tab'],
  ],
  窗口: [
    ['menu:排列', '排列', '›'],
    ['menu:工作区', '工作区', '›'],
    ['panelOnly', '仅显示工具与选项栏', '⇧Tab'],
    null,
    ['histogram', '直方图'],
    ['analysis:info', '信息', 'F8'],
    ['analysis:notes', '注释'],
    ['analysis:log', '测量日志'],
    ['action:togglePanel', '动作', 'F9'],
    ['action:create', '录制新动作…'],
    ['brush:panel', '画笔设置…', 'F5'],
    ['brush:source', '仿制源…'],
    ['pattern:library', '图案…'],
    ['style:library', '样式…'],
    ['frame:toggle', '时间轴'],
    ['menu:时间轴', '帧动画', '›'],
    ['menu:视频时间轴', '视频时间轴', '›'],
    null,
    ['upper:color', '颜色'],
    ['upper:swatches', '色板'],
    ['upper:properties', '属性'],
    ['upper:comps', '图层复合'],
    ['menu:图层复合', '图层复合操作', '›'],
    null,
    ['page:layers', '图层'],
    ['channels', '通道'],
    ['path-show', '路径'],
    ['page:history', '历史记录'],
  ],
  帮助: [
    ['palette', '查找命令与图层…', '⌘K'],
    ['shortcuts', '键盘快捷键'],
    ['compatibility', 'PSD 兼容性检查'],
    ['about', '关于 PhotoSuper'],
  ],
}
export function mount() {
  $('#editor').innerHTML = `
 <header><div id="brand">${logo}<b>PhotoSuper</b></div>
 <nav>${Object.keys(menus)
   .map((m) => `<button data-menu="${m}">${m}</button>`)
   .join('')}</nav>
 <span class="grow"></span>
 ${btn('workspace:picker', 'PanelRight', '切换工作区', '<span>基本功能</span>' + icon('ChevronDown', 11), 16, 'id="workspaceName"')}
 ${btn('palette', 'Search', '查找命令与图层 ⌘K', '<span>快速查找</span><kbd>⌘K</kbd>', 15, 'id="quick"')}
 ${btn('console', 'Terminal', 'AI 控制台', '<span>AI 控制台</span>', 16, 'class="consolebtn"')}${line}
 ${btn('library', 'Grid2x2', '文稿浏览器 ⌥⌘O', '', 17)}${btn('open', 'FolderOpen', '打开文件 ⌘O', '<span>打开</span>', 17)}${btn('save', 'Save', '保存 PSD 副本 ⌘S', '<span>保存 PSD</span>')}
 ${btn('largeSave', 'Save', '存回原尺寸大文档副本', '<span>存回大稿</span>', 16, 'id="saveLarge" hidden')}
 ${btn('export', 'Download', '导出图像 ⇧⌥⌘W', '<b>导出</b>', 15, 'class="primary"')}</header>
 <section id="options"><div id="currentTool"></div>${line}<div id="context"></div><span class="grow"></span>
 ${btn('undo', 'Undo2', '撤销 ⌘Z')}${btn('redo', 'Redo2', '重做 ⇧⌘Z')}${line}${btn('fit', 'Maximize', '适合窗口 ⌘0')}${btn('panels', 'PanelRight', '显示或隐藏面板 Tab')}</section>
 <section id="desk"><aside id="tools">${tools
   .filter((t) => !t?.[4])
   .map((t) =>
     t ? btn('tool-' + t[0], t[1], t[2] + '工具  ' + t[3], '', 19, 'data-group="' + t[0] + '"') : '<hr>',
   )
   .join('')}
 ${btn('workspace:more', 'Ellipsis', '更多工具', '', 17, 'id="wsExtras" hidden')}
 <button id="quickMode" data-action="sel:quickMask" title="快速蒙版 Q · 右键设置" aria-label="快速蒙版">${icon('SquareSplitVertical', 18)}</button>
 <div id="colors"><button data-action="backColor" title="背景色"></button><button data-action="foreColor" title="前景色"></button>${btn('swap', 'ArrowLeftRight', '交换颜色 X', '', 12)}</div>
 </aside>
 <div id="center">
 <div id="tabbar"><div id="tabs"></div>${btn('new', 'Plus', '新建文档 ⌘N')}<span class="grow"></span>${btn('arrange:menu', 'Columns2', '排列文档与多视图', '', 15, 'id="arrange"')}<span id="viewControls" hidden></span><button id="recover" data-action="versions" aria-label="版本与恢复">${icon('History', 15)}</button></div>
 <div id="viewDeck"><div id="workspace">
 <div id="viewport"><div id="paper"><div id="boardBack"></div><canvas id="picture"></canvas><canvas id="onionOverlay" hidden></canvas><div id="grid"></div><canvas id="selectionTint" hidden></canvas><svg id="ants" class="selSvg" preserveAspectRatio="none"></svg><svg id="selectDraft" class="selSvg" preserveAspectRatio="none"></svg><div id="selection"></div><div id="border"></div></div><div id="boardOverlay"></div><canvas id="guideOverlay" hidden></canvas><canvas id="analysisOverlay" hidden></canvas><div id="guideValue" hidden></div><div id="sliceOverlay" hidden></div><canvas id="cropOverlay" hidden></canvas><div id="drop">松开以打开文件</div></div>
 <canvas id="rt"></canvas><canvas id="rl"></canvas><div id="corner"></div></div></div>
 <section id="timeline" aria-label="时间轴" hidden></section>
 <footer>${btn('zoomOut', 'Minus', '缩小', '', 14)}<button data-action="actual" id="zoom" title="实际大小"></button>${btn('zoomIn', 'Plus', '放大', '', 14)}${line}<span id="dimensions"></span><button id="lightMeter" data-action="lightView" title="32 位预览选项，仅改变显示" hidden></button><button id="iccSpace" data-action="profile:proof"></button>
 <button id="selStatus" hidden data-action="sel:refine"></button><span id="coords"></span><span class="grow"></span><button data-action="compatibility" id="status"></button></footer>
 </div>
 <aside id="panel">
 <div class="sectionTabs" id="upperTabs"><button data-upper="color" class="active">颜色</button><button data-upper="swatches">色板</button><button data-upper="properties">属性</button><button data-upper="comps">图层复合</button>
 <span class="grow"></span>${btn('upperToggle', 'ChevronDown', '折叠或展开')}</div>
 <div id="upper"></div>
 <div class="sectionTabs" id="panelTabs"><button data-page="layers" class="active">图层</button><button data-page="channels">通道</button><button data-page="paths">路径</button><button data-page="history">历史记录</button>
 <span class="grow"></span>${btn('search', 'Search', '查找图层', '', 15)}${btn('layerMenu', 'Menu', '图层菜单', '', 16)}</div>
 <div id="stack"></div>
 </aside></section>
 <input type="file" id="workspaceFile" hidden accept=".json">
 <input type="file" id="cameraFiles" multiple hidden accept="${rawExtensions.join(',')}">
 <input type="file" id="largeFiles" hidden accept=".psd,.psb,.psdt,.pdd">
 <input type="file" id="files" multiple hidden accept=".exr,.hdr,.pic,.pfm,.eps,.epsi,.epsf,.dcs2,.zip,${rawExtensions.join(',')},.psd,.psb,.psdt,.pdd,.pdf,.ai,.tif,.tiff,.apng,image/gif,image/png,image/jpeg,image/webp">
 <input type="file" id="smartFile" hidden accept=".exr,.hdr,.pic,.pfm,.eps,.epsi,.epsf,.dcs2,${rawExtensions.join(',')},.psd,.psb,.psdt,.pdd,.pdf,.ai,.tif,.tiff,.png,.jpeg,.jpg,.webp">
 <input type="file" id="place" hidden accept=".exr,.hdr,.pic,.pfm,.eps,.epsi,.epsf,.dcs2,.zip,${rawExtensions.join(',')},.pdf,.ai,.tif,.tiff,image/png,image/jpeg,image/webp">
 <input type="color" id="chooser" class="visuallyhidden">
 <div id="toast" hidden></div><div id="menu" hidden></div>
 <dialog id="modal"></dialog>`
}
let timeout
export function toast(message, error = false) {
  const el = $('#toast')
  el.textContent = message
  el.classList.toggle('error', error)
  el.hidden = false
  clearTimeout(timeout)
  timeout = setTimeout(() => (el.hidden = true), error ? 6000 : 2800)
}
export function warn(e) {
  toast(e.message || e, true)
}
let menuPreferences
export function setMenuPreferences(p) {
  menuPreferences = p
}
export const displayKey = (id, fallback) => menuPreferences?.shortcut(id, fallback) ?? fallback
export function popup(key, button, x, y, all = false) {
  const el = $('#menu')
  const items = menus[key] || submenus[key]
  const shown = items.filter((t) => all || !t || !menuPreferences?.hidden.has(t[0]))
  el.innerHTML = shown
    .map((t) =>
      t
        ? `<button data-action="${t[0]}" class="keyMark-${menuPreferences?.colors[t[0]] || 'none'}">${t[1]}<kbd>${escape(displayKey(t[0], t[2]))}</kbd></button>`
        : '<hr>',
    )
    .join('')
    .replace(/(<hr>)+/g, '<hr>')
    .replace(/^<hr>|<hr>$/g, '')
  if (shown.length !== items.length) {
    const reveal = document.createElement('button')
    reveal.textContent = '显示所有菜单项'
    reveal.className = 'showMenuItems'
    reveal.onclick = (e) => {
      e.stopPropagation()
      popup(key, button, x, y, true)
    }
    el.append(reveal)
  }
  const rect = button?.getBoundingClientRect()
  el.hidden = false
  el.scrollTop = 0
  el.style.left = Math.max(4, Math.min(x ?? rect.left, innerWidth - el.offsetWidth - 6)) + 'px'
  el.style.top = Math.max(4, Math.min(y ?? rect.bottom + 3, innerHeight - el.offsetHeight - 6)) + 'px'
}
// Native close events are queued. A fast shortcut or scripted workflow can
// open the next form before the shared dialog's previous close is delivered.
export function onDialogClose(form, callback) {
  const dialog = form.closest('dialog')
  function closed() {
    if (dialog.open && form.isConnected) return
    dialog.removeEventListener('close', closed)
    callback()
  }
  dialog.addEventListener('close', closed)
}
export function showDialog(title, body, confirm, callback, setup) {
  const el = $('#modal')
  el.innerHTML = `<form><div class="dialog-title">${title}<button type="button" aria-label="关闭" class="cancel">${icon('X')}</button></div>
 <div class="formbody">${body}</div><div id="formerror"></div><div class="actions">${confirm ? '<button type="button" class="cancel">取消</button>' : ''}<button class="primary" type="submit">${confirm || '关闭'}</button></div></form>`
  el.querySelectorAll('.cancel').forEach((b) => (b.onclick = () => el.close()))
  const form = el.querySelector('form')
  form.onsubmit = async (e) => {
    e.preventDefault()
    try {
      const ok = await callback?.(Object.fromEntries(new FormData(form)))
      if (ok !== false && form.isConnected && el.open) el.close()
    } catch (e) {
      if (form.isConnected && el.open) form.querySelector('#formerror').textContent = e.message
    }
  }
  el.showModal()
  setup?.(form)
  const field = el.querySelector('[autofocus]')
  if (field?.select) field.select()
}
export const field = (label, name, value, type = 'text', attrs = '') =>
  `<label class="field"><span>${label}</span><input name="${name}" type="${type}" value="${escape(value)}" ${attrs} required></label>`
export const options = (choices, v) =>
  Object.entries(choices)
    .map(
      ([k, label]) => `<option value="${escape(k)}" ${k === v ? 'selected' : ''}>${escape(label)}</option>`,
    )
    .join('')
export const choose = (label, name, choices, v) =>
  `<label class="field"><span>${label}</span><select name="${name}">${options(choices, v)}</select></label>`

// Keep the last variant in the slot, with a context menu for its siblings.
export function bindToolGroups(active) {
  for (const root of new Set(tools.map((t) => t?.[4]).filter(Boolean))) {
    const variants = tools.filter((t) => t && (t[0] === root || t[4] === root))
    const button = $('#tools [data-group="' + root + '"]')
    const menu = 'tool:' + root
    const current = variants.find((t) => t[0] === active)
    if (!submenus[menu]) {
      submenus[menu] = variants.map(([k, , name, key]) => ['tool-' + k, name + '工具', key])
      button.classList.add('variantTool')
      let timer,
        suppress = false
      const cancel = () => clearTimeout(timer)
      button.oncontextmenu = (e) => {
        e.preventDefault()
        cancel()
        popup(menu, null, e.clientX, e.clientY)
      }
      button.onpointerdown = (e) => {
        suppress = false
        if (e.button !== 0) return
        timer = setTimeout(() => {
          suppress = true
          const r = button.getBoundingClientRect()
          popup(menu, null, r.right + 2, r.top)
        }, 380)
      }
      button.onpointerup = button.onpointerleave = button.onpointercancel = cancel
      button.onclick = (e) => {
        if (suppress) {
          suppress = false
          e.stopPropagation()
        }
      }
    }
    if (current || !button.dataset.ready) {
      const [id, glyph, name, key] = current || variants[0]
      button.dataset.action = 'tool-' + id
      button.dataset.ready = '1'
      button.title = name + '工具  ' + displayKey('tool-' + id, key) + ' · 长按或右键切换'
      button.setAttribute('aria-label', button.title)
      button.innerHTML = icon(glyph, 19)
    }
  }
}
