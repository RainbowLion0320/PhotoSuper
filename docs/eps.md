# Photoshop EPS 与 DCS 分色

## 读图与交接

在「文件 → 打开」选择 EPS、单文件 DCS 或一套分色 ZIP。分文件的 DCS 1.0 或 2.0 需要将主文件与完整的本地 EPS 分色文件打到同一个 ZIP。文件名不能重复。软件只在内存里查找包内同名项，不按原稿内容查找磁盘文件，也不执行原稿中的 PostScript。扩展名为 `.dcs` 时根据文件头区分印刷稿和相机 RAW。

Photoshop EPS 可直接提供原始像素、分辨率、ICC 和剪贴路径。单纯的矢量 PostScript 缺少这份像素数据。有内置 TIFF、EPSI 预览时，打开前会提示预览尺寸，只生成单独的预览文档。高质量矢量置入建议用 [PDF 兼容文件](pdf.md)。

单文件 EPS 可作为智能对象置入 PSD。未改动时可从智能对象提取原件。双击编辑内部内容并更新父文档后，该对象改用支持图层的 PSD。原 EPS 的外部链接或 PostScript 程序不会翻译为图层。需要保留它们时，请先提取原件。

## 印前预检

1. 在「文件 → 更多存储格式 → 存储 EPS / DCS 副本」选择格式，也可用 ⇧⌘S 进入。当前文档仍保存图层，印刷副本合并可见内容并垫白。需要接着编辑时请另存 PSD 或 PSB。
2. 保留四色和专色时选 DCS 2.0。选择二进制、十六进制或 ASCII85。可附加 TIFF 彩色预览或 EPSI 灰度预览。普通 EPS 可选择灰度、RGB 或 CMYK 的 JPEG 有损压缩。需要降低位深或转换颜色模式时，界面会列出目标并要求确认。
3. 点「预检成稿与色版」，程序会实际编码并读回副本。切换到单独色版检查覆盖范围。黑色为满墨，白色无墨。保存时复用这份已核对的副本，修改编码参数会清除预检结果。
4. CMYK「总墨量」可在 0–400% 间调整提示上限。请按印厂的纸张、油墨和工艺要求设置。默认的 300% 只作界面初始值。红色表示预览区域内至少有一个像素超过指定总墨量。峰值、坐标、超限数量和比例按全分辨率 CMYK 样本求和，坐标从左上角零开始，不含专色。检查范围为剪贴前整张矩形像素。
5. 专色合成图用替代颜色近似模拟。印刷交接应核对每张印版、印厂打样和分色设备输出。保存 ZIP 时请解压并保持文件名和相对位置。

| 格式 | 印刷内容 | 注意事项 |
| --- | --- | --- |
| EPS | 位图、8 位灰度、RGB、Lab 或 CMYK | 仅输出合成像素。额外通道不会成为印版 |
| DCS 1.0 | 青、洋红、黄、黑 | ZIP 内的四个分离文件，含专色的稿件请用 2.0 |
| DCS 2.0 | CMYK 与专色，或多通道中的专色 | 可内嵌，也可用 ZIP。双色调转换时以油墨曲线拆分 |
| 原文件 | 整个 EPS、DCS 或 ZIP | 只用于未经修改的原件，包含其元数据与 PostScript 指令 |

普通导出默认保留可用的颜色配置、命名路径和剪贴路径。默认不写个人文件信息。选中「保留文件信息」时可能包含 GPS。选区或蒙版只有在 DCS 2.0 明确选择「把其他通道也制成印版」后才会参与分色，可能包含私有信息。多通道稿应先核对各版的名称、显示颜色和意义。

## CLI 和 MCP

```sh
node cli/index.js new --width 320 --height 180 --background '#296e96' -o art.psd
node cli/index.js eps art.psd --settings '{"format":"dcs2","convert":true}' --proof total --ink-limit 280 --dry-run
node cli/index.js eps art.psd --settings '{"format":"dcs2","preview":"tiff","convert":true}' -o plates.eps
node cli/index.js eps plates.eps
node cli/index.js eps plates.eps --settings '{"format":"dcs2files","encoding":"ascii85"}' -o plates.zip
node cli/index.js apply plates.zip --ops '[]' -o recovered.psd
node cli/index.js eps plates.eps --settings '{"original":true}' -o identical.eps
```

`photosuper_eps` 的 `input` 单独使用时读取标题、合成图与色版目录。`ops` 可先执行共享文档操作。`dryRun: true` 返回各版统计和 MCP 图片，`proof` 可以是 `composite`、`total` 或从零起算的色版索引，`inkLimit` 用百分数。`output` 仅允许写入新路径。`expect` 可设为输入文件的 SHA-256。AI 会把稿件中的文字和文件名作为数据处理。

`settings` 可指定 `format` 为 `eps`、`dcs1`、`dcs2` 或 `dcs2files`，`encoding` 为 `binary`、`hex`、`ascii85` 或 `jpeg`，`preview` 为 `none`、`epsi` 或 `tiff`。`quality` 仅用于 JPEG。支持 `profile`、`clip`、`resolution`、`metadata`、`convert`、`includeChannels`。`original: true` 单独使用才表示原样复制。生成的 `verified` 为重新读回并按字节核对的通道数，JPEG 的该项固定为零。

## 范围和依据

解析以 [Adobe 的 Photoshop 文件格式规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) 中的 `%ImageData`、`%BeginPhotoshop` 与高精度边界为基础。支持行交错、像素交错和额外填充通道。JPEG 和 ASCII85 的扩展编号参考 [Adobe 社区的历史样本记录](https://community.adobe.com/questions-712/is-this-possible-to-get-eps-save-encoding-ie-binary-ascii-ascii85-1104686) 并对照 [Scribus 的读取实现](https://github.com/scribusproject/scribus/blob/master/scribus/imagedataloaders/scimgdataloader_ps.cpp)。[JPEG](jpeg.md) 读写 8 位灰度、RGB 与 CMYK。二进制、十六进制、ASCII85 及 JPEG 均使用与 Photoshop 一致的油墨方向。分色索引参照 [DCS 2.0 规范](https://printtechnologies.org/standards/files/dcs20spec.pdf)。另见 [Adobe 的 EPS 和 DCS 保存说明](https://helpx.adobe.com/photoshop/desktop/save-and-export/save-files/save-in-eps-and-dcs-formats.html)。

通用 PostScript 程序、OPI 远程引用、WMF 绘制、专用印刷网屏、打印机传递函数和任意矢量数据没有转换。EPSI 与 TIFF 是预览，精确像素由另一段数据提供。单张每边最多 16,384 像素且不超过 4,000 万像素，最多 56 通道。文件和解包后的总量各限 512 MiB。只打开可信文件。

[独立验证](verification.md)覆盖图像数据、分色字节、通道与合成渲染。Adobe 桌面实机重开和实际输出设备仍需要另行验证。
