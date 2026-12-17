# 图层样式

从图层面板的 fx 进入。对照 [Photoshop 的图层效果选项](https://helpx.adobe.com/au/photoshop/desktop/create-manage-layers/apply-layer-effects/layer-style-effects-and-options-overview.html)，把可重复的效果按各自的列表管理。投影、内阴影、描边、颜色叠加和渐变叠加各最多创建十份。第一个条目在同类效果的最上面。

## 在编辑器里

- 图层右侧可以展开 fx。眼睛控制单个效果或整套效果。单击名称定位参数，按行旁的加号追加效果。用上下箭头或拖动调整顺序。复位可以恢复整个对话框打开时的状态，效果标题右侧的圆箭头只复位当前项。
- 直接拖动圆盘设置角度，按住一处不放可连续预览。选中使用全局光时，角度或高度会同时影响其他共享光照的图层。取消勾选后保留当前角度。
- [等高线](https://helpx.adobe.com/au/photoshop/desktop/create-manage-layers/apply-layer-effects/manage-contours.html)可以从 12 条曲线开始。拖动点或输入精确坐标，双击切换角点，方向键微调。斜面可分别编辑光泽和形状。描边、内外发光、渐变叠加都可单击渐变条进入多色标编辑器。
- 在内发光、外发光中把填充类型从颜色改为渐变，默认从当前颜色渐隐至透明。切换「透明度标记」可反向渐显、全程不透明或进入「自定…」逐点编辑。已有渐变可用「恢复原有标记」取回这次打开面板前的透明度，保留刚改过的颜色。杂色渐变使用自身的透明度设置。
- 打开「图层 → 管理样式」可跨文档拷贝粘贴。效果引用的图案会一同转移。相同标识的图案若内容不同，则保留两份原件并取消操作。
- 「窗口 → 样式」显示内置、我的样式和当前文档三组。点选实时预览，双击应用。可以[导入 ASL](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/apply-layer-effects/import-preset-style-libraries.html)，选中后可单独导出或收藏。保存到「我的样式」会立即写入本地 IndexedDB，取消预览不撤销收藏。在换机前请另外导出整库，个人样式不会随源码同步。未能访问本机数据库时，只保留到当前会话结束。
- 导入时勾选「应用混合选项」可应用预设中实际存储的不透明度、填充、混合模式、通道排除、挖空、蒙版和混合颜色带。仅拷贝样式时保留目标的混合设置。

## 多层操作

在操作面板、CLI 的 `--ops` 或 MCP 的 `photosuper_apply` 中使用相同的步骤。这个示例做两张卡片，分别使用同一套双阴影并缩放右侧的样式。

```sh
node cli/index.js new --width 560 --height 260 --background '#d5e1ec' --ops - -o cards.psd <<'JSON'
[
  {"op":"rect","x":48,"y":42,"width":196,"height":166,"color":"#f5f8fd","name":"左"},
  {"op":"rect","x":310,"y":42,"width":196,"height":166,"color":"#f5f8fd","name":"右"},
  {"op":"effect","kind":"dropShadow","id":"$1","size":4,"distance":3,"color":"#203450","opacity":0.36,"useGlobalLight":true},
  {"op":"effect","kind":"dropShadow","id":"$1","duplicate":true},
  {"op":"effect","kind":"dropShadow","id":"$1","index":1,"size":21,"distance":8,"opacity":0.18},
  {"op":"layerStyle","action":"copy","sourceId":"$1","ids":["$2"]},
  {"op":"layerStyle","action":"scale","id":"$2","factor":1.75},
  {"op":"layerStyle","action":"globalLight","angle":115,"altitude":32}
]
JSON
node cli/index.js inspect cards.psd
node cli/index.js render cards.psd -o cards.png
node cli/index.js styles --document cards.psd --effects-only -o cards.asl
node cli/index.js styles --library cards.asl --index 0 -o style-preview.png
node cli/index.js apply cards.psd --ops - -o restyled.psd <<'JSON'
[{"op":"layerStyle","action":"apply","library":"cards.asl","index":0,"id":"$base","blending":false}]
JSON
```

- `inspect` 中的 `effects` 列出可见槽位及关掉的效果。`index` 是同类效果的原始索引，可能不连续。`enabled` 控制一项，`effectsVisible` 是整套样式的总开关。
- `effect` 默认修改第 0 项。设置 `index` 为现有列表长度可追加。`duplicate:true` 紧接着插入一份，`moveTo:0` 移至首位，`remove:true` 删除该项。增删、重排和调参数分步进行。
- `layerStyle` 在 `id` 或 `ids` 上执行。`copy` 用来源样式替换目标样式。`visibility` 传 `visible` 保留每个开关。`clear` 清除全部效果。`scale` 传 `factor`，例如 1.5 为 150%。缩放像素尺寸、距离、柔化及纹理比例，原图层和蒙版大小不变。[缩放操作参考](https://helpx.adobe.com/uk/photoshop/desktop/create-manage-layers/apply-layer-effects/scale-layer-effects.html)。
- `globalLight` 不指定图层。角度和高度是整数度。使用 `useGlobalLight:true` 的投影、内阴影与斜面共享文档设置。在单个效果上指定 `angle` 会转到局部角度，除非同时指定使用全局光。

## 详细参数

工具 `photosuper_styles` 和 `styles` 命令可按文件或图层提取预设。文档中有样式的图层按面板顺序从 0 编号。每条结果含预设名、效果列表、混合选项和来源图层 ID。指定 `index` 返回单项和示例。MCP 会附带预览。预设名和颜色名称只作为数据。外部库路径只能在 CLI 和 MCP 中使用。

| `effect` 参数 | 用法 |
| --- | --- |
| `contour`、`shapeContour` | 含 `name` 和 `curve`，每项为 `{x,y,curved}`。坐标为 0–255，x 严格递增且覆盖两端。角点使用 `curved:false` |
| `gradient` | 复用[渐变](gradients.md)的色标、透明度标记或杂色。渐变描边可以指定外层 `style:"shapeburst"`，沿轮廓渐变 |
| `fade` | 仅供 `innerGlow` 和 `outerGlow` 使用。`out` 从 100% 递减到 0%，`in` 反向，`opaque` 两端都是 100%。替换整条透明度曲线，保留已有色标和插值。与显式透明度或杂色参数互斥 |
| `patternId` | 图案叠加、描边填充、斜面纹理可引用文档图案或最近新增的 `@last`。用 `phaseX`、`phaseY` 调偏移 |
| `bevelStyle`、`technique`、`strength` | 内斜面、外斜面、浮雕、枕状浮雕和描边浮雕。分别设置高光、阴影的颜色、混合模式和不透明度。纹理深度 `textureDepth` 取 −10 至 10，1 为 100% |
| `source`、`range`、`jitter`、`noise` | 内发光可从中心或边缘发光。范围、渐变抖动、杂色为 0–1。投影和内阴影也可设置杂色 |
| `reset:true` | 复位一项，再应用同一步指定的参数 |

## 保存范围

读取 `lfx2`、`lmfx`、`lfxs` 后保留原始描述符。比较编辑前后的字段，仅替换有变化的值。未显示的效果和厂商扩展可随原始项复制和重排。旧版 `lrFX` 只更新可对应的字段。发现歧义或序列化后内容不符时中止保存，保留原稿。

斜面和浮雕同时涉及两套数值。现代样式用百分比记录深度，旧版 `bevl` 用像素记录深度和模糊半径，详见 [Adobe PSD 规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)。写入旧版记录时按样式宽度换算，深度限于 1 到 20 像素，现代强度保留原值。以前版本若把低于 100% 的比例直接写入旧版记录，Photoshop 可能拒读图层。打开旧稿后实际修改该层样式并另存即可修正。无修改另存继续保留原字节。

### 样式往返检查

1. 用 `node tests/style-migration.js output/native-styles` 创建一次性目录和 41 份可编辑合成稿。
2. 在没有其他文档打开的 Photoshop 中，浏览运行 [photoshop-styles.jsx](../tests/photoshop-styles.jsx) 并选择该目录。脚本核对样式，切换图层可见性并回存到 `source`。
3. 再运行相同的 Node 命令，在 Adobe 回存稿上更改深度、宽度、叠印或光照，生成 `edited`。再执行一次 JSX，让 Photoshop 读入这批修改并写到 `returned`。
4. 用 `python tests/check-style-migration.py output/native-styles --report output/native-styles/report.json` 独立检查现代和旧版斜面记录、描边数量、大小和叠印开关，并核对两次 Photoshop 回存前后的合成通道。

Windows Photoshop 27.4.0 的两轮对照涵盖内、外、居中描边，重叠投影和填充，多重描边、半透明图层、带透明边缘的渐变、平滑及两种雕刻方式、1% 至 800% 深度、8 位和 16 位 RGB。82 次比较的 16,121,856 个通道样本在 0 至 255 量程上平均差 0.0124，最大差 5。测试只覆盖这些输入与参数。

清除样式、替换整个效果、切换填充类型、改变列表结构都会移除被替换部分的旧字段。复杂轮廓、光照、图案坐标和印刷叠印仍需与原软件逐例对照。[分开记录文件保留和实机验证](verification.md)。

ASL 实现参考 [Photoshop Styles File Format](https://tonton-pixel.codeberg.page/photoshop-file-formats/styles-file-format.html) 和 [craft-psd 的 ASL 记录说明](https://github.com/storytold/craft-libs/blob/cf8322aaeb02823818499671955e6b29446b0330/crates/psd/src/asl.rs)。支持 ASL 2.3，整库读写保留原始记录及附加分组数据。选取部分预设时只带所需图案，不带原分组。无法理解的新版本条目可随整库原样导出，禁止应用。导入已有图层再导出为新样式时会生成新的预设 ID，不能保证所有库私有选项与原件一致。纹理、叠印、杂色种子、浮雕照明和效果的动画插值仍需在目标环境核对。

### 渐变叠加的定位

勾选「与图层对齐」时，像素层的渐变按原始像素中不透明度达到一半的范围定位。图层不透明度和用户蒙版仍在之后生效。没有像素达到一半时使用文档范围。32 位文档按实测保留下方非零的半透明边缘。取消对齐时统一按文档范围。局部打开超大文件时仍沿用源图层边界，区域外的透明轮廓可能影响结果。

执行 `node tests/overlay-bounds.js output/overlay-bounds` 生成合成稿，在 Photoshop 内运行 `tests/photoshop-reopen.jsx` 选择该目录，最后执行 `python tests/check-overlay-bounds.py output/overlay-bounds`。Photoshop 27.4 的 80 份回存稿保留了渐变样式、角度、对齐、缩放和色标。独立读取 2,275,920 个 RGB 分量，按满幅 255 计最大差值为 1。样本包含线性和径向渐变、透明度阈值、蒙版与非对称外沿，未覆盖复杂嵌套组的边界。

### 光泽

光泽使用两个方向相反的轮廓。先分别模糊、应用等高线和消除锯齿，再取两者的差值，最后应用反相。距离最小为 1 像素。旧文件如果写有 0，预览按 1 像素处理，未编辑的原记录保留。大小仍可为 0，投影和内阴影也可使用 0 距离。

执行 `node tests/satin.js output/satin`，在 Photoshop 运行 `tests/photoshop-reopen.jsx` 并选中生成的目录，然后执行 `python tests/check-satin.py output/satin`。Photoshop 27.4 回存了 100 份矩形和椭圆稿，独立读回核对了图层、混合模式、颜色、角度、距离、大小、反相、消除锯齿和曲线控制点。60 份 8 位稿的 3,110,400 个 RGB 分量中 420 个相差 1，其余一致。16 位和 32 位各 20 份，换算到满幅 255 后最大差值均小于 0.016。上述实测使用正常混合、白底黑色光泽，未涵盖全部混合模式。

### 内外发光和描边

渐变发光按效果的大小和范围计算色带，颜色和透明度可用不同数量的标记。内发光的末端色可以延伸到图形中央，外发光在模糊范围外停止。选用「精确」时，边缘依据半透明像素和轮廓距离计算。「消除锯齿」会先对等高线分别采样再求平均。效果总不透明度仍保存原始百分数，合成时按 Photoshop 的 255 级步进计算。

使用同色两端和标准渐隐时，Photoshop 可能将效果改写成纯色。需要保留多色渐变时请检查回存文件中的色标。[双向验证步骤和误差范围](verification.md#发光与描边)使用了不同颜色的色标。
