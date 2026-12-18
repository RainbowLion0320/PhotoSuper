# 发布可在应用内安装的新版本

Windows 安装版和免安装版共用一个正式发布渠道。网页和 macOS 源码版也能读取同一份更新说明。版本检查只查询 PhotoSuper 的公开发布信息，不获取 GitHub 令牌，不发送项目或本地路径。

## 正式发布

1. 统一 `package.json`、根锁文件和 `mac/Info.plist` 的版本。使用三段数字版本，Git 标签在版本前加 `v`。编写 `docs/releases/<版本>.md`。第一行是 `## PhotoSuper <版本>`，用 1 至 8 个以 `- ` 开头的短句写出应用内显示的变化，每条最多 180 个字符。
2. 在 Windows 用 `npm ci` 安装依赖。运行 `npm run win`、`node scripts/build-interop.js`，再依次执行 `npm run win:smoke`、`npm run win:smoke -- --msi`、`npm run win:setup-test` 和 `npm run win:portable-test`。安装测试使用独立标识，免安装进程测试使用临时密钥。
3. 执行 `npm run win:inpaint`，用隔离的 Windows 配置和回环服务检查局部重绘、凭证保存与清除、取消和 PSD 读回。再在有正式签名密钥的 Windows 账户下执行 `npm run release:sign`，运行 `npm run win:updates`。检查生成的 `build/release.md` 与 `build/SHA256SUMS.txt`，此后不要改动产物。只有本地打包需求时，运行 `npm run release:files` 即可，它不会签发正式更新。
4. 将已验证的提交和版本标签推送到公开仓库。用对应标签创建 GitHub Release 草稿。正文使用完整的 `build/release.md`，保留文末的隐藏签名信息。上传清单中的五个文件以及 `SHA256SUMS.txt`。核对 GitHub 的文件名、大小和 SHA-256 后再发布为最新正式版。
5. 发布后执行 `npm run win:updates -- --online`，它会用实际客户端的检查和下载代码核实线上版本，在隔离目录里校验 EXE 与 ZIP，不替换本机应用。再从「帮助 → 检查更新」确认版本号和更新说明。

## 信任和保存

- 发布签名由 Windows 当前用户的 CNG 密钥库完成。私钥不可导出，源码只包含 `app/update-key.json` 中的 RSA 公钥。项目签名用于验证更新，Windows Authenticode 证书签名另行处理。
- 发布机器变更前应先规划密钥迁移或轮换。签名工具会拒绝缺失或不匹配的密钥，不会临时生成新密钥。丢失签名权限后，旧客户端不能直接信任另一把密钥。此时需通过经过独立核验的手动安装包引入新公钥。
- 自行分发的派生项目应改用自己的发布地址、安装标识和签名公钥。仅在独立的首次建钥环境中运行 `windows/updates/sign.ps1 -Initialize`。脚本拒绝覆盖已有公钥。不要在上游版本更新时重新初始化。
- GitHub 最新正式版的正文中包含签名摘要。Windows 在接口不可用时也能取同一版的 `PhotoSuper-Update.json`。应用先验证签名、产品、版本和文件摘要，仅允许升级到更高的正式版本。下载路径由客户端按固定格式构造。安装前再校验 Windows 文件大小和 SHA-256。
- 浏览器只能由用户另行下载 HTML。macOS 桌面版需要从源码构建。两者都不会替换正在编辑的文件。
