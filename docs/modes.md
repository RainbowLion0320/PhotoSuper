# 颜色模式、通道位深与 HDR

打开「图像 → 模式」选择目标模式或位深。也可按 ⌘K / Ctrl+K 搜索「颜色模式与位深」。RGB 和灰度支持 8、16、32 位，Lab 和 CMYK 支持 8、16 位。32 位图像选择 CMYK 时面板会同时列出降低位深的设置。命令行可以把两项转换合成一步。

在本机 Photoshop 27.4 上，缺少 HDR 色调记录的 32 位稿可能无法打开。转入 32 位会加入新建文档使用的默认设置，已存在的 HDR 记录在 32 位模式间转换时原样保留，降至较低位深时移除。旧稿如果缺少该记录，PhotoSuper 会在编辑后的存储或 PSD / PSB 换版时补上。无修改、同格式另存仍保留全部原始字节。

可运行 `node tests/hdr-header.js <新目录>` 生成 24 份合成稿，再用 Photoshop 运行 `tests/photoshop-header.jsx` 并选择上一步的目录。脚本逐份打开，添加像素层，另存到 returned，再重新打开。运行 `python tests/check-hdr-header.py <同一目录>` 独立核对输入和回存稿的颜色模式、位深、色调记录、图层及像素解码。

## 检查转换

1. 拖动预览下方的分隔条，对照原稿和从目标文件读回的合成图。两边使用同一显示空间。预览不修改当前文档。
2. 对带透明度、混合模式、文字、样式或调整图层的稿件，勾选「重算图层」检查在新颜色空间下重算后的结果。它和保留的合成图可能不同。决定保留图层前请仔细检查。
3. 「转换」会加入当前文档的历史记录。勾选「新建副本」可在新标签中继续编辑。勾选「合并图层」会强制生成副本，仅保留合成像素、透明度与附加色版。隐藏层、各层可编辑参数、智能对象和时间轴不进入合并副本。
4. 从 32 位转换为 8 或 16 位时，先选择曝光度和灰度系数、高光压缩、直方图均衡化或局部适应，再调曝光、强度和细节。高光及暗部映射不可逆。降为 8 位可开启仿色，缓解渐变色带。请保留 32 位原件。
5. 转 CMYK 前可载入印刷服务商提供的双向 ICC。空白配置使用通用分色，颜色可能偏移。在「视图 → 校样设置」复核目标条件。单纯指定或移除 ICC 见[色彩管理](color.md)。

## AI、命令行与批处理

以下命令新建有文字和专色的 RGB 文件，转成 Lab 再改字，并从 32 位副本生成一份带局部色调映射的 8 位版本。使用独立的输出文件名。

```sh
node cli/index.js new --width 480 --height 260 --background '#536b96' -o source.psd --ops '[
  {"op":"text","text":"LIGHT","x":32,"y":152,"size":64,"color":"#fcd484"},
  {"op":"channel","action":"add","name":"Varnish","kind":"spot","color":"#0090e0","value":85}
]'
node cli/index.js apply source.psd -o lab.psd --ops '[
  {"op":"convertMode","mode":"Lab","depth":16},
  {"op":"editText","id":2,"text":"NORTH"}
]'
node cli/index.js apply source.psd -o hdr.psd --ops '[{"op":"convertMode","depth":32}]'
node cli/index.js apply hdr.psd -o print-preview.psd --ops '[
  {"op":"convertMode","depth":8,"toning":"local","radius":36,"detail":1.15,"exposure":0.5,"gamma":1,"strength":0.9,"dither":true}
]'
node cli/index.js inspect print-preview.psd
```

在 AI 控制台或动作面板中使用相同的 JSON 数组。MCP 通过 `photosuper_operations` 查询 `convertMode` 的字段，通过 `photosuper_apply` 应用。要使用项目目录中的印刷配置，CLI 或 MCP 可传入 `{"op":"convertMode","mode":"CMYK","depth":16,"profileFile":"press.icc","intent":"relative","black":true}`。未提供 `flatten` 时保留可编辑图层。

## 格式与限制

- 分层转换按通道解压原始图层记录，单独重建附加蒙版、智能滤镜输入及滤镜蒙版。8 位使用主图层区段，16 和 32 位使用 Lr16 和 Lr32。层内的不透明记录、路径、文字描述符、原始智能对象和未识别标签不经画布重写。单纯更改位深时保留 CMYK 分色关系，Lab 的 a、b 中性值为 128 或 32768。
- 附加通道和蒙版按覆盖率转换。颜色运算会先移除合成图的白底混合，再在目标空间还原。高动态范围像素使用线性浮点表示。局部适应采用对数亮度的引导滤波，高光压缩采用连续亮度曲线。这些算法没有经过 Adobe 逐像素比对。
- 转换时不会把原有混合颜色带、动作描述符中的颜色、调整图层参数或智能对象内部文档改写为另一套参数。部分记录依赖原有模式、外部资源和字体。重算和实际印刷都需要复核。字节保留、独立程序读回、显示一致和 Photoshop 实机编辑是不同的验收项。
- 从多通道稿件转换时可用 `sourceChannels` 按灰度、RGB 或 CMYK 顺序指定 1、3 或 4 个源色版。命令使用从 0 开始的下标，界面从 1 开始。原始色版仍保留为独立通道。[双色调](duotone.md)保留灰度底版，可单独调整一到四种油墨。转成灰度时取底版，转成多通道时逐版拆开，转成 RGB 等彩色模式时使用叠印色。

布局和操作参照 Adobe 的[图像模式转换](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-modes/convert-an-image-to-another-color-mode.html)、[HDR 位深转换](https://helpx.adobe.com/photoshop/desktop/adjust-color/hdr-and-channel-manipulation/convert-an-hdr-image-to-a-lower-bit-depth.html)及[文件格式说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)。
