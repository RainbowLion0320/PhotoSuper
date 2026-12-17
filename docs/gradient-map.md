# 渐变映射和参考图取色

在「图像 → 调整 → 渐变映射」新建可编辑的调整图层。双击调整图层可以继续。渐变映射按每个像素的输入明度取色，G 工具的[渐变填充](gradients.md)按画面位置取色。

1. 可以先从预设选一个渐变，也可以从「参考图像」选择调整层的输入或另一个打开的文档。指定最多 2 到 64 个色标，点「提取渐变」。计算会考虑选区、透明度和可用的颜色层次。单色来源会生成两个同色端点。
2. 点击画面或明度直方图，在对应亮度插入颜色标记。按住 ⌥ 或 Alt 单击图像，直接用该处原色。按住 ⇧ 取 5 × 5 平均色。已有同位置的色标会被选中。
3. 上方的梯度条始终按色标顺序编辑，下方直方图的色带显示最终方向。点渐变条上缘新增透明度标，点下缘加色标。可拖动标记或输入位置、透明度及中点。菱形控制两标之间的中点。支持局部撤销、重做、复位及关闭实时预览。
4. 「反向」交换亮暗取色方向。「仿色」在整数文档上降低色带感，保护渐变端点及全透明部分。颜色计算和仿色方式可能与 [Photoshop 的渐变映射](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-effects-techniques/apply-special-color-effects-to-images.html)不同。特别是杂色、HDR、专用配置文件和多色标插值，请核对预览。

提取算法先按输入明度分组，再合并相邻、合并后加权颜色误差增加最少的组。色标位置反映原图中对应颜色的平均明度。它能提取从暗到亮的配色，同一明度的互补色可能合成中性灰。需要按色相分组时，使用[调整颜色](hue.md)。生成的普通色标无需链接参考文件。录制界面操作将记住这些固定颜色。

## 在印刷稿上编辑分色

在 CMYK 或 Lab 文档中选中下排色标，直接输入墨量或明度和色轴。可以只改 K 而保留 C、M、Y 三个原始分量。移动、调中点或反向时，已有色标保留原分色。两个色标预览一样也能分别编辑。按 Alt 或 ⌥ 点击画布会取当前调整层下方的颜色，包括原始分量。

准备把印刷稿交给 Photoshop 时，请查看[渐变墨量校正](#为-photoshop-准备-cmyk-副本)。RGB 32 位和灰度 32 位的渐变映射在 Photoshop 27.4 回存时会丢失调整记录。请保留分层源稿，交付时可选[分层兼容副本](migration.md)，使用 PhotoSuper 打开其中的智能对象继续编辑。

## CLI 和 MCP

```sh
node cli/index.js new --width 400 --height 260 --background '#182c44' -o scene.psd --ops '[
 {"op":"ellipse","x":35,"y":36,"width":145,"height":145,"color":"#e37c53"},
 {"op":"rect","x":205,"y":104,"width":143,"height":60,"color":"#f0dfbe"}
]'
node cli/index.js gradients --document scene.psd --sample 8 -o reference.grd
node cli/index.js apply scene.psd -o mapped.psd --ops '[
 {"op":"adjustment","kind":"gradient map","gradientLibrary":"reference.grd","gradientPreset":0,"settings":{"dither":true,"method":"perceptual"}},
 {"op":"adjustment","kind":"gradient map","gradient":{
   "name":"月色","method":"linear","smoothness":0.3,
   "stops":[{"color":"#132338"},{"color":"#5f7795","offset":0.44,"midpoint":0.65},{"color":"#fff6ca"}],
   "opacityStops":[{"offset":0,"opacity":1},{"offset":0.6,"opacity":0.5},{"offset":1,"opacity":1}]
 }}
]'
node cli/index.js gradients --document mapped.psd
node cli/index.js gradients --document mapped.psd --index 1 -o moon.png
node cli/index.js apply mapped.psd --ops '[{"op":"editAdjustment","id":5,"kind":"gradient map","settings":{"reverse":true}}]' --dry-run
```

- `photosuper_gradients` 可用 `document` 列出渐变映射、填充、描边和样式中的渐变。传 `index` 从 0 开始选一项，返回预览、源图层信息以及可直接执行的 `mapExample`。指定 `sample` 时从图像提取一条渐变。可以保存为 GRD、GGR、JSON 或 PNG。
- `photosuper_apply`、`photosuper_new`、动作和画布控制台都可用 `gradientPreset` 选择内置渐变，或以 `gradient` 指定完整设置。指定 `auto: {"method":"gradient","count":8}` 可对每份输入重新取样。编辑已有图层，单独传 `settings.reverse` 或 `settings.dither` 不会替换色标。
- 在对应模式下，`gradient.stops[].color` 可使用 `{"c":5.13,"m":7.59,"y":40.87,"k":0.45}` 或 `{"l":33.52,"a":72.84,"b":-26.49}`。从检查结果修改时可直接改 `nativeColor` 的一个分量，保留其他字段。要换成新的十六进制颜色，可删除 `nativeColor` 再改 `color`。
- PSD 杂色参数写在 `gradient.noise`，支持 `rgb`、`hsb`、`lab`。种子按有符号 32 位整数输入，在 PSD 内按相同的 32 位模式保存。颜色上下限各四个 0 至 1 的数。当前随机算法和限制颜色的效果与 Photoshop 存在差异。

## 为 Photoshop 准备 CMYK 副本

Photoshop 27.4 读取渐变映射时会把正向墨量向上取到百分数的第二位小数。比如 K 为 1.24% 的色标经 Photoshop 回存后，再直接交给 Photoshop 可能变为 1.25%。普通保存保留未改色标的文件原值。要保持当前显示的两位小数，打开「文件 → 存储 PSD 或 PSB 副本」或按 Ctrl+Shift+S，在有偏差的稿件上勾选「对齐 Photoshop 渐变墨量」。这里会列出受影响的层、色标和分量数。

该选项只调整交付副本中需要校正的 CMYK 渐变映射分量，包含组内和隐藏的调整层。它会按当前显示的百分数重算合成图。不会修改嵌入文件、其他色彩空间、杂色渐变、原稿的保存路径或未保存状态。对同一份已校正的文件重复执行不会进一步调整。外部软件重存过的文件可再次预检。

```sh
node cli/index.js apply press.psd --ops '[]' --photoshop-inks --dry-run
node cli/index.js apply press.psd --ops '[]' --photoshop-inks -o delivery.psb
```

MCP 的 `photosuper_apply` 和 `photosuper_new` 使用 `photoshopInks: true`。检查结果的 `compatibility.photoshopInks` 提示当前可能偏移的图层。校正副本报告的 `photoshopInks` 列出已处理的分量数量。16 位文档可另选 `--photoshop-16` 对齐通道。墨量校正只适用于分层 CMYK PSD 或 PSB。

## 读写与验证

[PSD 原始记录](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)使用 `grdm`。保留未变色标的原始坐标、非 RGB 色值和保留字段，按需更新颜色表、透明度表、插值和杂色参数。位置及平滑度精度为 1/4096，中点为百分之一，透明度为 1/255。只改旧版经典渐变的色标不强制升级版本。GRD 和 JSON 预设可保留 CMYK 和 Lab 分量。GGR 导出固定 RGB 渐变。对于专用分色和高精度原始记录，仍应保留分层文档。

在 8 / 16 位 RGB、灰度、Lab 和 CMYK 文档中，实色渐变映射按完整色标映射颜色，透明度标保留在调整记录和预设内。需要调整整体强度时可改变调整层的不透明度或蒙版。此处理依据 Photoshop 27.4.0 的合成对照稿，仅适用于实色渐变映射。杂色渐变和溶解仍有明显的像素分布差异。

`node --test tests/map.test.js` 检查原始保留字、来回增删标记、通道、背景保存和取样。执行 `node tests/map-fixture.js` 后，装有 psd-tools 的 Python 可运行 `tests/check-map.py`。传入输出目录和公开 PSD 样本目录可生成对照文件并用 `--corpus` 验证原标记。运行 `tests/browser.map.js` 后可加 `--web` 核对界面导出。新建色标按文档模式保存。对于已有文件，移动色标、修改中点或切换方向会保留原有分色和未改色标的高精度数值。

## 印刷稿与实机复测

CMYK 的「经典」模式直接在四个油墨通道间过渡。「线性」「感知」和「平滑」受工作空间影响。已嵌入 ICC 的文档使用文档配置。没有嵌入配置的稿件无法从色标判断原作者使用的印刷条件，通用分色可能造成显著偏色。已知原配置时，在「编辑 → [CMYK 工作空间](color.md)」中临时选用对应配置，或在「编辑 → 指定配置文件」确认后另存一份。指定配置会写入 ICC，原稿请留作对照。

1. 用 `node tests/gradient-process.js output/gradient-process` 生成合成色阶图。命令末尾可以依次传本机的 CMYK ICC 文件。每个配置增加 18 份测试稿，含 65 色标的高墨量色带。
2. 在没有其他文档的 Photoshop 中执行 `tests/photoshop-reopen.jsx`，选择该目录。用 `python tests/check-gradient-process.py output/gradient-process` 核对底层通道、配置文件、色标和合成数据。
3. 用 `node tests/gradient-process.js output/gradient-process --edit` 重新打开回存稿，修改反向和中点。对 `output/gradient-process/edited` 重复第 2 步，同时验证 PhotoSuper 没有改写其他色标。

Windows Photoshop 27.4.0 的合成测试覆盖 Japan Color 2001 Coated、US Web Coated (SWOP) v2 和 Coated FOGRA39。两轮各 72 份 PSD、20 份 PSB，逐轮检查 1,922 个色标及 20,709,376 个合成通道样本。按 0 至 255 计，两轮 8 位最大差 1，16 位最大差约 0.51，各组平均绝对差低于 0.01。Photoshop 会在读入时把 CMYK 色标的正向墨量向上取至 0.01%，回存可能再量化。PhotoSuper 的预览模拟了这一过程，编辑中点不会改变原始分色字。此对照不涵盖杂色、HDR 或其他印刷配置。

### 墨量和色标的双向检查

1. 执行 `node tests/map-inks.js output/map-inks` 生成七份稿件，并用 [Photoshop 回存脚本](../tests/photoshop-reopen.jsx) 选取该目录。32 位稿用智能对象保护，另留一份原始分层稿供界面验证。
2. 对生成命令分别追加 `--edit` 和 `--align`。在 Photoshop 中依次对 `edited` 和 `aligned` 子目录执行回存。
3. 用 `python tests/check-map-inks.py output/map-inks` 独立核对。运行 [色标测试](../tests/browser.map-inks.js) 和 [副本测试](../tests/browser.map-handoff.js) 后可追加 `--browser`。

Windows Photoshop 27.4 在上述测试中回存 16 次。逐个核对色标、原始分色字、位置、中点和保护稿的嵌入字节。合成图共比较 10,692,000 个分量，按 255 级计，8 位值相同，16 位最大差小于 0.016，32 位保护稿最大差小于 0.00001。另用独立解析器读回 11 份浏览器下载的文件。
