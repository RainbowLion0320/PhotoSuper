# 把 Photoshop 文稿带到 PhotoSuper

## 打开模板和继续工作

使用「文件 → 打开文件」读取 PSD、PSB、PSDT，或带有 8BPS 文件头的旧版 PDD。PSDT 在新标签中建立未保存的文稿。保存时按文件里的实际版本选择 PSD 或 PSB。旧版扩展名只用于输入。CLI 和 MCP 的 inspect、apply、large 也按版本读取，输出路径请使用新的 .psd 或 .psb。没有 PSD 数据的同名格式需要原软件转换。

按 Ctrl+Alt+Shift+O 打开最近文件，macOS 使用 ⇧⌥⌘O。键入文件名或上一级目录，按方向键选中后回车，双击也能打开。大稿可以直接选「分区打开」。记录可固定、移除、暂停或清空。暂停会保留已有条目。桌面端本机记录和会话记录各保留 24 项，其中最多各固定 8 项。拖入、文稿浏览器和网页版打开的文件引用仅在本次会话保留。清空记录不改磁盘文件，不影响命名版本或自动恢复。

按 Ctrl+Alt+W 或 ⌥⌘W 逐个关闭文档。智能对象子文档先于父文档关闭。取消会停止处理后面的文档，已经关闭的标签不会自动还原。

CMYK 渐变映射的墨量在 Photoshop 连续回存时可能出现百分位偏差。「存储 PSD 或 PSB 副本」可按需[校正交付副本的渐变墨量](gradient-map.md#为-photoshop-准备-cmyk-副本)，原稿照常保留原始分色字。

## 打开后只看到一块纯色

有些 PSD 和 PSB 的内嵌画面是纯色或透明的，实际图层仍有内容。先检查图层，再决定是否更新预览。

1. 点画布下方的「查看图层画面」。没有提示时，也可以从「文件 → 按图层重建预览」打开。
2. 默认显示从图层重绘的整张图。点「左右对比」并拖动分界线，检查文字、蒙版和图层效果。显示正确就点「使用图层预览」。点「取消」会保留原样。
3. 点画布下方的「另存副本」。保留原稿，用新文件重开核对。应用后也能按 Ctrl+Z 或 ⌘Z 撤销。

![对比紫色占位预览与图层中的月夜图案](preview-rebuild.png)

PhotoSuper 不会因检测到纯色就改写文件。自动提示只检查有独立图层的 8 位 RGB 或灰度文档，画布最多 16,777,216 像素、顶层最多 256 项，抽样可能漏检。缺少合成预览时会提示「生成文件预览」。其他可编辑、有独立图层的普通文档也能手动比较。字体或效果不匹配时应先解决差异，避免把错误的外观存入副本。

自动化可从 `inspect` 和迁移报告的 `previewState` 查看状态。用 `render --recompose` 查看重绘，用 `apply` 的 `[{"op":"rebuildComposite"}]` 更新合成数据。先预演，再输出新的 PSD 或 PSB。该操作不合并图层。相同的操作数组适用于 AI 控制台和 MCP。

## 调整图层与外观副本

Photoshop 能读到合成图时，画面可能看起来正常。重算图层或再次存盘时，个别调整层会变成空像素层。打开「文件 → PSD 迁移检查」可以定位到具体图层，包括隐藏图层和组内图层。修改、撤销、删除或转换模式后，提示按当前文档重新计算。

下表记录 Windows Photoshop 27.4 对 16 种调整层的合成样稿重存结果。表中每行列出会变成空层的类型。其他类型只确认保留图层类型，参数和合成图需另行检查。

| 文档 | 重存时会变成空层的调整 |
| --- | --- |
| RGB 8、16 位 | 本轮未发现 |
| RGB 32 位 | 自然饱和度、反相、色调分离、阈值、渐变映射 |
| 灰度 8、16 位 | 自然饱和度、色相/饱和度、色彩平衡、黑白、照片滤镜、通道混合器、颜色查找、可选颜色 |
| 灰度 32 位 | 灰度 8、16 位所列类型，以及反相、色调分离、阈值、渐变映射 |
| CMYK 8、16 位 | 曝光度、自然饱和度、黑白 |
| Lab 8、16 位 | 曝光度、自然饱和度、黑白、通道混合器、可选颜色 |

遇到[颜色查找的设备链接不匹配](lut.md#cmyk-与-lab-交付)可先从嵌入原表重建配置，再交付分层稿。

### 分层兼容副本

需要把文件交给 Photoshop 用户继续排版时，先保存原稿，再用「文件 → 版本与副本 → 另存分层兼容副本」或 Ctrl+K 搜索「保护调整层」。例如底图上有一层 Photoshop 会清空的调整，最上方是标题。副本把底图和调整一起放入智能对象，标题继续单独编辑。

1. 面板列出需保护的调整层、一起嵌入的图层和上方保留的图层。从最低层到最上方受影响的组或调整层一起处理。剪贴链、链接图层、共用一个智能素材的实例会一起纳入。
2. 选 PSD 或 PSB。可以来回切换「原稿」「副本」「差异 ×8」。数字比较整幅屏幕预览在黑白底上的差异，缩略图保留每个区域的最大色阶差。它不代表印刷版值或 Photoshop 的重算结果。确认后存储副本，当前文档的文件名、保存位置和撤销记录不变。
3. 在 Photoshop 里可以改外层、切换已记录的图层复合或变换对象。智能对象内有原位深的预览层和一份隐藏的调整源稿。**请用 PhotoSuper 编辑内部调整层。** 直接用 Photoshop 重存最里面的源稿仍可能丢失调整。
4. 在 PhotoSuper 双击对象打开原始图层，Ctrl+S 更新父文档和复合预览。再保存父文档。要取回单独的分层文件，在智能对象属性面板点「提取调整源稿」。用「转换为图层」可把当前复合展开，重新产生的调整层仍受原有兼容限制。
5. 「导出内容」始终提取整个嵌入文件。用户在外部改过对象内部的预览后，程序会阻止根据旧记录重建。此时请导出整个对象，分别检查画面和隐藏源稿。若外部软件删除了 PhotoSuper 标记，仍可打开这个标准分层文件，手动找到隐藏的调整源稿。

此选项适用于检测到风险且图层可完整读取的文稿。包含时间轴、帧动画、受保护的复合索引或需要一并嵌入的画板、图层切片时，请按提示先处理相关内容。保留原始图层和多版预览会增加文件体积，仍受普通编辑器的 512 MiB 文件上限和图层内存限制。16 位对齐只改变外层交付副本。嵌入对象能被提取，不能用于隐藏敏感内容。

```sh
photosuper apply master.psd --ops '[]' --protect-adjustments --format PSB --dry-run
photosuper apply master.psd --ops '[]' --protect-adjustments -o layered.psb
photosuper inspect layered.psb
# 假设 inspect 返回的对象编号为 4，smart.adjustmentSource.format 为 psd
photosuper extract layered.psb --id 4 --adjustment-source -o editable.psd
```

MCP 的 `photosuper_apply` 和 `photosuper_new` 接受 `protectAdjustments: true`，对应 `photosuper_extract` 的 `adjustmentSource: true`。与外观合并选项互斥。返回的 `protection` 列出原始风险、实际保护范围、对象编号、内部版本、不同预览数量和读回的屏幕差异。`editContents` 使用内部图层编号。参见[实机修改和重开记录](verification.md#分层兼容副本)。

### 合并外观副本

1. 先保存分层源稿。常规保存保留调整参数和可编辑的图层。
2. 用「文件 → 版本与副本 → 另存外观副本」或按 Ctrl+Shift+S 后选中「外观副本」，确认格式为 PSD 或 PSB。可在快捷搜索中输入「外观副本」。
3. 副本只包含可见合成结果和附加通道，保持源稿色彩模式、位深、透明度和原有色彩配置。原有分层、画板与时间轴请留在源稿。导出副本不更新工作文件路径或保存状态。修改原稿后需重新导出。

命令行示例先试存再交付。MCP 的 `photosuper_apply` 和 `photosuper_new` 使用布尔参数 `appearance`。检查结果的 `compatibility.photoshop` 按图层列出风险，外观副本的 `appearance.photoshop` 保留来源提示。16 位文档可以同时选择 `--photoshop-16`。

```sh
photosuper apply master.psd --ops '[]' --appearance --format PSB --dry-run
photosuper apply master.psd --ops '[]' --appearance -o delivery.psb
```

用 `node tests/adjustment-handoff.js output/adjustment-handoff` 生成测试目录，用 Photoshop 执行 `tests/photoshop-reopen.jsx` 后运行 `python tests/check-adjustment-handoff.py output/adjustment-handoff`。160 种组合中 111 种保留类型、49 种变为空层。另测 3 份含透明度和附加色版的文件。52 份外观副本在交付前逐值保留源合成图。Photoshop 27.4 重存后独立读回 629,797 个通道值，按 0–255 折算，8 位逐值一致，16 位最大差 0.0078 以内，32 位最大差 0.000031 以内。样本覆盖超白高光和已保存选区，8、16 位还包括专色。

## 整理旧稿

1. 用 Ctrl+Alt+O 或 ⌥⌘O 打开文稿浏览器，选择文件或目录。搜索名称，筛查缺少字体、外链和需要复核的图层。TIFF 和 Photoshop PDF 的批量检查只代表所读页面。旧缩略图可能过期，可为 PSD、PSB 另存带预览的副本。
2. 打开文稿，选「文件 → PSD 迁移检查」。查看图层、字体和素材，点记录跳到对应图层。字体名完全匹配、家族匹配、未匹配和无法检查分开显示。替换前核对字重和受影响的文本范围，替换后检查断行。
3. 点「试保存并重开」。程序在内存中保存、读回并对比记录与像素，不会写入磁盘。可导出 JSON 清单或使用像素对照。通过这一步只证明当前内核的往返结果。印刷、文字和高级样式需在目标 Photoshop 再核对。
4. 选「文件 → 打包文档与素材」。可选取原始链接文件，批量重新链接或嵌入，完成后可撤销。打包 ZIP 时补齐所有外链。交给 Photoshop 前完整解压，保持相对路径。PhotoSuper 直接打开该 ZIP 时建立嵌入素材的工作副本。嵌入对象和隐藏图层可能含有未公开的原稿内容。

## 批量迁移

1. 在文稿浏览器选择旧项目目录，按名称、格式或检查结果筛选。点「批量迁移」处理所有命中项，包含其他页的结果。可直接保留原样，也可选择刷新缩略图、补齐原件或导入字体替换方案。
2. 点「运行预检」可先在内存中执行相同的文档处理和校验，查看「只看问题」。点「保存迁移包」写出新的 ZIP。桌面版按块写入同目录临时文件，取消或写入失败会放弃临时文件，同名目标需换用新文件名。中断后请检查磁盘剩余空间。
3. 在 `Projects/` 下按目录查看 PSD / PSB 副本。输入扩展名为 PSDT、PDD 时按文档头确定输出版本。Photoshop PDF 和 TIFF 每页单独处理，支持校验并提取 PhotoSuper 附加的分层原稿。普通 PDF 需另选导入分辨率。文件同名、仅大小写不同或文件名为 Windows 保留名时会自动避让。
4. 根据 `migration.json` 中的输入名、页号和输出名核对。清单含逐份 SHA-256，`ok` 表示本机重开通过，`review` 表示已生成但有待核对的项目，`failed` 对应未生成的文稿或页。大文件只做分区索引检查，必要时可更新预览，未执行整稿字体和外链修改。普通文稿的结构验证不等同于在 Adobe 中验证外观。

### 修复合成预览

默认「保留原预览」。缩略图正确、打开后却显示空白或大块纯色时，先选「仅修复异常预览」并运行预检。需要每份副本都从图层重算时选「全部按图层重绘」。没有可用图层的文档无法靠重绘恢复。重绘结果可能与第三方写入的预览不同，请对照原件。

缺失文字图像时可勾选补绘，默认保留原位置。「移入画布」会移动受裁切的文字，放不下时会等比缩小。先核对本机字体，再决定是否需要调整位置。输出只写入新副本。

```sh
node cli/index.js migrate one.psd two.psb --rebuild-previews flagged --restore-text -o copies.zip
```

将 `flagged` 改为 `all` 可重算全部文档。将 `--restore-text` 换为 `--fit-missing-text` 可移入画布，两个选项互斥。自动化接口的 `rebuildPreviews` 支持 `"flagged"` 或 `"all"`。迁移和单稿 `rebuildComposite` 操作都支持 `restoreText: true` 或 `restoreText: "fit"`。

### 批量保护调整层

预检会标出已知的 Photoshop 重存风险。点开文稿下的提示可看到图层名称、隐藏状态和原因。默认保留原始分层结构。勾选「保护易丢失的调整层」可为有风险的文稿生成[分层兼容副本](#分层兼容副本)，其他稿件仍按普通流程处理。

- 先替换字体、处理素材和修复旧记录，再保护调整层并重开核对。上方不受影响的文字层仍可在 Photoshop 编辑。在 PhotoSuper 双击保护对象可改内部参数。**对象里有可提取的隐藏源稿，交付前请检查保密内容。**
- 无法安全隔离的图层切片、时间轴等会显示「未生成」。需要分区检查的大文档在开启保护时也会跳过。其他页照常继续。可先单独打开问题文稿，按原因处理后再次迁移。
- 未标记的 CMYK 稿优先使用当前会话记住的工作空间，也可在本次迁移时单独载入或清除。桌面端支持「本机配置」，网页版可选择 ICC、ICM、CSF 或已嵌入配置的 PSD／PSB。该选择只用于解释和计算未标记的印版，不会嵌入副本。原本有 ICC 的稿件继续使用自身配置。分层 PDF 和 TIFF 逐页判断。
- 清单中 `summary.atRisk` 统计发现的风险层，包含跳过页里已识别的图层。`summary.protectedAdjustments` 只统计成功输出的保护层。逐页查看 `photoshop`、`workingProfile` 和 `protection`，确认原稿风险、临时工作空间、保护范围和预览差异。检测不到风险也不保证所有 Photoshop 版本都能无损重存。

```sh
photosuper migrate Poster.psb Book.tif --working-profile Print.csf --dry-run
photosuper migrate Poster.psb Book.tif --working-profile Print.csf --protect-adjustments --previews -o Delivery.zip
```

MCP 的 `photosuper_migrate` 对应字段为 `workingProfile`、`protectAdjustments`、`previews`。预检使用 `dryRun: true`，保存时指定新的 `output`。重新迁移旧版 ZIP 前会校验清单与文件哈希。路径均相对于授权工作区。

### 旧版图案

遇到比原稿更锐利的网点或布纹，可从迁移检查进入[旧版图案缩放](patterns.md#旧版图案缩放)，逐层比较原稿与转换预览。只对照不会改稿。转换会保留原图案，并让选中的填充、叠加或描边引用一份新的可编辑图案。若没有其他层再用原图案，交给 Photoshop 前建议另存一份 PAT。

### 旧版形状数据

批量迁移会在副本中补齐[直线形状的箭头开关](vector.md)和缺失的路径形状记录。原件不变，迁移报告中会说明修复内容。

### 智能滤镜旧缓存

打开文稿时会检查滤镜输入范围、32 位 ZIP 压缩方式及浮点有效性。在「批量迁移」中，只有符合修复条件且可编辑的文稿才会在副本里补齐透明边缘或重新编码缓存。源文件不变。若 Photoshop 回存后压缩标记与实际数据不符，只有在原合成图含无效值、旧解码的颜色有效且透明度回到有效范围时才尝试纠正标记。所有图层可用且数值有效时才从图层重建损坏的合成图。迁移报告会列出修复项目，建议在原软件核对外观和滤镜参数。

单独打开后直接保存或只切换 PSD、PSB 格式会保留原滤镜记录。编辑后再保存也可触发修复。命令行和 MCP 的 inspect 结果在发现问题时会列出 `filterRepairs`。

### 从迁移包继续工作

在「文件 → 打开」直接选择该 ZIP，或在文稿浏览器用「选择文件」加入迁移包。选择文件夹时不扫描其他 ZIP。左下角的核对结果列出未生成的项目和校验失败的文稿。双击校验通过的条目即可编辑，另存为新文件。大文件支持包内分区读取，修改后写出完整的 PSD / PSB 副本。清空列表会释放闲置的读取句柄，仍打开的区域标签保留各自的引用。

程序只按 PhotoSuper 的未压缩包结构读取，核对目录、各段边界、清单、CRC32、SHA-256 和文稿签名。外部工具重压过的包请先解压。文稿内容损坏时会跳过对应项，目录或清单损坏时停止读包。校验值不能证明发送人身份。网页版用 [hash-wasm](https://github.com/Daninet/hash-wasm) 增量校验，无法使用 WebAssembly 时回退到 JavaScript。通过桌面文件选择器打开超过 512 MiB 的包时，桌面版使用本机分块校验。

### 校对素材与字体

- 仅从明确选择的素材中按文件名、大小和像素尺寸匹配。同名冲突时比较文件夹末尾的连续目录。不会按文档中记录的路径去读取磁盘或网络。保留共享实例、变换和原始像素缓存。能直接比较的 1∶1 图层还会核对缓存，发现内容不符则保留原链接。变换或滤镜导致无法直接比较时会提示复核。相同文件名、大小和像素尺寸无法证明两个原件完全一致。
- 导入「字体替换」面板导出的 `mapFonts` JSON。按替换后的完整文字层检查字体，已知缺失的字体或字形会使该层保留原记录。桌面端可精确检查本机字形，网页版和命令行可用的信息较少。`fontChecks` 的 `checked` 为 0 表示没有核对字符。删除旧项目之前检查新稿断行、文字效果和智能对象内容。迁移包可能包含作者信息、隐藏图层、嵌入原件和原有外链记录，请按原项目权限保管。

## 迁入一组旧稿时复用字体选择

从「字体」页进入「批量替换字体」，先对照原稿和替换后的字形。选定字重和样式后可将方案导出为 JSON，在其他稿件中导入。方案包含原字体、目标字体名称以及可选的指定字符集合。缺失字体不会在打开或保存时自动改名。详见[文字编辑与批量替换](type.md)。

## 存储

Windows 第一次按 Ctrl+S 选择工作副本，随后按同一快捷键保存到该位置。Ctrl+Shift+S 可切换保存位置或格式，Ctrl+Alt+S 单独生成副本。工作位置只在本次会话有效。发现外部文件有变化，即使长度和时间相同，也会阻止覆盖并要求另存。Mac 和浏览器继续使用各自的存储面板。

普通 PSD、PSB 保存尽量保留原始数据。需要向 Photoshop 交接 16 位 RGB、灰度、CMYK 或 Lab 文件时，可以另存并勾选「对齐 Photoshop 的 16 位色阶」。这会把外层图像、蒙版、额外通道和合成通道的样本转为对应的稳定色阶，每个样本最多变化一个 16 位单位，嵌入对象内部不改。需保留原始测量值时不要勾选。静态 RGB 或灰度 PNG 可选 16 位输出。

图层组展开与折叠属于视图操作，会随其他文档编辑一起保存。仅查看和折叠后存储未编辑文件时，优先保留原稿字节。[分区编辑](large.md)和[本机恢复](recovery.md)有各自的保存范围。

## 本地命令

```sh
node cli/index.js inspect poster.psd --migration --roundtrip
node cli/index.js migrate old/poster.psdt old/book.tif --assets '["design/Art.psd"]' --preset fonts.json --previews --dry-run
node cli/index.js migrate --inputs '["old/poster.psdt","old/book.tif"]' --assets '["design/Art.psd"]' --preset fonts.json --previews -o migrated.zip
node cli/index.js migrate migrated.zip --dry-run
node cli/index.js package poster.psd --links '[{"id":8,"path":"Banner.psb"}]' -o poster-links.zip
node cli/index.js apply rgb16.psb --ops '[]' --photoshop-16 -o rgb16-handoff.psb
node cli/index.js render rgb16.psb --png-depth 16 -o rgb16-preview.png
node cli/index.js large poster.psd --thumbnail -o poster-preview.psd
```

MCP 的 `photosuper_migrate` 接受 `inputs` 路径数组（多份文稿或单个迁移包）、可选的 `assets` 路径数组、`preset` 文件名和 `previews` 开关。二选一使用 `dryRun:true` 或 `output`。需核查返回的 `summary.failed` 和 `summary.review`。读包时，`archive.verified` 为已校验的文稿数，`archive.rejected` 为损坏项，`archive.failed` 为原清单未生成的项目数。命令行与 MCP 返回的压缩包 SHA-256 可用于独立复核。大文件与跨 4 GiB 的目录偏移按 [PKWARE ZIP64 规范](https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT)写入，普通文件按未压缩形式保存。

MCP 可用 `photosuper_inspect` 的 `migration` 和 `roundtrip`、`photosuper_package`、`photosuper_apply` 的 `photoshop16`、`photosuper_render` 的 `pngDepth` 和 `photosuper_large` 的 `thumbnail` 或 `regions`。链接编号来自清单。素材路径须位于运行时所选项目内。

## 原生迁移复验

在 Photoshop 没有打开其他文档时，运行 [photoshop-source.jsx](../tests/photoshop-source.jsx)，选择一个新的空文件夹。脚本创建九份带文字、嵌入对象、剪贴、分组和蒙版的合成 PSD、PSB。以下以 `output/native-source` 为例，目录已由上述脚本初始化。

```sh
node tests/source-migration.js output/native-source
node tests/region-migration.js output/native-source
node tests/feather-fixture.js output/native-source
```

可另跑 [浏览器迁移用例](../tests/browser.source.js) 写出浏览器编辑副本。再次运行同一 JSX，选择原测试文件夹以在 Photoshop 重开，运行下列独立检查。仅在生成了浏览器副本时给第一条命令附加 `--browser`。

```sh
python tests/check-source-migration.py output/native-source
python tests/check-region.py output/native-source
python tests/check-feather.py output/native-source
```

Windows 与 Photoshop 27.4.0 的这组样稿中，CLI 与浏览器生成的 18 份编辑副本均通过原生重开和继续修改。27 份区域副本在 6,885 个指定位置的合成与目标通道样本一致。另有 656 个半径的 32 位羽化阶跃，折算到 0 至 255 后最大误差低于 0.001。12 个带样式、羽化或双重蒙版的分区修改与 Photoshop 重存的差异在改动区域内最大为 1 个色阶。检查覆盖这些样稿和当前版本，不能推断任意字体、插件、颜色配置、外链和历史文件都会产生相同结果。
