# PhotoSuper · Windows x64

运行需要 64 位 Windows 10 或 11、.NET Framework 4.8 和 Microsoft Edge WebView2 运行时。无需安装 Node 或启动服务。当前测试版未做代码签名。可在 PowerShell 中用 `Get-FileHash .\PhotoSuper-Windows-x64.msi -Algorithm SHA256` 对照发布页的 `SHA256SUMS.txt`。校验便携版时把文件名换为 `PhotoSuper-Windows-x64.zip`。

- 安装版双击 PhotoSuper-Windows-x64.msi。默认安装到 %LOCALAPPDATA%\PhotoSuper\Desktop，为当前用户添加开始菜单快捷方式及「打开方式」候选项，保留默认应用。从 Windows 设置卸载后仍保留 %LOCALAPPDATA%\PhotoSuper 内的恢复记录、最近项目和偏好。
- 免安装版将整个 ZIP 解压到本地文件夹，双击 PhotoSuper.exe。程序与同目录的 DLL 一起使用，移动时请一起移动。

## 颜色设置

在「编辑 → CMYK 工作空间」等对话框中点「本机配置」，可选用 Windows 系统颜色目录和 Adobe 公用目录中已安装的配置。其他 ICC、ICM、CSF 及包含嵌入配置的 PSD、PSB 用「载入配置…」选择。详见[色彩管理](../docs/color.md)。

## 打开与保存

- 可将多个文件拖到 PhotoSuper.exe，或从资源管理器选择「打开方式」。同一 Windows 用户、会话和程序位置复用一个窗口。新文件会排队打开，在对话框处理完毕后进入新标签，不会覆盖未保存的文档。

- PSDT 模板打开为未保存的副本。兼容带 Photoshop 文件头的旧版 PDD。首次存储使用 PSD 或 PSB，模板文件不会作为保存目标。
- Ctrl+Alt+Shift+O 搜索最近文件，可固定、移除、暂停和清空。本机记录由当前用户的 Windows 数据保护 API 加密，保存在 %LOCALAPPDATA%\PhotoSuper\Recent.bin。重开文件后需重新选择工作副本的位置。Ctrl+Alt+W 按顺序关闭所有文档。

- 可以在资源管理器中通过「打开方式」选择 PhotoSuper.exe，或把文件拖到程序图标上。应用内按 Ctrl+O 可多选，按 Ctrl+K 查找命令。超过普通画布限制的 PSD 和 PSB 会进入分区打开。
- 第一次按 Ctrl+S 选择 PSD 或 PSB 工作副本，之后再按会更新同一副本。文件在外部被修改、删除或替换时，请用 Ctrl+Shift+S 选择新位置。Ctrl+Alt+S 单独存储副本。Ctrl+Alt+Shift+W 导出图像。修改嵌入对象后用 Ctrl+S 更新父稿，再保存父稿。
- Ctrl+Alt+O 打开文稿浏览器，查看 PSD、PSB、TIFF 和 Photoshop PDF。用「文件 → PSD 迁移检查」定位字体和链接，试保存并重开。用「打包文档与素材」收集外链或改为嵌入。
- 「分区打开大文档」支持分层编辑。可在「存回大稿」中点「暂存并编辑下一处」，最后保存一份包含所有区域修改的新文件。暂存仅限当前会话。
- 双击示例的 Dolomiti 修改文字，Ctrl+Enter 确定。Ctrl+Z 撤销，Ctrl+Shift+Z 重做。关闭窗口时若仍有未保存的修改，程序会请你确认。
- 「文件 → 版本与恢复」可恢复上次中断的多份草稿。新版本在 %LOCALAPPDATA%\PhotoSuper\Recovery，工作区设置和旧版本在 %LOCALAPPDATA%\PhotoSuper\WebView2。副本包含图层原始数据，存储未加密。请另外保存重要文件。
- 本机文件由 Windows 对话框选择。分片写入同一目录的临时文件，收齐并刷盘后才替换目标。大文档分区编辑期间请保持原稿可读。
- 使用与网页版和 Mac 版相同的编辑内核。依赖 Apple Vision 的识别功能仅适用于 Mac。文字、智能对象、混合、色彩等仍需在目标版本的 Photoshop 复查。不要用生产原稿作为测试副本。

- 「文字 → 批量替换字体」按字形核对原稿字体，显示替换前后预览，可选择只替换缺字。Windows 通过 DirectWrite 读取字体名称、字重、样式和字符覆盖范围，不复制字体文件。安装新字体后可在面板里点击「读取本机字体」重新检查。

## 从源码构建

在项目根目录使用 Node.js 22 或更高版本、.NET 8 SDK 和 .NET Framework 4.8 开发包，执行 npm ci、npm run win。首次构建还需要从 NuGet 还原指定版本的 WebView2 SDK、WiX SDK 与中文界面扩展。产物在 build/PhotoSuper-Windows-x64 目录和同名 ZIP、MSI 及各自的 SHA-256 文件内。若仅需便携版，执行 npm run win:portable。运行 npm run win:verify-msi 可校验安装表、免安装解包与两种发行包的逐文件哈希，npm run win:smoke 从 ZIP 检查打包程序。改用 npm run win:smoke -- --msi 可在隔离的 MSI 解包目录里跑相同用例，两者都需要 Windows 桌面会话。

两种包的测试都会在 WebView2 中把 PSD 标题转换成智能对象，打开内嵌 PSB 改字，按保存更新父稿，关闭并重新打开。再拆回可编辑图层，撤销、重做并改字后重开。除窗口操作外，脚本还会检查原稿字节、子稿范围、文字坐标及隐藏备份中的原始 PSB。

若已完成 Photoshop 两轮合成稿测试和 tests/photoshop-native.jsx 专项验证，可运行 npm run win:smoke -- --edits NATIVE_EDITS。将 NATIVE_EDITS 替换为新生成的 native-edits 目录路径。程序会在独立目录中打开这 7 份样稿，新增图层并保存、重开，详见源码中的 docs/windows-photoshop.md。
