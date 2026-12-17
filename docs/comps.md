# 图层复合和智能对象方案

用「窗口 → 图层复合」或右边的同名面板记录多个方案。勾选图标应用方案，点击名称只选中一行，双击名称编辑选项和备注。箭头切换上一个或下一个方案。文档中未保存到复合的状态可用上方「上一个文档状态」还原。一次切换对应一条历史记录。

可以分别记录可见性、位置、外观和智能对象复合。新建时沿用本次会话上次选择的项目。选中一行后按更新按钮重新记录。要只更新部分图层或部分属性，用右上角菜单中的「仅重新捕捉所选图层」。图层复合不存放独立的像素、文字内容、文字字号、路径形状或图层顺序。需要同时保留不同文字时，新建两个文字图层，通过可见性切换。

面板的警告提示未记录的图层，以及本次编辑中已删除或改变类型的图层。重新捕捉可以更新剩余图层，无法还原已经删除的内容。刚删除的图层请用撤销找回。

把含有图层复合的 PSD 或 PSB 置入为嵌入式智能对象后，选中对象，在「属性 → 图层复合」为每个实例选择方案。它们共享源文件，保留各自的变换、滤镜和选择。选「上次存储的文档状态」可以跟随子文档的保存状态。外部链接的原始文件需要手动提供。原稿里的路径不会触发自动读取。

## 对比和导出

- 面板的网格按钮导出带有方案名称和备注的 PNG 联系表。预览在临时副本中生成，当前画布与历史不变。单页至多 256 项。
- 「文件 → 导出更多内容 → 图层复合导出到文件」按面板顺序生成带编号的独立文件，打包成一个 ZIP。可选 PNG、JPEG、WebP 或分层 [PSD 或 PSB](version.md)。JPEG 以白底合成，分层副本逐份回读。单包内容至多 512 MiB。
- 对于超过 600 万像素的文档，面板用序号暂代未应用方案的微缩图，点击应用后显示该方案。

## 自动化

`inspect` 的 `layerComps.list` 提供 `id`、`index`、`name`、备注、记录开关和未记录图层数。`lastApplied` 是当前复合 ID，手工修改后可能没有该字段。`smart.comps` 提供嵌入式智能对象的候选及当前项。CLI、MCP 和编辑器的 AI 控制台使用同一操作。

```sh
node cli/index.js new --width 144 --height 96 --background '#28383f' -o variants.psd --ops '[
  {"op":"rect","x":4,"y":4,"width":52,"height":88,"color":"#ff8159"},
  {"op":"comp","action":"add","name":"左侧","comment":"首屏方案"},
  {"op":"move","id":"$1","x":88,"y":4},
  {"op":"set","id":"$1","opacity":0.6},
  {"op":"comp","action":"add","name":"右侧"}
]'
node cli/index.js render variants.psd --comp 左侧 -o left.png
node cli/index.js render variants.psd --sheet -o contact.png
node cli/index.js export variants.psd --group comps --format psd -o variants.zip
```

| 操作 | 用途 |
| --- | --- |
| `comp` | `action` 为 `add`、`apply`、`restore`、`update`、`duplicate`、`remove`、`options`、`reorder` 或 `clear` |
| 定位方案 | `compId` 为稳定 ID，`index` 从 0 开始，`ref` 是唯一名称。三者选一，省略时使用当前项 |
| 新建和选项 | `name`、`comment`、`visibility`、`position`、`appearance`、`smart`。命令行默认启用前三个记录项目，记录智能对象选择时另设 `"smart":true` |
| 更新 | `ids` 限定目标图层，`record` 可用 `["position","visibility"]` 等子集。其余已记录值保留 |
| 重排 | `to` 为目标序号，从 0 开始 |
| `smartComp` | `id` 指定智能对象图层，使用 `compId`、`ref` 或 `index` 来选择子文档方案。`compId:-1` 跟随源文件 |

MCP 可调用 `photosuper_render` 并指定 `comp`、`compId` 或 `sheet:true`。`photosuper_export` 接受 `input`、`expect`、`group:"comps"`、`format`、`maxSize` 和新建的 `output` 路径。分层副本保持原始尺寸，不设置 `maxSize`。

## 保存机制和验收边界

在图像资源 1065 保存索引，按图层在 `shmd/cmls` 中写入复合记录。加载时逐字段继承稀疏状态，移动图层或缩放画布时重算相对位置。声明的其他元数据项保留原始字节。切换嵌入式方案只更新实例的置入描述符和预览。外部链接、损坏的复合列表或无法重新计算的滤镜可能限制切换。替换源稿时，已删除的选择回到源稿状态。

参照 [Adobe 的图层复合操作说明](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/create-layer-compositions/create-and-manage-layer-comps.html) 与 [稀疏可见性记录的讨论](https://github.com/storytold/photocraft/issues/8093)。现有跨应用样本没有覆盖显式选定非默认智能对象复合的情形。这个开关、旧式图层样式、蒙版独立位移、文字变形和第三方私有记录的实际效果仍需在 Photoshop 中逐项复核。
