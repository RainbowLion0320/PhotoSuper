# 键盘快捷键和菜单

点击菜单名展开，再点同一个菜单名或点空白处收起。展开后可直接把鼠标移到另一个菜单名。带箭头的项目可单击展开，再点一次收起。两边有足够空间时也可以悬停展开。小窗口里用单击进入子菜单，点「返回」回到上一级。

默认按 F10 打开「文件」菜单。如果你给 F10 指定了其他命令，按键会执行你指定的命令。上下键选命令，左右键切换菜单或进出子菜单，Home / End 到第一项或最后一项，Enter 执行。Esc 每次收起一层菜单，保留画布选区。找不到熟悉的命令时按 Ctrl+K（Mac 用 ⌘K），直接输入名称。

![图层菜单和排列、编组与链接子菜单](editor-menu.png)

## 自定义

在「编辑 → 键盘快捷键」按名称、命令 ID 或当前键位查找。选中项目，点「录入快捷键」，按组合键后点「分配」。一个命令最多保留 12 组按键。单击已有按键旁的 × 解除绑定。Esc 取消录入，关闭整个窗口会放弃未应用的修改。

- 「键盘快捷键」使用 ⇧⌥⌘K，「菜单」使用 ⇧⌥⌘M。Windows 将 ⌘ 和 ⌥ 换为 Ctrl 和 Alt。
- 多个工具共用同一个字母时，默认按 Shift 加该字母轮换。取消勾选「用 Shift 切换共用键的工具」后直接按字母轮换。非工具出现冲突时可查看会被解除绑定的命令，再决定是否替换。
- 在「菜单」选项卡调整显示和颜色。打开已精简的编辑器菜单，点击「显示所有菜单项」可以临时找回项目。快速查找也保留隐藏命令。Mac 原生菜单同步已注册命令的可见性和首个可表示的 Command 组合键。颜色显示在编辑器菜单里。
- 应用后保存在本机。按键设置和[工作区](workspace.md)分别管理，切换工作区不会覆盖自定义键位。导出 JSON 可换机保留颜色、隐藏项、工具切换方式和键位。HTML 速查表可以打印。设置不会进入 PSD，取消和恢复默认只影响设置。

## 与 Photoshop 互换

载入 UTF-8 的 KYS 4 文件后先展开摘要检查未知命令和冲突，确认后再应用。支持按静态命令 ID、工具键和部分动态滤镜映射，处理同一命令的多个键位。导入值与默认键冲突时优先使用导入值。导入文件内不同命令占用同一个组合键时，这组按键暂不分配，并列出受影响的命令。对照 [Adobe 快捷键设置说明](https://helpx.adobe.com/photoshop/using/customizing-keyboard-shortcuts.html) 复核需要的工具和对应菜单。

导入后的原始 KYS 只在本机方案中留存。未改动导出 KYS 时保留原字节，改动后尽量只替换目标记录。第三方脚本名、未知插件和任务区记录按原始设置保留，PhotoSuper 不执行它们。原始文件可能含路径和个人标识，分享前请检查。JSON 不包含上述原始内容。

KYS 无法携带全部 PhotoSuper 设置，导出时会报告无法写入的键位。建议以目标电脑从 Photoshop 保存的 KYS 为底稿，另存新文件，在 Photoshop 里新建副本方案后检查。尚未验证 Adobe 实机导入。不同语言键盘上的符号可能冲突，某些功能键、操作系统和浏览器保留键、动作快捷键或局部工具手势可能优先。Mac 的 Control 和 Windows 的 Ctrl 不完全等价。菜单颜色不写入 Photoshop 的 MNU 文件。

## CLI 和 MCP

```sh
node cli/index.js shortcuts --query palette
node cli/index.js shortcuts --settings '{"bindings":{"palette":["Mod+K","F11"]},"colors":{"new":"green"}}' -o keys.json
node cli/index.js shortcuts keys.json --settings '{"platform":"mac","format":"kys"}' --dry-run
node cli/index.js shortcuts keys.json -o summary.html
```

MCP 使用 `photosuper_shortcuts`。空参数返回设置说明，`query`、`offset` 和 `limit` 可分页查看命令。Mod 表示 Mac Command 或 Windows Ctrl。传入 `settings.bindings` 会替换指定命令的全部按键，空数组解除绑定。默认遇到冲突就停止，明确指定 `settings.replace=true` 才取代其他绑定，结果的 `displaced` 记录受影响的命令。`hidden` 替换整个隐藏列表，`colors` 按项更新。输出必须使用新路径。命令不会更改运行中的编辑器设置。

## 验证

运行 `node --test tests/shortcuts.test.js`，在 [浏览器流程](../tests/browser.shortcuts.js) 完成后用 `python3 tests/check-shortcuts.py` 独立解析三份导出文件。另用六份公开配置测试 Mac、Windows 及多语言命令名，原样导出均逐字节相同，单独修改“新建”后由 Python ElementTree 独立读回，其他 1,184 个顶层元素均未改变。参考 [样本 1](https://github.com/TaranVH/2nd-keyboard/blob/8ff18b9b5f041e6b22ebc9dbae096b5405b8b7a2/Settings_and_shortcuts/Taran_PS_keys_2020-12.kys)、[样本 2](https://github.com/Limegrass/configs/blob/b9b66a7e00f072b9628da2594d79091517066ef0/apps/photoshop/keys.kys)、[样本 3](https://github.com/ol416/Adobe_Script_Collection/blob/40567601831db4831b8758ef2cc9469066747782/Photoshop_config/Photoshop%20%E9%BB%98%E8%AE%A4%E5%80%BC%20%E6%8B%B7%E8%B4%9D.kys)、[样本 4](https://github.com/ol416/Adobe_Script_Collection/blob/40567601831db4831b8758ef2cc9469066747782/Photoshop_config/%E6%88%91%E7%9A%84%E5%B7%A5%E4%BD%9C%E5%8C%BA%20%EF%BC%88%E5%B7%B2%E4%BF%AE%E6%94%B9%EF%BC%89%20%E6%8B%B7%E8%B4%9D.KYS)、[样本 5](https://github.com/ichiyonnana/dcc_env/blob/a79da286965a3a052ac1efe11709293faba187f7/Photoshop/phothoshop_20250630.kys)、[样本 6](https://github.com/motionkartik/Essentials/blob/9e0ac9c22c1b6ed79cb9dfd4c2a4b82072bed609/K_Shortcuts_Nov_2024/Kartik_PS_Keys_Mac_v01.kys)。另有一份[残余内容超出 XML 根节点的样本](https://github.com/jm3/dotfiles/blob/539c3872db2f07d0cb98e8ebf538cc56df831c7e/osx/photoshop/Keyboard%20Shortcuts/jm3-photoshop-shortcuts.kys) 在第 380 行被拒绝。第三方原件均未收入仓库。
