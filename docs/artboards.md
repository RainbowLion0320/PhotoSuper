# 画板和多尺寸版式

## 操作

在「文件 → 新建」勾选「画板」，或选中顶层图层后使用「图层 → 画板 → 从图层建立画板」。移动工具上右键或长按可选画板工具，Shift+V 在两者间切换，V 返回移动工具。

- 拖动画板名称可整体移动，按住 Option 或 Alt 拖动可复制。拖角或边缘调整边界，Shift 拖角保留比例。点四周的加号建立相邻画板，按住 Option 或 Alt 点加号可带上内容。拖动空白区可创建新画板。按住 ⌘ 或 Ctrl 可从已有画板内部开始画一个新板。
- 双击画板或按 Enter 可改尺寸、背景和位置。工具栏可交换宽高、批量排列、单独创建参考线。把标尺上的参考线拖入画板可限定到当前画板，按住 Option 或 Alt 释放可创建全局参考线。
- 「多尺寸」按所选规格从原稿分别派生独立画板。可选择固定原尺寸、等比完整显示、铺满、拉伸或自适应。点缩略图设定取景焦点，边框显示铺满时的裁切范围。撤销会一起移除本次生成的画板。
- 自适应将高覆盖率的背景等比铺满，正文和装饰按位置对齐到边或中心。剪贴组、同级链接图层、有蒙版或样式的组尽量作为整体变换。规则基于空间位置、像素覆盖率和图层关系。请检查遮挡、换行、出血和主体取景。栅格层会重采样，建议先复制画板或转为智能对象。
- 「文件 → 导出更多内容 → 画板导出到文件」生成 ZIP。图像包含本画板背景和后代图层。分层导出可选 [PSD 或 PSB](version.md)，保留位深和未裁掉的画板外像素。隐藏画板也会单独导出。输出仍可能包含全局资源、通道、额外元数据和旧预览，不适合作为脱敏手段。可在「图层 → 画板」导出带名称、尺寸的联系表。

## CLI、MCP 和 AI 控制台

```sh
node cli/index.js new --width 800 --height 500 -o campaign.psd --ops '[
  {"op":"artboard","action":"fromLayers","ids":["$base"],"x":0,"y":0,"width":800,"height":500,"background":"#163e49","name":"Master"},
  {"op":"text","above":"$1","x":45,"y":92,"size":62,"text":"Open studio","color":"#f8efd6"},
  {"op":"rect","above":"$1","x":680,"y":440,"width":72,"height":12,"color":"#58e8bf"},
  {"op":"guide","action":"layout","columns":4,"rows":2,"margins":[30,44,30,44],"boardId":"$1"},
  {"op":"artboard","action":"variants","id":"$1","contentFit":"adaptive","focus":[0.25,0.6],"gap":64,"columns":2,
   "sizes":[{"width":390,"height":844,"name":"Phone"},{"width":800,"height":800,"name":"Square"}]}
]'
node cli/index.js render campaign.psd --boards -o proof.png
node cli/index.js export campaign.psd --group artboards --format psd -o masters.zip
```

`inspect` 返回文档 `artboards` 和图层 `artboard`。`photosuper_render` 用 `artboard` 传画板图层 ID，或 `boards: true` 看联系表。`photosuper_export` 使用 `group: "artboards"`。画板位置使用文档像素坐标，焦点按原图宽高归一化到 0 至 1。`above` 为画板 ID 时图层加在内部顶端。单层移动默认允许自动进出画板，`autoNest: false` 可仅在本次禁用。

| `artboard.action` | 参数与含义 |
|---|---|
| `create` / `fromLayers` / `convert` | 建空板、包裹 `ids`、转换顶层组 `id`。可指定 `name`、`x`、`y`、`width`、`height`、`background`、`preset` |
| `update` / `duplicate` | 另有 `moveContents`、`contentFit`（`keep`、`stretch`、`contain`、`cover`、`adaptive`）、`focus`、`scaleStyles`。`independent` 让复制的智能对象使用独立源 |
| `variants` | `id` 指定原画板。`sizes` 接受 1 至 24 个尺寸。`columns`、`gap` 设置结果的列数与间距 |
| `layout` / `fit` / `release` | 排列画板、收紧画布而不删除外部像素、将画板转回普通组 |
| `settings` | `autoExpandEnabled`、`autoNestEnabled`、`autoPositionEnabled`、`background` 设置自动扩展、嵌套、放置和默认背景。`shrinkwrapOnSaveEnabled` 保存给 Photoshop，PhotoSuper 内显式调用 `fit` 调整画布 |

## 格式验证与限制

[Adobe 画板操作](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/get-started-layers/use-artboards-to-lay-out-designs.html)、[属性与行为](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/layout-design-tools/artboard-properties.html)和[分文件导出](https://helpx.adobe.com/photoshop/desktop/save-and-export/export-files-to-different-formats/export-artboards-as-files.html)用于核对操作习惯。实现分别处理图层 `artb`、`abdd` 和全局 `artd`，对 PSB 全局画板索引写入 64 位长度。修改现有记录时只替换目标字段。旧参考线按索引引用，全局重排时一并更新。

`scripts/board-roundtrip.js` 与 `scripts/verify-boards.py` 使用与[保留验证](preservation.md)相同的外部样本。816 份支持图层的文件各新建画板，13 份含原生画板的文件另测复制、排列，29 块原画板分别导出。858 份输出经 psd-tools 读回核对，另 8 份固定模式不支持画板。浏览器测试 `tests/browser.artboards.js` 后执行 `python tests/check-boards.py`。边界、文字和参考线通过结构检查，仍需在 Photoshop 中验证编辑、图层样式、色彩、原生导出与显示。
