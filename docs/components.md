# 单独编辑颜色通道

选中一个像素图层，再打开右侧「通道」。在 CMYK 文件中按 ⌘6 只查看黑版，按 B 画笔绘制。要保留一份当前合成结果，点「复制通道」就能得到独立的 Alpha 快照。用「从通道创建蒙版」可以把分量作为当前层的显示范围。Windows 和 Linux 的快捷键使用 Ctrl。

通道缩略图、画面和直方图显示文档合成分量。画笔和反相只会修改当前像素图层中非全透明的部分。若上方有不透明图层挡住它，先暂时关闭上方图层来检查。

| 模式 | ⌘3 | ⌘4 | ⌘5 | ⌘6 | 支持编辑的位深 |
| --- | --- | --- | --- | --- | --- |
| RGB | 红 | 绿 | 蓝 | | 8、16、32 |
| CMYK | 青 | 洋红 | 黄 | 黑 | 8、16 |
| Lab | 明度 L | a | b | | 8、16 |
| 灰度 | 灰 | | | | 8、16、32 |

用 ⌘L 调色阶、⌘M 调曲线，选择目标色版后调整。CMYK 包括合成和四条独立曲线，Lab 使用 L、a、b。通道混合器可以把任意色版混入其他版，勾选单色时把混合结果放进 K 版。关闭单色后可重新设置输出系数。文件保存为原生调整层。

## 自动化

下面在浅色纸面上加一条 K 版色带，把合成黑版复制到独立通道，再调整黑版曲线。第二份文件只压低明度上限、翻转 b 通道。两个例子都创建新文件。

```sh
node cli/index.js new --width 640 --height 360 --mode CMYK --depth 16 --format PSB --background '#fffcfa' -o press.psb --ops '[
  {"op":"component","id":"$base","action":"fill","index":3,"value":80,"selection":{"x":56,"y":120,"width":528,"height":120}},
  {"op":"channel","action":"add","origin":"component","index":3,"name":"黑版快照"},
  {"op":"adjustment","kind":"curves","curves":{"black":[[0,0],[80,120],[255,255]]}},
  {"op":"adjustment","kind":"channel mixer","settings":{"cyan.black":15,"black.black":90}}
]'
node cli/index.js new --width 320 --height 200 --mode Lab --background '#bc647f' -o lab.psd --ops '[
  {"op":"adjustment","kind":"levels","settings":{"lightness.highlightOutput":204}},
  {"op":"adjustment","kind":"curves","curves":{"b":[[0,255],[255,0]]}}
]'
node cli/index.js inspect press.psb
```

MCP 的 `photosuper_new`、`photosuper_apply` 接收同一组 `ops`。用 `photosuper_inspect` 取得图层 ID 和当前调整参数。`component` 的 `index` 从 0 开始，顺序见上表。`action` 可为 `fill`、`stroke` 或 `invert`。`value` 为 0 到 255 的文件通道亮度，CMYK 中 0 为满墨、255 为无墨。系数的方向与之不同，`cyan.black` 为 15 表示把 K 墨量的 15% 加到 C。`fill`、`gradient`、`strokeSelection`、`bucket` 和剪贴板操作可指定 `target: "component"` 和 `index`。额外的 Alpha 和专色单独用 `target: "channel"` 编号。

## 验证与限制

- `node tests/ink-fixture.js` 生成 CMYK 和 Lab 的 PSD、PSB。安装 psd-tools 和 NumPy 后运行 `python3 tests/check-inks.py`。检查包含分量替换、旋转、附加通道、曲线、色阶、阈值、黑版系数和单色合成。浏览器操作见 [通道流程](../tests/browser.inks.js)，完成后加 `--browser` 检查保存结果。
- [批量生成](../scripts/component-roundtrip.js)和[独立读取](../scripts/verify-components.py)对 816 份文档验证了 3,673,537 个像素和 12,987 个其他通道。其中 633 份修改已有层，183 份新增层测试。8 份固定通道文档未参加这项修改测试。
- 分量编辑保留未修改通道和图层记录。使用 RGB 画笔改变颜色仍可能重新分色。预览依赖配置文件和屏幕色域。专色和总墨量请以实际打样为准。高位深的调整、同时使用多个色彩空间、色相分区和混合模式仍有近似计算。独立解码不能替代 Photoshop 的继续编辑验证。

## 合并文件转分层

在没有原始图层记录的 CMYK 或 Lab 文件中添加调整层、绘制或复制像素时，背景色版从原合成通道读取。透明图像按合成透明度移除白色杂边，Lab 的 a、b 以 128 或 32768 为中性值。透明度为零时保留原存储值。固定转换为 RGB 显示会令多组不同墨量看起来相同，故另对新增背景图层的原始通道进行检查。

`node tests/ink-fixture.js` 和 `python tests/check-inks.py` 还会检查 8 位 PSD、16 位 PSB 的八份合并底图，覆盖有无透明度、添加反相层和在底图只填一个像素。比较底图全部原始色版，并验证未填区域逐值不变。
