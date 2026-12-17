# PSD 和 PSB 之间另存副本

在「文件 → 另存为」按 ⇧⌘S，选择 PSD 或 PSB。首项沿用当前文档版本，第二项切换版本。新文件读回校验后才开始下载，原标签页仍使用原格式。若要接着编辑另一个版本，请打开刚存储的副本。文件里的智能对象会保留原来各自的格式。

- 在画板、图层复合、帧和切片的 ZIP 导出里任选分层格式。分层导出保持实际尺寸，切片还会保留裁剪框外的图层像素。
- 在动作批处理里选「沿用 PSD 或 PSB」可对混合输入逐一沿用。也可统一选 PSD 或 PSB。
- 在文档间[拷贝图层](clipboard.md)时，同位深、同颜色模式可以迁移原始通道和附加数据。不同文档各有自己的图层、链接和智能对象标识。
- [Adobe 文件格式说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)给出 PSD 单边 30,000 像素和 PSB 单边 300,000 像素的上限。[大型文档说明](https://helpx.adobe.com/uk/photoshop/desktop/save-and-export/save-files/save-large-documents.html)包含文件体积与功能限制。PhotoSuper 常规编辑画布的限制更小，单边 16,384 像素，总共 4,000 万像素。常规编辑器的单文件输入上限为 512 MiB。超出时请用[分区打开大文档](large.md)里的「转换格式」、`large --convert` 或 `photosuper_large` 的 `convert`，整份换版无需整图解码。

## 命令行与 MCP

```sh
node cli/index.js new --width 96 --height 72 --depth 16 --background '#d8a168' -o swatch.psd
node cli/index.js apply swatch.psd --ops '[]' --dry-run --format PSB
node cli/index.js apply swatch.psd --ops '[]' -o swatch.psb
node cli/index.js apply swatch.psb --ops '[{"op":"set","id":"$base","name":"主色"}]' -o renamed.psd
node cli/index.js inspect renamed.psd
```

用 `photosuper_apply` 或 `photosuper_action` 执行编辑，以扩展名指定输出格式。预演时用 `"dryRun":true,"format":"PSB"` 选择目标版本。纯转换可向 `photosuper_apply` 传 `"ops":[]`。`photosuper_batch` 使用 `layered`、`psd` 或 `psb`，`photosuper_export` 使用 `psd` 或 `psb`。保留输入的 `expect` 校验，始终指定新的文件名。

## 数据处理

[版本转换](../core/psd-version.js)先按当前版本保存改动，再转换外层文件头、区段、通道长度、附加记录的长度与 PackBits 行表。检查普通图层区以及 `Layr`、`Lr16`、`Lr32`。合成图的所有通道共用一张行表，每个蒙版按自己的高度读取。特殊的智能滤镜缓存保留 32 位行表。未知记录和尾部数据保留在文件里。若输入本身缺少完整的合成图，切换版本不会替原稿重建它。

PSB 转 PSD 时若某条压缩行超过 65,535 字节，将相应通道无损展开。合成图共用一种压缩方式，需要一起展开。空间不足或行表损坏时停止。原始签名写法、对齐和压缩方式可能随版本调整。不要把往返后字节一致当作所有文件的保证。编辑可使内容凭证失效。参阅[数据保留](preservation.md)、[测试结果](verification.md)和[实机核对流程](photoshop.md)。
