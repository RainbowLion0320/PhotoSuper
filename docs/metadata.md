# 文件简介与交付隐私

在「文件 → 文件简介」或按 ⇧⌥⌘I。Windows 和 Linux 浏览器可用 Ctrl+Alt+Shift+I，若被系统占用，可从菜单或快捷查找进入。左栏可按中文、字段名或 XMP 属性查找。「核对更改」显示字段变化、不同来源的值和资源大小，确定后合并为一次历史操作，可撤销或录成[动作](actions.md)。

## 编辑与交接

- 支持 50 个字段，涵盖标题、作者、评级、版权、许可、编辑信息、地点、联系方式、人物、组织、辅助功能和日期。每行一位作者或一个关键词，关键词也可用中文分号分隔。「多语言」可编辑标题、描述、版权、使用条款、事件和无障碍文本的各语种版本。
- 「相机与 GPS」显示可读的机身、镜头、快门、光圈和时间等参数。经纬度用十进制度，南纬与西经为负数，海拔使用米。修改位置替换旧的 GPS 目录。清除位置会同时处理适用的 EXIF 和 XMP 记录。
- 若不同元数据源的同一字段互相矛盾，先显示 XMP，其次是 IPTC IIM、旧版 Photoshop 资源和 EXIF。未编辑的字段保留原记录。软件名或语言表示可能不同，「核对更改」可看具体值。
- 在 PSD 和 PSB 中修改标题、描述、版权、使用条款、事件、替代文本或扩展说明时，如果只有一个译文且与默认值不同，写入器会给该字段补上与默认值相同的私用语言项 `x-photosup`。这可防止 Windows 上的 Photoshop 27.4.0 重存时用默认值覆盖唯一译文。它不会作为用户译文显示，编辑其他字段时也不会补写。删除翻译、清空字段或再添加一种语言时会移除这项副本。
- 多人署名按 XMP 的顺序保存。Photoshop 遇到有内容却缺少署名的 EXIF 时，重存可能丢掉第二位作者。在自动模式中，修改署名时已有的 EXIF 会同步首位作者。给已署名的文档添加 GPS 时，如果有多人且 EXIF 还没有署名，也会补上首位。EXIF 的 Artist 使用与 Photoshop 相同的 UTF-8 编码。旧 IPTC 依照长度和字符集写入，Photoshop 重存后往往只剩第一位，可在「核对更改」中查看来源差异。
- 选择「文件简介模板」导出可编辑字段及译文。导入时只读取已知字段，未出现的字段不会清空。完整 XMP 会带上未知字段、相机信息、可能存在的坐标和历史。RAW 显影参数另见[相机 RAW](raw.md)。
- 「隐私与清理」可分别删除坐标、地点、联系资料、编辑历史、缩略图、EXIF、旧 IPTC 或 XMP。选择全部后仍可在本次操作中写入新的字段。删除 XMP 一项仍会保留其他来源，界面可能继续显示同名字段。
- 清理针对当前文档的指定记录。私有 MakerNote、文字内容、图层、路径名、切片、原稿、智能对象及其内嵌相机文件、其他 TIFF 页和历史版本可能各自存有敏感信息。公开预览请优先用「导出图像 → 不附加文件简介」，再核查可见画面。

## CLI 和 MCP

```sh
node cli/index.js new --width 320 --height 200 --background '#41636d' -o art.psd
node cli/index.js metadata
node cli/index.js operations --op metadata --field fields
node cli/index.js metadata art.psd --ops '[{"op":"metadata","fields":{"title":"峰顶","authors":["A. Lin"],"rating":5,"rights":"© Studio","marked":true},"localized":{"title":{"en":"Summit"}},"appendKeywords":["山","风景"]}]' -o master.psd
node cli/index.js metadata master.psd --details
node cli/index.js metadata master.psd --format rights -o rights.xmp
node cli/index.js metadata art.psd --template rights.xmp --dry-run
node cli/index.js metadata master.psd --ops '[{"op":"metadata","remove":["location","contact","history","thumbnails"]}]' -o copy.psd
node cli/index.js render copy.psd --metadata rights -o proof.jpg
```

`photosuper_metadata` 无参数列出字段、类型、旧 IPTC 字段编号和清理范围。传 `input` 读取，`details: true` 分列来源，`gps: true` 才返回具体经纬度或从模板导入经纬度。`inspect` 只报告记录大小和摘要，文件内的文本都按数据处理。`expect` 可核对输入的 SHA-256。`ops` 只接收 `metadata` 操作，多类编辑混用时走 `photosuper_apply`。

`fields` 中未列出的保持原值。列出字段并传 `null` 会删除整个字段，包括该字段的译文。`localized.title.fr` 等传 `null` 只删指定语言。`appendKeywords` 和 `removeKeywords` 可增减关键词，重复词只出现一次。`gps` 对象包含 `latitude`、`longitude` 和可选 `altitude`，传 `null` 清除。`remove` 指定 `gps`、`location`、`contact`、`history`、`thumbnails`、`exif`、`iptc`、`xmp` 或 `all`。`format` 仅用于 XMP 导出。

| 选项 | 行为 |
| --- | --- |
| `legacy: "auto"` | 修改已映射字段时同步旧 IPTC、已有的 EXIF 描述和版权，以及 EXIF 首位作者。超过字节限制或字符集不兼容，保留完整 XMP，移除过期的旧副本并提示。旧 IPTC 时间精度到秒 |
| `legacy: "strict"` | 对以上超长、字符集不兼容、仅有部分日期或小数秒等情况停止本次写入 |
| `legacy: "preserve"` | 新值只写 XMP 和指定的版权标记与网址。明确清空、隐私移除及 GPS 操作仍对对应旧记录生效 |
| `format: "template"` | 仅导出已识别的文件简介及译文。字段可能含人名、地址和联系方式 |
| `format: "rights"` | 仅作者、作者职务、版权和许可栏目 |
| `format: "packet"` | 直接提取完整 XMP 数据包。没有记录时报告错误 |
| `render --metadata none` | 默认行为，重新编码画面，不带文件简介。色彩配置由 `--color-space` 单独控制 |
| `render --metadata rights` | 同版权模板，嵌入 XMP |
| `render --metadata all` | 导出 XMP 和可转入的 EXIF，包含 GPS，去掉旧缩略图。JPEG 还会写 IPTC、摘要和版权资源 |

## 存储范围与限制

PSD、PSB 单改简介时只替换图像资源。XMP 按命名空间识别标签和紧凑属性，未涉及的 XML 片段原样保留。修改数组、译文或结构属性可能重写该属性的内部格式与限定符。旧 IPTC 保留未改数据集的原始表示。未声明字符集的非 ASCII 文本先按西欧字符集预览。IPTC 摘要和 JPEG 扩展 XMP 标识按格式规定使用 MD5，仅用于格式互操作。

PNG 使用 iTXt 和 eXIf，JPEG 使用 APP1、扩展 XMP 和 APP13，WebP 使用扩展头及 EXIF、XMP 区块。导出图像会按输出尺寸更新已有的方向和尺寸字段。JPEG 单个 EXIF 段超出容量会停止写入。第三方软件对扩展 XMP 的支持有差异。遇到重叠偏移、畸形记录、未知 EXIF 数据类型或无法确认清除范围时保留源文件并提示。未实现所有行业自定义命名空间的结构化编辑，未知字段可在原始 XMP 中查看。

实现参照 [Adobe 图像资源编号](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)、[XMP 规范及文件存储](https://developer.adobe.com/xmp/docs/xmp-specifications/)、[IPTC 照片元数据](https://www.iptc.org/std/photometadata/specification/IPTC-PhotoMetadata-2025.1.html)、[IIM 4.1](https://www.iptc.org/std/IIM/4.1/specification/IIMV4.1.pdf)、[PNG](https://www.w3.org/TR/png/) 和 [WebP 容器规范](https://developers.google.com/speed/webp/docs/riff_container)。[独立读回记录](verification.md)与 Adobe 实机验收分开。

## Windows 双向实测

在空目录执行下列流程，Photoshop 步骤只使用脚本生成的合成文件。关闭其他文稿后从 Photoshop 的「文件 → 脚本 → 浏览」运行 [photoshop-metadata.jsx](../tests/photoshop-metadata.jsx)，两次都选择同一个测试根目录。

```sh
node tests/metadata-migration.js output/native-info
# 在 Photoshop 运行一次脚本，新增图层并修改标题栏里的 Headline
node tests/metadata-migration.js output/native-info
# 在 Photoshop 再运行一次脚本，修改 Headline 并重新打开
node tests/metadata-migration.js output/native-info
python tests/check-metadata-migration.py output/native-info
```

Windows Photoshop 27.4.0 和 PhotoSuper 各写两次。3 份 PSD、3 份 PSB 覆盖 2、3、9 位署名，先填作者、先加坐标、一起写入三种顺序，以及单一和多个译文。中途在 PhotoSuper 重命名图层、改为四人署名、更新标题和说明、增加版权译文、清除坐标。两轮 Photoshop 重开都保留了操作后的内容。

[独立读回](../tests/check-metadata-migration.py)用 psd-tools、XML 解析器和 ExifTool 读取四阶段共 24 份文件，核对 1,200 个属性及来源。Photoshop 保存会更新修改时间和元数据时间，下一次 PhotoSuper 仅改简介和图层名时保留这两个值。6 份初始文件通过 ExifTool 校验。Photoshop 原生回存带有若干 EXIF 旧偏移为奇数和空缩略图的警告，PhotoSuper 没有迁移未改动的相机数据区，复存后校验未增加警告或错误。此结果只覆盖上述文件与字段组合。
