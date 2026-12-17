# 曲线、色阶与直方图

色相范围、主色取样、AHU 和 ASV 操作见[直接在图像上调色](hue.md)。

## 在画布上调色

⌘M 打开曲线，⌘L 打开色阶。新建时在当前图层上方加入可继续编辑的调整图层。有选区时按选区覆盖率创建图层蒙版。双击调整图层可继续编辑。面板内的撤销和重做只影响本次设置，确定后整次调整占一个历史步骤。

- 沿用 [Photoshop 的取样方式](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-corrections/adjust-color-tone-levels-curves-eyedroppers.html)。选中手形后直接在图像上按住上下拖动。曲线添加对应亮度的控制点，色阶改变中间调。三个吸管分别设定黑场、中性灰、白场。按住 Shift 取 5 × 5 范围的均值。RGB 总通道下，吸管分别设置三个分量。取样使用调整层以下的输入像素。
- [曲线图](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-corrections/adjust-color-and-tone-with-curves.html)可单击加点，方向键微调，按 Shift 放大步进。Delete 或双击删除。切换网格密度或叠加其他通道的曲线。输入输出均为 0 到 255，CMYK 使用文件亮度方向，0 表示满墨。Lab 的曲线作用在 L、a 和 b。灰度文件沿用原调整层实际使用的主通道或灰度通道。
- 铅笔模式可手绘，按 Shift 连接上一笔和当前点。支持平滑、精确输入和 256 项表格原生写回。控制点转铅笔按 8 位节点采样，可能损失高位深细节。反向转换拟合 2 到 19 个控制点，面板显示可见通道的最大偏差。模式切换对整条曲线记录生效，包括附加通道。
- 色阶直方图下的三个滑块设置黑场、中间调和白场。输出范围允许反向。拖动时按 Option / Alt 或勾选「显示剪切」检查屏幕预览中有分量达到极限的像素。蓝色表示 0，红色表示 255，紫色表示两者同时出现。预览受当前显示配置限制。
- 曲线和色阶都可从文件夹图标加载预设，用磁盘图标另存。曲线使用 ACV，铅笔使用 AMP，色阶使用 ALV。面板导出当前颜色模式可操作的通道。使用其他通道、未知扩展和保留字段的原始预设应另存原件。

## 色彩平衡

按 Ctrl / ⌘ + B 或在快捷搜索中输入「色彩平衡」。点选阴影、中间调或高光，三个按钮会同时显示各区间的参数。试调时可以对照原色阶和调整后的色阶，点击色阶也能切换区间。色阶使用固定参考值，画布的实时预览还会计入图层、蒙版与混合模式。

- 拖动彩色滑块或输入 −100 到 +100 的整数。双击滑块回到零点。「重置当前」只清空本区间。「全部重置」同时恢复其他区间及保持明度的默认值。
- Lab 文件直接调整绿到红的 a 轴、蓝到黄的 b 轴，L 不变。重置只影响这两条轴，原稿其余字段保留。CMYK 参考色阶使用等量青、洋红和黄，色彩平衡不改变黑版。
- 面板内可以跨区间撤销、重做。按 Esc 放弃更改，确认后只产生一个文档历史步骤。双击调整层可再次打开。实机对照见[合成说明](compositing.md)。

## 照片滤镜与中和偏色

按 Ctrl / ⌘ + K 搜索「照片滤镜」或「中和偏色」。用 19 个冷暖、色彩和特效色块快速试色，也可输入六位十六进制颜色，或从前景色开始。预设只替换颜色，不会重置已调好的浓度与保持明度。色块是 PhotoSuper 提供的起始颜色，文件中存储可编辑的原生颜色和参数。

- 「取色」从下方图层吸取颜色。「中和偏色」需要点选本来应是灰色或白色的区域，例如灰卡。按住 Shift 取 5 × 5 均值，减小噪点影响。透明、过暗、过饱和或已经中性的参考点会提示换位置。
- 中和会计算补偿色和浓度，打开保持明度。可再手调，或在面板中撤销、还原。确定后生成一个历史步骤。双击原调整层可继续编辑，重复取样不会套用上次的滤镜结果。
- 校正依赖参考物和颜色配置。强彩色光源、局部混合光或不可打印的颜色仍可能有偏差。灰度文档不能中和偏色。

实机复测可先运行 `node tests/photo-presets.js output/presets`。如已用 [浏览器脚本](../tests/browser.photo-filter.js) 生成固定色块的两张合成测试稿，可在生成时加 `--browser`。用 Photoshop 运行 [调整层编辑脚本](../tests/photoshop-photo-edit.jsx)，选择刚生成的目录，再运行 `node tests/photo-presets.js output/presets --check` 和 `python tests/check-photo-filter.py output/presets --presets`。

Windows Photoshop 27.4.0 对 19 个预设与两张浏览器测试稿均能直接把浓度改为 64%，切换保持明度，另存再重开。PhotoSuper 能读回并改回初始设置。独立核对原生染色坐标、浓度、开关和底层像素均符合预期。Photoshop 给 21 张原来没有 ICC 和未标记声明的稿件补入工作空间 sRGB，核对了三基色和曲线。5,103,552 个合成分量与 PhotoSuper 同参数保存稿相比，按 255 标度最大差为 5（8 位）和 0.444（16 位）。不同配置测试见[合成说明](compositing.md)。

## 自动校正

菜单「图像」提供以下命令。算法依据 [Adobe 自动校正选项](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-corrections/apply-auto-tone-auto-contrast-and-auto-color.html)实现，采用本地统计和独立计算。每次都生成原生参数。Photoshop 对灰点和极值的判断可能不同。

| 命令 | 快捷键 | 本地方法 |
| --- | --- | --- |
| 自动色调 | ⇧⌘L | 逐个分量拉伸，Lab 仅调整 L |
| 自动对比度 | ⌥⇧⌘L | 所有分量共用黑白场 |
| 自动颜色 | ⇧⌘B | RGB 分量各自校正，优先用接近中性的中间调像素估计灰点 |
| 色调均化 | 图像菜单 | 将累积分布写为可编辑的铅笔曲线 |

「自动」默认调整当前通道。旁边的选项可设定阴影与高光各自的裁切百分比，默认为 0.1%。也可设定输出黑、灰、白目标，或使用中位数增强亮度和对比度。均化直接使用累积分布。没有可用色阶跨度时保持输入端点。

## 直方图

从「窗口 → 直方图」打开可浮动的[直方图面板](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-corrections/use-the-histogram-panel.html)。它会随图像和预览更新。可选整个图像、单层、所选层及以下或仅下方的图层。可在选区内统计、按不透明度加权、统计专色或 Alpha 通道。拖动限定区间，双击复位，下载按钮导出区间内各级的 CSV。

- 直方图使用原分辨率分块统计。主通道为各分量频数的均值，RGB 明度另行加权计算。CMYK 读取原生黑版。Lab 单独显示三条曲线。可选择线性、平方根和对数纵轴。
- 颜色统计跳过完全透明像素。选区羽化和透明度加权可产生小数计数。不透明度图包含完全透明像素。百分位计算到所选上限为止，区间占比仅计算两个端点之间的值，包含端点。中位数取累积达到一半时的第一个值。
- 8、16、32 位均使用 256 个显示区间。32 位按线性值计算，区间图另记低于 0 和高于 1 的数量。统计使用本地合成，剪贴组、混合选项、嵌套调整层和色彩转换可能影响与 Photoshop 的差异。

## AI、CLI 和 MCP

```sh
node cli/index.js new --width 420 --height 270 --background '#426070' --ops - -o base.psd <<'JSON'
[
  {"op":"rect","x":42,"y":36,"width":330,"height":184,"color":"#dd9259"},
  {"op":"adjustment","kind":"curves","curves":{"red":[[0,10],[150,189],[255,255]]}},
  {"op":"adjustment","kind":"levels","auto":{"method":"tone","shadows":0.1,"highlights":0.2}}
]
JSON
node cli/index.js tone base.psd --id 3 -o warm.acv
node cli/index.js tone base.psd --id 4 -o range.alv
node cli/index.js tone --library warm.acv
node cli/index.js tone base.psd --id 3 --source below --low 180 --high 255 --channel green -o highlights.csv
node cli/index.js apply base.psd --ops - -o adjusted.psd <<'JSON'
[
  {"op":"editAdjustment","id":3,"kind":"curves","curveMode":"pencil"},
  {"op":"adjustment","kind":"curves","library":"warm.acv"},
  {"op":"adjustment","kind":"curves","auto":{"method":"equalize"}}
]
JSON
node cli/index.js tone adjusted.psd --id 3 -o hand.amp
node cli/index.js tone adjusted.psd --weighted --bins -o histogram.json
node cli/index.js tone adjusted.psd -o histogram.png
```

- MCP `photosuper_tone` 使用 `input`、`id`、`source`、`low`、`high`、`channel`、`weighted`、`plate`、`bins` 和 `output` 等参数。可加 `ops` 在临时副本执行操作，例如先选区再统计。`source` 可为 `image`、`layer`、`through`、`below`。`plate` 从 0 开始选择专色或 Alpha 通道。`under` 和 `over` 是归一化值超界的计数，`minimum`、`maximum` 使用未裁切的归一化数值。
- 只给调整层 `id` 时读取可编辑预设。给预设 `library` 时返回可用于 `photosuper_apply` 的 `apply` 步骤和按 RGB 解析的参数示例。`adjustment`、`editAdjustment` 可直接带 `library`。单独指定 `channel` 时，把预设主通道施加给目标通道。主通道存在于旧灰度文件时保持原存储位置。
- `auto.method` 支持 `contrast`、`tone`、`color`、`balance`、`equalize`。后者需要曲线层。自动参数与手工值分步骤传入。手绘曲线使用 `maps`，键为通道名，值为 256 个整数。可以单独修改一个通道，切换记录类型则明确给出 `curveMode` 为 `points` 或 `pencil`。
- 预设和调整层记录参见 [Adobe 文件格式规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)。ACV 使用 16 位版本号和 16 位数量或位图，PSD 内部的 `curv` 还有手绘标志和 32 位数量或位图。AMP 每个通道 256 字节，三表按 RGB 解释。ALV 支持老式 29 记录和扩展通道。
