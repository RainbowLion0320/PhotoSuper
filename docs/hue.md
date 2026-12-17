# 直接在图像上调色

按 ⌘U 或 Ctrl+U 创建「色相 / 饱和度」调整图层。已有调整层可以双击重开。打开「图像 → 调整颜色」或移动工具选项栏中的「调整颜色」，会自动采用图中的主色范围。先做选区可以限定主色分析范围，并给新图层建立蒙版。

- 手形工具在图上左右拖动改饱和度，按住 ⌘ 或 Ctrl 拖动改色相。⇧ 取 5 × 5 平均色。透明位置和无彩色会给出提示。取样时忽略正在调整的图层和其上方的图层，避免反复叠加上一次预览。
- 单击一个主色色块采用对应的范围。普通吸管将当前范围移到取样色，加减吸管扩展或收窄。颜色分组旁的小点标记已经改变色相、饱和度或明度的组。着色模式下可直接从图上取目标色相。
- 色环内侧和下方色带的第二行显示调整结果的示意。拖动直条改变全效范围，拖动三角形改变衰减范围。拖动其余色带平移整体。按住 ⇧ 拖动可平移内边界。键盘数字 1 至 4 选择边界，方向键微调，⇧ 加速，⌥ 或 Alt 平移整体。手工输入按圆周顺序排列，红色范围可跨过 0°。实际文档合成以画布预览为准。
- 面板内撤销和重做只影响这次编辑。确定后整次调整占一个历史步骤。可在色相面板载入及保存 AHU，在「可选颜色」中载入及保存 ASV。

## 按主色录制动作

打开 F9 动作面板并开始录制。按 ⌘U，在主色样本中选一个，调节滑块。勾选「录制动作时按主色排名匹配下一张图」并确定。设定保存在动作里，播放时按新图重新计算范围，PSD 内仍为普通调整图层。要复用同一个固定红色范围，可以不勾选。修改全图、着色参数或手工移动边界后只录制固定值。已有图层的再次编辑也只录制固定值。

算法按图像原尺寸分块统计，以透明度、选区、色度和 CMYK 的黑版覆盖率加权。在色相环找最多六个分开的峰值，按附近颜色的分散程度设置边界。这是一种本地估算，主色排序会随图像、配置文件、选择范围改变。主色不是物体识别。与 [Photoshop 的颜色调整界面](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-corrections/apply-a-hue-or-saturation-adjustment.html) 有相同的取色和范围操作，检测结果仍需目视核对。

## CLI 和 MCP

```sh
node cli/index.js new --width 240 --height 144 --background '#d84530' -o card.psd
node cli/index.js tone card.psd --colors --points '[[23,50],[40,20,2]]' -o palette.json
node cli/index.js apply card.psd --ops - -o shifted.psd <<'JSON'
[
 {"op":"adjustment","kind":"hue/saturation","auto":{"method":"dominant","targets":[{"rank":1,"hue":25,"saturation":-12}]}},
 {"op":"adjustment","kind":"selective color","settings":{"mode":"relative","neutrals.k":-17}}
]
JSON
node cli/index.js tone shifted.psd --id 2 -o card.ahu
node cli/index.js tone shifted.psd --id 3 -o card.asv
node cli/index.js tone --library card.asv
node cli/index.js apply card.psd --ops - -o repeated.psd <<'JSON'
[
 {"op":"adjustment","kind":"hue/saturation","library":"card.ahu"},
 {"op":"adjustment","kind":"selective color","library":"card.asv"}
]
JSON
```

- `photosuper_tone` 的 `colors:true` 返回主色、角度、估算面积、各主色的范围和一个可执行示例。`points` 是最多 64 个 `[x,y]` 或 `[x,y,radius]`，半径为 0 到 50 像素。`output` 支持 JSON 或 PNG 色卡。图层与来源选择同[直方图](tone.md)。单独传调整图层 `id` 可导出预设。
- `photosuper_apply`、画布命令和批处理可以用 `auto.method` 为 `dominant` 的步骤匹配每张图，`rank` 从 1 开始，找不到指定主色时会报告。也可用 `"auto":{"method":"sample","x":23,"y":50,"radius":2,"hue":25}` 对准坐标。每个目标至少提供 `hue`、`saturation`、`lightness` 之一。自适应目标和手动 `settings` 请分两步编辑。
- 固定范围的例子为 `"settings":{"reds.a":312,"reds.b":350,"reds.c":17,"reds.d":45,"reds.hue":12}`。完整字段可用 `photosuper_operations` 查询 `op: "adjustment"`、`kind: "hue/saturation"`。六个分组按文件中的记录顺序排列，分组名不会随边界移动而改变。

## 保留与核对

[Adobe 文件格式说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)给出 AHU 第 2 版和 ASV 第 1 版的布局。编辑已有 PSD 时按原字段差异写回，保留旧版键名、填充和未知尾部。直接重存预设时保留未解释字节。通过预设新建图层只应用已识别的参数。旧版 `hue ` 标签仅支持数据体为第 2 版的文件。

`node --test tests/hue.test.js` 验证边界、取样、选区、动作和读回。运行 `node tests/hue-fixture.js` 后可用安装了 psd-tools 的 Python 执行 `tests/check-hue.py`。完成 `tests/browser.hue.js` 后加 `--web`，独立检查导出的 AHU、ASV、分层文件和录制的动作。独立读回能核对记录，Photoshop 中再次编辑和颜色外观还要另行验证。

## 从 PSD 继续调色

色相、饱和度和明度分别保留全图设置、六个颜色范围、每组四个边界点和着色参数。8 位稿按整数色相环计算，窄过渡和跨 0° 的红色范围也在环上插值。16 位稿用内部通道精度确定过渡位置。32 位稿保留浮点计算。着色模式会重新赋色，CMYK 稿会同时生成黑版。

「可选颜色」支持相对与绝对两种模式。相对模式取决于原有油墨量。CMYK 文稿以黑版参与判断颜色范围，四个滑块分别调整原色版。单调青版时，其他色版保留各自的值，不经过显示用 RGB 重新分色。32 位 RGB 的高光会先映射到调整范围，计算后还原到线性亮度。某些滑块组合会限制极亮和负值像素，这也出现在 Photoshop 回存的测试稿中。对印刷稿请同时检查实际色版和目标 ICC 的打样结果。

## 往返验证

1. 执行 `node tests/adjustment-ranges.js output/adjustment-ranges`。生成的 PSD 或 PSB 先保存一次，再打开并修改调整层参数。
2. 在 Photoshop 中运行 `tests/photoshop-reopen.jsx`，选择该输出目录。脚本只处理测试目录中的文件，将打开并重算的结果另存进 `returned`。
3. 执行 `python tests/check-adjustment-ranges.py output/adjustment-ranges`。检查器独立解码原始合成通道和调整层描述，核对每个指定字段，把每份文件的误差写到 `verified.json`。

Windows Photoshop 27.4 实测 154 份、520 个设置项、28,311,552 个通道分量。58 份 8 位稿完全一致。58 份 16 位稿最大分量差折合 0.479 级，38 份 32 位稿折合 0.026 级（以 255 为满值）。这组样本包括 RGB 及 CMYK 的色相范围、着色和可选颜色，不覆盖 Lab 和所有 ICC 工作空间。

另外使用 `node tests/selective-hdr-fixture.js output/selective-hdr` 和 `python tests/check-selective-hdr.py output/selective-hdr`，中间同样在 Photoshop 运行回存脚本。32 份极值测试含负分量与数百倍于普通白点的亮度。以线性白点 1 为单位，4,718,592 个分量的最大绝对差为 0.01465，测试中普通非负渐变部分的最大差为 0.000057。
