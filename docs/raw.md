# 相机 RAW 与可再次显影的智能对象

「文件 → 打开相机 RAW」可一次选多张照片。也可以用 ⌘O 打开单张，或把一组相机文件拖进窗口。在 Mac 的 Finder 直接打开多份原稿会依次处理。多选同步参数请用专用菜单。

## 显影

1. 从「编辑」调整配置、白平衡、光线、曲线、混色器和颜色分级。按 I 点选中性灰，按 J 显示高光和阴影剪切，按 `\` 切换分割对比。对比两侧共享几何、相机解码选项与工作空间，左侧使用标准调色。双击滑杆标签复位该项。
2. 按 R 拖动裁剪框和八个控制点。可以固定宽高比、旋转、翻转、拉直、改透视和畸变。自动裁去空白基于当前预览的不透明像素，最终边缘仍应放大检查。
3. 按 M 添加局部调整。线性渐变可移动端点，径向渐变可拖中心或重新画出范围。颜色范围可在图上取色。按 B 添加画笔，用方括号调笔刷，按住 ⌥ 擦除。O 开关红色蒙版预览。蒙版可反相、复制、隐藏或移除。
4. 在「细节」切换去马赛克、高光重建、锐化和降噪。在「光学」载入本机 DCP 文件，或使用默认相机配置。支持处理器能够识别的配置字段，部分机型不提供镜头或校正信息。
5. 双击照片切换适合视图与像素缩放，用空格平移。调整过程可用降采样预览，精细预览会请求完整传感器解码。预览仍受屏幕采样尺寸限制，检查噪点时请打开最终文档并放大。全尺寸输出会重新解码。明确选择「半尺寸」则按该模式输出。
6. 在底部选择色彩空间、位深、最长边和分辨率。长边留空表示保留当前裁剪尺寸。显影窗口内 ⌘Z 和 ⇧⌘Z 分别撤销和重做。多张文件各有自己的历史。勾选缩略图后按「同步设置」将当前设置、蒙版和 DCP 同步给选中的其他照片。打开所选文件时每张各建一个文档。

每份输入上限为 512 MiB，输出单画布最多 4000 万像素、单边最多 16384 像素。文件过大可指定较短的输出长边。解码器仍需能在内存中展开传感器数据。一次打开大量照片时可能需要分批。遇到无法解码或不完整的数据会报错。机型、固件与压缩方式都会影响受支持程度。

## 保留原稿和交接

默认「打开图像」生成带 ICC 的 RGB 像素层，PSD 和 PSB 附带已应用的显影 XMP。像素副本不包含原始传感器字节。使用 32 位浮点加线性配置可以保留负值和超过 1 的高光。PNG、JPEG 和 WebP 导出采用显示用像素。

勾选「嵌入原稿」或用 ⇧ 拖放置入，会建立已显影的 RGB PSB 智能对象。原稿、显影设置以及另行加载的 DCP 保存在内部 PSB 的插件资源中。**原始文件可能带有 GPS、序列号、预览和作者信息**。对外分享前先确认是否需要带这些数据。

- 在 PhotoSuper 双击缩略图重新显影。可以选择更新所有关联实例，或只替换当前实例。保留父文档中的放置变换，裁剪后若改变长宽比，应检查对象的外形。重新显影需使用与父文档相匹配的 RGB 位深和内置配置。
- 「图层 → 智能对象 → 编辑已显影的 PSB」进入普通像素编辑。「提取相机原稿」导出原始字节。PSB 的图层或合成记录变化后，再显影会提示覆盖风险。外部软件重新编码合成图也可能触发提示。
- 交给 Photoshop 时，预期可访问的是正常的 PSB 智能对象。原稿存放方式属于 PhotoSuper 的扩展。尚未证明 Adobe 会保留所有私有资源或将它识别为原生 Camera Raw 对象。请将相机文件另存，并在「预设」中导出 XMP 一并交接。
- XMP 使用 [Adobe Camera Raw 命名空间](https://github.com/adobe/xmp-docs/blob/master/XMPNamespaces/crs.md)。可读取属性、简单元素、点曲线序列和部分混色、分级、旋转与裁剪参数。PhotoSuper 的完整设置另以 `urn:photosuper:develop:1` 保存。再次导入时识别到的标准字段优先。预设传递参数，无法保证两个引擎的色调、降噪、局部蒙版或镜头处理一致。导入外部设置不会自动开启嵌入原稿。

## CLI 和 MCP

示例用合成色卡运行。从项目根目录在空白输出目录中执行。

```sh
node tests/raw-fixture.js chart.dng
node cli/index.js raw --field masks
node cli/index.js raw chart.dng --info
node cli/index.js raw chart.dng --settings '{"exposure":0.4,"highlights":-25}' --max-size 640 --dry-run
node cli/index.js raw chart.dng --settings '{"profile":"display-p3","depth":16,"embedOriginal":true,"masks":[{"type":"radial","ellipse":[0.4,0.6,0.21,0.25],"exposure":0.6}]}' -o first.psd
node cli/index.js raw first.psd --id 1 --settings '{"shadows":17}' --scope instance -o second.psd
node cli/index.js raw second.psd --id 1 -o recipe.xmp
node cli/index.js raw chart.dng --xmp recipe.xmp -o proof.tif
node cli/index.js raw second.psd --id 1 --extract source -o restored.dng
cmp chart.dng restored.dng
```

`photosuper_raw` 空参数列出所有字段与用法。`{"field":"curves"}` 查询一个字段的约束。`input` 单独使用只解析相机信息，结果包含 `inputSha256`，追加编辑时可作为 `expect`。`dryRun:true` 验证一次完整读写，MCP 还返回缩略图。`settings` 覆盖 `xmp` 或 `embeddedXmp:true` 的设置。`dcp` 指向明确授权读取的本机配置。`ops` 在显影后继续执行文档操作。指定 `id` 时从 PSD、PSB 或分层 TIFF 中读取该对象。`extract` 取值 `source` 或 `dcp`。输出必须使用新路径。

局部形状的坐标归一化到 0 至 1，默认相对裁剪结果，`space:"image"` 相对旋转后的完整照片。`line` 是起止点，`ellipse` 是中心与横纵半径，`radius` 表示画笔半径相对短边的比例。最多 32 个蒙版、每个 256 条笔触、合计 60000 个采样点。

## 实现与复测

使用 [FlashRaw 0.7.0](https://github.com/ybouane/flashraw/tree/b589404090c992b051dc314d5cbe638a2c177187) 的本机 WASM 解码器。采用严格传感器模式，关闭 JPEG 回退。白点估算参考 [DNG 颜色矩阵与中性点](https://paulbourke.org/dataformats/dng/dng_spec_1_6_0_0.pdf#page=87)、[日光轨迹](https://colour.readthedocs.io/en/latest/_modules/colour/temperature/cie_d.html)和[暖光近似公式](https://colour.readthedocs.io/en/latest/_modules/colour/temperature/kang2002.html)。缺少可用矩阵时按相对色温近似。插件资源采用 [PSD 规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)中的插件编号区间，编号 4990，通过 `PsRW` 和版本号区分。读取时检查段长和 CRC。CRC 用于检测意外损坏。

`node --test tests/raw.test.js` 自生成相机数据。浏览器检查先用 `node tests/raw-fixture.js output/playwright/target.dng` 生成色卡，再运行 [浏览器用例](../tests/browser.raw.js)，用 `python tests/check-raw.py` 核对保存结果。可追加一个来自原生测试的 PSD 路径。

[相机语料脚本](../scripts/raw-roundtrip.js)接收文件或目录。创建空目录 `OUT` 后运行 `PHOTOSUPER_VERIFY_DIR=OUT node scripts/raw-roundtrip.js INPUT > OUT.jsonl`。在同一工作目录使用 `python scripts/verify-raw.py OUT`。独立检查依赖 NumPy、rawpy 和 psd-tools。输出含原稿，请使用可用于测试的样本。
