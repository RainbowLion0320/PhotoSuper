# 滤镜与蒙版

## 工作方式

- 选择像素图层，在「滤镜」中选效果。按住预览图检查原图，或用分屏比较。可修改强度和混合模式。确认后默认直接改变像素。若需要之后改参数，勾选「转为智能对象并保留滤镜」。
- 选中[智能对象](smart.md)时，滤镜保存在图层下方。最底部先处理。点击名称修改参数，拖动调整顺序，眼睛控制显隐。可复制、删除单项或关闭整组。
- 创建第一项时，有选区就建立局部滤镜蒙版。后续效果共用这块蒙版。点击其缩略图，用 B 显示、E 隐藏效果。链接后蒙版随对象平移和四角变换。解除链接可让效果停留在画面某处。
- 随机效果可以直接填入种子，也可以点右侧的交叉箭头换一组。满意后记下数值，在同一输入和设置下可还原排列。
- 「风格化 → 凸出」从画面中心划分网格，可用随机深度或按色阶排列。块的正面可保留原图纹理或改用实心颜色。选锥体时停用实心正面，按色阶时停用随机种子，切回即可沿用原值。Photoshop 27.4 无法在测试的 16 位或 32 位 RGB 智能对象上执行该命令。要在 Photoshop 中继续改参数，请保留高位深原稿，另做一份 8 位 RGB 副本。
- 复杂插件的选项优先保留。没有插件或找不到置换素材时，原稿可继续使用已有图层预览。若操作要求重新计算，请先停用相关项目，或在有相应插件的环境中处理。

界面和 CLI 共享 `core/filter-catalog.js`。模糊、锐化、扭曲、杂色、像素化、渲染、风格化、视频、调整等共 63 项。[液化和置换](liquify.md)支持网格回存和外部文件重新链接。Camera Raw 提供部分色温、色调、明暗和颜色参数，使用近似预览。当前不包含相机 RAW 解码流程、完整的镜头校正或 Adobe 的 AI 模型。

## CLI 与 MCP

```sh
node cli/index.js filters
node cli/index.js filters --kind 'gaussian blur'
node cli/index.js apply scene.psd --ops - -o scene-mask.psd <<'JSON'
[
  {"op":"smartFilter","id":3,"action":"update","index":0,"params":{"radius":4.8},"opacity":0.85},
  {"op":"smartFilter","id":3,"kind":"unsharp mask","params":{"amount":110,"radius":1.1}},
  {"op":"smartFilter","id":3,"action":"move","index":0,"to":1},
  {"op":"filterMask","id":3,"action":"selection","selection":{"x":540,"y":80,"width":180,"height":220}},
  {"op":"smartFilter","id":3,"action":"stack","maskLinked":true}
]
JSON
```

上例接续[置入示例](smart.md)，先用 `inspect` 确认图层编号。`photosuper_filters` 接收可选的 `kind`，返回每个字段的单位、默认值、范围或可选项。`opacity` 从 0 到 1，`params` 中标为百分比的参数使用界面读数。`index` 从 0 开始，0 为列表顶部。`smartFilter` 的 `action` 可为 `add`、`update`、`move`、`duplicate`、`remove`、`stack`、`copyFrom`、`clear`。复制另一层的滤镜用 `from` 指定图层编号，不会替换已有蒙版。

`filterMask` 支持 `showAll`、`hideAll`、`selection`、`stroke`、`fill`、`invert`、`fromChannel`、`remove`。灰度值 `value` 在 0 到 255 之间，内部按文档位深保存。`pixelFilter` 操作接受相同的 `kind` 和 `params` 以及可选的 `selection`。

## 检查视觉差异

```sh
node scripts/filter-compare.js path/to/fixtures > output/filter-compare.jsonl
```

脚本从 PSD 中取出滤镜处理前的颜色、透明度和蒙版，重算整个滤镜组，和保存的图层像素按黑白两种底色比较。没有可用输入时单列原因。保留透明像素中有效的颜色，避免计算平均值、中间值或高反差保留时抹掉边缘信息。修改滤镜选项时，先比较原始参数与新值，再按描述符字段写入。修改其他项目时，未识别的插件记录随原有顺序逐字节保留。

本轮开放样本有 117 个滤镜组，其中 115 个可重算，另外 2 个缺少外部置换图。改进前 67 组的平均绝对误差不高于 1，20 组达到或超过 10，按 0 到 255 量程计算，组间均值为 5.17。更新波浪、添加杂色、晶格化、点状化、拼贴、铜版雕刻、云彩、分层云彩、纤维、滤镜色板和凸出后，85 组的平均误差不高于 1，2 组达到或超过 10，均值为 1.09。两份 CS6 的凸出记录误差均从 20.38 降到 0.00071，仍各有 2 个像素差值超过 2。最大偏差出现在 CS6 的点状化。样本包含同一工程的不同版本，不能据此推算所有 PSD 的兼容比例。

### 旧版点状化

CS6 的一部分点状化记录按颜色通道生成噪声，种子本身不足以确定从哪一步开始。对于单项生效、正常混合、不透明度 100% 的 8 位 RGB 智能滤镜，PhotoSuper 会比较原稿滤镜输入和已显现的效果，查找与多个点心颜色都相符的随机数位置。换背景色、揭开蒙版或更换同尺寸内容时，按找到的点位重新取色。不会把推算出的起始位置写回原始记录。修改种子或单元格大小、画幅变化、颜色证据不足时会放弃识别。识别限于 400 万像素、65,536 个单元格以内，并限制查找步数。被遮住的开头部分有时会有多个可能的排列，重算后仍可能与旧稿不同。

`scripts/filter-compare.js` 仍用纯参数重算作为主结果，另在 `registration` 下记下识别所用的颜色数量、剩余起点数和重算误差。两份 CS6 记录各有 2,092 个颜色匹配和 5 个可能起点，平均误差从 19.43 降到 0.00024。每份仍有 2 个像素偏差超过 2，最大差 4。采用这项识别后，115 组中有 87 组误差不超过 1，组间均值为 0.755，最大值为风滤镜的 5.89。

用 `python tests/check-point-phase.py output/point-check` 在新目录中生成独立的分通道对照。6 组不同画幅、大小、种子和起始位置均只向编辑器提供左侧约 60% 的效果。编辑器移除蒙版并回存，再重开更换背景色。在 Windows Photoshop 27.4 运行 [photoshop-reopen.jsx](../tests/photoshop-reopen.jsx)，选择同一目录，再加 `--returned` 重跑 Python 检查。18 份 PSD 回存前后的 2,432,232 个颜色样本都与对照一致，种子、大小和内嵌内容保持不变。测试稿模拟旧版排列，Photoshop 核对的是重开、切换可见性和回存。重新执行新版点状化会使用新版排列。

### 其他滤镜

彩色半调按通道旋转网格，积分计算圆点覆盖面积，灰度模式只用第一通道的角度。波纹的中号位移场、水波的池塘涟漪和半调的网格参数用 [ag-psd 开放样本](https://github.com/Agamnentzar/ag-psd/tree/78f9bf6379f85463d0ff0ef8533ae86ba077b205/test/read-write/smart-filters)校准。上面的数字包含校准用的文件。其他图像、尺寸、小号和大号波纹及不同颜色模式还需要独立对照。操作和参数参考 [Adobe 滤镜说明](https://helpx.adobe.com/photoshop/desktop/effects-filters/artistic-stylize-filters/apply-distortion-and-stylize-filters.html)。

## 跨应用修改随机种子与凸出参数

1. 关闭 Photoshop 中的文档，在「文件 → 脚本 → 浏览」中运行 [photoshop-filters.jsx](../tests/photoshop-filters.jsx)，选择一个空目录。脚本在本机生成坐标色块、灰底和带羽化透明区域的智能对象，为每组设置生成原稿和对照稿。凸出按随机种子或深度区分两者。
2. 执行 `node tests/filter-migration.js output/native-filters`。把末尾的路径改成上一步目录。程序读取第一份，按第二份的参数通过编辑器共用操作修改智能滤镜、保存并重开，检查种子和滤镜输入图像。
3. 再次运行 JSX，选择同一目录。Photoshop 打开每个修改稿，确认智能对象存在，回存到新的 `returned` 子目录。凸出稿回存后再试改一次深度，检查 Photoshop 能否实际编辑这一项，关闭时放弃这一步临时修改。
4. 安装 psd-tools 和 NumPy 后执行 `python tests/check-filter-migration.py output/native-filters --returned --report output/native-filters/verified.json`，独立核对智能对象内容、透明度和图层中实际存储的可见颜色。16 位按 Photoshop 的 0 至 32768 工作值比较。

Windows Photoshop 27.4 的前 32 组结果中，30 组的可见 RGB、全部 32 组的透明度和内嵌内容都与对照相符。两次读回分别比较 5,599,209 个可见通道值，每次有 846 个数值差 1，均来自两种波浪设置。该对照只覆盖给定的输入和参数。在另一次极窄画布检查中，7 × 1227 的云彩亮度有 2 个样本差 1。早期版本的纤维可能保留透明轮廓，当前按 PSD 版本信息中的 CS6 标识选择这一行为。

另有 15 组 8 位凸出，覆盖不同尺寸、深度模式、实心正面、锥体、边缘残块及透明区域。Photoshop 全部能重开并继续调深度。两次读回的 7 个参数、透明度和内嵌文件一致。每次对照 2,373,777 个可见颜色通道，有 11,209 个不同，平均差 0.00707，最大差 32，仍有局部边缘差异。运行 [browser.extrude.js](../tests/browser.extrude.js) 后，在独立检查命令末尾加 `--browser output/playwright/extrude.psd` 可核对界面中修改、撤销和重做后下载的 PSD。

## 沿用已保存的效果

若原始输入、有效滤镜和顺序相同，重新启用整组或改变蒙版链接会沿用原稿的滤镜结果。可在完整效果之上继续添加滤镜，或将单个正常混合的效果淡化。减小局部蒙版时，按覆盖率混合原始像素和已有结果。重新显示之前隐藏的区域可能需要重算，该部分仍会受算法差异或外部素材缺失影响。原始内容、滤镜参数、序列或变形发生变化时会重新判断能否沿用，避免把旧图误作编辑结果。

```sh
mkdir -p output/filter-check
PHOTOSUPER_VERIFY_DIR=output/filter-check node scripts/filter-roundtrip.js path/to/fixtures > output/filter-check.jsonl
python scripts/verify-filters.py output/filter-check output/filter-check.jsonl
```

独立检查针对上述开放样本中带智能滤镜的 9 份 RGB 8 位文档。每次使用空的输出目录。检验覆盖 117 组开关还原、117 个半幅遮挡和 116 个单项滤镜淡化。通过 `psd-tools` 读取 27 份输出，逐一比对原始压缩通道、蒙版、效果顺序和混合参数，并在黑白两种底色上与独立计算的混合结果比较。这组测试不计入强制重新计算的视觉对照。

文件结构参考 [Adobe 文件格式规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)，操作习惯参考 [Adobe 的智能滤镜说明](https://helpx.adobe.com/photoshop/desktop/effects-filters/smart-filters/apply-and-manage-smart-filters.html)。需要在 Photoshop 中检查图层显示、滤镜顺序、蒙版启停、切换可见性、修改半径、保存再打开等行为。

## 滤镜边缘与 32 位缓存

对透视变换的智能对象加模糊时，输出像素可能超出原始输入。保存时把输入范围扩展到覆盖输出，新增区域为完全透明，内部样本沿用原值。32 位颜色、透明度和滤镜蒙版按行重排字节，再做差分和 ZIP 压缩。旧稿的识别与修复条件见[迁移说明](migration.md)。

用 `node tests/smart-spread.js output/native-spread` 生成新目录，在 Photoshop 运行 `tests/photoshop-reopen.jsx` 完成打开、开关图层和另存副本，再用 `python tests/check-smart-spread.py output/native-spread` 检查内嵌 PSB 哈希、滤镜输入、滤镜蒙版与合成图。33 份合成样稿包含首次添加、重开后增大半径和画蒙版三种编辑，覆盖 PSD、PSB、分层 TIFF，以及 8 位和 16 位分层 PDF。Windows Photoshop 27.4 回存后 8 位合成样本完全相同，16 位最大差 3/65535，32 位最大绝对差约 1.79×10⁻⁷，所有浮点样本都有效。这些范围只对应本组合成样稿。
