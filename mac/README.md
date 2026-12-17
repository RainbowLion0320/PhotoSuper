# PhotoSuper 桌面版

⌘O 可选取 Photoshop 模板和带 8BPS 文件头的 PDD 文稿。⇧⌥⌘O 搜索最近文件，⌥⌘O 打开文稿浏览器，⌥⌘W 依次关闭文档。最近文件以书签和显示名保存在本机应用偏好中。通过“最近使用的文件”暂停记录或清空。文件移动或磁盘离线时，请使用“打开”重新选择。

在 macOS 13 及以上版本安装 Xcode 或其命令行工具，使用 Node.js 22 或更新版本。首次构建在项目根目录运行下列命令。

```sh
npm ci
npm run mac
open build/PhotoSuper.app
```

构建脚本为当前处理器编译 AppKit 外壳，把本地编辑器和图标放进应用包并做临时签名。可将生成的应用复制到「应用程序」目录。运行时使用系统 WebKit，无需开发服务器或 Node。公开分发前还需开发者签名和公证。

## 检查更新

启动后会在后台检查 GitHub 正式版。「帮助 → 检查更新」可手动检查、查看版本说明或关闭启动检查。macOS 桌面版目前从源码构建，点「查看新版」可打开 GitHub 发布页。保存作品后，用新版本源码重新构建应用。更新检查不会下载或替换你的应用。

## 打开和保存

用「文件 → 分区打开大文档」可直接定位 PSD / PSB 中的像素区域。Finder 或普通打开时，应用会先读文件头，超过常规限制时转入[分区编辑](../docs/large.md)。保存全尺寸副本时按范围从原稿复制数据，请保持源磁盘连接并使用新文件名。

可以把文件拖入编辑器，在 Finder 选择「打开方式 → PhotoSuper」，或按 ⌘O 选择多个文件。⌘S 保存当前格式的副本，⇧⌘S 可选 PSD、PSB 或[分层 TIFF](../docs/tiff.md)，⇧⌥⌘W 导出图像。建议先另存副本，确认 Photoshop 重新打开后的结果。支持的 PSB 保持格式、位深和分层，画布与内存限制见[项目说明](../README.md)。按 ⌘W 关闭当前文档，⇧⌘W 关闭窗口。如果仍有未保存的修改，退出时会提醒。异常退出后，可从下面的「版本与恢复」查看最近成功保存的副本。

「文件 → 打开相机 RAW」可多选原稿，批量同步显影参数。勾选「嵌入原稿」可再次调整，详见[相机工作流程](../docs/raw.md)。

按 ⌘K 搜索命令，⌘T 变换图层，⌘I 反相，⌘R 切换标尺。

## 版本与恢复

通过「文件 → 版本与恢复」查看本机副本。默认自动保留最近两份更改，命名版本单独保留。WebKit 进程异常停止后可重新打开最近成功写入的版本。具体范围、位置和删除方式见[版本与恢复](../docs/recovery.md)。

## 颜色设置

在「编辑 → CMYK 工作空间」等对话框中选择「本机配置」，可列出 ColorSync 和 Adobe 标准目录中的 ICC、ICM 与 CSF。要迁移其他机器的设置，选择「载入配置…」，详见[色彩管理](../docs/color.md)。

## 剪贴板

主动拷贝图像时，会把 PNG 交给系统剪贴板。选择粘贴时读取图像，外部图片支持 PNG 和 TIFF。内部副本保留图层结构。最近拷贝可以从[剪贴板历史](../docs/clipboard.md)取回。测试使用独立的 NSPasteboard。

## 选择主体与人物

程序使用本机 Vision 分析缩小的图像副本，详情见[选区与蒙版](../docs/selection.md)。主体和框选对象的系统模型需要 macOS 14 或更高版本。未能识别时可用内置图割。人物模式使用独立的分割和人体检测，不能确认时会提示改用其他工具。构建时也会生成 CLI 和 MCP 可用的 `build/photosuper-vision`。

## 实现与检查

应用仅允许导航到内置编辑器。原生桥接传递用户所选文件和本机图像识别请求，识别接口只接受 PNG 预览数据。通过文件面板读取和保存时按 768 KiB 分片传输，写入同一目录的临时文件，收齐后再改名。保存面板取消、分片缺失或传输失败时不会用不完整的文件替换目标。大文件在编辑器中解码和合成仍受内存限制。

在有图形会话的 macOS 上可使用隐藏的 WebKit 窗口检查桥接和打包页面。此测试覆盖多分片二进制往返、中文文件名、取消和短写。它还检查示例画布和图层面板，通过菜单命令保存 PSD，在编辑器中重新打开，再次保存并核对文件字节。Photoshop 的渲染结果需要另行检验。

```sh
swiftc -parse-as-library -O mac/ColorCatalog.swift mac/Recovery.swift mac/Clipboard.swift mac/FileTransfer.swift mac/VisionMasks.swift mac/tests/Smoke.swift -o build/mac-smoke
build/mac-smoke build/PhotoSuper.app/Contents/Resources/Editor/index.html
codesign --verify --strict build/PhotoSuper.app
```

若要同时检查 Vision，使用具有明确主体的本地图像和一个全新输出路径。在 macOS 14 或更高版本运行 `build/mac-smoke build/PhotoSuper.app/Contents/Resources/Editor/index.html image.png new-check.psd`。
