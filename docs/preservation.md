# PSD 原始数据保留机制

[二进制扫描与写入器](../core/preserve.js) 依据 [Adobe PSD 文件格式规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) 定位区段和通道。它与 [ag-psd](https://github.com/Agamnentzar/ag-psd) 配合使用。该机制关注源数据的保留，无法据此推导 Photoshop 的显示效果或完整可编辑性。请另做 [Photoshop 实机复核](photoshop.md)。

## 保存时发生什么

- **原稿未修改**　同格式保存时文档层直接返回原始字节。[切换 PSD / PSB](version.md) 时转换记录长度、部分块签名及压缩行表。底层扫描不解压通道，也不会在压缩数据里搜索签名来猜测区段。
- **只改图层名**　更新传统名称、Unicode 名称 `luni`、相关记录长度和填充。原合成图、图像资源、通道压缩数据与其他附加块保持原样。
- **改变外观**　更新指定的图层字段并写入新合成图。透明合成图的文件头通道数和图层计数正负号同步更新。若原始资源 1057 中的合成图可用标记为假，会在写入新合成图后将其置为真。修改显隐只触及标志字节中的显隐位。组混合模式同时处理分组标记里的混合键。
- **[形状与路径](vector.md)**　矢量路径、描边、填充和形状原型分开更新。支持图层矢量蒙版、工作路径、命名路径和剪贴路径。保存前检查锚点、控制柄、蒙版选项、填充色标和描边。
- **像素、蒙版、文字**　像素与普通蒙版通道分开替换。修改 [文字](type.md) 时同步处理 `TySh`、渲染像素、边界和可核验的全局 `Txt2`。仅移动文字时复用原始引擎字节和像素。遇到文字和全局记录不一致时保护原始内容。
- **插入、删除或调序**　按原始记录索引匹配，复用未改图层记录及所有通道。按新顺序更新目标图层、图层链接与选中 ID 资源 1024、1026、1072、1069。其余资源保留原字节。自定义资源中的内部引用、图层复合、动画、签名及历史信息不保证随新结构同步。旧缩略图可能仍包含修改前的画面。不要用另存 PSD 实施脱敏。

## 接口约定

`scanPSD(bytes)` 返回 PSD v1 或 PSB v2 的尺寸、模式、位深、通道数、全局附加块和原始记录。记录以 PSD 内部顺序从底到顶排列，组占起始和结束两条记录。记录及通道的 `start` 和 `end` 为相对输入字节视图的左闭右开偏移。

`preservePSD(original, fresh, plan)` 把编辑器生成的 PSD 与源字节合并。计划中每一项对应一条 **fresh 的二进制记录**，包括分组标记。例子如下。

```js
const result = preservePSD(original, fresh, [
  { source: 0, fields: [] },                 // 完整保留底层
  { source: 1, fields: ['name', 'opacity'] },
  { source: null, fields: [] },              // 新增顶层
])
```

`source` 指向原始二进制记录，从 0 开始。未被任何项引用的原记录视作删除。`fields` 还可使用 `hidden`、`blendMode`、`position`、`pixels`、`mask`、`text`、`adjustment`。调用者应校验编辑权限及字段关联，并保证 fresh 合成图与操作一致。有外观改动时，写入器会采用 fresh 的合成图。它自身不渲染图像。它支持常规图层区及 `Layr`、`Lr16`、`Lr32` 独立图层区。遇到多个相互冲突的图层流时保留原稿。

## 颜色与附加通道

[分量编辑与验证](components.md)说明了如何只改一个颜色通道，保留其他分色、透明度和专色。CMYK 黑版作为独立分量参与合成。Lab 亮度、阈值和分通道调整直接使用原稿样本。

- RGB 和灰度允许 8、16 和 32 位样本，CMYK 和 Lab 允许 8 和 16 位。PSB 使用独立的长度字段和行表。仍受单文件和单画布内存限制。
- 16 位整数和 32 位浮点保留在显示画布之外。未编辑图层直接复用原通道。局部绘画会比对重叠位置，在未变化的位置保留通道原值，包括 CMYK 各版和 HDR 负值及高光。变换、滤镜、绘画边缘、样式及混合仍会有舍入或屏幕精度限制。32 位常规合成按线性光计算，[曝光调整](https://helpx.adobe.com/photoshop/desktop/adjust-color/hdr-and-channel-manipulation/adjust-hdr-exposure-and-toning.html)可保留负值和大于 1 的高光。显示使用 2.2 近似传递函数。个别样式、调整和滤镜仍有限幅或显示精度限制。
- [色版](../core/channels.js) 将透明合成通道与额外 Alpha 和专色分开。编辑名称、颜色、类型与不透明度时同步更新资源 1006、1045、1053、1077。编辑色版像素时按原始压缩方式重组 RLE 行表或保留未压缩像素。合成图的 ZIP 输入按展开长度校验，改写时使用原始通道。旧缩略图、签名和部分外部链接可能不再反映当前内容。
- 原稿 ICC 随稿保留。[指定配置文件或转换颜色](color.md)可以有选择地更新记录。支持的 CMYK 配置通过 Little CMS 解码，没有有效配置时使用近似转换。Lab 预览使用 D50。双色调按灰度预览并保留原油墨定义，参见 [Adobe 色彩模式数据说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)。位图及索引色保留调色板或打包行，编辑多通道原稿时可在「通道」选择不同色版。不能用屏幕合成图据此判断印刷色差。

## 可复现测试

在已安装依赖的项目根目录运行 `node --test tests/preserve.test.js`。内置测试使用内存生成的文件，包含带有伪标记的未知数据、蒙版、文字、分组、索引资源、透明合成图和损坏区段。

运行 `node tests/hdr-fixture.js`，再用带 psd-tools 和 NumPy 的解释器执行 `python tests/check-hdr.py`。脚本从测试用 PSD 和 PSB 的独立图层、形状描述符、渐变、蒙版读取数值，并根据覆盖率、RGB 和曝光计算预期值，逐像素校验合成图。

可选的外部测试使用 [psd-tools 样本目录](https://github.com/psd-tools/psd-tools/tree/62d8a13ead3b50e20656be9770438fdbe0763ba1/tests/psd_files)。测试不向网络发请求，不向项目中复制样本。将下面的路径换成本地样本目录以及装有 psd-tools 1.28.0 的 Python 解释器。

```sh
PHOTOSUPER_PSD_FIXTURES="/path/to/psd-tools/tests/psd_files" \
PHOTOSUPER_PSD_PYTHON="/path/to/venv/bin/python" \
node --test tests/preserve.test.js
```

测试只扫描目录顶层小于 220,000 字节的 PSD。针对其中有图层记录的 RGB 8 位样本，使用界面与 CLI 共用的文档引擎进行两轮编辑。第一轮重命名顶层图层并保存，第二轮在重命名基础上追加一个 2 × 2 像素的彩色矩形并保存。引擎重新打开两份输出，核对图层名称。指定 Python 时，还用 psd-tools 独立检查输出中的图层类型、ID、通道压缩方式、通道数据、改名后的原合成图，以及添加矩形后合成图左上角的 RGB 值。此测试不比较全部像素或 Photoshop 的显示效果。

本次对照运行扫描 69 份 PSD，符合条件的 59 份完成两轮结构测试。独立读取器通过了 118 份输出的上述检查。未纳入的 10 份文件没有做写入判定。这些结果仅覆盖此次小文件样本和指定断言。

## 递归往返检查

[脚本](../scripts/roundtrip.js) 递归检查本地的 PSD 和 PSB。输入为 [psd-tools 测试目录](https://github.com/psd-tools/psd-tools/tree/62d8a13ead3b50e20656be9770438fdbe0763ba1/tests/psd_files) 与 [ag-psd 测试目录](https://github.com/Agamnentzar/ag-psd/tree/78f9bf6379f85463d0ff0ef8533ae86ba077b205/test)。可用下面的命令在新目录保存输出并通过 [独立读取器](../scripts/verify-roundtrip.py) 核对。两步从同一工作目录运行。报告含本地相对路径，测试输出含原图像内容。

```sh
audit_dir="$(mktemp -d)"
PHOTOSUPER_VERIFY_DIR="$audit_dir" node scripts/roundtrip.js \
  /path/to/psd-tools/tests/psd_files /path/to/ag-psd/test > "$audit_dir/records.jsonl"
/path/to/venv/bin/python scripts/verify-roundtrip.py "$audit_dir" \
  "$audit_dir/records.jsonl" > "$audit_dir/readback.jsonl"
grep -E '"(blocked|error)"' "$audit_dir"/*.jsonl
```

本轮输入 824 份，含同项目的不同文件版本、工具生成的对照文件等，不代表 824 种独立工作流。全部通过无修改字节对照。816 份分别执行改名和改名后增加矩形，原来只有合成图的文件按规则补建背景层。另外 8 份位图、索引色和多通道执行单点填色。独立读取器 psd-tools 1.28.0 核对 1,640 个输出的格式、层数、类型、ID、原通道内容，以及适用的合成图与左上角颜色断言。这些检查没有对全部效果参数、彩色印刷、样式渲染或 Adobe 实机往返作出判定。
