# 分层合成与对照检查

「形状与填充重绘检查」在同一文稿上生成两幅分层画面，一幅使用已有的形状图像，另一幅从路径和填充参数重新绘制。操作不改原稿。两幅画面一致也可能与原文件内嵌的预览不同，原预览需单独核对。[查看重绘实测和限制](psd-compatibility.md)

命令行运行 `node cli/index.js compare source.psd --redraw-shapes -o shapes.png`，自动化接口使用 `redrawShapes: true`。此检查与指定其他文档的 `--against` 互斥。

「文件 → 像素与结构对照」可以分别选择原稿重绘、修改前后、保存后立即读回、同尺寸的其他文档。用中线拖动比较两边，点「差异 ×4」放大细小偏差。可以切换原大显示，导出完整分辨率的差异图。图像和报告都在本机处理。

- **原稿重绘**保留输入的内嵌预览作为参照，强制用各个图层、蒙版、样式与调整参数重新计算。使用原始文字和智能对象的逐层缓存。结果能发现合成缺陷，不能判定 Adobe 是否能重新排版或继续编辑。
- **保存读回**在内存生成文件，再读出合成图，核对图层树、名称、显隐、透明度、填充、混合、剪贴、蒙版存在性、样式存在性、调整类型、文字内容和智能对象标识。原样另存走原字节，重开使用同一解析器。两个预览相等也可能存在两端都不认识的内容。
- **对照另一份文档**用于比较导出的像素。可事先从 Photoshop 输出无缩放 PNG，再将它拖入编辑器，在原稿的对照检查中选择该标签。不同软件的颜色配置可能影响对比。

## 复现合成测试

取 [psd-tools 样本](https://github.com/psd-tools/psd-tools/tree/62d8a13ead3b50e20656be9770438fdbe0763ba1/tests/psd_files) 和 [ag-psd 样本](https://github.com/Agamnentzar/ag-psd/tree/78f9bf6379f85463d0ff0ef8533ae86ba077b205/test) 的 PSD 和 PSB，放在仓库外。测试只读取文件。结果包含相对路径，公开前请检查隐私。

```sh
mkdir -p output
node scripts/recompose.js ../psd-tools/tests/psd_files ../ag-psd/test > output/composite.jsonl
node scripts/summary.js output/composite.jsonl
```

在黑底和白底上分别将 RGBA 合成到 8 位整数，逐通道取两者绝对差的最大值。像素误差取该像素三个通道和透明度误差的最大值。平均颜色误差先在每幅图片的 RGB 三通道求均值，再按文件等权汇总。`bounds` 是误差大于阈值的最小外接框，右、下边界不含。差异 PNG 放大 RGB 的误差，不缩放原始像素。

首次固定对照组共 824 份文件。61 份没有可用内嵌合成图，24 份没有图层，9 份当时无法解码。730 份可比较，在其中选择 `writerName` 为 `Adobe Photoshop` 且文件名不为 `expected.psd` 的 654 份作为回归对照组。写入标记可能被其他软件保留，不能当作来源认证。多个小文件是同一效果的参数变体，这个分布不能代表用户工程的成功率。

| 同一批 654 个样本 | 完全一致 | 全图最大误差 ≤ 2 | 平均颜色误差 ≤ 1 | 平均颜色误差 ≥ 10 | 文件平均颜色误差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0.1.0 基线 | 142 | 189 | 216 | 349 | 25.070 |
| 增加分块合成与剪贴 | 175 | 370 | 405 | 172 | 10.124 |
| 增加样式和填充 | 205 | 471 | 522 | 68 | 4.634 |
| 加入 16 类调整、分通道曲线 | 210 | 486 | 554 | 41 | 2.629 |

### 增加高位深和印刷色样本后的同组对照

现在可解码全部 824 份，61 份缺少可用合成图，25 份为单幅合并图像，738 份可对照。沿用上述文件名和写入器筛选，扩展组有 661 份。下表在扩展组内部比较，不能与上表直接相减。

| 同一批 661 个样本 | 完全一致 | 全图最大误差 ≤ 2 | 平均颜色误差 ≤ 1 | 平均颜色误差 ≥ 10 | 文件平均颜色误差 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 接入 ICC 后 | 225 | 515 | 558 | 42 | 2.630 |
| 修正剪贴与挖空、HDR、羽化、渐变和样式 | 240 | 547 | 608 | 11 | 0.756 |
| 加入原始分色、分量调整和图案参考点 | 242 | 582 | 640 | 2 | 0.302 |
| 校准溶解、图案、图层样式、穿透组填充和 8 位亮度比较 | 254 | 600 | 659 | 0 | 0.065 |
| 分开处理形状填充、矢量描边和剪贴层 | 254 | 601 | 660 | 0 | 0.062 |
| 修正半透明合成、分量混合、照片滤镜和 16 位预览 | 303 | 602 | 661 | 0 | 0.043 |

高一致样本的数量不能代表功能覆盖率，尤其不能据此推断文字重排、复杂样式或智能滤镜在 Photoshop 中的表现。溶解按文稿坐标取样。形状在采样后应用路径覆盖率，像素层则在采样时计入像素自身的透明度。

[高级混合选项](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/apply-layer-effects/use-advanced-blending-options.html)包含独立剪贴、成组混合内部效果和挖空。穿透组按自身覆盖率限制剪贴，隔离组单独计算底色。重叠的半透明边缘不应因为剪贴而变厚。投影和发光按目标区域向外取样，跨过分块边界仍能利用邻块的覆盖率。

## 混合模式跨应用回归

降低穿透组的填充或在组上方建立剪贴层时，组内图层除了看到下方组内像素，还会看到父级底图露出的部分。剪贴层即使隐藏或不透明度为零也会影响组内混合。仅增加蒙版或降低组不透明度时仍按穿透合成。8 位深色和浅色模式使用取整后的亮度，同亮度保留下层。当新建或改动颜色加深、颜色减淡和差值图层的混合参数时，若没有明确的透明形状选项，补写 `tsly`，避免 Photoshop 首次读取时把不透明度移到填充。不改写旧稿中明确关闭的选项。

1. 在空目录的上一级运行 `node tests/blend-migration.js output/blends`，目标目录须尚未创建。
2. 在 Photoshop 内执行 [photoshop-reopen.jsx](../tests/photoshop-reopen.jsx)，选择生成的 `output/blends`。脚本切换最上层显隐以触发重绘，并另存到 `returned`。
3. 运行 `python tests/check-blend-migration.py output/blends --report output/blends/report.json`。脚本使用 psd-tools 和 NumPy 直接读合成通道和混合记录。

Windows Photoshop 27.4.0 实测 43 对文件，8,454,144 个 RGB 分量。平均绝对差 0.169，最大差 2，深色和浅色阈值色板全部相符。新建及从已有记录改成的三类特殊模式均保留不透明度 88 和填充 255。该结果只覆盖合成的 8 位 RGB 样本。

## 剪贴蒙版、内部效果和阴影

- 开启「将剪贴图层混合成组」时，上层剪贴内容先改变底层的颜色，再应用底层的混合模式。关闭后，剪贴层在底层混合之后参与合成。半透明底图保留真实透明度。
- 开启内部效果成组时，颜色、渐变和图案叠加、光泽和内发光随底层混合。内阴影、斜面光照和内描边仍可覆盖独立剪贴内容。关闭透明形状限制时，独立剪贴和未成组的内部效果可以延伸到底层像素范围以外，用户蒙版和矢量蒙版继续生效。
- 投影、内阴影和柔和发光按整数像素区分扩展量和模糊宽度。模糊宽度为 1 或 2 时，直边外第一列覆盖率均为 25%。偶数宽度采用居中对称的三角核。扩展保留边缘像素的初始透明度，距离计算和发光范围仍存在取整差别。

### 在 Windows Photoshop 27.4 复测

1. 在空输出位置运行 `node tests/clipping-style.js output/layer-styles`，再在 Photoshop 中执行 [photoshop-reopen.jsx](../tests/photoshop-reopen.jsx)，选择 `output/layer-styles`。
2. 再运行同一条 Node 命令，读取 Photoshop 的输出，切换剪贴与内部混合设置、改动剪贴层不透明度或将发光和阴影不透明度改为 70%。再次执行 Photoshop 脚本，这次选择 `output/layer-styles/edited`。
3. 运行 `python tests/check-clipping-style.py output/layer-styles`。用 psd-tools 读取 Photoshop 保存前后的合成通道、蒙版浓度、混合标记和图层效果。另核对 PhotoSuper 再次编辑前后的原始图层通道字节。

每轮 109 份 PSD，包括 576 组剪贴底层设置、20 档阴影和发光大小及 10 档半透明像素。每轮核对 1,830 个图层及 31,209,216 个颜色和透明度样本。首轮按 255 标度平均绝对差 0.00619，修改再保存后为 0.15748，两轮最大差均为 2。这里比较 PSD 存储的白底合成通道和独立透明度。低透明度区域解除白底后，直通颜色误差可能更高。覆盖 8 位与 16 位 RGB 合成稿，不能外推至所有位深、混合范围、噪声和颜色配置。

## 颜色分量与高位深

8 位合成在完整图层边界取整。先混合底图还是先计算源色会影响半透明重叠区域。正常模式在两层间也保留这些取整步骤，存在半透明像素时，画布和区域预览使用同一引擎。16 位颜色预览按整个文件码值范围转换，原始数据不降为 8 位。色相、饱和度、颜色、明度的 32 位运算允许负值与超过白点的值。照片滤镜在文档颜色空间计算，支持保留明度。

运行 `node tests/color-migration.js output/components`，在 Photoshop 执行 [photoshop-reopen.jsx](../tests/photoshop-reopen.jsx) 并选择输出目录。运行 `python tests/check-color-migration.py output/components --report output/components/report.json`。独立读取各通道，不截断浮点负值和超白高光。误差按 0 至 255 范围折算。

| Windows Photoshop 27.4.0 | 文件数 | 最大差 |
| --- | ---: | ---: |
| 8 位六种分量与亮度混合、三层半透明叠放 | 14 | 0 |
| 16 位六种分量与亮度混合 | 6 | 一个 16 位文件码值 |
| 32 位六种分量与亮度混合 | 6 | 小于 0.00015 |
| 8、16、32 位照片滤镜，分别开关保留明度 | 18 | 5 |

合计 44 对文件，检查 9,175,040 个分量。原始值有 7,274,910 个相同，全部样本平均绝对差为 0.00103。与嵌入合成图的比较不能覆盖用户重排文字或更换外链后的画面。

### 色彩平衡

RGB 和 CMYK 先把阴影、高光端点放到工作表，再按中间调的百分位伽马曲线计算。四色稿直接处理三个反相色版，保留 K。16 位图分 4096 段做整数插值。32 位 HDR 在表外按首末段斜率延伸，负值和超白高光不会被无条件截掉。Lab 文件保持 L，阴影、中间调和高光按照三个重叠的亮度范围，依次混合由原始 a、b 算出的结果。`blnc` 的九个有符号整数和保持明度开关保留在记录中。

运行 `node tests/color-balance.js output/balance`，用 Photoshop 运行 [重开脚本](../tests/photoshop-reopen.jsx) 并选择生成的目录。运行 `python tests/check-color-balance.py output/balance`。再运行 `node tests/color-balance.js output/balance --edit`，在 `output/balance/edited` 重复重开和独立读回。第二轮每份稿件改动三个色调区间各一项并切换保持明度。

Windows Photoshop 27.4.0 每轮实测 84 份 PSD 和 28 份 PSB，包括端点相交、斜率过渡、极值、混色和负光。两轮的原生参数、底层像素、Lab 亮度和 CMYK 黑版均逐项一致。每轮 8 位和 16 位各 10,485,760 个合成分量全部一致。32 位每轮 394,752 个合成分量，按 255 标度折算最大差分别为 0.000061 和 0.000016。这里测试单独调整层，未覆盖所有蒙版和叠加顺序。

### 照片滤镜

新颜色以原生 Lab 数值写入 `phfl`。打开旧版 RGB 染色记录时按文档基色与色调曲线解读，只改浓度、保留明度或重复提交显示的色块均保留原始颜色。RGB 支持矩阵和曲线型 ICC，高动态范围按线性光处理，保留负值与超白高光。Lab 直接计算原始分量。CMYK 使用配置文件中的相对比色表，在保留明度时保持黑版不动。未知配置与专色仍需单独确认。

运行 `node tests/photo-filter.js output/filters japan.icc swop.icc fogra.icc`，按顺序提供本机 Japan Color 2001 Coated、U.S. Web Coated (SWOP) v2 和 Coated FOGRA39 配置。也可追加其他本机 CMYK 配置，或省略全部路径以跳过印刷测试。用 Photoshop 运行 [重开脚本](../tests/photoshop-reopen.jsx)，选择生成的目录。运行 `python tests/check-photo-filter.py output/filters`。再运行 `node tests/photo-filter.js output/filters --edit`，对 `output/filters/edited` 重复重开及独立核对。

Windows Photoshop 27.4.0 每轮重开 228 份 PSD 和 114 份 PSB，比较 73,387,968 个分量。包含六组染色和浓度、七种 RGB 配置（含未标记）、Lab 和 17 种 CMYK 印刷配置，覆盖 Japan Color、FOGRA、GRACoL、SWOP 和新闻纸等。第二轮在回存稿上改变浓度与保留明度，其中一组更换颜色。两轮均逐项核实底层像素、原生 Lab 染色值、浓度和保留明度。首轮 Photoshop 为 6 份未标记 HDR 图补入线性 sRGB 并线性化 30 份已标记 HDR 配置，第二轮配置均未再改变。

| 位深 | 首轮平均绝对差 | 首轮最大差 | 再编辑平均绝对差 | 再编辑最大差 |
| --- | ---: | ---: | ---: | ---: |
| 8 | 0.001081 | 6 | 0.001175 | 7 |
| 16 | 0.000855 | 2.849 | 0.000945 | 1.028 |
| 32 | 0.0000144 | 0.000487 | 0.00000649 | 0.000122 |

误差按 0 至 255 折算。暗部的伽马转换和印刷表插值可能放大个别色阶的偏差。CMYK 在原印刷配置下用 D50 XYZ 计算染色，8 位和 16 位文稿先使用相同的工作精度分色，再按各自位深恢复明度。8 位黑版与底图相同只适用于开启保持明度时。每个配置都保留自身的介质黑点和色调曲线。

## 实现与局限

[独立分量和色版](components.md)使用原始 CMYK 或 Lab 合成，最终显示才转换为 RGB。颜色曲线和色彩平衡、照片滤镜、自然饱和度及 Lab 色相计算参考并改编自 [PhotoCraft 公开实现](https://github.com/storytold/photocraft/tree/f58d30c04719237d61e2cfd0c93938de957e1221/crates/compose/src/adjust)，MIT 许可见[第三方说明](../THIRD_PARTY_NOTICES.txt)。[Adobe PSD 文件格式说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)给出 `mixr` 的通道系数结构。四色混合器保留每一行的黑版输入和带符号常数。图案叠加根据 `fxrp` 参考点定位，缩小时使用分级过滤。

每次编辑通过不可变图层状态进入历史记录。原始图层栈未变时可以沿用原始合成图。改变原图层或把新图层剪贴到旧图层时从各层重算。普通绘制可走 Canvas 直接路径，复杂合成使用 512 像素分块浮点 RGBA，先运算混合与覆盖，再输出预览。

混合算法参考 [W3C 合成与混合规范](https://www.w3.org/TR/compositing-1/)、[Photoshop 混合模式说明](https://helpx.adobe.com/photoshop/using/blending-modes.html)、[Adobe 文件格式](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) 和 [psd-tools 的公开实现与测试](https://github.com/psd-tools/psd-tools/tree/62d8a13ead3b50e20656be9770438fdbe0763ba1/src/psd_tools/composite)。沿用了公开实现对特殊填充模式和亮度曲线的研究，许可在 [第三方说明](../THIRD_PARTY_NOTICES.txt)。

已知偏差包括溶解噪声序列、嵌套挖空和穿透组、发光与浮雕轮廓、复杂矢量抗锯齿、多色彩模式、HDR、ICC、色相分区、亮度和饱和度算法。[图层样式](styles.md)会在原有描述符中替换已改字段并保留未改参数。删除整个效果、改变填充种类或替换不等长的色标列表时，旧子项中的私有参数可能随之删除。像素和[矢量蒙版](vector.md)可分别修改。双蒙版移动、羽化、浓度与 effects 叠加的情况仍需要 Photoshop 逐例核验。

浏览器回归用例见 [样式和分通道调整](../tests/browser.effects.js)、[独立字段核对](../tests/check-effects.py)、[滑动对照和读回](../tests/browser.compare.js)。用同一会话按顺序运行，原有画布流程的说明见 [验证记录](verification.md)。

## 透明衬底与灰度

新合成图按 Photoshop 的纸白保留完全透明处的颜色，实际图层仍使用未预乘样本。重算 16/32 位旧稿时，如相应区域在原合成图和新合成图中都完全透明，会优先保留原稿的隐藏数据。灰度稿的彩色绘制内容在图层混合前转换为单通道。32 位灰度中，来自显示画布的样本在亮度换算后转到线性空间，原生浮点图层按线性样本处理。

[合成测试](../tests/matte-migration.js)构造 256 级透明度、32 组颜色与四档图层不透明度，覆盖 RGB 和灰度 8/16/32 位、CMYK 和 Lab 8/16 位。Photoshop 27.4.0 翻转并恢复顶层可见性，保存为 PSD。[独立检查](../tests/check-matte-migration.py)比较 10 对文件中的 1,327,104 个合成样本，1,042,644 个完全相同。8 位 RGB 和灰度逐值相同，8 位 CMYK 与 Lab 最大差 1。16 位按文件整数读回最大差 3/65535，32 位绝对误差不超过 1.193 × 10⁻⁷。此处包含全透明颜色和透明度的原始样本，未丢弃不可见像素。

```sh
node tests/matte-migration.js output/native-matte
# 在 Photoshop 运行 tests/photoshop-reopen.jsx，选择 output/native-matte
python tests/check-matte-migration.py output/native-matte
```

### 文字混合和剪贴组回归

穿透组和文字混合更新后，重新跑同组 824 份输入的分层重算。在 661 份有 Adobe 合成图的可比输入中，313 份逐值相符，661 份文件的平均绝对差均不超过 1，按文件平均为 0.040509。该结果包括对旧稿[文字混合伽马的判断](type.md)，会读取输入内嵌合成图的少量文字边缘以识别作者使用的混色设置。测量反映默认打开并重新合成的效果，不能据此推断字体重排效果。

### 自然饱和度

在 8、16 位 RGB 文档中，自然饱和度先按线性光调整颜色强度和亮度，再应用饱和度。接近黑色的颜色减弱非线性增益，暖色保护随色彩饱和程度而减弱。原始参数保留在 `vibA` 中。

用 `node tests/vibrance.js output/vibrance` 生成色相、饱和度、暗部、灰阶及固定种子随机样本，运行 `tests/photoshop-reopen.jsx` 重存后，再运行一次生成命令和宿主脚本，第二次选择 `output/vibrance/edited`。用 `python tests/check-vibrance.py` 分别检查这两个目录。独立读回校验图层类型、两项参数、底图各通道和合成图，不调用编辑器渲染代码。

Photoshop 27.4 两轮共 64 份，比较合成图的 34,701,312 个通道值。按 0–255 计，8 位最大差 1，16 位最大差 0.312 以内，各轮各位深平均绝对差均低于 0.0034。该结果只适用于所测 RGB 样本。32 位 RGB 的自然饱和度在该版本 Photoshop 重存时会变为空像素层，请另留分层源稿，可选择[分层兼容副本](migration.md#分层兼容副本)或合并外观副本。

### 阈值与 Lab 亮度

整数 RGB 和 CMYK 使用 14 位权重计算亮度，CMYK 在叠加黑版前先取整。Lab 阈值只读取 L，输出 a、b 中性值。16 位直接在 0–32768 的工作色阶上与阈值比较。亮度和对比度按 Photoshop 27.4 的实际行为分别作用于 L、a、b 三个分量。

`node tests/threshold-process.js output/threshold` 生成阶梯和临界色样。用 `tests/photoshop-reopen.jsx` 在 Photoshop 中重新合成，再执行 `python tests/check-threshold-process.py output/threshold`。RGB、灰度、Lab、CMYK 各两种位深，每种 11 个阈值。88 份合计 5,767,168 个像素、15,859,712 个输出通道值，独立读回逐值相同，底图和阈值参数保留。

### 曝光度

整数稿的曝光和偏移在线性光上运算，再做伽马校正并返回文档色阶。8 位和 16 位都经 0–32768 工作值，使用 4096 个间隔采样正反两条响应曲线。RGB 使用工作伽马。灰度有可用的灰阶 TRC 时按该曲线计算。无标记灰度默认按 15% 网点扩大估计。打开带可见曝光调整层的整数稿时，会用原稿合成图对照两种网点扩大设置，只有 20% 明显更接近且样本最大差不超过一个 8 位色阶时才切换。其他工作空间和自定义 RGB 曲线仍可能不同。32 位保留带符号的线性光，不截断超过 1 的高光。中性曝光跳过曲线转换。

`node tests/exposure.js output/exposure` 生成 99 份 PSD 和 15 份 PSB，包含阶梯、随机颜色、负值和超白样本。用 `tests/photoshop-reopen.jsx` 在 Windows Photoshop 27.4 重新合成，再用 `python tests/check-exposure.py output/exposure` 读取底图通道、参数、已有 ICC 和合成图。配置覆盖 sRGB、Adobe RGB、线性 sRGB、ProPhoto RGB、Display P3、Rec.709、DCI-P3、Rec.2020 和 sGray。Photoshop 可能为无标记的 32 位灰度补入线性灰度 ICC。

| 位深 | 文件 | 通道样本 | 平均绝对差（按 255 折算） | 最大绝对差 |
|---|---:|---:|---:|---:|
| 8 | 26 | 3,407,872 | 0 | 0 |
| 16 | 62 | 9,961,472 | 0.000034 | 0.031129 |
| 32 | 26 | 427,648 | 0.000015 | 0.000973 |

### 亮度和对比度

Lab 文档支持「只调明度」。PSD 的 `labColorOnly` 启用时保持 a、b 两个颜色通道，关闭时仍按原来的多通道规则处理。新旧版曲线都遵循此标记。

新版亮度在阴影区线性提升，过中间调后平滑过渡到白点。亮度绝对值超过 100 时分两次计算，负值按正向曲线求逆，对比度在最后应用。16 位先对 4097 个节点取整，再在节点间插值。旧版按每种位深的中点和对比度跨度计算，100% 对比度有独立的黑白分界。32 位旧版允许负值和超白输出，新版按实机将输入限制到曲线范围内。

在 `node tests/brightness.js output/brightness` 生成的合成稿上运行 `tests/photoshop-reopen.jsx`，再用 `python tests/check-brightness.py output/brightness` 复核。Windows Photoshop 27.4 的 152 份回存结果保留亮度、对比度、旧版标记和全部底图通道。8 位的 10,682,368 个通道值都一致。16 位同样数量中 3,273 个值相差一级工作色阶。32 位比较了 707,264 个浮点值，最大差折合 0.007782 个 8 位色阶。

### 黑白着色

黑白调整把像素拆成中性部分、单个原色和两种原色的重叠部分，再使用相应的两项滑块权重。整数模式按 12 位小数截取权重。着色保留目标灰阶的明度，在通道到达边界时缩小色差。32 位允许超过白点，阴影处使用 Photoshop 实测的半级偏移。

`node tests/monochrome.js output/monochrome` 生成 81 份 RGB 合成稿，覆盖六个滑块、负权重、纯色和低饱和度着色。用 `tests/photoshop-reopen.jsx` 在 Photoshop 27.4 中重新合成，再用 `python tests/check-monochrome.py output/monochrome` 核对底图、权重、着色开关、颜色及合成图。8 位、16 位各 5,308,416 个通道值逐一相同。32 位共 666,144 个通道值，折算到 255 时最大差约 0.000061。
