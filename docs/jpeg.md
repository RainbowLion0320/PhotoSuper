# 印刷 JPEG 与剪贴路径

## 保留黑版

打开 JPEG 后，标签显示原始颜色模式。可在通道面板单独修改 K 版，其他油墨继续使用原始通道。先将工作稿保存为 PSD 或 PSB，交付时再导出 JPEG。重复压缩 JPEG 会产生额外损失。无损保留印刷版时可使用 PSD、分层 TIFF 或 PDF 的 ZIP 编码。

- 支持 8 位灰度、RGB、YCbCr、CMYK、YCCK，以及基线和渐进扫描。屏幕预览和四个原色通道分别保存。对于没有 Adobe 标记的四色 JPEG，采用 0 表示未上墨的约定。旧文件约定可能不同，请核对黑版和纸白。
- 读取 APP2 的 ICC、Photoshop 分辨率、EXIF 方向、IPTC、XMP、工作路径、保存路径和剪贴路径。EXIF 方向与路径一同转正，导出时清除已应用的方向。缺失、冲突或不支持的配置请查看兼容提示。
- 在导出窗口选择 JPEG。“保留原色”保持 8/16 位灰度、RGB 或 CMYK 的原色通道与已有 ICC。透明部分按白纸合成。交付网页图可转到 sRGB，并选择 4∶4∶4、4∶2∶2 或 4∶2∶0。输出均为 8 位，质量为 1 至 100。CMYK 和单通道灰度不做色度抽样。
- 默认不附加文件简介或路径。交付印前抠图时选择“包含工作、保存和剪贴路径”。缩放后路径跟随画面。JPEG 里的旧式路径名只有 255 字节，本机中文版 Photoshop 使用 GBK。无法表示的名字请保留 PSD 的 Unicode 名称或先为交付副本改名。选择完整文件简介会携带可能包含定位信息的拍摄数据。
- 旧稿混合保存参数化形状和普通工作路径时，个别早期版本会向资源 3000 写入空列表，导致 Photoshop 无法打开。PhotoSuper 识别到该结构会提示。原样另存保持原始字节，编辑保存、PSD 与 PSB 换版和批量迁移会补齐缺少的普通曲线标记。其余形状、未知字段和色版保留。
- 单图上限为 4000 万像素、每边 16384 像素。压缩输入上限 256 MiB。解析失败不会执行 EPS 的 PostScript 或加载 PDF 外部资源。

## 命令行和 MCP

```sh
node cli/index.js inspect press.jpg
node cli/index.js apply press.jpg --ops '[]' -o work.psd
node cli/index.js render work.psd -o press-new.jpg --color-space document --jpeg '{"quality":98,"progressive":true,"paths":true}'
node cli/index.js render work.psd -o proof.jpg --color-space srgb --jpeg '{"quality":92,"sampling":"420"}'
node cli/index.js pdf work.psd -o layers.pdf --settings '{"layers":true,"compression":"jpeg","quality":98}'
node cli/index.js eps work.psd -o placed.eps --settings '{"encoding":"jpeg","quality":98}'
```

`photosuper_render` 的 `jpeg` 对象接收相同参数，完整文档写入 .jpg 或 .jpeg 时生效。CLI 和 MCP 默认转为 sRGB，明确指定 `colorSpace` 为 `document` 才保留原色。

## 容器与实机核对

独立 JPEG 根据 APP14 区分油墨方向。Photoshop EPS 对 CMYK 按直接覆盖率读取，1 位位图按 0 为黑读取。JPEG 压缩的分层 PDF 将有损打印页和无损的 Photoshop 编辑合成图分开。外部 PDF 也可能使用 DCT 压缩私有合成图，此时对应的解码数组和颜色变换会一起应用。单元测试构造了这类变体，本机 Photoshop 生成的分层 PDF 使用无损的私有合成图。

1. 执行 `node tests/jpeg-migration.js output/print-run`，生成五种颜色模式的合成稿。
2. 在没有其他文稿的 Photoshop 中执行 `tests/photoshop-jpeg.jsx`，选择该目录。Photoshop 生成十三份输入及各自的 PSD 参考。此处 Lab 仅测试 PhotoSuper 输出，本机 Adobe 脚本接口不接受这类 EPS 保存参数。
3. 再次执行第一步的命令，完成局部单通道反相、转存和读回。再次执行 JSX，打开三十三份输出并回存，在三份 PSD 上实际改名图层。
4. 用 `python tests/check-jpeg.py output/print-run` 对比独立读回结果。使用 psd-tools、Pillow、NumPy、pikepdf 和 pypdfium2。另可用 `node tests/jpeg-fixture.js`、`tests/browser.jpeg.js` 及无参数的 Python 检查浏览器导出。

Windows Photoshop 27.4 实测共四十六组、5,674,059 个合成通道样本。5,671,689 个完全相同。仅有损 JPEG 的解码结果有差异，峰值为 2/255。二十七份带配置的输出回存后 ICC 逐字节一致。PDFium 页面与 Pillow 按 ICC 显示的同质量 JPEG 相比，CMYK、RGB、灰度平均绝对差分别为 1.135、0、0.004 个色阶。以上数据限定于这批合成稿，实际印刷需另行打样。
