# PhotoSuper · Windows x64

**[下载安装包](https://github.com/RainbowLion0320/PhotoSuper/releases/latest/download/PhotoSuper-Windows-x64.exe)**，双击 `PhotoSuper-Windows-x64.exe`，点「立即安装」。完成后点「打开 PhotoSuper」。第一次可以双击示例海报上的 Dolomiti，输入新标题，按 Ctrl+Enter 确定。

![PhotoSuper 的 Windows 安装首页](../docs/windows-setup.png)

- **更改位置**　点「安装选项」，选择文件夹或勾选桌面快捷方式。选错位置可点「恢复默认」。应用默认装在 `%LOCALAPPDATA%\PhotoSuper\Desktop`，仅为当前用户添加开始菜单快捷方式和「打开方式」候选项。原来的默认应用保持不变。
- **从 0.1.2 或更早版本升级**　保存作品并退出，双击新安装包，点「立即更新」。可以直接从 0.1.0 升级，无需卸载。旧免安装版请将新版 ZIP 完整解压到新文件夹。
- **修复**　再次打开同一版本安装包，点「修复安装」。若安装包已删除，可从 Windows 设置的「已安装的应用」或「应用和功能」找到 PhotoSuper，选择「修改」。
- **卸载**　在 Windows 设置中选中 PhotoSuper，点「卸载」。核对后点「确认卸载」。作品、最近项目、偏好设置和自动恢复记录会保留。误进卸载页时按 Esc 或点「取消」。
- **免安装**　也可以[下载 ZIP](https://github.com/RainbowLion0320/PhotoSuper/releases/latest/download/PhotoSuper-Windows-x64.zip)，完整解压后双击 `PhotoSuper.exe`，移动时保留整个文件夹。

![确认卸载时会列出移除和保留的内容](../docs/windows-uninstall.png)

需要 64 位 Windows 10 或 11、.NET Framework 4.8 和 Microsoft Edge WebView2 运行时。安装器提示缺少 WebView2 时，点「前往微软下载」，安装好后回到原窗口点「重新检查」。编辑器可离线使用，无需登录、Node 或本地服务。

从「编辑 → 局部重绘与智能消除」可用本机消除、外部 AI 或 [手动交换 PNG](../docs/inpaint.md)。外部服务可能收费。密钥默认仅本次使用。选择「记在本机」后，Windows 用当前用户的 DPAPI 加密存储，安装版和免安装版共用本机配置。卸载会保留偏好设置，需要删除的请先到「AI 重绘 → 服务设置」为每个已保存的服务点「清除」。

当前试用版没有代码签名。请从[项目发布页](https://github.com/RainbowLion0320/PhotoSuper/releases/latest)下载。可在 PowerShell 中用 `Get-FileHash .\PhotoSuper-Windows-x64.exe -Algorithm SHA256` 与发布页的 `SHA256SUMS.txt` 对照。校验便携版时把文件名换为 `PhotoSuper-Windows-x64.zip`。

## 检查更新

从 0.1.3 开始，启动后会在后台检查新版。出现提醒时，可以点「查看详情」阅读更新内容，点「稍后」继续工作，或点「立即更新」。帮助菜单上的小圆点表示还有可用更新。

- **手动检查**　点「帮助 → 检查更新」，或按 Ctrl+K 搜索「更新」。已是最新版本时，可展开「本版更新内容」。
- **立即更新**　有未保存的作品时先逐份确认保存。取消保存就停止更新。下载时会显示进度，可以随时取消下载。文件校验通过后程序会自动更新并重新打开。通过「最近使用的文件」继续编辑。
- **保留原来的用法**　安装版保留原安装目录、快捷方式选择、设置和恢复记录。免安装版只更新本目录里的程序文件，不会变成安装版。目录只读或文件被占用时，关闭占用程序后重试，或将新版 ZIP 解压到新目录。
- **离线使用**　启动检查失败不会弹窗，也不会影响编辑。要关闭自动检查，在「帮助 → 检查更新」取消勾选「启动时自动检查更新」。手动检查仍然可用。

检查时仅向 GitHub 请求公开版本信息，不会附带文档、文件路径或图像。只有点击更新后才会下载程序。应用使用内置公钥验证更新信息，再核对文件大小和 SHA-256。校验失败时不会运行下载文件。

![在帮助菜单中检查当前版本并展开更新说明](../docs/windows-update.png)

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

使用 Node.js 22 或更高版本、.NET 8 SDK 和 .NET Framework 4.8 开发包。在项目根目录依次执行 `npm ci` 和 `npm run win`。首次构建会从 NuGet 还原锁定版本的 WebView2 SDK、WiX SDK 和 BootstrapperApplicationApi。

| 命令 | 结果 |
| --- | --- |
| `npm run win` | 生成 `build/PhotoSuper-Windows-x64.exe`、便携目录、ZIP 和校验值 |
| `npm run win:portable` | 只生成便携目录和 ZIP |
| `npm run win:setup-preview` | 在 `output/setup-preview/current` 渲染原生安装与维护窗口，并检查主要按钮、默认操作和文案边界 |
| `npm run win:verify-msi` | 从最终 EXE 提取安装界面和内置 MSI，核对版本、快捷方式、注册范围及所有程序文件的 SHA-256，不安装产品 |
| `npm run win:setup-test` | 真实安装并移除随机标识的测试副本，检查升级、修复、取消、重装、中文目录、快捷方式、降级保护、卸载及作品保留 |
| `npm run win:smoke` | 从 ZIP 启动隔离的编辑器测试 |
| `npm run win:updates` | 对签名后的产物测试错误签名、下载地址、文件校验、准备更新和锁定文件回退 |
| `npm run win:portable-test` | 用独立密钥和两个临时程序验证免安装进程交接、自动重启和作品保留 |
| `npm run win:smoke -- --msi` | 在 EXE 内置安装内容的独立解包目录中跑相同测试 |

除便携构建外的检查请在 `npm run win` 后按需依次执行。Windows Installer 同时只能处理一个安装事务。界面和编辑器测试需要桌面会话。安装测试把图标、注册项和快捷方式定向到独立测试位置，报告在 `output/PhotoSuper-Test-*/`。如需使用已发布的旧版程序，执行 `npm run win:setup-test -- <0.1.0 或 0.1.1 的 ZIP 路径>`，脚本会核对原发布包的哈希。默认用当前文件模拟旧版。可用 `npm run release:files` 汇总本地构建。正式版还需按[更新发布说明](../docs/updates.md)签名验证。内部 MSI 由安装器管理，请直接分发 EXE。


两种包的测试都会在 WebView2 中把 PSD 标题转换成智能对象，打开内嵌 PSB 改字，按保存更新父稿，关闭并重新打开。再拆回可编辑图层，撤销、重做并改字后重开。除窗口操作外，脚本还会检查原稿字节、子稿范围、文字坐标及隐藏备份中的原始 PSB。

执行 `npm run win:performance` 可用便携包复测 1080p 和 4K 两份合成稿。脚本使用独立的 WebView2 目录，记录拖动、画笔、橡皮擦和保存用时。与旧版对比时请先核对输入文件、窗口、鼠标路径和输出文件，详见[性能复测说明](../docs/performance.md)。

若已完成 Photoshop 两轮合成稿测试和 tests/photoshop-native.jsx 专项验证，可运行 npm run win:smoke -- --edits NATIVE_EDITS。将 NATIVE_EDITS 替换为新生成的 native-edits 目录路径。程序会在独立目录中打开这 7 份样稿，新增图层并保存、重开，详见源码中的 docs/windows-photoshop.md。
