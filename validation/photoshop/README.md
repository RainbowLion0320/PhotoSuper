# PhotoSuper / Photoshop 桌面往返验收

测试只针对这里的合成稿。关闭不相关文件，完整解压到本机可写目录。保留 `cases`、`suite.tsv` 和 `Run.jsx` 的相对位置。请先检查脚本来源。不要将未审核的脚本或私人稿件放进测试包。

从 [GitHub Releases](https://github.com/RainbowLion0320/PhotoSuper/releases) 下载同一版本的 `PhotoSuper-Photoshop-Test.zip` 并完整解压。源码树只放测试脚本、清单和样稿。开发者也可以在项目根目录运行 `npm ci` 和 `npm run photoshop-kit`，使用 `build` 下的测试压缩包。

## 第一轮

1. 在桌面 Photoshop 打开「文件 → 脚本 → 浏览」，选择 `Run.jsx`。Adobe 的[脚本说明](https://helpx.adobe.com/photoshop/desktop/automate-tasks/automation-settings-and-presets/automate-photoshop-with-scripts.html)介绍了此入口。脚本逐个打开本地副本。若遇到警告，记录稿件名、版本和警告原文。不要把修复后才打开的文件记成完整通过。
2. 完成后从提示框记下本次 `output/run-…` 目录。在新版 Chrome、Edge 或 Safari 双击打开测试包中的 `Review.html`，选择这一个 `run-…` 文件夹。即使浏览器提示上传，验收页只做本地读取，不请求远程服务。点击任意行查看文字、图层或像素的差异，输入需要记录的提示原文和手动检查结果。在切换目录或关闭页面前保存检查结果。
3. 点击「下载返回包」。解压到另一个空目录。如果运行中断，保留整个结果目录。仍可用 `Review.html` 选择该目录，从 `checks` 里读取完整的逐份记录，漏测项会标为未完成。下次运行会另建结果目录。

第一轮还会让 Photoshop 用 7 个纯色图层生成堆栈对照稿。`stack-controls` 内是源图、转换后的普通智能对象、当前版本支持的堆栈模式及切换回「无」的文件。`checks/native-stacks.json` 记录写出情况和失败的模式。这些文件用于核对 Adobe 原生文件结构，独立于下方往返测试的通过数。若当前版本没有相应插件，其他项目仍可继续测试。

## 第二轮

1. 在 Photoshop 选「文件 → 脚本 → 浏览」，运行**返回包中**的 `Run.jsx`，让 Photoshop 重新打开经 PhotoSuper 修改过的文件。它们包括 Photoshop 自己生成的原生对照稿和第一轮中成功另存并验证修改的稿件。
2. 在同一验收页点「换个文件夹」，选择第二轮的 `output/run-…` 文件夹，再点「保存 JSON」。当返回稿与刚生成的返回包匹配时，点「导出双向图文报告」可将两轮结果、预览、差异图和手动备注合并为一个离线 HTML。关闭页面后单独读一轮，也可以导出该轮报告。可按「超出 2 色阶」筛选像素差异较大的文件。
3. 建议保留两份检查结果 JSON、两轮的 `run-…` 文件夹以及警告原文。它们能帮助排查不同版本的失败步骤。结果含 Photoshop 版本、操作系统类型、测试记录和图稿。先检查内容，再决定是否分享。

## 手动验证

在 Photoshop 的「编辑 → 键盘快捷键」另存一份 KYS。用同目录下的 `PhotoSuper.html` 打开「编辑 → 键盘快捷键」，导入后检查未映射项。先不改动导出一份，再只更改一个常用命令并另存第二份。回到 Photoshop 用测试方案检查第二份的目标按键、其他命令和原来的工具组。保留原始设置，记下系统、输入法和 Photoshop 版本。此项独立于 PSD 自动验收。

可双击同目录的 `PhotoSuper.html`，打开 `cases` 中的稿件或 Photoshop 另存的副本。尝试编辑文字、样式、智能滤镜、蒙版和画板。按 ⌘S 或 Ctrl+S 下载成新文件，再交给 Photoshop 继续编辑。这份离线快照供同一轮测试使用。保留原件，避免覆盖已有稿件。

## 单独核对动作

可选测试使用本目录的 `PhotoSuper.atn`，不影响前两轮报告。在 Photoshop 的「窗口 → 动作」面板菜单载入它。每个动作都从 `cases/layers.psd` 的独立副本开始，不要覆盖原文件。三项测试都没有脚本、保存或关闭步骤。

| 动作 | 开始时选择 | 要核对的结果 |
| --- | --- | --- |
| Offset copy | Probe 图层 | 新副本名为 Offset，不透明度 60%，比原层右移 10 像素、下移 5 像素 |
| Ellipse mask | 无蒙版且未锁定的像素层 | 椭圆蒙版位于画布中间，宽高各占 50% |
| Half size | 任意图层 | 图像从 312 × 192 变为 156 × 96，保持图层 |

在 Photoshop 给动作添加一步，另存动作组。进入 `PhotoSuper.html` 的「窗口 → 动作」，从面板菜单载入这份 ATN 并预览。请记录 Photoshop 版本、出现提示的步骤和实际结果。自动报告不计入此项。

## 如何解释结果

- 53 份测试稿里有 40 份分层 PSD / PSB、5 份分层 TIFF、4 份 Photoshop PDF、4 份特殊颜色模式 PSD。覆盖 1、8、16、32 位。脚本在分层副本中修改图层名和不透明度，在指定样本中修改文字或移动智能对象。另存后关闭并重开，核对改动，再次修改。第二次修改不会保存。
- `pencil.psb` 是从 PSD 换版的铅笔曲线。返回稿保留红蓝通道，增加绿色手绘曲线。`multi-style.psd` 由 PSB 转回，返回稿交换两项投影顺序、修改第二项描边。请双击相应图层，用 Photoshop 面板确认三条曲线和四项效果能单独编辑。
- `region-16.psb` 和 `region-alpha.psd` 使用小画布复现分区存回的文件结构，便于在普通电脑上检查。前者移动嵌入对象及其蒙版。后者包含半透明补丁，返回稿还会在嵌入对象内部增加 `PatchReturn` 层。请双击对象检查内部图层和位深，观察交接处是否出现接缝。
- `panorama.psd` 和 `focus-stack.psd` 的返回稿分别把 Center、Front 图层的蒙版浓度设为 80%。双击各个对象应能独立打开原片。`stack-stats.psd` 从中间值变为最大值，嵌入对象内保留 7 层输入和 1 层结果。统计配方供 PhotoSuper 重新计算。Photoshop 的原生堆栈由第一轮另外生成。
- 两份 32 位稿 `hdr-merge.psd` 和 `exr-parts.psd` 的返回稿增加了 −1.25 EV 的曝光度调整层。前者保留五张曝光原片和去重影通道。后者含反射、深度与 ID 分层，另有 PhotoSuper 保存的原始 EXR 数据，回到 PhotoSuper 后应仍可提取。
- `lookup-grid.psd` 的返回稿把表顺序从 BGR 切到 RGB。`lookup-link.psd` 对设备链接 ICC 启用仿色。`hue-ranges.psd` 修改红色色相、右侧过渡区和中性色黑版。`map-stops.psd` 增加一个青色标记并把中间的透明度标记改到 80%。逐项确认数值能在 Photoshop 属性中继续调整。
- `dissolve-field.psd` 在黑底上排列 12 种白色溶解色带。`noise-gradient.psd` 和 `noise-gradient-16.psd` 各含 15 个杂色渐变，按行改变种子、粗糙度、颜色范围、模型、透明度或仿色。与 Photoshop 的随机像素分布存在已知差异。请保留两轮 `png` 预览和 Photoshop 另存的文件，供逐行核对。返回稿只改变首行的溶解不透明度或渐变种子，另有通用测试标记。
- 文件名以 `print-` 开头的四份稿件分别是位图、索引色、双色调和多通道。脚本顺时针旋转 90° 后保存，重开后验证尺寸与模式，再反向旋转测试可否继续编辑。验收页另按坐标逐个比对原始通道，核对索引色表、油墨或色版属性。返回稿应恢复最初的横向画布。
- 分层 TIFF 涵盖文字、智能对象、CMYK 印版、16 位灰度和 32 位 HDR。请另外确认 Photoshop 没有把图层合并或将色彩模式更改。脚本调用 Adobe [JavaScript 对象参考](https://community.adobe.com/havfw69955/attachments/havfw69955/photoshop/676381/3/photoshop-javascript-ref-2020-unlocked.pdf#page=188) 中的 `TiffSaveOptions`。
- Photoshop PDF 稿件包含文字、CMYK 专色、16 位灰度与智能对象。脚本使用 Adobe 的 [PDFSaveOptions](https://community.adobe.com/havfw69955/attachments/havfw69955/photoshop/676381/3/photoshop-javascript-ref-2020-unlocked.pdf#page=150) 保留编辑数据。如果弹出栅格化导入或缺少图层，请在报告里记下文件名与提示。
- `placed-pdf.psd` 的智能对象应保留第 2 页和成品框，`camera-original.psd` 保留显影配方与 DNG。后者是嵌入原稿的 PSB。请在 PhotoSuper 里双击返回的对象确认能否再次显影。`metadata.psd` 核对标题、作者、关键词及多语言 XMP，`analysis.psd` 核对注释、取样点、计数组与测量数据。
- Adobe 原生对照稿在 Photoshop 中新建。尝试在对照稿中使用 [MeasurementScale](https://community.adobe.com/havfw69955/attachments/havfw69955/photoshop/676381/3/photoshop-javascript-ref-2020-unlocked.pdf#page=136) 设置 25 像素对应 10 mm。若主机支持，将对照稿的比例记录附在本机报告中，供核对资源 1074。返回包使用同一套 PhotoSuper 编辑内核来改名、增加像素层、修改指定文字，并执行保存前回读。返回稿不会覆盖前一轮文件。返回包内的脚本来自验收页自身，验收页不执行结果目录里的脚本。
- 对图层稿按样本比对未绘制的像素图层、用户蒙版和附加通道。重新栅格化的文字或智能对象缓存不参与该项。报告区分范围变更、跳过和样本值变化。
- RGB 和灰度 8、16 位稿件比较修改前 Photoshop 导出的 PNG 和原文件内嵌合成图。显示的差异图放大四倍，透明像素按黑白两种底色检查。其他模式请在校色环境中检查。主机无法读出的描述符、动画帧、切片等会标为需复核，请打开相应面板确认。

“16 位取整”单独列出整条通道与 Photoshop 工作色阶转换逐样本一致的差异。展开对应稿件可查看通道名称、改变的样本数和最大差值。它仍然属于人工复核项，原稿保留完整精度。需要反复往返时可另存兼容副本。任何与该转换不符的改动，即使只相差 1，仍按普通差异列出。
- 结构数量一致不能证明全部细节相同。请另外检查字形、混排、文字路径、智能对象内部和智能滤镜参数、蒙版边缘、图案原点、图层样式、画板位置、印刷分色、专色、时间轴与颜色配置。不要将自动检查等同于 Photoshop 全部功能通过。
- 直接从项目源码构建测试包可在项目根目录运行 `npm ci` 和 `npm run photoshop-kit`。`build/PhotoSuper-Photoshop-Test.zip` 包含离线编辑器 `PhotoSuper.html`。在桌面 Photoshop 运行测试本身不需要 Node.js。
- 在 Windows 的 Photoshop 27.4.0 上，53 份首轮稿和 54 份返回稿都通过脚本的开稿、修改、另存、重开和再编辑步骤。自动测试关闭了弹窗。原始通道、ICC、双色调预览和渲染仍有差异，尤其要复核杂色渐变和溶解。请以自己版本的实测报告为准。
