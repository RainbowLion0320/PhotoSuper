# PhotoSuper

**复制下面这句话给能操作本地文件的 AI，再告诉它你想做什么。** 改图时附上原稿就行。

```text
请用 https://github.com/RainbowLion0320/PhotoSuper 帮我做图或改图，按 AI.md 自行配置，优先在本地完成，保留原稿，交付重开检查过的分层文件和预览图，未经我同意不要外发图片或付费。
```

例如，附上海报后说「把标题改成春日市集，保留字体和排版，再给我一张适合发朋友圈的图」。[给 AI 的操作指南](AI.md)

一款离线运行的分层图像编辑器，提供 Windows x64 和 macOS 桌面应用、单文件网页版、命令行和 MCP 服务。重点验证 PSD 往返、可继续编辑的图层和批量操作。**请保留原稿。不同渲染器仍有差异，生产文件需在目标版本的 Photoshop 中复核。**

A local layered image editor for Windows, macOS and the browser. The editor, CLI and stdio MCP server use one PSD engine. PhotoSuper is open source under the [MIT license](LICENSE). This is an early public release. Keep originals and verify edited copies in Photoshop before production use.

## 下载试用

[Windows x64 安装版](https://github.com/RainbowLion0320/PhotoSuper/releases/latest/download/PhotoSuper-Windows-x64.exe) · [免安装 ZIP](https://github.com/RainbowLion0320/PhotoSuper/releases/latest/download/PhotoSuper-Windows-x64.zip) · [离线网页版](https://github.com/RainbowLion0320/PhotoSuper/releases/latest/download/PhotoSuper.html) · [版本说明与校验值](https://github.com/RainbowLion0320/PhotoSuper/releases/latest)

Windows 10 / 11 双击安装包，点「立即安装」。旧版用户直接点「立即更新」。[安装、修复和卸载图解](windows/README.md) · 免安装版请完整解压 ZIP，再打开 `PhotoSuper.exe`。macOS 和其他系统可用现代浏览器直接打开下载的 `PhotoSuper.html`。首次试用可以先改示例海报的标题，存成 PSD 再重开。处理旧稿请先做副本。

**检查更新**　从 0.1.3 起，启动时会在后台检查 GitHub 正式版。有新版时，Windows 安装版和免安装版都可以点「立即更新」。有未保存的作品会先提示保存。也可以在「帮助 → 检查更新」查看版本说明、手动检查或关闭自动检查。0.1.2 及更早版本请先手动升级一次。

网页版会另行下载新的 HTML，macOS 桌面版可查看新版并从源码构建。版本检查需要联网，只获取公开发布信息。编辑、保存、导出和智能消除可以离线使用。

## 0.1.5 局部重绘

从 **编辑 → 局部重绘与智能消除** 进入。已有选区可以直接用，也可以点一下目标，或拖框让轮廓贴合物体。绿色是修改范围，用加选、减选修边。

- **去掉物体**　点「预览消除效果」，用周围纹理在本机补上，无需密钥。
- **替换物体**　切换到「AI 重绘」，写下想要的效果。点「查看发送图片」检查背景，再决定是否生成。外部服务会收到裁切图、蒙版和描述，可能收费。也能手动导出素材，导回结果。
- **交付分层稿**　拖动分界线对比前后，满意后点「应用为新图层」。不满意的部分可以再调蒙版，无需再次生成。

![在 PhotoSuper 中拖动分界线，对比红宝石和蓝色月光石](docs/inpaint-compare.png)

[美术操作与 AI 调用指南](docs/inpaint.md) · [Windows 性能实测](docs/performance.md) · [本版变化](docs/releases/0.1.5.md)

智能框选和本地消除复用了 [PhotoCraft 的算法](scripts/photocraft/README.md)，已经内置。PSD 读写、图层历史与保存校验沿用 PhotoSuper。桌面版还优化了拖动图层、画笔和橡皮擦的响应。

![PhotoSuper 中的示例海报和图层面板](docs/editor.png)

**0.1.4 的 PSD 变化**　打开旧稿后，可以在「文件 → 像素与结构对照」查看形状重绘的差异。批量迁移时可以只修复异常预览。738 份可比较的测试稿中，705 份从图层重绘后与原预览逐像素一致。[查看原来 47 份明显差异的逐项记录和限制](docs/psd-compatibility.md)

## 迁移旧稿

打开旧 PSD 后，如果图层还在但画面一片空白，先[对比原预览与图层画面](docs/migration.md#打开后只看到一块纯色)，确认效果后再另存副本。

交付前查看「文件 → PSD 迁移检查」。有调整层可能丢失时，选[另存分层兼容副本](docs/migration.md#分层兼容副本)，可保留上方图层供 Photoshop 编辑，回到 PhotoSuper 双击智能对象继续改内部参数。只需交付合成结果时可选[另存外观副本](docs/migration.md#调整图层与外观副本)。请单独保存分层源稿。

[印刷 JPEG 与剪贴路径](docs/jpeg.md)支持原生灰度、RGB、CMYK 编辑，以及 EPS、分层 PDF 和 Photoshop 实机回存核对。

在文稿浏览器按目录筛选，点[批量迁移](docs/migration.md#批量迁移)，可预检、按页转存、保护易丢失的调整层、嵌入外链、替换字体并生成带校验清单的 ZIP。未标记的 CMYK 旧稿可临时使用原工作室的印刷配置。命令行可用 `photosuper migrate`，MCP 对应 `photosuper_migrate`。

[迁移指南](docs/migration.md)介绍文稿浏览器、字体与外链检查、素材打包、试保存并重开、16 位交接和 Photoshop 原生对照。大文件可[连续选取区域](docs/large.md)，在同一副本里更新图层、色版、蒙版或增加嵌入对象。

## Photoshop 实机验收

[实测记录和复核清单](docs/windows-photoshop.md)按测试日期列出 Photoshop 27.4.0 的编辑、另存、关闭、重开和再次修改结果。复杂文字、智能对象、颜色配置和特殊混合效果仍需逐稿检查。合成稿的结果无法保证所有用户文件都能无损往返。

[下载 Photoshop 测试包](https://github.com/RainbowLion0320/PhotoSuper/releases/latest/download/PhotoSuper-Photoshop-Test.zip)并阅读[操作说明](validation/photoshop/README.md)。包中包含合成 PSD、PSB、分层 TIFF 和 Photoshop PDF、两轮测试脚本、本地报告页和手动复核用的编辑器快照。完整解压后先用 Photoshop 运行 `Run.jsx`，再用浏览器打开 `Review.html`。自己的稿件可用[只读对照工具](docs/photoshop.md)。

## 运行与构建

从源码构建后，Windows 可以运行 `build/PhotoSuper-Windows-x64.exe` 为当前用户安装，或完整解压 `build/PhotoSuper-Windows-x64.zip`，双击其中的 `PhotoSuper.exe`。安装版在开始菜单和「打开方式」增加 PhotoSuper，保留现有默认程序。需要 .NET Framework 4.8 和 Microsoft Edge WebView2 运行时。包未签名。按 Ctrl+O 打开文档，Ctrl+Alt+O 浏览旧稿。首次按 Ctrl+S 选择工作副本，后续保存到同一文件。构建和测试见 [Windows 说明](windows/README.md)。

Mac 双击 `build/PhotoSuper.app`，网页用现代浏览器打开 `build/index.html`。各版本均包含示例稿，不需要后台服务器或在线账号。从源码构建需要 Node.js 22 或更高版本。

```sh
npm ci
npm run build
npm start
```

启动本机预览后访问 [本机编辑器](http://127.0.0.1:4317/)。在安装 Xcode 命令行工具的 Mac 上运行 `npm run mac` 可生成本架构的 [桌面应用](mac/README.md)。桌面版使用本地临时签名，未做公开发行公证。

### 三分钟体验

1. 打开示例，双击画布上的 Dolomiti，输入新标题。按 ⌘↵ 或点勾确认，Esc 放弃。
2. 按 Ctrl+K（Mac 用 ⌘K），输入图层名、`#4` 或 `curves`。可以跳进折叠的图层组，也可以直接调用菜单和工具。
3. 点击图层面板底部的半圆，建立曲线调整图层。拖动曲线，看画布实时变化。确定后双击该层再次编辑。关掉小眼睛比较前后效果。
4. 用 M 框选，选一个像素图层，点击「从选区建立蒙版」。点蒙版缩略图，白色画笔显示、E 橡皮擦隐藏。点「返回图层」结束蒙版绘制。
5. 在「AI 控制台 → 操作查询」用中文或英文搜索操作，试跑、追加示例，或粘贴 JSON 指令。预览后再应用，整批只占一个撤销步骤。也可用 [CLI 和 MCP](docs/automation.md) 从磁盘读写副本。控制台本身不联网，不自带自然语言模型。
6. 用 ⌘S 保存当前格式副本，⇧⌘S 选 [PSD 或 PSB](docs/version.md)、[TIFF](docs/tiff.md)、[EPS / DCS](docs/eps.md) 或 [Photoshop PDF](docs/pdf.md)，⇧⌥⌘W 导出 PNG 或 JPEG。支持 WebP 的运行环境还可导出 WebP。请保留原文件，交付前执行 [Photoshop 检查](docs/photoshop.md)。

### 常用操作

| 目标 | 操作 |
| --- | --- |
| 打开与置入 | ⌘O、拖入文件、按住 Option 拖入普通图片作为图层 |
| [快捷键和菜单](docs/shortcuts.md) | 编辑 → 键盘快捷键，录入按键、检查冲突、切换同组工具、隐藏与标记菜单项，支持 KYS、JSON 和 HTML 速查表 |
| [工作区与工具栏](docs/workspace.md) | 窗口 → 工作区，拖动面板组停靠或浮动、自定工具栏、导入导出布局，Tab 和 Shift Tab 切换界面 |
| [多视图与对照](docs/views.md) | 窗口 → 排列，同时编辑细节和查看全图、多图联动缩放、与保存版本滑动对照或比较差值 |
| [变量和数据组](docs/variables.md) | 图像 → 变量，用 CSV 批量替换文字、图片和可见性，预览时标出缺图和长文字，可自动适配并导出分层文件 |
| [动作和批处理](docs/actions.md) | F9 录制，导入和导出 ATN，跨文档播放，替换参数，用表格生成多个分层版本。AI 可先试跑再执行 |
| [剪贴板](docs/clipboard.md) | ⌘C 拷贝图层或选区、⇧⌘C 合并拷贝、⇧⌘V 原位粘贴、⇧⌥⌘V 贴入、⌥⌘V 拷贝历史 |
| 移动与查看 | V、方向键微移、空格拖动画布、滚轮缩放、⌘0 适合窗口、⌘1 实际大小 |
| [OpenEXR、HDR 和 PFM](docs/light.md) | 32 位场景光照、分视图与辅助通道、曝光预览、原件提取和 EXR 局部回写 |
| [多文件合成](docs/combine.md) | 从文件或打开的文档建立 Photomerge 全景图、HDR、景深、曝光融合或统计堆栈。可保留原片和 32 位光照数据 |
| [照片对齐与混合](docs/align.md) | 编辑菜单中拼接全景、堆叠焦点或融合曝光。也可手动校对对应点，在原生蒙版上修正接缝 |
| [尺寸与变换](docs/geometry.md) | C 裁剪和拉直、⌥⌘I 图像大小、⌥⌘C 画布大小、⌘T 自由变换。从标尺拖出参考线 |
| [液化与置换](docs/liquify.md) | ⇧⌘X 变形、冻结、重建。A 检测五官并单独调整多张脸。可复用网格、重新链接置换图 |
| [内容识别缩放](docs/content-scale.md) | ⇧⌥⌘C 拖动边框改画幅，涂抹保护主体、优先移除区域，联动对比普通缩放 |
| [内容识别填充与移动](docs/repair.md) | 对照预览、涂抹取样范围，跨图取样。移动时填补原位置 |
| [修图工具](docs/retouch.md) | J 修复与移除、S 仿制与图案、Y 历史画笔、O 减淡与加深。点「修图层」单独绘制 |
| [画笔和预设](docs/brushes.md) | B 画笔、⇧B 铅笔、E 橡皮擦、F5 画笔设置、[ 和 ] 改大小、数字键不透明度、压感与对称、ABR |
| [注释、计数与测量](docs/analysis.md) | ⇧I 切换取样器、标尺、注释和计数。F8 看双重颜色读数，选区自动计数，导出测量日志 |
| [文件简介](docs/metadata.md) | ⇧⌥⌘I 编辑多语言标题、作者、版权、评级与拍摄位置。检查来源差异、导出模板和清理隐私 |
| [相机 RAW](docs/raw.md) | 文件 → 打开相机 RAW。批量同步调色，局部画笔、线性与径向渐变，导出 XMP，嵌入原稿后可再显影 |
| [EPS 和 DCS 分色](docs/eps.md) | 文件 → 更多存储格式 → 存储 EPS / DCS 副本。逐张查看印版、检查 CMYK 总墨量和超限区域 |
| [PDF 和兼容的 AI](docs/pdf.md) | 选页、图像、智能对象重选页、分层源稿和多页印刷输出 |
| [分层与多页 TIFF](docs/tiff.md) | 文件 → 更多存储格式 → 存储 TIFF 副本、导出多页 TIFF。选择页面、调整顺序、编辑内嵌智能对象和印版。可另存 RGB、灰度和 CMYK 的 JPEG 压缩 TIFF |
| [双色调与印版](docs/duotone.md) | 一到四色油墨、曲线、叠印、ADO 预设、保留专色编号与灰度原值 |
| [位图、颜色表和多通道](docs/indexed.md) | 1 位网屏、色表量化、ACT、逐色号使用量与多通道分色副本 |
| [颜色模式与位深](docs/modes.md) | 图像 → 模式。分层转换 RGB、灰度、Lab、CMYK，HDR 色调映射、转换前后对照与重算预览 |
| [色彩管理](docs/color.md) | 编辑 → 指定或转换配置文件，视图 → 校样设置。⌘Y 软校样，⇧⌘Y 色域警告 |
| [版本与恢复](docs/recovery.md) | 文件 → 版本与副本 → 版本与恢复。命名版本、自动备份、滑动对照、恢复为新文档 |
| [图案](docs/patterns.md) | 编辑 → 定义图案，窗口 → 图案。PAT 交换，双击重编填充层，拖动定位和链接 |
| [颜色和渐变](docs/gradients.md) | I 吸管、D 黑白、X 交换、G 渐变、⇧G 油漆桶、⇧F5 填充、GRD 和 GGR 预设 |
| 矢量 | P 钢笔、A 直接选择、U 形状、⇧U 椭圆。双击形状改填充和描边，在路径面板存储或转换 |
| [切片和网页](docs/slices.md) | Shift+C 按画面、参考线、网格或图层切图，可导出静态网页、单张图像或一组分层稿 |
| [画板和多尺寸适配](docs/artboards.md) | Shift+V，独立参考线、对齐、取景焦点、派生多个尺寸，批量导出图像或分层稿 |
| [视频时间轴](docs/timeline.md) | 位置、变换、样式、不透明度和全局光关键帧，裁剪片段、音轨、洋葱皮，输出 MP4、WebM 和图像序列 |
| [帧动画](docs/frames.md) | 窗口 → 时间轴，播放、过渡、排序、统一图层、导入和导出 GIF 与动画 PNG |
| [图层复合](docs/comps.md) | 窗口 → 图层复合，选择性更新图层、智能对象独立方案、生成联系表或批量另存为分层文件 |
| [图层](docs/layers.md) | ⇧⌘N 新建、⌘J 复制、⌘ 多选、Shift 连选、⌘G 编组、⇧⌘G 解组、拖入或移出文件夹、⌘E 合并、⇧⌥⌘E 盖印 |
| [智能对象](docs/smart.md) | 「文件」置入，双击缩略图编辑，Ctrl/⌘S 更新父文档，Ctrl/⌘T 变换。属性面板可预览并转换为可编辑图层 |
| 智能滤镜 | 滤镜面板预览，在图层下拖动调整顺序，点击滤镜名改参数、点击蒙版局部涂抹 |
| [选择和蒙版](docs/selection.md) | M 选框、L 套索、W 魔棒、Q 快速蒙版、⌥⌘R 选择并遮住，同组工具右键或 ⇧ 循环切换 |
| 选区与历史 | ⌘A 全选、⌘D 取消、⌘Z 撤销、⇧⌘Z 重做。历史最多 35 个状态，大图会更早回收 |
| 调整图层 | ⌘L 色阶、⌘M 曲线、⌘U 色相与饱和度、⌘B 色彩平衡。双击图层再次编辑 |
| 样式与剪贴 | 图层面板点 fx、⌥⌘G 创建或释放剪贴蒙版。锁定栏可设置链接、颜色标记、混合颜色带和挖空 |
| 对照 | 「文件 → 像素与结构对照」可比较原稿重绘、保存读回或同尺寸文档 |
| 工作区 | Tab 隐藏侧栏、⌘R 标尺、点击右下角查看本稿兼容性 |

## 当前兼容范围

| 内容 | 可以做什么 | 需要复核 |
| --- | --- | --- |
| 已成功打开且未编辑的 PSD | 原字节另存 | 文件格式正确性仍取决于原稿 |
| [大文档分区](docs/large.md) | 局部编辑，另存为原尺寸副本，可保留区域内的可编辑图层。也能改名、整稿换版和读取单层或蒙版 | 写回以原稿合成图为基础。单层区域独立保存。重建 ZIP 合成区有内存限制 |
| 分层 PSD 和 PSB | 像素、分组、名称、显隐、顺序、不透明度、27 种图层混合模式、剪贴、独立填充、蒙版 | 旧缩略图和部分关联元数据可能未更新 |
| [文字与排版](docs/type.md) | 画布改字、拖动绘制段落框、自动框高与缩小字号、路径、直排、混合字符样式、段落对齐、变形、查找和字体批量替换 | 部分旧版及无法校验的全局排版记录受保护。字体、换行、路径和变形预览会有差异 |
| [渐变映射](docs/gradient-map.md) | 多段颜色与透明度、参考图提取、明度图和画面插标、预设与调整层导出 | 杂色、仿色和插值仍有差异 |
| [色相与主色](docs/hue.md) | 在图上拖动调色、色环和色带、AHU、ASV、在下一张照片上重新匹配主色的动作 | 主色排序和衰减计算需按图核对 |
| [颜色查找与导出](docs/lut.md) | 颜色查找调整图层、当前图像风格预览、ICC 设备链接与抽象配置文件、多格式导出和误差检查 | 局部蒙版不能转换为全局 LUT。插值、限幅和仿色需复查 |
| [直方图、曲线和色阶](docs/tone.md) | 局部统计、手绘曲线、直接在画布取样调节、自动校正、ACV / AMP / ALV 读写 | 铅笔转控制点为拟合。自动校正和显示剪切需要对照原稿 |
| 调整与滤镜 | 16 类原生调整图层，包括本机 CUBE。像素滤镜支持预览 | 多项色彩变换为近似计算。非原生表格式会转换为 CUBE |
| [图层样式](docs/styles.md) | 叠加、发光、双等高线、纹理、渐变描边、批量缩放和全局光，ASL 样式库读写、跨文档复制与实时预览 | 按字段回写已改参数。高级轮廓、光照及第三方扩展仍需实机验证 |
| [矢量与路径](docs/vector.md) | 形状与填充图层、贝塞尔曲线、描边、布尔运算、独立矢量蒙版、命名路径和剪贴路径 | 特殊描边、复杂交叠、抗锯齿与实时形状控制须复核 |
| [图像堆栈](docs/stack.md) | 11 种 Photoshop 原生统计、5 种扩展模式、共享源照片独立显示，双击改图后联动重算 | Photoshop 27.4 已核验 121 份稿。扩展模式用分层结果和配方。无印刷 ICC 时分色为近似值 |
| [智能对象](docs/smart.md) | 嵌入与链接、编辑内部文档、同步和独立实例、替换、导出原文件、透视和网格变形、按图层范围转换、拆回可编辑图层 | 变形、缓存和插值需复核。链接素材须另带。部分第三方格式只可提取 |
| [分析工具](docs/analysis.md) | 原生注释、计数组和取样点。可见比例标记可分别编辑形状与文字 | 测量日志和比例使用 PhotoSuper 独立记录，原稿的 Adobe 测量比例按原字节保留 |
| [文件信息](docs/metadata.md) | XMP、IPTC、EXIF、GPS 与模板。单改简介时保留 PSD 的图层和像素字节 | Photoshop 27.4 两轮实测保留多人署名与译文。原始记录、第三方私有字段和嵌入原稿需分别核查 |
| [EPS / DCS](docs/eps.md) | 直接读写 Photoshop 像素、剪贴路径、ICC，按单文件或分文件印版交接 | 合并副本。通用 PostScript、矢量绘制与印厂网屏需要另外处理 |
| [Photoshop PDF](docs/pdf.md) | 保留 8/16 位 RGB、灰度、CMYK、Lab 图层或附加 PSD / PSB。可选搜索和复制可见文字 | 附件需要先提取。已实测双向改字和专色通道。印刷输出、第三方页面与 PDF 置入边界仍需核查 |
| [RAW 交接](docs/raw.md) | 8、16、32 位 RGB 像素层，或带原始字节的 PSB 智能对象。可提取原稿 | 独立显影引擎。Adobe 原生 Camera Raw 接管、外部软件对插件记录的保留和视觉一致性尚未验证 |
| [智能滤镜](docs/filters.md) | 63 类滤镜、图层下的滤镜列表、混合模式、蒙版和排序 | 部分效果近似，外部插件、相机处理、随机纹理与 Adobe 的外观有差异 |
| [选区](docs/selection.md) | 离线主体、框选单人、天空、对象、快速选择、色彩范围、局部修边、快速蒙版、通道和路径互转 | Windows、Mac、浏览器和命令行可离线运行。8 位覆盖率，复杂边缘需修整 |
| 位深、颜色与分辨率 | 新建和编辑 RGB、灰度 8/16/32 位及 CMYK、Lab 8/16 位。支持 PSD、PSB、PPI | 高位深保留原样本，部分工具经 8 位屏幕色彩转换。CMYK、Lab、HDR 预览和转换仍需打样 |
| [通道和分色](docs/components.md) | 单独编辑分量，复制、生成蒙版、绘制、读写 Alpha 和专色。CMYK 四色混合器，Lab 和 CMYK 独立曲线与色阶 | 叠加色是预览。总墨量、专色和超出屏幕色域的颜色需打样复查 |
| 其他原稿 | 位图、索引色和多通道保留平面结构。双色调保留网调曲线与原墨版 | 位图使用阈值，索引色量化到原调色板。双色调优先显示嵌入的 Lab 色表，新增或修改叠印为近似预览 |
| [尺寸与变换](docs/geometry.md) | 分层裁剪、修边、画布扩展、拉直、旋转、参考线、多层与局部自由变换 | 透视变换文字需要先转智能对象。平面格式裁剪会丢弃画布外像素。视觉与联动元数据需复核 |

超过 512 MiB 的 PSD / PSB 可[分区打开](docs/large.md)。常规整图编辑单文件上限 512 MiB，单画布每边上限 16384 px、总计 4000 万像素，实际可打开的大小还取决于图层数量和内存。只处理可信来源的文件。[本机版本与自动恢复](docs/recovery.md)保留近期副本，请另存重要版本。

## 开发与核验

- Windows 本地构建请参阅[安装与测试](windows/README.md)。在发布机器上按[更新发布说明](docs/updates.md)完成签名、核验并发布。源码由 Git 标签提供。
- `npm test` 运行离线测试。[保存机制和外部样本](docs/preservation.md) 描述原始记录、通道、未知附加块的保留策略。
- [本阶段验收记录](docs/verification.md) 包含浏览器回归、独立解析器、原生桥接及真实 Drive 同步的测试范围。
- [换机与同步](docs/drive.md) 说明阶段结束时的双向同步、冲突停止和本地恢复。程序本身不会把用户打开的图稿发往 Drive。
- 贡献兼容性修复时，请提供最小可公开的复现文件或合成测试、应用版本、预期行为和实际结果。不要上传客户稿件或第三方字体。

界面和编辑逻辑为独立实现，文件读写参考 [Adobe 格式规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) 并使用 [ag-psd](https://github.com/Agamnentzar/ag-psd)。独立验证使用 [psd-tools](https://github.com/psd-tools/psd-tools)。项目代码采用 [MIT](LICENSE)，打包组件详见 [第三方许可](THIRD_PARTY_NOTICES.txt)。[示例底图与生成说明](assets/README.md) 单独列出。
