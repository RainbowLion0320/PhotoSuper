import { z } from 'zod'
import { filterCatalog } from '../core/filter-catalog.js'
import { adjustmentNames, controlsFor, chartFor } from '../core/adjustment-edit.js'
import { photoPresets } from '../core/photo-preset.js'
import { operations } from './schema.js'
import { exampleSteps } from './operation-examples.js'

const groups = {
  图层与样式: {
    layer: ['新建像素图层', 'Create a blank pixel layer above a layer or at the top.'],
    targetLayer: [
      '选定目标图层',
      'Return the ID of a uniquely named layer or a neighbor at execution time. Use the step result in subsequent operations.',
    ],
    rebuildComposite: [
      '按图层重建预览',
      'Rebuild the merged preview without flattening layers. For previewState solid, missing, matte (pale edges), or paper (white backing), compare with render --recompose first and save a copy. For missingTextPixels, restoreText true keeps the original position. Set restoreText to "fit" to also move clipped text onto the page and shrink it proportionally if needed. Preview first to check the font and position.',
    ],
    checkpoint: [
      '批次历史快照',
      'Mark, restore or remove a named snapshot during a single batch. The snapshot expires with the batch.',
    ],
    duplicate: ['复制图层或组', 'Duplicate a layer. Use independent for a separate smart object.'],
    group: ['编组', 'Group sibling layers by ID.'],
    emptyGroup: ['新建图层组', 'Create an empty group.'],
    ungroup: ['取消编组', 'Ungroup layer sets, retaining their children.'],
    reorder: ['调整图层顺序', 'Reorder layers, including moving into a group.'],
    raise: ['上移一层', 'Move up one level in the layer stack.'],
    lower: ['下移一层', 'Move down one level in the layer stack.'],
    delete: ['删除图层', 'Remove one layer.'],
    deleteLayers: ['批量删除图层', 'Remove multiple layers and groups.'],
    mergeLayers: [
      '合并图层、盖印或拼合',
      'Merge layers, stamp visible or flatten. Mode active merges a group on its own, or a single layer down.',
    ],
    layerOptions: [
      '图层锁定、链接和颜色标记',
      'Set layer locks, links, color label or unlock the background.',
    ],
    set: ['图层名、显示、混合与剪贴', 'Rename, show, hide or change opacity, fill, blend mode and clipping.'],
    blending: ['混合颜色带与挖空', 'Advanced blending, Blend If sliders and knockout.'],
    effect: [
      '图层样式、投影与描边',
      'Edit native effects. Index and moveTo are zero-based. Use duplicate, moveTo or remove in separate steps, reset to restore defaults. Contours contain {x,y,curved} from 0 to 255. Satin distance has a one-pixel minimum. On innerGlow and outerGlow, fade out, in or opaque replaces opacity stops only. Omit fade for explicit opacity stops.',
    ],
    layerStyle: [
      'ASL 样式库、复制、缩放、显隐与全局光',
      'Use id or ids for copy (sourceId), scale (factor), visibility (visible), clear or apply (project ASL library, index, blending). Set document globalLight with angle or altitude, without a target.',
    ],
    align: ['对齐图层', 'Align to the canvas, selection or other layers.'],
    distribute: ['分布图层', 'Distribute layer edges, centers or gaps.'],
  },
  画布与布局: {
    variable: [
      '定义和链接图层变量',
      'Define with id, name and type text, pixel or visibility. Reuse a name to link layers. Pixel options include method, align, valign and clip. Relink with sourceId and id. Rename by name and newName. Unbind by id and type.',
    ],
    dataSet: [
      '数据组、表格与图片替换',
      'Set named values by variable, import inline CSV or TSV using table, apply by name. Map filenames in sourceLayers to input layer IDs. Use photosuper_variables for files and batch outputs. Move uses zero-based index.',
    ],
    note: [
      '注释工具',
      'Add, move, recolor and update a nonprinting note. Indices start at zero. Inspect the full text through measure with kind notes.',
    ],
    count: [
      '计数工具',
      'Create a count group, edit markers, or add one marker per connected selection with fromSelection. Group and point indices start at zero.',
    ],
    sampler: [
      '颜色取样器',
      'Create, move or remove a color sampler and query the live values with measure. Indices start at zero.',
    ],
    measurement: [
      '标尺与测量记录',
      'Set a ruler, calibration or add a measurement log entry from the selection, count groups, samplers or ruler.',
    ],
    scaleMarker: [
      '比例标记',
      'Place a visible calibrated scale bar with an optional editable caption. Length is in current scale units.',
    ],
    metadata: [
      '文件简介 · 版权、IPTC、XMP、GPS',
      'Edit file information, translations and location. Use metadata for field names, templates and privacy checks. Embedded documents retain separate records.',
    ],
    move: ['移动图层', 'Set an absolute layer position in pixels.'],
    resizeLayer: ['图层大小', 'Set a layer bounding box.'],
    autoBlend: [
      '自动混合图层',
      'Blend a panorama or focus or exposure stack into editable masks. Returns the uppermost mask owner.',
    ],
    autoAlign: [
      '自动对齐图层',
      'Match overlapping photos with automatic, planar, cylindrical or spherical alignment. Returns the reference ID.',
    ],
    transform: ['自由变换或透视', 'Transform layers or masks with rotation, matrix, flip or a quad.'],
    imageSize: [
      '图像大小与分辨率',
      'Scale dimensions in pixels, percent or points. Adjust styles and print resolution.',
    ],
    canvasSize: ['画布大小', 'Change canvas extent with an anchor or relative dimensions.'],
    rotateCanvas: ['旋转或翻转画布', 'Rotate or flip the full canvas.'],
    crop: ['裁剪与拉直', 'Crop, straighten or correct perspective.'],
    trim: ['裁切空白', 'Trim outer transparency or flat borders.'],
    revealAll: ['显示全部', 'Expand canvas to reveal off-canvas pixels.'],
    guide: ['参考线与布局', 'Manage guides or a grid of rows and columns.'],
    artboard: ['画板与多尺寸适配', 'Create, duplicate, arrange or resize artboards.'],
    slice: ['网页切片', 'Edit web slices, links and layout.'],
  },
  版本与动画: {
    comp: ['图层复合', 'Capture, update, reorder and apply layer comps.'],
    smartComp: ['智能对象的图层复合', 'Select an embedded layer comp for an individual smart object.'],
    frame: ['帧动画与过渡', 'Edit animation frames, timing, loop count and tweening.'],
    timeline: ['视频时间轴与关键帧', 'Edit timeline clips, tracks, keyframes, sound and onion skins.'],
  },
  文字与矢量: {
    text: [
      '创建可编辑文字',
      'Add editable text. For point type y is the baseline. Use shape box and boxWidth for a paragraph starting at x, y. Set kernMode to metrics, optical or manual. A kerning value applies before the selected character. fitBox height sizes the frame, shrink reduces type and error rejects overflow.',
    ],
    editText: ['更新文字和段落样式', 'Change text, font, kerning, tracking, color, layout, warp or spans. Use kernMode metrics or optical to reset manual kerning. On horizontal paragraphs use fitBox height, shrink or error.'],
    replaceText: ['查找替换文字', 'Replace text in multiple layers by content.'],
    replaceFont: ['替换字体', 'Replace a font by PostScript name.'],
    mapFonts: ['批量替换字体', 'Remap PostScript names simultaneously. Optional ids limit layers. Each pair can limit glyphs to graphemes containing the specified characters.'],
    rect: ['绘制像素矩形', 'Create a pixel rectangle on a new layer. Accepts working hex, sRGB {screen: "#rrggbb"}, sampler pixelColor and native CMYK or Lab.'],
    ellipse: ['绘制像素椭圆', 'Draw a pixel ellipse on a new layer. Same colors as rect. Set antialias to false for hard edges.'],
    shape: ['可编辑形状图层', 'Create a vector or fill. color/strokeColor accept hex, CMYK percents {c,m,y,k} or Lab {l,a,b} in matching documents. Lines use x,y,x2,y2,lineWeight and arrowStart/arrowEnd.'],
    editShape: ['编辑形状、填充色或描边色', 'Edit geometry, fills, arrows and strokes. color/strokeColor accept hex or matching {c,m,y,k} percentages or {l,a,b}. lineWeight and strokeWidth are independent.'],
    vectorMask: ['矢量蒙版', 'Set or edit a vector mask or its path components.'],
    path: ['工作路径与剪切路径', 'Manage work, saved and clipping paths.'],
  },
  智能对象与滤镜: {
    image: ['载入图像图层', 'Read a PNG, JPEG or WebP into a new raster layer.'],
    placeSmart: [
      '置入嵌入或链接对象',
      'Embed or link an image, layered file or PDF-compatible AI/PDF. Select its page, box and resolution with pdf.',
    ],
    replaceSmart: [
      '替换智能对象内容',
      'Replace smart content from a project file. Select a PDF page via pdf.page.',
    ],
    stackMode: [
      '智能对象堆栈模式',
      'Set a statistical smart object renderer. storage can be auto, photoshop (11 standard modes) or layered (custom recipe). Native changes affect the selected placement unless scope is all. Use none to restore the source.',
    ],
    convertSmart: [
      '转换为智能对象',
      'Embed adjacent sibling layers in an isolated document. Use bounds=layers for Photoshop-sized contents, or canvas to keep the old full-page placement.',
    ],
    smartToLayers: [
      '智能对象转换为图层',
      'Restore editable embedded layers for one instance. Keep the current transform or center at original size. Outer smart filters and stack modes remain on the hidden original. No external paths are opened.',
    ],
    rasterSmart: ['栅格化智能对象', 'Bake a smart object into pixels.'],
    smartTransform: ['智能对象变换与变形', 'Transform or warp a placed smart object non-destructively.'],
    editContents: [
      '编辑智能对象内部图层',
      'Apply nested operations to an embedded document. IDs and references are local to it.',
    ],
    smartFilter: ['智能滤镜与液化', 'Create, edit or reorder smart filters. Query filters for settings.'],
    filterMask: ['智能滤镜蒙版', 'Control which pixels are affected by a smart filter stack.'],
    filter: ['基础像素滤镜', 'Destructively apply a basic color or blur operation to pixels.'],
    pixelFilter: [
      '像素滤镜与液化',
      'Apply a filter to pixels, optionally constrained to a selection. Query filters for settings.',
    ],
  },
  选择与蒙版: {
    copy: ['拷贝或合并拷贝', 'Copy pixels or layers into the temporary clipboard of this operation list.'],
    cut: ['剪切到剪贴板', 'Cut content to the current batch clipboard.'],
    paste: ['粘贴与贴入', 'Paste from a preceding copy or cut operation.'],
    select: [
      '建立与修改选区、选择主体',
      'Make or refine a selection by tool, color, channel, subject, people or sky. Grow uses connected areas. Similar scans the whole canvas. For wand, grow and similar, use colorMatch channels with tolerance 0 for exact native samples.',
    ],
    maskFromSelection: ['从选区建立蒙版', 'Turn the active selection into a pixel mask.'],
    saveSelection: ['存储选区', 'Store the selection as an alpha channel.'],
    selectionToPath: ['选区转路径', 'Trace a selection into a work path.'],
    layerViaSelection: ['通过选区新建图层', 'Make a layer from selected pixels.'],
    mask: ['建立矩形蒙版', 'Create a rectangular user mask with x, y, width and height.'],
    maskOptions: ['蒙版浓度与羽化', 'Adjust user mask density, feather or enabled state.'],
    removeMask: ['移除图层蒙版', 'Remove the user mask.'],
    invertMask: ['反相图层蒙版', 'Invert the user mask.'],
    maskStroke: ['绘制图层蒙版', 'Brush grayscale values onto a layer mask.'],
  },
  颜色与通道: {
    component: [
      '编辑分色通道',
      'Edit a single RGB, CMYK, Lab or gray layer component without changing alpha.',
    ],
    channel: ['Alpha 通道与专色', 'Manage, fill or paint alpha and spot channels.'],
    channelToMask: ['通道转蒙版', 'Make a layer mask from a channel.'],
    adjustment: ['新建调整图层', 'Add a live adjustment such as curves, levels, exposure or hue/saturation. Gradient map stops accept CMYK percentages or Lab values matching the document.'],
    editAdjustment: ['修改调整图层', 'Change a native adjustment without baking it. Retain nativeColor on gradient map stops to keep the document components, or edit an individual ink.'],
    editCurves: ['编辑曲线控制点', 'Set composite curve points on a curves layer.'],
    colorTable: [
      '编辑索引颜色表',
      'Change indexed swatches without recomputing pixel indices. Use transparent -1 to remove transparency.',
    ],
    convertMode: [
      '转换颜色模式与位深 · 双色调与油墨',
      'Convert layered RGB, Grayscale, CMYK and Lab pixels, masks, smart filters and spot channels. Optional HDR toning. Use flatten for Indexed with ACT, Duotone with inks or ADO, Multichannel or 1-bit Bitmap with a halftone screen.',
    ],
    colorProfile: ['指定、移除或转换 ICC，可从 CSF 选工作空间，临时设置未标记 CMYK', 'Assign, discard or convert ICC. CSF profileFile takes space for RGB, CMYK, Grayscale or Spot. working and resetWorking control temporary untagged CMYK.'],
  },
  绘画与修图: {
    pattern: ['定义、导入或转换旧版图案', 'Define a pattern, import PAT, or smooth a reduced unrotated pattern on one layer. Inspect patternSampling for detected legacy previews. Smooth creates a separate tile and keeps the original.'],
    patternLayer: ['图案填充图层', 'Create or update an editable pattern fill. Updating a foreign-depth pattern creates a document-depth copy and keeps the original preset.'],
    fill: ['填充颜色或图案', 'Fill with working hex, {screen: "#rrggbb"} for sRGB, sampler pixelColor or matching CMYK {c,m,y,k} or Lab {l,a,b} components. Use hex for masks, channels or patterns.'],
    bucket: ['油漆桶', 'Flood fill by similarity. Use working hex, {screen: "#rrggbb"} for sRGB, sampler pixelColor, CMYK percentages or Lab values matching the document. For exact values use colorMatch channels with tolerance 0. Use blendMode clear for magic erase.'],
    strokeSelection: ['选区描边', 'Stroke a selection inside, centered or outside. Use working hex, {screen: "#rrggbb"} for sRGB, sampler pixelColor, or document CMYK or Lab components.'],
    gradient: ['绘制渐变', 'Paint a gradient into pixels, a channel or a mask. Pixels accept native CMYK or Lab stops matching the document. Use hex on masks and channels.'],
    gradientLayer: ['渐变填充图层', 'Create or update a live gradient. color, end and gradient.stops[].color take hex, CMYK percentages {c,m,y,k} or Lab {l,a,b} matching the document. For Photoshop keep both stop lists at 100 or fewer, or save a separate PSD/PSB with protectAdjustments.'],
    clear: ['清除选区内容', 'Clear selected pixels or an entire layer.'],
    stroke: ['画笔与橡皮擦', 'Paint or erase with optional pressure. Pixel strokes accept working hex, {screen: "#rrggbb"} for sRGB, sampler pixelColor, CMYK {c,m,y,k} percentages or Lab {l,a,b} matching the document. Color jitter uses display RGB.'],
    retouch: ['仿制、修复、减淡与加深', 'Retouch with clone, healing, dodge, burn, mixer or other brushes.'],
    repair: ['内容识别填充、移动与修补', 'Content-aware fill, patch, move or extend a selected region.'],
    contentScale: ['内容识别缩放', 'Retarget dimensions with seam carving and optional protection.'],
  },
}
const schemas = new Map(operations.element.options.map((s) => [s.shape.op.value, s]))
const diskOnly = new Set(['image', 'placeSmart', 'replaceSmart'])
const excluded = new Set(['brushLibrary', 'gradientLibrary', 'paletteFile', 'inkFile', 'profileFile', 'map'])
export function needsProject(op, key) {
  return (
    diskOnly.has(op) ||
    excluded.has(key) ||
    (['adjustment', 'editAdjustment'].includes(op) && (key === 'library' || key === 'channel')) ||
    (['pattern', 'layerStyle'].includes(op) && (key === 'library' || key === 'index')) ||
    (op === 'copy' && (key === 'path' || key === 'expect'))
  )
}

function norm(s) {
  return s.toLowerCase().replace(/[\s_/-]+/g, '')
}
const synonyms = {
  select:
    '快速选择 魔棒 扩大选取 选取相似 grow similar 颜色匹配 原始通道 取样大小 磁性套索 多边形套索 椭圆选框 矩形选框 天空 人物 颜色范围 扩展 羽化 对象选择 反选 quick selection wand marquee',
  retouch:
    '红眼 污点修复 修补 移除 仿制图章 锐化 模糊 涂抹 混合器画笔 颜色替换 海绵 图案图章 历史记录画笔 背景橡皮擦',
  layerStyle: '清除样式 缩放效果 粘贴图层样式 全局光 批量样式',
  effect: '斜面 浮雕 光泽 外发光 内发光 内阴影 颜色叠加 图案叠加 渐变叠加',
  set: '可见性 显示 隐藏 剪贴蒙版 填充 不透明度 透明度 混合模式',
  text: '文字排版 字偶距 光学 整段排版 段落 文字框 自动框高 适配 缩小字号 字体 路径文字 变形 加粗 斜体 字间距',
  editText: '替换文本 字偶距 光学 整段排版 段落 文字框 自动框高 适配 缩小字号 字体 路径文字 变形 加粗 斜体 字间距',
  shape: '圆角矩形 椭圆 多边形 直线 星形 钢笔 贝塞尔 CMYK Lab',
  editShape: '形状属性 填充颜色 描边颜色 CMYK Lab',
  frame: 'GIF APNG 动画 延迟 洋葱皮 时间轴',
  timeline: 'MP4 WebM 剪辑 渐隐 声音 音频 洋葱皮',
  channel: '通道 Alpha channel 专色 蒙版',
  layer: '空白图层 像素层 新建图层',
  smartFilter: '滤镜 非破坏 智能对象',
  placeSmart: '智能对象',
  maskFromSelection: '添加图层蒙版',
}
const kinds = Object.fromEntries(Object.entries(filterCatalog).map(([k, v]) => [k, v.label]))
export function availableKinds(op) {
  if (op === 'pixelFilter' || op === 'smartFilter') return kinds
  if (op === 'adjustment' || op === 'editAdjustment') return adjustmentNames
}
const entries = Object.entries(groups).flatMap(([group, rows]) =>
  Object.entries(rows).map(([op, [title, summary]]) => {
    const schema = schemas.get(op)
    const tags = Object.entries(schema.shape).flatMap(([key, value]) => {
      const field = value.unwrap?.() || value
      return [key, ...(field.type === 'enum' ? field.options : [])]
    })
    return {
      op,
      title,
      summary,
      group,
      scope: needsProject(op) ? 'project' : 'canvas',
      index: [
        op,
        title,
        group,
        summary,
        ...tags,
        synonyms[op] || '',
        ...Object.values(availableKinds(op) || {}),
      ].map(norm),
    }
  }),
)
export function searchOperations(query = '', canvasOnly = false) {
  const terms = query.toLowerCase().split(/\s+/).map(norm).filter(Boolean)
  return entries
    .filter(
      (x) => (!canvasOnly || x.scope === 'canvas') && terms.every((t) => x.index.some((s) => s.includes(t))),
    )
    .sort((a, b) => Number(norm(b.op) === norm(query)) - Number(norm(a.op) === norm(query)))
    .map(({ index, ...row }) => row)
}
function invalid(message) {
  throw Object.assign(Error(message), { code: 'INVALID_ARGUMENT' })
}
export function operationSchema(op) {
  if (!schemas.has(op))
    invalid('Unknown operation ' + op + '. Search with photosuper operations --query WORD.')
  return schemas.get(op)
}
function compact(schema) {
  if (schema.const !== undefined) return String(schema.const)
  if (schema.enum) return schema.enum.join(' | ')
  if (schema.anyOf || schema.oneOf) return (schema.anyOf ?? schema.oneOf).map(compact).join(' | ')
  if (schema.type === 'array')
    return compact(schema.items || {}) + '[]' + interval(schema.minItems, schema.maxItems)
  if (schema.type === 'number' || schema.type === 'integer')
    return (
      schema.type +
      interval(
        schema.minimum === Number.MIN_SAFE_INTEGER ? undefined : schema.minimum,
        schema.maximum === Number.MAX_SAFE_INTEGER ? undefined : schema.maximum,
      )
    )
  if (schema.type === 'string')
    return (
      schema.type + (schema.pattern ? ' ' + schema.pattern : interval(schema.minLength, schema.maxLength))
    )
  return schema.type || 'value'
}
function interval(a, b) {
  if (a === undefined && b === undefined) return ''
  if (a === b) return ' [' + a + ']'
  return ' [' + (a ?? '') + '…' + (b ?? '') + ']'
}
const adjustmentExamples = {
  'color lookup': {
    cube: 'TITLE "Warm highlights"\nLUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 0.89\n1 0 0.89\n0 1 0.89\n1 1 0.89\n',
  },
  'brightness/contrast': { brightness: 12, contrast: 10 },
  levels: { 'rgb.midtoneInput': 1.2 },
  exposure: { exposure: 0.4 },
  vibrance: { vibrance: 28 },
  'hue/saturation': { 'master.saturation': 18 },
  'photo filter': { preset: 'warm85', density: 0.45, preserveLuminosity: true },
  'color balance': { 'midtones.magentaGreen': 15, 'shadows.yellowBlue': -8 },
  posterize: { levels: 5 },
  threshold: { level: 110 },
}
function setKind(op, kind, example, mode, canvasOnly) {
  const list = availableKinds(op)
  if (!list) invalid('kind is available on adjustment, editAdjustment, pixelFilter and smartFilter.')
  const key = Object.keys(list).find((k) => norm(k) === norm(kind) || norm(list[k]) === norm(kind))
  if (!key) invalid('Unknown kind for ' + op + '. See the kind field for valid choices.')
  const item = { kind: key, label: list[key] }
  if (list === kinds) {
    const cmd = example.find((step) => step.op === op)
    const spec = filterCatalog[key]
    if (spec.usage) item.usage = spec.usage
    if (spec.compatibility) item.compatibility = spec.compatibility
    item.params = Object.fromEntries(
      Object.entries(spec.params).map(([k, { value, path, pixels, percent, ...rest }]) => [
        k,
        { ...rest, default: value, unit: pixels ? 'px' : percent ? '%' : rest.unit },
      ]),
    )
    cmd.kind = key
    cmd.params = Object.fromEntries(Object.entries(spec.params).map(([k, def]) => [k, def.value]))
    if (key === 'liquify')
      cmd.liquify = {
        strokes: [
          {
            tool: 'forward',
            size: 64,
            points: [
              [30, 60],
              [58, 60],
            ],
          },
        ],
      }
    if (key === 'displace') {
      if (canvasOnly) invalid('置换需要本地置换图。请在滤镜面板或 CLI 和 MCP 中打开。')
      cmd.map = 'asset.png'
      item.requires = ['asset.png']
    }
  } else {
    const cfg = controlsFor(key, mode)
    item.mode = mode
    item.settings = {}
    const add = (k, { min, max, scale = 1, step, label, initial, type, choices, values }) => {
      item.settings[k] = {
        label,
        type,
        default: initial,
        choices: choices ?? values,
        ...(min === undefined ? {} : { min: min / scale, max: max / scale, step: step / scale }),
      }
    }
    for (const [k, c] of Object.entries(cfg.fields || {})) add(k, c)
    for (const [zone, g] of Object.entries(cfg.groups || {}))
      for (const [k, c] of Object.entries(g.fields)) add(zone + '.' + k, c)
    if (['levels', 'curves'].includes(key)) {
      item.automatic =
        'Pass auto with method contrast, tone, color (RGB), balance or equalize (curves only). Shadows and highlights use percentages. Do not mix with manual settings.'
      if (!canvasOnly)
        item.preset =
          'Use a project-relative library (.alv for levels, .acv or .amp for curves). Optional channel applies the master to one component.'
    }
    if (key === 'hue/saturation') {
      item.input =
        'Use master.hue or e.g. reds.a, reds.b, reds.c, reds.d for outer, inner, inner, outer angles (0..359) increasing around the circle, then reds.hue. Keep colorize off for ranges.'
      item.automatic =
        'Use auto instead of settings to retarget each image, e.g. {method:"dominant",targets:[{rank:1,saturation:15}]} or {method:"sample",x:30,y:45,radius:2,hue:-20}. Ranks start at 1. Each target needs hue, saturation or lightness.'
      if (!canvasOnly)
        item.preset = 'AHU file in library. Use photosuper_tone with colors or points for suggested targets.'
    }
    if (!canvasOnly && key === 'selective color')
      item.preset = 'Load an ASV file with library. Export using photosuper_tone and id.'
    if (key === 'gradient map') {
      item.input =
        'Supply gradient with stops, opacityStops, smoothness, reverse, dither and method. Use noise instead of stops for RGB, HSB or Lab. Alternatively choose gradientPreset by zero-based index.'
      item.automatic =
        'Use auto with method gradient and count (2-64) to extract a ramp from the input luminosity and color distribution.'
      if (!canvasOnly)
        item.preset =
          'gradientLibrary accepts GRD, GGR or JSON. Use photosuper_gradients to inspect a file or document.'
    }
    if (key === 'color balance') {
      if (mode === 'Lab') {
        for (const band of ['shadows', 'midtones', 'highlights']) {
          item.settings[band + '.cyanRed'].label = '原值保留，不参与 Lab 调色'
          item.settings[band + '.magentaGreen'].label = 'a 绿 / 红'
          item.settings[band + '.yellowBlue'].label = 'b 蓝 / 黄'
        }
        item.settings.preserveLuminosity.label = '原值保留，Lab 始终保持亮度'
      }
      item.input =
        'Use integer offsets from -100 to 100 in shadows, midtones and highlights. CMYK keeps K. In Lab, magentaGreen adjusts a (green to red), yellowBlue adjusts b (blue to yellow). L stays fixed. The other fields are retained.'
    }
    if (key === 'photo filter') {
      item.settings.preset = {
        type: 'choice',
        label: '滤镜预设',
        choices: Object.fromEntries(
          Object.entries(photoPresets).map(([id, [label, hex]]) => [id, label + ' ' + hex]),
        ),
      }
      item.input =
        'Choose one of settings.preset or settings.color (#rrggbb). Density is 0.01 to 1. Omit both colors when changing only the strength of an imported filter.'
      item.automatic =
        'Instead of settings, pass auto with method sample (use the color) or neutralize (correct a gray reference). Supply pixel x, y and optionally radius 0-50. Sampling reads below the adjustment.'
    }
    if (key === 'color lookup') {
      item.input =
        'Pass settings.preset or settings.cube inline. Data order defaults to rgb, table order to bgr. With editAdjustment keep existing bytes by omitting cube.'
      if (!canvasOnly)
        item.preset =
          'Use library for CUBE, 3DL, LOOK, ICC, CSP, SPI or ASC CDL. settings.index or cccid selects one entry. grid resamples as CUBE.'
    }
    if (key === 'curves') {
      item.channels = chartFor(mode)
      item.input =
        'Use points for the main channel, curves for named channels, maps for 256 integers per channel (0-255). To change representation set curveMode to pencil or points. Fitting to points is approximate.'
    } else
      for (const step of example) {
        step.kind = key
        delete step.points
        step.settings = { ...adjustmentExamples[key] }
        if (mode !== 'RGB' && key === 'levels')
          step.settings = { [Object.keys(cfg.groups)[0] + '.midtoneInput']: 1.2 }
      }
  }
  return item
}
export function describeOperation(op, { field, full = false, canvasOnly = false, kind, mode = 'RGB' } = {}) {
  const source = operationSchema(op)
  const row = entries.find((x) => x.op === op)
  const { index, ...identity } = row
  const raw = z.toJSONSchema(source)
  const schema = canvasOnly
    ? {
        ...raw,
        properties: Object.fromEntries(
          Object.entries(raw.properties).filter(([key]) => !needsProject(op, key)),
        ),
      }
    : raw
  if (field && !Object.hasOwn(schema.properties, field))
    invalid('Unknown field ' + op + '.' + field + '. Available: ' + Object.keys(schema.properties).join(', '))
  const example = structuredClone(exampleSteps[op])
  const details = kind ? setKind(op, kind, example, mode, canvasOnly) : {}
  if (field)
    return {
      ...identity,
      ...details,
      field,
      required: schema.required?.includes(field) ?? false,
      schema: schema.properties[field],
      example: example.find((v) => v.op === op)?.[field],
    }
  const required = (schema.required || []).filter((k) => k !== 'op')
  const optional = Object.keys(schema.properties).filter((key) => key !== 'op' && !required.includes(key))
  const fields = Object.fromEntries([...required, ...optional].map((k) => [k, compact(schema.properties[k])]))
  return {
    ...identity,
    ...details,
    required,
    fields,
    example,
    ...(row.scope === 'project' ? { requires: ['asset.png'] } : {}),
    ...(full ? { schema } : {}),
  }
}
export function operationGuide({ op, field, query, full, kind, mode } = {}) {
  if (mode && (!kind || !['adjustment', 'editAdjustment'].includes(op)))
    invalid('Specify a kind and adjustment or editAdjustment to query color-mode controls.')
  if ((op && query) || (!op && (full || field || kind)))
    invalid('Use query to search or op for details. Provide op together with field or full.')
  if (op) return describeOperation(op, { field, full, kind, mode })
  const choices = searchOperations(query)
  return {
    count: choices.length,
    groups: Object.fromEntries(
      Object.keys(groups)
        .map((g) => [g, choices.filter((x) => x.group === g).map((x) => x.op)])
        .filter(([, list]) => list.length),
    ),
    ...(query
      ? {
          matches: choices.map(({ op, title, summary }) => {
            const list = Object.entries(availableKinds(op) || {}).filter(
              ([key, label]) => norm(label).includes(norm(query)) || norm(key).includes(norm(query)),
            )
            return { op, title, summary, ...(list.length ? { matchingKinds: Object.fromEntries(list) } : {}) }
          }),
        }
      : {}),
    usage:
      'Pass op for fields and an executable example, field for one exact schema or full=true for the complete schema. Use numeric layer IDs, $base for the bottom layer or $1 for operation 1 result. Examples use a 320 × 200 RGB canvas. Try dryRun before writing.',
  }
}
