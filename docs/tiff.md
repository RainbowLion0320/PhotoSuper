# 分层 TIFF 与多页交付

## 保存、打开和接力

- 「文件 → 更多存储格式 → 存储 TIFF 副本」默认保留图层。Ctrl+S 或 ⌘S 在 TIFF 标签页里打开同一面板，⇧⌘S 可以选择 PSD 或 PSB。没有编辑时，「原文件全部页面」直接复制原始字节。要改压缩或只提取当前页，选「TIFF · 另存图像」。
- 在打开面板选画面预览。复选框可以选多个页面，各页作为独立文档打开。编辑后保存只包含本页。若需保留整本，在「文件 → 更多存储格式 → 导出多页 TIFF」勾选标签页，用上移、下移排好顺序，每页可有自己的尺寸、位深和图层。
- 智能对象可以嵌入分层 TIFF。双击进入，完成后 ⌘S 更新父文档。多页对象不允许用单页覆盖，先合成新的多页文件再置换。存储和编码都在本机进行。
- 与 Photoshop 交接时保留 PSD 或 PSB 原件。先在对方软件检查图层、文字、蒙版、合成效果和配置文件。许多 TIFF 阅读器只显示首页或合成图。用户取消「保存 Photoshop 图层」时会输出合成图和已有附加通道。

## CLI 和 MCP

新建一张海报和一张灰度内页，组为两页，预览第二页，并把修改后的第二页保存成分层 PSD。下面的命令在项目根目录运行，文件名必须是新的。

```sh
node cli/index.js new --width 600 --height 400 --background '#243149' \
  --ops '[{"op":"text","text":"Edition 01","x":32,"y":85,"size":45,"color":"#ffde86"}]' \
  --tiff '{"layout":"planar","byteOrder":"little","compression":"lzw","tileSize":128}' -o cover.tif
node cli/index.js new --width 480 --height 320 --mode Grayscale --depth 16 \
  --background '#d0d0d0' -o inner.psd
node cli/index.js tiff --inputs '[{"input":"cover.tif","name":"Cover"},{"input":"inner.psd","name":"Inner"}]' \
  --tiff '{"layers":true,"compression":"zip","rowsPerStrip":64}' -o book.tif
node cli/index.js tiff book.tif
node cli/index.js inspect book.tif --page 2
node cli/index.js render book.tif --page 2 -o proof.png
node cli/index.js apply book.tif --page 2 --ops '[{"op":"layer","name":"修订"}]' -o inner-edited.psd
```

- 用 `photosuper_tiff` 传 `{"input":"book.tif"}` 获取页码、名字、通道数、位深、尺寸、是否有 Photoshop 标签和文件哈希。按页组版可传 `{"inputs":[{"input":"book.tif","page":2},{"input":"cover.tif"}],"dryRun":true}`。确认后用 `"output":"new-book.tif"` 替代 `dryRun`。每项可带 `expect` 核对原文件 SHA-256。
- `photosuper_inspect`、`photosuper_render` 和 `photosuper_apply` 接受从 1 开始的 `page`。明确指定页码后，输出只含一页，即便该页没有改动。没有指定页码、没有改动、也没有格式参数的 TIFF 到 TIFF 操作保留整个输入文件。
- `photosuper_new`、`photosuper_apply` 和执行文档动作的 `photosuper_action` 可以直接输出 `.tif` 或 `.tiff`。指定 `tiff` 对象可试算编码，配合 `dryRun` 查看回读的页面。`compression` 可选 `zip`、`lzw`、`packbits`、`none`、`jpeg`。`byteOrder` 可选 `big` 或 `little`。`layout` 可选 `chunky` 或 `planar`。`predictor` 控制 LZW 与 ZIP 的差分预测。`tileSize` 允许 16 到 1024 的 2 的幂，`rowsPerStrip` 允许 1 到 16384，两者互斥。

## 格式和保留范围

按 [TIFF 6.0](https://www.itu.int/itudoc/itu-t/com16/tiff-fx/docs/tiff6.pdf) 处理大小端、交错或独立分量、条带或瓦片、八种方向、透明度、像素和油墨。按 [Adobe 文件结构](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) 和 [Photoshop TIFF 标签说明](https://download-cache.osgeo.org/libtiff/doc/TIFFphotoshop.pdf) 使用 34377 图像资源和 37724 图层块，识别 PSD 与 PSB 两种长度规则。另见 [Photoshop TIFF 保存选项](https://helpx.adobe.com/photoshop/desktop/save-and-export/save-files/save-in-tiff-format.html)。

- 读取普通 TIFF 和符合内存限制的 BigTIFF，输出普通 TIFF。支持位图、灰度、索引、RGB、CMYK、Lab、Alpha、专色和 32 位浮点灰度或 RGB。部分 2、4、10、12、14 位数据在编辑通道里展开。可读取 JPEG 压缩的交错 8 位灰度、RGB、YCbCr 和 CMYK 图像，含共享表的条带和瓦片。没有实现全部传真压缩、旧 JPEG、非 JPEG YCbCr、任意混合样本位深、超大金字塔和所有厂商 RAW 标签。
- 图层记录和压缩通道按原始数据重排到目标字节序。写入后重新打开，逐字节核对还原后的图层记录和通道。未知描述符无法可靠交换字节序时停止导出，建议保存 PSD 或尝试大端。原图合成数据不完整时，用图层重新合成。分层 TIFF 修改名称或压缩方式后，只有在合成通道与原图完全吻合时才恢复透明像素下的原始颜色。
- 未修改的原文件复制保留全部标签。重编码会重新整理 ICC、XMP、IPTC、分辨率和可迁移的 EXIF 目录，校正方向。已有 Photoshop 资源与外层标签冲突时保留内嵌资源并给出提示。附属图、预览金字塔、专有偏移、厂商私有标签和文件位置相关数据可能无法迁移。照片可能携带定位信息，分享前请检查元数据。
- 多通道可导出 `InkSet=2` 分色 TIFF，颜色版以墨量存储。标准墨名字段使用 ASCII，中文名通过 Photoshop 资源保留。没有标为专色的多通道文件按独立油墨解释，末个专色之后的辅助版按额外样本存储。分色 TIFF 的其他软件兼容性有限。要保留双色调曲线请用 PSD 或 PSB。需要独立印版时，先把[双色调](duotone.md)转换为多通道副本。参考 [Adobe 颜色模式](https://helpx.adobe.com/photoshop/desktop/adjust-color/choose-colors/color-modes-in-photoshop.html) 和[双色调输出](https://helpx.adobe.com/photoshop/desktop/print/prepare-duotones-for-print-and-export.html)。
- 文件限 512 MiB，单页展开样本限 320 MiB。编辑器的尺寸限制仍然适用。多页输出最多 256 页，临时分层源文件总量限 512 MiB。

## 开源实现与独立核对

小端图层数据的交换基于 MIT 许可的 [craft-psd](https://github.com/storytold/craft-libs/tree/cf8322aaeb02823818499671955e6b29446b0330/crates/psd)。本项目将其编译为无宿主调用的 Wasm，增加 Elements `8ELE/LABp` 八字节原样保留。此记录的内部含义未经 Adobe 实机确认。现成模块随仓库提供。重新构建时检出上述固定提交，准备 Rust 的 `wasm32-unknown-unknown` 目标，设置 `CRAFT_LIBS_ROOT` 指向源码目录，运行 `bash scripts/build-tiff.sh`。修改补丁和锁文件均在 `scripts/tiff-rs`。

[独立验证](verification.md)使用 Python 的 tifffile、imagecodecs、numpy、psdtags 和 psd-tools。以下命令仅使用临时目录。

```sh
work=$(mktemp -d)
python3 tests/tiff-fixtures.py "$work/src"
PHOTOSUPER_TIFF_FIXTURES="$work/src" PHOTOSUPER_TIFF_OUTPUT="$work/out" node --test tests/tiff.test.js
python3 tests/check-tiff.py "$work/src" "$work/out"
```

## JPEG 压缩与分层稿

保存面板选「JPEG」可调整合成页质量。默认仍使用无损 ZIP。CLI 的 `--tiff '{"compression":"jpeg","quality":97,"layers":true,"tileSize":64}'` 和 MCP 的同名参数使用相同设置。质量可取 1 到 100，默认 94。只写 8 位不透明灰度、RGB 或 CMYK，像素按交错排列。输出多条带时每带行数须为 8 的倍数。含透明度、额外通道或专色请保留 ZIP。

JPEG 仅用于合成页。原有的 Photoshop 图层通道仍单独存放。重新打开时，先对照解码的合成页和图层结果。两者接近才用图层生成 PSD 预览，减少二次压缩造成的色块。若局部误差过大或不能安全重组，保留原有损预览和图层并提示复核。显著的效果差异仍需到 Photoshop 检查。未编辑、未选页、未改保存参数的原件复制不重新压缩。

使用空目录运行 `node tests/tiff-jpeg.js output/native-tjpeg`，在 Photoshop 无其他打开的文档时执行 `tests/photoshop-tiff-jpeg.jsx`，选该目录，然后重复上述 Node 和 Photoshop 两步。最后用 `python tests/check-tiff-jpeg.py output/native-tjpeg` 检查。从 Photoshop 27.4 的 8 份合成输入和 18 份回存稿测得，2,772,992 个合成通道样本中 2,744,574 个完全一致，最大差 2/255。9 份分层返回稿底层的 989,184 个通道样本与预期局部编辑结果一致。Lab 对照来自 Photoshop 自动改用无压缩的输出。
