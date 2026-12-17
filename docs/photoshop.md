# 在 Photoshop 里检查 PSD 往返

## 不依赖个人图稿的双向验收

在[发布页](https://github.com/RainbowLion0320/PhotoSuper/releases)下载 `PhotoSuper-Photoshop-Test.zip` 并完整解压，或按[测试包说明](../validation/photoshop/README.md)从源码构建。解压后包含两轮所需的脚本、清单、PSD、PSB、分层 TIFF、Photoshop PDF、离线验收页和对应版本的编辑器。运行测试包无需 Node.js 或网络。报告列出宿主版本、已执行步骤、未检查字段、发现的差异和可选的人工备注。

1. 在 Photoshop 的「文件 → 脚本 → 浏览」里运行 [Run.jsx](../validation/photoshop/Run.jsx)。它仅对新目录下的测试副本进行操作，同时让 Photoshop 自己做一份对照稿。
2. 用浏览器打开 `Review.html`，选择新生成的 `output/run-…` 目录。检查两张预览图、放大差异和结构记录。点开文件可填入弹窗原文或手动验证结果。保存检查结果 JSON，再下载并解压返回包。
3. 在 Photoshop 跑返回包中的 `Run.jsx`，在同一验收页中点「换个文件夹」读第二个结果目录并保存第二份 JSON。当两轮输入匹配时，点「导出双向图文报告」可将两轮预览、差异图和备注保存在一个离线网页中。请保留两个 `run-…` 目录。返回包内的 PSD、PSB、分层 TIFF 和 Photoshop PDF 由验收页用 PhotoSuper 编辑内核修改并回读。
4. 若执行中断，同一个验收页也能读取新脚本在 `checks` 下写出的逐份记录。遗漏的稿件会明确标成未完成。它不会自动继续测试，重新运行会创建新的结果目录。
5. 在报告里搜索「手绘」「双投影」「分区」「焦点堆叠」「颜色查找」「杂色渐变」可看到这些稿件的预期修改。展开对应行，按提示在 Photoshop 内部检查可编辑性，将结果记录在备注中。
6. 要用最新源码复测，可运行 `npm run photoshop-kit`，解压 `build/PhotoSuper-Photoshop-Test.zip` 到新目录。维护者在新一轮交接时加 `-- --refresh-offline` 可刷新离线测试快照。两份单文件 HTML 由本仓库源码、依赖和许可说明生成。

Windows 上 Photoshop 27.4.0 的两轮结果、独立读回命令、色阶差异及自动化限制见[实测记录](windows-photoshop.md)。

## 检查自己的 PSD 或 PSB

[photoshop-check.jsx](../scripts/photoshop-check.jsx) 让桌面 Photoshop 自己读取原稿和编辑副本，生成一份本地 JSON 报告。脚本不保存 PSD，不改图层，也不主动上传报告。它在每次读取后关闭自己打开的文档并放弃保存。

**验证状态**　在 Windows 的 Photoshop 27.4.0 中用合成文字稿和 Windows 版 PhotoSuper 重开编辑后的副本运行过对照脚本。自动测试预先给定了文件路径，识别出新增图层、文字和边界的变化。文件选择、弹窗、其他版本与私人稿件请单独验证。

### 运行方法

1. 保留原 PSD，用 PhotoSuper 将改过的工程另存为一份独立 PSD。记录准备验证的修改，例如“只重命名图层 24，并在顶层加入一张图片”。
2. 在支持 ExtendScript 的桌面 Photoshop 中，先确认这两个文件都已关闭。用「文件 → 脚本 → 浏览」运行 [photoshop-check.jsx](../scripts/photoshop-check.jsx)。参见 [Adobe 的脚本运行说明](https://helpx.adobe.com/photoshop/using/scripting.html)。
3. 依次选择原 PSD、编辑副本和一个尚不存在的 JSON 文件名。中途取消会结束检查。脚本不覆盖已存在的报告。
4. 留意打开时出现的字体替换、外部链接、色彩转换、数据修复、栅格化和不兼容警告。若出现这些提示，请先记录原文。脚本不会自动捕捉它们。
5. 对照预期修改检查报告。报告可能含有**完整文字原文、图层名和文件名**，公开前请脱敏。PSD 文件本身也可能保留缩略图、历史信息或隐藏图层。

### 如何看报告

| 字段 | 检查内容 |
| --- | --- |
| `original.document` 和 `edited.document` | 宽高、分辨率、颜色模式、位深、通道数和配置文件 |
| `original.layers` 和 `edited.layers` | 自上而下的图层树。组下有 `children`，组内序号 `index` 从 0 开始 |
| `differences.documentFields` | 发生变化的文档属性名 |
| `addedIDs`、`removedIDs`、`changed` | 位于 `differences` 内。按图层 ID 比较，给出新增、消失的 ID 及改变的字段 |
| `ambiguousNames` | 图层 ID 缺失或重复，需在两棵树中人工核对 |
| `summary.unreadableDescriptors` | 无法取得完整描述数据的图层数量，蒙版、样式等可能无法判断 |

`null` 表示读取不到或不适用。不要把它当成“没有蒙版”。加入一个顶层图层可能导致其他图层的 `index` 全部变化。软件重建 ID 时，报告可能把同一图层标为删除和新增。单看差异数量不能判断是否兼容。

## 交付前的人工复核

- 用相同字体、外部链接及颜色配置重新打开副本。比较原稿与副本中本应相同的区域，重点看边缘、混合、透明度、色差与剪贴关系。
- 复制一份验收用副本。用文字工具修改一个字，确认行距、字形、路径、样式和段落仍正常。报告中的单个字体与字号无法反映混排的全部信息。
- 分别检查智能对象内容与链接、智能滤镜参数、像素与矢量蒙版、调整图层、图层样式、画板、图层复合及额外通道。报告只采集部分属性，不验证嵌入文件、蒙版像素和全部参数。
- 对验收用副本执行一次 Photoshop 保存，关闭后再打开并复查。把 Photoshop 版本、系统、字体、预期修改与差异记录在一起。只在有权公开样本时提供测试文件。
