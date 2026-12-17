# Windows 桌面版和 Photoshop 往返实测

## 0.1.0 公开试用版 · 2026-12-17

在 Windows x64 上解压发布用的 `PhotoSuper-Photoshop-Test.zip`，在 Photoshop 27.4.0 运行合成测试。第一轮读取 PhotoSuper 生成的文件。第二轮读取 PhotoSuper 对 Photoshop 另存件编辑后的文件，以及一份新建的 Photoshop 对照稿。自动化关闭交互提示，手动打开时出现的提示需要另行检查。

| 检查 | 首轮 | 返回 |
| --- | ---: | ---: |
| 能编辑、保存、关闭、重开并再次修改 | 53 / 53 | 54 / 54 |
| 已查结构字段与预期不符 | 0 | 0 |
| 16 位通道取整差异 | 2 | 0 |
| 可对照的 8 / 16 位 RGB 和灰度预览 | 40 | 41 |
| 预览有任一像素不同 | 23 | 14 |
| 最大差值超过 2 个色阶 | 1 | 0 |
| 验收页列为需人工复核 | 36 | 27 |

- 首轮 `vector.psd` 有 53 个像素的差值超过 2，最大差值为 8。首轮 `cmyk-16.psb` 和 `lab.psd` 的部分原始通道值相差 1。预览表不含 32 位文档和非 RGB / 灰度文件。
- Photoshop 的 11 种堆栈对照在指定取样点的 RGB 差值均不超过 1。另用[补充脚本](../tests/photoshop-native.jsx)在 Photoshop 内修改并重开 7 份返回稿，曲线、蒙版、多重描边、嵌套智能对象、智能滤镜、图层复合和画板的目标参数均通过[独立读取检查](../tests/check-photoshop-host.py)。
- 运行中曾在路径文字和 Lab 样稿处停滞。上表是重启 Photoshop 后从头完成的两轮结果，前两次中断原因仍未确定。软件间的文字排版、智能滤镜、印刷色彩和时间轴效果需要目检。处理实际文档时请保留源文件。
- 安装版和便携版均通过 WebView2 桌面流程验证。网页版在示例稿上改字、加曲线、画笔绘制、添加蒙版、撤销重做、保存 PSD、重新打开并导出 PNG。独立解析器读到 10 个图层条目、更新后的标题、曲线和像素蒙版。

## 早期构建 · 2026-12-14

2026-12-14 在 Windows x64 使用 Photoshop 27.4.0 和当时的[合成测试包](../validation/photoshop/README.md)完成。两轮测试都在新目录中处理测试副本，自动化通过 COM 调用 ExtendScript，运行期间关闭交互提示，结束后恢复原设置。结果只覆盖这套脚本、样稿和软件版本。是否会出现字体替换、修复、配置文件转换等手动打开提示仍需另测。

### 两轮结果

| 检查 | 首轮 | 返回 |
| --- | ---: | ---: |
| 打开、修改、另存、关闭、重开、确认已保存的修改、再次编辑 | 53 / 53 | 54 / 54 |
| Photoshop 脚本读到的字段与预期不符的文件 | 0 | 0 |
| PhotoSuper 发现原始记录或通道差异的文件 | 15 | 7 |
| 可做 RGB 或灰度预览比对的文件 | 40 | 41 |
| 有任一像素不同的文件 | 36 | 34 |
| 至少有一处超过 2 色阶的文件 | 16 | 11 |

首轮有 40 份分层 PSD / PSB、5 份 TIFF、4 份 Photoshop PDF、4 份特殊模式 PSD。返回包还包含 Photoshop 新建的原生对照稿。脚本修改分层稿的探针图层名和不透明度，对指定文字、智能对象执行额外修改，对特殊模式稿旋转画布。重开后的第二次修改不保存。返回稿由验收页在 Photoshop 另存件上调用 PhotoSuper 内核进行二次编辑，包含单独的修改标记和各样本专属操作。两轮均验证了图层文字修改可以持久化，路径文字样稿的 16 个路径坐标和字号也由第三方解析器读回。

### 需要复核的差异

- 首轮有 10 份 16 位文档的部分通道样本相差 1。返回时有 7 份的新增 `ReturnStripe` 图层出现同量级差异。验收页按原始位深报告，未将它们合并到预览色阶容差内。
- 首轮的 `hdr.psb`、`tiff-hdr.tif`、`hdr-merge.psd` 和 `exr-parts.psd` 有 ICC 配置变化。对 32 位和非 RGB / 灰度的文件没有用 8 位 PNG 代替色彩验证。
- `print-duotone.psd` 的油墨预览记录有 4 个字节相差 1。四份特殊模式稿的 6 个原始版面数组按旋转后的坐标逐样本相同。印刷分色输出未核验。
- 预览比较使用编辑前的文件内嵌合成图和 Photoshop 导出的 PNG，仅限 8 / 16 位 RGB 与灰度。透明处在黑白两种背景下比较，显示范围 0 到 255。溶解与杂色渐变的随机图样仍有明显差异。文字排版、矢量抗锯齿、图案、效果和渐变映射也应放大检查。11 种原生堆栈的单点 RGB 差值都不超过 1，覆盖范围仅为该对照稿的指定坐标。
- 在 `metadata.psd` 中，默认标题和中文译文在两轮中均保留。Photoshop 重存时可能移除自定义图像资源。测量日志和嵌入 EXR 使用 `extn.generatorSettings.photosuper` 额外保存一份，独立读回验证两份样稿的内容相同。单份超过 16 MiB 或写入可能超过文件大小限制时不复制，重要数据请单独保留。

## Windows 应用

使用 [Windows 构建说明](../windows/README.md) 中的 `npm run win` 和 `npm run win:smoke`。测试解压 ZIP 并加载其中的应用，使用真实 WebView2 和文件读写，自动指定合成稿路径及取消操作。通过界面编辑中文、增加图层、发送 Ctrl+S 按键事件、关闭文档、重开并再次编辑。另测路径文字 PSB、多分片读取、字节一致的未改动副本、16 位 PSB 分区转换为 PSD、短写、外部修改目标和取消保存。

另用 Photoshop 打开 Windows 应用保存的中文文字稿、再次编辑稿和路径文字稿，改字后另存再打开并继续输入。路径文字仍沿曲线排列。分区转换的 PSD 在 Photoshop 读到 16 位和 5 个图层。用[只读比较脚本](../scripts/photoshop-check.jsx)核对文字稿，原 4 个图层 ID 均在，新图层 ID 为 5。没有在本轮重新构建 macOS 应用。

直接运行交付目录的 `PhotoSuper.exe` 也打开了文件名含中文和空格的合成 PSD。核对窗口标题后正常退出，输入文件 SHA-256 未改变。另核对 EXE 中的编辑器与离线测试包的 `PhotoSuper.html` 字节相同。

## 7 份返回稿的专项实测

这些文件来自第二轮的 Photoshop 另存目录。先用[专项脚本](../tests/photoshop-native.jsx)在 Photoshop 内直接修改指定参数，另存为新的 PSD，重开检查已保存的值，再修改一次并放弃最后一次修改。然后由 Windows 包打开这 7 个结果，分别新增一层、保存、关闭、重开并再存副本。第二次保存与第一次逐字节相同，原有图层 ID 和名称保留。独立解析器核对下表各项，再用 Photoshop 重新打开 Windows 的 7 份副本，均可继续编辑相应参数。

| 来源 | Photoshop 修改并重开验证的内容 |
| --- | --- |
| adjustments.psd | 蓝色曲线输入 128 处的输出从 147 改为 166 |
| masks.psd | 像素蒙版浓度改到 80%，关闭矢量蒙版，额外通道改名为 Native Alpha |
| multi-style.psd | 第二道描边从 8 改为 9 px，保留第一道描边和两道投影 |
| region-alpha.psd | 打开嵌入的四层 PSD，将 PatchReturn 改名为 NativePatch，不透明度改到 60%，存回父稿 |
| embedded.psd | 智能滤镜的高斯模糊半径由 1.6 改到 2.4 px |
| comps.psd | 切换复合时 Surface 的位置和透明度有变化，第二个复合改名为 Native Alt |
| artboards.psb | 保留两个画板，Tall 画板中的 Twin 图层不透明度改为 60%，另存为 PSD |

该专项独立于 53 / 54 份自动流程，不重复计入通过数。未覆盖外部链接资产或任意第三方智能滤镜。

## 复现

1. 运行 `npm run photoshop-kit`，将 `build/PhotoSuper-Photoshop-Test.zip` 解压到新目录，按[两轮实机步骤](photoshop.md)操作。首次用验收页打开首轮结果后先保存 JSON、下载返回包，在原页面读入第二轮结果，再保存 JSON、导出图文报告。
2. 保留两个完整的 `output/run-…` 目录。使用带有 psd-tools 1.28、NumPy、Pillow、tifffile、imagecodecs、psdtags 和 pikepdf 的 Python 环境在仓库根目录执行下方命令。两个参数依次替换为这两个目录的实际路径。测试不启动 Photoshop。
3. 保留两份 JSON 和图文报告。回到 Photoshop 手工检查各个有差异的样稿，另行记录设备、字体、颜色设置和弹窗原文。

```sh
python tests/check-photoshop-host.py FIRST_RUN SECOND_RUN
```

可选的专项复测需要关闭其他文档，再通过 Photoshop 的「文件 → 脚本 → 浏览」运行 `tests/photoshop-native.jsx`，选择第二轮合成稿的 `saved` 文件夹。脚本会写入同级的新目录 `native-edits-…`。将下列命令中的 NATIVE_EDITS 替换为该目录，WINDOWS_REOPENED 替换为冒烟测试输出目录中的 `reopened` 文件夹。

```sh
python tests/check-photoshop-host.py FIRST_RUN SECOND_RUN --edits NATIVE_EDITS
npm run win:smoke -- --edits NATIVE_EDITS
python tests/check-photoshop-host.py FIRST_RUN SECOND_RUN --edits WINDOWS_REOPENED
```

独立读回共处理 214 个输入和另存文件，按格式检查图层、通道解码、修改标记和所选的关键记录。原生比例尺使用资源 1074 的原始字节核对 25 px 对应 10 mm。对 Photoshop 私有 PDF 流先校验 DEFLATE 结束和长度。首轮有一份私有流在 Adler-32 首个零字节处截断，检查器仅允许校验码正好在此前缀结束。结果与应用的逐通道报告互补，不能证明每个 Photoshop 面板中的每个参数均可编辑。
