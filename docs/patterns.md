# 图案、填充图层和 PAT

在「编辑 → 定义图案」中用选区取样。可以选「当前层」或「合并取样」，未框选时使用整个画面。半透明边缘会带入图案。在「窗口 → 图案」中可搜索、导入多份 PAT、从画面继续取样或导出所选内容。

- 在「图层 → 填充与形状 → 新建图案填充」中创建可编辑的图案图层。有选区时会附带图层蒙版。双击图层可继续修改。拖动平铺预览移动图案原点，双击预览重置偏移。
- 保持链接时，图案会跟随图层移动。取消链接可把纹理固定在文档位置。也可选择用作当前图层的图案叠加样式。
- 选「只收藏到文档」保存图案，稍后在填充、图案图章或图层样式中调用。确认面板后写入历史，取消会放弃面板内尚未应用的变化。
- 新定义的 RGB 图案沿用文档的 8、16 或 32 位精度。16 位色版使用 Photoshop 图案的 0 至 32768 取值，32 位保留线性浮点色值，包括负值和超白高光。图案列表上方可查看所选图案的尺寸和位深。
- 从旧稿打开或跨文档复制的图案可以与目标文档位深不同。第一次调整该图层的缩放、角度、偏移或链接时，PhotoSuper 使用目标位深的副本，并保留原图案和其他图层的引用。重复调整会复用副本。只改图层名、显隐或不透明度不会转换图案。用「所选 PAT」单独导出仍在列表里的原件。
- 导入时遇到相同 ID 且内容相同的记录会复用，内容不同时停止，原件不变。跨稿件可用分层剪贴板连同图案一起复制。

## 旧版图案缩放

有些旧稿在缩小图案时先将相邻像素取平均，打开后可能比原来锐利，布纹和细小网点尤其明显。选择有关图层后，从「图层 → 填充与形状 → 旧版图案缩放」或快捷搜索打开。迁移检查会标出可能需要对照的图案。打开时会尝试把内嵌合成图与两种取样结果对照。若显示「已按旧版取样预览」，在纹理上叠字、重绘或导出时会沿用旧版效果。原始图案、图层引用和缩放参数保持不变。新版 Photoshop 仍可能使用不同取样，交付副本前可按下方步骤显式转换。

1. 选择图案填充、图案叠加或某一道图案描边。支持未旋转、缩放为 1% 至 99% 的图案。
2. 刚打开带合成图的原稿时，点「与原稿合成图对照」，查看两种重绘与原稿的全图差异。比较使用 8 位显示值，超差像素指至少一个分量的差值大于 2。合成图可能过时，其他图层也会影响统计。放大查看接缝和细纹，若现有效果更接近，直接取消。
3. 需要交给 Photoshop 继续编辑时，建议先「导出原图案」。PhotoSuper 会把原图案和新图案一并存入文件，Photoshop 再存时可能清除已无图层引用的资源。
4. 确认后只改所选位置。比如 81% 的纹理会先按长宽各一半重新取样，再以 162% 平铺。奇数边长会跨越相邻重复单元取样。其他图层的引用、图案偏移和当前选区保持不变，可撤销。

自动判断仅限带有可用合成图的 8 位 RGB 文档，针对靠前的未旋转图案填充或图案叠加。检查至多 9 个分散区域，避开透明像素和上方普通图层遮挡。仅比较两种取样相差至少 4 级的位置。至少 64 个位置的 RGB 各分量与旧版算法相差不超过 1 级，且占有效样本的 98% 以上，才启用旧版预览。取样点只用于判断取样方式。预览使用图案本身重新生成，内嵌合成图可能过时，复杂遮挡、描边和大型图案请手动对照。

`inspect` 的图层字段 `patternSampling` 给出旧版取样的目标、图案 ID、百分比、吻合点数和有效采样总数。变更缩放、角度或图案后，常规重绘生效。转换后旧版预览提示也会消失。撤销可以还原原始图案和取样方式。

在 CLI 的 `--ops` 或 MCP 的 `ops` 中传入 `[{"op":"pattern","action":"smooth","id":2,"target":"overlay"}]`。图案填充用 `fill`，图案描边用 `stroke` 并可指定从零开始的 `index`。自动化操作直接执行转换，建议先用预览核对。

用 `node tests/pattern-preview.js output/pattern-preview` 生成填充和叠加两组 PSD。先用 `python tests/check-pattern-preview.py output/pattern-preview` 检查原图案、额外色块、缩放、偏移和转换后的副本。在 Photoshop 中运行 `tests/photoshop-reopen.jsx`，选择生成目录，随后给 Python 命令加 `--host` 核对回存图。Windows Photoshop 27.4 实测 12 份合成稿，包括奇数周期和 1% 至 81% 的 6 档缩放。转换副本回存后的 457,452 个 RGB 分量均与转换前的合成图相同。

## CLI 和 MCP

```sh
node cli/index.js new --width 256 --height 192 --background '#165448' -o fabric.psd --ops '[
  {"op":"rect","x":3,"y":3,"width":6,"height":6,"color":"#dbad6f"},
  {"op":"pattern","action":"define","name":"方格","selection":{"x":0,"y":0,"width":12,"height":12}},
  {"op":"patternLayer","patternId":"@last","angle":30,"scale":1.25,"x":-2,"y":4}
]'
node cli/index.js patterns --document fabric.psd -o fabric.pat
node cli/index.js patterns --library fabric.pat --index 0 -o tile.png
node cli/index.js patterns --library fabric.pat --index 0 --gimp -o gimp.pat
node cli/index.js new --width 192 --height 192 -o print.psb --format PSB --depth 16 --ops '[
  {"op":"pattern","action":"import","library":"fabric.pat","index":0},
  {"op":"patternLayer","patternId":"@last","linked":false,"angle":-45},
  {"op":"patternLayer","id":"$2","scale":2}
]'
```

MCP 用 `photosuper_patterns` 查询 `document` 或 `library`。`index` 从 0 起，带索引时可获得预览和对应的操作示例。`photosuper_new` 和 `photosuper_apply` 共用上面的操作。`pattern` 的 `define` 默认合并取样，指定 `id` 可单层取样。`patternLayer` 省略 `id` 新建，传入 `id` 更新。`scale` 的 1 表示 100%，`angle` 以度计，`x` 和 `y` 是像素偏移。`patternId` 和 `strokePatternId` 可用文档内图案 ID 或 `@last`。

## 交换和保真

- 采用 [PSD 原生图案](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)和 `PtFl` 填充记录。图案库支持 `8BPT` v1，可从 PSD 或 PSB 导出。存入文档时保留支持的图案原始色版，按文档位深分别使用 `Patt`、`Pat2`、`Pat3`。重新从文档导出的 PAT 不保留外部库的分组。需要保留原库分组时请保留源文件。
- [GIMP PAT](https://developer.gimp.org/core/standards/pat/) v1 可读灰度、灰度加透明、RGB 和 RGBA，导出为单张 8 位 RGBA 图像。浮点图案导出到 GIMP PAT 时转换为屏幕颜色，超出显示范围的高光会限幅。保留高位深色版请使用 Photoshop PAT。Lab、多通道和印刷图案的预览仍需校样。
- 每份输入 PAT 最大 64 MiB、4096 个图案、总计 25,165,824 像素。单边最大 16,384 像素。文档内图案总预算 33,554,432 像素，高精度预览色版合计 192 MiB。损坏或无法解码的图案不能用于重新填充，保留原稿可避免丢失。
- 回归使用 [pat-parser 的 PAT 样本](https://github.com/jardicc/pat-parser/tree/974383ff0fdcd2871cffe68258dfb6076e6cb878/test/patterns)、合成图案、`tests/check-patterns.py` 和 `scripts/verify-patterns.py`。独立读取检查记录与像素，[实机检查](photoshop.md)另行验证可编辑性。

### 跨位深复验

1. 用 `node tests/pattern-depth.js output/pattern-check` 在新的测试目录生成 76 份合成 PSD 和 PSB，以及源图案和调整后的预期文件。测试包括透明纹理、浮点高光、旋转、缩放、偏移和重复图块边界。
2. 在 Photoshop 没有打开文档时，运行 `tests/photoshop-pattern.jsx` 并选择该目录。脚本先对输入稿做原样回存，再改填充参数、重开并读取实际图层。随后打开 PhotoSuper 的编辑结果并回存。
3. 用 `python tests/check-pattern-depth.py output/pattern-check` 独立核对预设 ID、原始图案记录、图层设置、可见色版、全部覆盖率和合成通道。透明度为零的 RGB 在 Photoshop 重编图案时可被相邻颜色填充，原件仍按全部色版检查。
4. 界面用 `node tests/pattern-depth.js --browser` 生成样稿，运行 `tests/browser.pattern-depth.js` 后比较 `output/playwright` 里的 `pattern-depth-original.pat` 和 `pattern-depth-returned.pat`。

对任意角度、直角边界和小图案另运行 `node tests/pattern-turns.js output/pattern-turns`，在空闲的 Photoshop 中运行 `tests/photoshop-reopen.jsx` 选择该目录，再用 `python tests/check-pattern-turns.py output/pattern-turns`。Windows Photoshop 27.4 的 42 份合成样稿共 2190 个分区，比较 51,862,410 个 RGB 通道值，按 0 至 255 计的 8、16、32 位最大差依次为 2、0.055、0.000061。跨位深的 76 份样稿共做 228 次读回，合成最大差约 1.004。这些误差只代表对应测试稿。

### 缩放与共享资源复验

运行 `node tests/pattern-resample.js output/pattern-trial`，将生成的 `input` 交给 `tests/photoshop-reopen.jsx`，再执行 `node tests/pattern-resample.js output/pattern-trial --edit`，同样处理 `edited/input`。对 `output/pattern-trial` 和其 `edited` 目录分别运行 `python tests/check-pattern-resample.py`。

Windows Photoshop 27.4 上每轮 36 份 PSD、18 份 PSB，覆盖填充、叠加、描边各 6 组尺寸与比例及 8、16、32 位。第一轮转换后，45 份共享原图案的稿件仍能读取两个引用，另 9 份未引用的原图案在 Photoshop 重存时被清除。第二轮用 PhotoSuper 重新调整至 175%，再次交给 Photoshop 后 54 份都保留新引用与参数。每轮按 RGB 原始色版比较 3,197,394 个样本，两轮最大绝对差折算到 255 刻度分别为 2.163 和 2.450，出现在 32 位。

## 形状填充和描边的位置

双击带路径的形状分别修改「填充」和「描边」。选择图案后可设置角度、缩放、水平和垂直偏移。两者可以单独勾选「与图层链接」。例如把填充固定在画布、只让描边随形状移动。双击独立的图案填充层仍可直接打开图案面板。

`shape` 和 `editShape` 的图案填充使用 `patternId`、`patternScale`、`patternAngle`、`patternX`、`patternY` 和 `patternLinked`。对应的描边字段为 `strokePatternId`、`strokePatternScale`、`strokePatternAngle`、`strokePatternX`、`strokePatternY` 和 `strokePatternLinked`。比例 1 表示 100%。位置以像素为单位，保留小数。链接时图案起点为图层参考点加偏移，未链接时为相对画布的偏移。直接平铺和旋转绘制时对最终位置取整，不改文件中的偏移值。给原来没有参考点的图案层添加图案叠加会保留原位置。

用 `node tests/pattern-origins.js output/pattern-origins` 生成输入。用 [回存脚本](../tests/photoshop-reopen.jsx) 在 Photoshop 中打开并保存。对生成命令分别加 `--edit`、`--scale`，把 `edited` 和 `scaled` 两个子目录也分别交给同一脚本，再运行 `python tests/check-pattern-origins.py output/pattern-origins --host --edit --scale`。另有 [浏览器操作](../tests/browser.pattern-origins.js) 验证填充和描边分别链接、独立偏移和保存重开。

Windows Photoshop 27.4 实测 RGB 8、16、32 位共 24 份 PSD，首轮和移动各 216 个图层，缩放另测 144 个形状填充和描边。独立核对图案标识、链接、参考点、缩放、角度、偏移和整幅合成图。按满幅 255 级计，三种位深的通道最大差分别为 2、0.04670 以下和 0.00006 以下。本组使用不透明的 16 × 13 图案，未覆盖所有图案尺寸和变换。
