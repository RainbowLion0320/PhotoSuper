# 多张照片合成

## 选取源文件

在「文件 → 自动」打开 Photomerge、合并到 HDR Pro、景深合成或曝光融合。在「文件 → 脚本」打开「将文件载入堆栈」或「统计」。也可按 ⌘K / Ctrl+K 搜索。选好照片后可以切换合成方式，无需重复添加。

- 拖入本地文件、点「浏览」多选，或添加当前文档和其余打开的文档。列表第一项放在最底层。拖动或用箭头排序。点击缩略图可以看源片，从预览上方切回合成结果。滚轮缩放，按空格拖动来检查细节。
- 源图层默认按当前可见效果取样。要保留图层和相机原稿，请选「每张置入为智能对象」。此时原始内容可能包括隐藏图层和位置。文件直接载入时 PSD、PSB、常用静态照片用原文件字节。已打开的标签按当前编辑状态嵌入 PSD 或 PSB。RAW 用独立显影引擎，保留原稿时可以进入内层智能对象重调。多页 TIFF 和 PDF 需要指定页时，先打开相应页面或从 CLI 传入页码。
- 预览完成后点「创建文档」，编辑器新开一个尚未保存的标签。合并过程不改变源文档。预览参数改变时会丢弃上一次后台结果。
- 照片共用选择的 RGB 工作空间，默认 sRGB，输出位深默认跟随最高位深源片。HDR 默认 32 位。单次 2 至 64 张，源像素合计最多 2.2 亿。每张源图和结果画布仍受常规文档尺寸限制。内存不足时请缩小源图或分组处理。

## 全景、景深与堆栈

- **全景图** 默认自动选择投影、扩展到图层边界并生成蒙版。可选择透视、圆柱、球面、拼贴、仿射或重新定位。若有一张无法匹配，点「手动对应点」切换左右照片，依次标注同一位置，再回到合并预览。看[自动对齐与混合](align.md)了解约束。
- **混合图像** 可以对照每层蒙版，调整羽化和色调匹配。可裁去透明边缘，或者用内容识别填充，在最底部新增独立的边缘图层。补出的内容需目视检查，尤其是建筑线条、文字和人物。8 位补丁可能损失高位深精度。场景本身的透明空洞也会填充。
- **景深合成** 按局部清晰度决定各图的贡献。**曝光融合** 根据局部曝光和纹理分配蒙版权重。它保留照片的原始亮度关系。需要恢复场景光照时用 HDR。
- **将文件载入堆栈** 支持按图层载入或置入同一个智能对象。**统计** 默认优先使用 [Photoshop 原生堆栈](stack.md)。设置自定义百分位、增益或偏移时可用分层结果。双击缩略图修改源图并保存，父文档会按每个实例的模式重算。

## HDR 工作流

场景光照也可从 [OpenEXR、Radiance HDR 或 PFM](light.md) 直接打开。合并结果可另存浮点文件。在命令行使用 `-o panorama.exr` 输出 32 位 ZIP 扫描行图像。

曝光栏以接收到的光量计档。比基准亮 2 倍填 `1`，暗 4 倍填 `-2`。默认从 EXIF 计算 `log2(快门秒数 × ISO / 100 ÷ 光圈值²)`，也可关闭 EXIF。其余空白项由对齐图像间各对可用中间调的亮度比估计。没有重叠的有效中间调时请手填。点「采用计算值」可以固定当前数值再微调。参考照片控制对齐和去重影。输出基准默认是各曝光档数的中位数，两者可独立设置。

1. 默认自动估计每个颜色通道的响应曲线。已知响应时可选 sRGB、线性、伽马或载入之前导出的 JSON。文件内 `curves` 是按 RGB 排列的三组 256 个单调非负采样值。原生 32 位照片直接读取线性光。相机 RAW 在此工作流使用线性显影。估计曝光和响应存在共同尺度的不确定性，已知曝光请优先填入。
2. 场景内有移动物体时，选择希望保留的参考照片和「去除重影」。调整阈值和羽化，从预览菜单打开区域标记。保存去重影通道后可载入选区。饱和、运动模糊、相机视差和反射会影响判断。
3. 32 位预览有单独的曝光滑块、对数直方图、超出白点和负值提示以及亮度色阶。滑块仅调整显示，点读数恢复 0 EV。8 / 16 位可选择本地适应、高光压缩、直方图均衡或曝光度与灰度系数。建议勾选内嵌 32 位辐射图，保留可重新映射的 PSB。
4. 生成的 HDR 结果是普通 RGB 图层，可同时保留隐藏源层。没有把合并设置写成 Adobe 的可重新计算滤镜。相机响应 JSON 供 PhotoSuper 复用。尚未验证 Adobe 相机曲线文件互通或与 Adobe 的算法逐像素相同。

功能和算法参考 [Adobe 合并 HDR 说明](https://helpx.adobe.com/photoshop/desktop/adjust-color/hdr-and-channel-manipulation/merge-photos-into-an-hdr-image.html) 和 [Debevec 与 Malik 的辐射图恢复论文](https://people.eecs.berkeley.edu/~malik/papers/debevec-malik97.pdf)。这里按像素消去未知照度，以曲线二阶差分约束平滑度，再做单调拟合。合成时综合未饱和样本，以参考片处理运动区域。静态照片也可能因暗部噪声或局部色调处理产生误判。

## CLI 与 MCP

以下示例使用自建小图。不同的纯色亮度用于演示手工曝光参数。

```sh
node cli/index.js new --width 128 --height 80 --background '#444444' -o low.psd
node cli/index.js new --width 128 --height 80 --background '#818181' -o normal.psd
node cli/index.js new --width 128 --height 80 --background '#f4f4f4' -o high.psd
node cli/index.js combine low.psd normal.psd high.psd --settings '{"method":"statistics","stack":{"mode":"median"}}' --dry-run
node cli/index.js combine --inputs '[{"input":"low.psd","ev":-2},{"input":"normal.psd","ev":0},{"input":"high.psd","ev":2}]' --settings '{"method":"hdr","smart":true,"hdr":{"response":"srgb","deghost":true,"reference":2,"ghostChannel":true}}' --ops '[{"op":"set","id":"$base","name":"HDR"}]' -o light.psb
node cli/index.js inspect light.psb
```

运行 `node cli/index.js combine` 或调用 `photosuper_combine` 并传 `{}` 可查询设置、范围和示例。`inputs` 中每项允许 `input`、`page`、`pdf`、`expect`、`name` 和 `ev`。`settings.method` 可用 `layers`、`statistics`、`panorama`、`focus`、`exposure`、`hdr`。`alignment` 和 `blending` 按图层操作字段填写，参考和手动对应点用输入序号，从 1 开始。`ops` 在合成之后应用。试跑时 `dryRun: true`，核对 `combination.sources` 的 SHA-256，用 `expect` 固定每个输入，再换成新的 `output` 文件。支持分层 PSD、PSB、TIFF 和 PDF。

## 回归验证

- `node tests/combine-fixture.js` 写入有运动区域的合成序列，`node --test tests/combine.test.js` 检查曲线、浮点值、去重影、蒙版、源层与 CLI。
- 在装有 NumPy 和 psd-tools 的环境运行 `python3 tests/check-combine.py`。运行浏览器用例后加 `--web`，命令末尾还可加 WebKit 生成的同组文件路径。该脚本直接读取浮点平面、通道、内嵌原图和独立的 PSB。
- 可选的 `node scripts/verify-brackets.js /path/to/exposures` 读取 [OpenCV 测试集中 Paul Debevec 的 16 张 Memorial 照片](https://github.com/opencv/opencv_extra/tree/8044e5099303044e14312b13557c0da98a379bee/testdata/cv/hdr/exposures)。记录曝光估计、对齐误差、去重影范围以及与给定快门数据输出的差异。外部图片不随项目分发。
