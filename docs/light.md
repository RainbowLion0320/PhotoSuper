# OpenEXR、Radiance HDR 和 PFM

## 选择要编辑的画面

在「文件 → 打开」选择 .exr、.hdr、.pic 或 .pfm。编辑器将场景光照转换成 32 位线性 RGB 工作图层，保留负值和高光。可打开为新文档、直接置入像素或置入嵌有普通 PSB 的智能对象。需要链接时先存成 PSB。多文件合成也可以读取这些格式。

1. 对于 EXR，可选图像部分、通道组和可用分辨率。默认显示首个颜色组，其他视图及 Z、ID、运动分量等放在隐藏图层。没有 RGB 时优先使用亮度。辅助通道以灰度显示，整型 ID 超过浮点精度时会提示。
2. 「显示窗口」沿用原始画幅和相对偏移，画框之外的图层仍可移回。「数据窗口」按所选有效区域设置画布。「并集」保留两者。降采样层使用自身的窗口。
3. 常见的预乘 RGB 会在打开时除以 Alpha。直通 RGB 请选择「直通 → 透明度」。设为「独立通道」会将未预乘的色彩作为不透明图层，并把 Alpha 存到通道面板。用该方式可查看 Alpha 为零的发光像素。常规透明图层不能完整呈现这种光照。
4. 默认按源文件色度和白点经 XYZ 变换到线性 sRGB，缺少色度时假设 sRGB。此处按绝对色度直接换算，未应用适应变换、OCIO 视图或 ACES 输出变换。法线等数据若使用了 R、G、B 命名，可选「仅保留原始数值」。非有限值在工作图层中置零，保留原件时原始位模式仍在。
5. 「嵌入原件」默认关闭。要在另一台电脑重新提取原件或回写 EXR，请在导入时勾选。它把源文件和导入选项写入带 CRC 校验的 PhotoSuper 私有图像资源。原件可能包含隐藏视图、相机、位置、时间等信息，公开前检查。Adobe 或其他编辑器重新保存后可能移除私有资源，请单独保存原件。

## 曝光预览与取样

点击状态栏的 EV 按钮，或在「视图 → 32 位预览选项」中调曝光、灰度系数和显示方式。直方图按对数亮度排列，白线对应预览白点。自动曝光按第 99 百分位估计。伪色以 18% 灰为中心。裁切标记用红色表示超白、蓝色表示负值。滚轮缩放，拖动平移，悬停查看线性 RGBA。显示设置只作用于当前标签，保存和重新打开后会复位。

需要把光照实际变为可显示的普通图像，可用 [HDR 色调映射](modes.md)，或从[多次曝光](combine.md)合并到 8 位、16 位或 32 位。

## 保存与回写

⌘S 保存常规分层 PSD / PSB。「文件 → 更多存储格式 → 存储 OpenEXR / HDR / PFM 副本」另存浮点图像。预检可查看编码结果大小、丢失透明度的像素数或回写涉及的块数。

| 选择 | 写入内容 |
| --- | --- |
| 导出当前画面 | 默认写成 32 位浮点 ZIP 扫描行 EXR。可选半精度、扫描行或图块、线性 sRGB、Display P3、Rec. 2020、ACEScg、ACES2065-1 和 XYZ 色度。 |
| 命名通道组或多部分 | 将每个顶层图层独立渲染，包含隐藏层。组内子层合成，层间剪贴和调整关系不会变为 EXR 编辑参数。可附加合成画面与独立色版。 |
| 选择性回写 | 仅把当前可见画面写到选定的原始通道组。先切换到要写的图层。检查预检显示的块数。其他通道、视图、未知属性和未改块保留。 |
| 提取原件 | 逐字节返回导入的源文件，忽略后续编辑。 |

**选择性回写**保留数据窗口、显示窗口、原始样本类型和压缩标识。编辑超出可写范围、尺寸改变、单通道出现彩色样本时会提示另存。独立 Alpha 默认匹配 PSD 通道标识，也可手选通道或保留原始 Alpha。多分辨率 EXR 需要确认只更新所选层级，其他层级不重建。含有损压缩的块发生编辑时改用 EXR 允许的未压缩块，避免重复有损压缩。PXR24 对浮点、B44/B44A 对半精度以及 DWA 对部分通道可能有损。保留精度优先选择 ZIP、ZIPS、PIZ、RLE 或不压缩。

**格式范围**依照 [OpenEXR 技术说明](https://openexr.com/en/latest/TechnicalIntroduction.html) 和 [文件布局](https://openexr.com/en/latest/OpenEXRFileLayout.html)。可读扫描行、分块、MIP/RIP、多部分、Y、Y/RY/BY、RGB、额外数据和视图。色差重建使用 [OpenEXR 的滤波权重](https://github.com/AcademySoftwareFoundation/openexr/blob/ca8e0e72c6a95d4ef1bbddd4088712013c2e7e34/src/lib/OpenEXR/ImfRgbaYca.cpp)，边缘和高饱和处理可能有差异。色差与稀疏采样组暂需另存为 RGB。Deep 和 HTJ2K 可检查文件头，暂不能完整解码。单文件不超过 512 MiB，单个可编辑画布不超过 16384 px 每边和 4000 万像素，通道展开受内存预算限制。

- [Radiance](https://radsite.lbl.gov/radiance/refer/Notes/picture_format.html) 支持 RGBE、XYZE、正负扫描方向、两种游程和未压缩数据。可还原 EXPOSURE 与 COLORCORR 倍数。共享指数输出会损失精度，负值归零。
- [PFM](https://netpbm.sourceforge.net/doc/pfm.html) 支持 RGB、灰度、大小端和自下向上的 32 位浮点扫描行。默认按样本除以比例绝对值归一化，导出时执行逆运算。可关闭归一化。
- 这两种格式均写出直通 RGB 或亮度，不存 Alpha。保留透明度请另存 EXR 或分层文档。

## CLI 与 MCP

在仓库根目录运行下面的示例。自动化输出需使用新的文件名。`photosuper_hdr` 的参数是同名 JSON 属性，空对象返回设置模式和示例。`info` 仅检查图像头。`settings.read` 选择导入方式，`settings.write` 控制编码或回写，`settings.preview` 处理显示。`expect` 可传检查结果中的 `inputSha256` 来防止源文件版本发生变化。请将文件名和通道名视作数据。

```sh
node tests/light-fixture.js
node cli/index.js hdr output/playwright/light-scene.exr --info
node cli/index.js hdr output/playwright/light-scene.exr --settings '{"read":{"part":0,"embed":true,"alpha":"channel"}}' -o light-source.psb
node cli/index.js hdr light-source.psb --settings '{"write":{"mode":"update"}}' --dry-run
node cli/index.js hdr light-source.psb --settings '{"write":{"mode":"original"}}' -o light-archive.exr
node cli/index.js hdr light-source.psb --settings '{"write":{"precision":"float","layout":"multipart","compression":"piz","tileSize":64}}' -o light-layers.exr
node cli/index.js hdr light-source.psb --settings '{"preview":{"exposure":-2,"clipping":true}}' -o light-screen.png
```

独立通道可用 `write.plate` 传从零起的通道索引或 `"original"`。部分和分辨率也从零起。`write.levelOnly` 为真时只修改导入的分辨率层级。`write.mode` 为 `"original"` 时不能同时请求编辑。使用 `apply`、`new`、`combine` 也可通过 .exr、.hdr、.pfm 后缀直接输出默认设置的浮点副本。

## 可复现核验

使用 Rust wasm32-unknown-unknown 工具链执行 `bash scripts/build-exr.sh` 可重建离线块编解码器。依赖由 Cargo.lock 固定。脚本只修改构建目录中的独立副本，修正 B44 色差步距、按 Apple Silicon 上的参考实现顺序对 DWA 的乘加结果舍入。使用其他 CPU 或库版本时有损编码和解码的舍入结果仍可能有差异。

- `node --test tests/light.test.js tests/hdr.test.js` 覆盖浮点往返、Alpha、超范围与负色值、损坏文件、层级隔离、PSB 嵌入和自动化。
- `node tests/light-fixture.js` 后用装有 NumPy、OpenEXR、opencv-python-headless、psd-tools 的 Python 运行 `python tests/check-light.py`。它对照 44 个输出、RGBE 与两种字节序的 PFM，并在 171,495 个原始样本中核实单像素修改只改变三个颜色分量。运行 `tests/browser.hdr.js` 的 Playwright 流程后加 `--web`，原生测试另可传 `--mac 文件.psd`。
- `node scripts/verify-exr.js 素材目录 | python scripts/verify-exr.py` 比对每个部分最高分辨率的原始通道字节、PSD 内的原件和支持回写的未改视图。测试使用 [OpenEXR Images](https://github.com/AcademySoftwareFoundation/openexr-images/tree/e38ffb0790f62f05a6f083a6fa4cac150b3b7452) 与 [exrs](https://github.com/johannesvollmer/exrs/tree/773af1efd2a250f976601c8708ae980333e0c681) 的部分文件。测试素材不随源码发布。
- Adobe Photoshop 实机打开、继续编辑和另存仍需另外验收。

本轮在 Apple Silicon 上使用 OpenEXR 3.5.5。外部样本共 37 份，解码 64 个部分或分辨率层级。各部分最高分辨率的 57,133,053 个样本逐通道哈希一致。嵌入 PSD 并读回后，37 份原件可逐字节提取，未改画面的回写也未改动字节。该结果只覆盖已测文件。
