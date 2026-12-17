# 颜色查找与调色导出

在「图像 → 调整 → 颜色查找」或「图层 → 新建调整图层」打开。选一个缩略图就能在当前画面预览。十二种内置风格由开源参数生成，存储时嵌入实际 CUBE 文件。按住标题栏可以移动面板。预览带上方是输入，下方是查找结果，文档上的预览还会考虑蒙版、不透明度和混合方式。双击颜色查找图层再次编辑。

可拖入本地文件，或点「载入 3D LUT / ICC」。显式点「收藏」才会将表文件保存在当前应用的 IndexedDB。收藏保留载入文件，可重新选择其中的条目。移除收藏不改图层。提取命令保存原始表数据，若同时有 ICC，可单独提取。文件内的名称、路径、XML 链接和着色器只作为数据，应用不会按它们访问其他资源。

| 来源 | PSD 中的处理 |
| --- | --- |
| 三维 CUBE、ITX、3DL、IRIDAS LOOK | 常规设置下保留内嵌表的原始字节。ITX 沿用 CUBE 记录。CUBE 可指定数据、表格两种顺序 |
| ICC / ICM | 支持 ICC v2、v4 抽象配置文件与同空间设备链接。设备链接的通道需与目标一致。文档工作空间请用「指定配置文件」或「转换为配置文件」 |
| 一维 CUBE、混合 1D 与 3D、CSP、SPI1D、SPI3D、SPIMTX | 计算预曲线、矩阵和三维表，重采样到 CUBE。默认 33 点。转换会改变精度，需另外保留原文件 |
| ASC CC、CCC、CDL | 选取内嵌的 ColorCorrection。默认允许超出 0 到 1，可启用限幅。采用 SOPNode 和 SatNode，忽略其他扩展节点，不读取外部媒体 |

CUBE 默认数据顺序 RGB，表格顺序 BGR，即红色输入变化最快。选择数据 BGR 会交换输出红蓝，表格 RGB 会交换输入红蓝。依据 [PhotoCraft 社区的实测记录](https://github.com/storytold/photocraft/issues/14423)建立了四组非对称色块测试。RGB 新表在网格为标准单位范围、每轴不超过 129 点且没有超范围输出时会生成同网格的 RGB 设备链接缓存。带缓存的原生三维表按四面体插值预览，单独的查找表文件默认三线性。切换顺序时直接重排标准缓存的原 16 位节点，只改仿色则保留全部原字节。特殊缓存无法安全变更顺序时会提示先提取原表。在旧版 PhotoSuper 中，部分文件实际按红色最快渲染，却写入了表格 RGB。新版尊重文件中明确记录的顺序。如与旧预览不同，检查图层属性中的表格 BGR 选项。

## 导出调整图层

「文件 → 导出更多内容 → 导出颜色查找表」可以选择调整图层、点数、品质、版权信息和多个格式。计算并检查会在网格之间取 1,024 个测试颜色，对比原调整和导出表的读回值，显示平均、最大绝对偏差和发生限幅的通道值数量。多选格式生成一个 ZIP，取消不会更改文档。

- [Adobe 的导出格式](https://helpx.adobe.com/photoshop/desktop/save-and-export/export-files-to-different-formats/export-color-lookup-tables.html)包含 CUBE、3DL、CSP 和 ICC。另支持 LOOK 与 SPI3D。ICC 按文档模式生成 RGB、CMYK 或灰度设备链接，以及 Lab 抽象配置文件。使用 [ICC.1 v4.4](https://www.color.org/specifications/ICC.1-2022-05.pdf) 的 16 位 AToB0 多维表。ICC 和 3DL 会限幅，3DL 默认为 12 位。有些读取器会根据最大值猜测位深，低亮度表建议另存 CUBE。
- 调整层按原堆叠顺序作用于不透明测试颜色，使用 PSD 路径里的混合模式、混合条件、通道限制、图层不透明度和穿透组。底图、像素层、文字及其他内容图层不参与取样。局部蒙版、内容剪贴、图层样式、溶解及隔离组不能用全局颜色查找表描述，需取消对应图层。仿色在文档预览和合成时计算，不烘焙到表中。
- RGB 输出使用 RGB 工作数值。Lab、CMYK 转三维表时经过文档预览转换，可能影响色域和纯黑。ICC 的 CMYK 输出直接处理四个墨版。32 位使用线性采样，默认网格范围是 0 到 1。CLI 可用 `range` 为 CUBE、CSP 指定浮点输入范围。转换已有库时留意原表的输入范围。
- 三维导入每轴 2 到 256 点，单文件上限 96 MiB。当前导出每轴 2 到 129 点，ICC 上限 16 MiB，多格式内容合计 192 MiB。CMYK 使用四维网格，推荐 17 或 33 点。LOOK 不执行着色器或局部蒙版。颜色查找的仿色序列、ICC 插值和多级预曲线可能与 Photoshop 不同。

## CLI 与 AI

```sh
node cli/index.js new --width 360 --height 240 --background '#3065ac' --ops '[{"op":"adjustment","kind":"color lookup","settings":{"preset":"coast","dither":false}},{"op":"adjustment","kind":"curves","points":[[0,0],[144,166],[255,255]]}]' -o base.psd
node cli/index.js lut base.psd --settings '{"grid":17,"samples":[[0.2,0.3,0.6],[1,0.5,0]]}' -o film.cube
node cli/index.js lut base.psd --id 2 --original -o source.cube
node cli/index.js lut --library film.cube --settings '{"read":{"interpolation":"tetrahedral"},"grid":17}' -o link.icc
node cli/index.js lut --library link.icc -o chart.png
node cli/index.js apply base.psd --ops '[{"op":"editAdjustment","id":2,"kind":"color lookup","library":"link.icc"}]' -o proof.psd
node cli/index.js lut proof.psd --id 2 --profile -o extracted.icc
cmp link.icc extracted.icc
```

`photosuper_lut` 无参数返回完整设置。`library` 指定项目内表文件。传入 `input` 时可先执行 `ops`，再用 `settings.ids` 选择参与导出的调整图层。`id` 单独读取颜色查找调整层，不套用该层的不透明度。`original` 和 `profile` 都按原始字节提取。`dryRun` 只计算导出和读回。`samples` 接受 1 到 1,024 个颜色数组，ICC 墨量按 0 到 1，Lab 使用 L/100、(a+128)/255、(b+128)/255。用 `expect` 核对输入 SHA-256。

在 `photosuper_apply`、`photosuper_new` 中，新建和编辑都用 `kind` 为 `color lookup` 的调整操作。文件放在操作的 `library`，读取配置直接放进 `settings`。例如 `{"op":"adjustment","kind":"color lookup","library":"looks.ccc","settings":{"cccid":"warm","clamp":true,"grid":33}}`。画布控制台接受 `settings.preset`、`settings.cube` 或修改现有嵌入表，不能按字符串路径读取本机文件。

## 交叉验证

- `node --test tests/lut.test.js` 覆盖六种导出、四种通道顺序、HDR 越界值、三种插值、四种工作模式、嵌入记录差分、动作和异常输入。`node tests/lut-fixture.js` 生成色块，`python tests/check-lut.py` 用 psd-tools、OpenColorIO、NumPy 和系统 Little CMS 读回。跑完 `tests/browser.lut.js` 后加 `--web` 可检查浏览器保存的文件和 ZIP。本轮检查 21 份 PSD 和 385,024 个通道值。对 ag-psd 的 3 份含原始设备链接的 PSD 分别切换四组数据和表格顺序，再按原顺序读回，3 份 ICC 都恢复到原始字节。用系统 Little CMS 和 OpenColorIO 四面体插值对比 12 个输出的 147,456 个通道值，最大绝对差 0.0000259。
- `node scripts/verify-lut.js 目录 | python scripts/verify-lut.py` 对每个文件比较 1,024 个浮点 RGB 输入，包括负值和大于 1 的值。参考 [OpenColorIO 的测试数据](https://github.com/AcademySoftwareFoundation/OpenColorIO/tree/056325d88424627381572baa039c297ec9411de3) 和 [Colour 测试数据](https://github.com/colour-science/colour/tree/4e0015060374ef9001a539d62f68a7f442b94780)。58 个文件中，双方拒绝两个损坏输入。另有一个不规则 CSP、两个组合 CUBE 仅本项目能读，不计入对比。双方都能读的 53 个文件共 86 组，264,192 个通道值的最大绝对差为 0.000416。另将管道末尾的命令改为 `python scripts/verify-lut.py --colour`，以 Colour 0.4.7 核验上述 3 份文件的单位范围输入，6,912 个通道值最大绝对差为 1.05 × 10⁻⁷。参考文件未打包。
- 这些检查覆盖结构、部分算法和跨库可读性。Adobe 实机的原生属性、再次存储、调整重算和视觉结果仍需独立验收。

## CMYK 与 Lab 交付

Photoshop 27.4 打开 3D 颜色查找时还会读取图层内嵌的 ICC 配置。CMYK 或 Lab 文档误带 RGB 设备链接会被拒绝打开。仅删除该配置也会造成原表在 Photoshop 重存后消失。

新建和换表时，CMYK 稿会生成 17 点四色设备链接，Lab 稿会生成 49 点抽象配置。原始三维表保留在图层中，可提取或切换通道顺序。更换顺序或转换到这些颜色模式时会重新取样。无其他曲线的标准 CMYK 网格按四轴、16 个相邻顶点插值。源色转换、网格精度和印刷色域会影响结果，请核对目标色版。单独导入的通道不匹配的设备链接需保留原稿，另用合并图层转换或换表。

旧稿可以双击颜色查找图层，勾选「从嵌入原表重新生成」并确认，另存后交付。在命令行和 MCP 中，用图层的真实 ID 执行同样的操作。示例以 2 为图层 ID。

```json
{"op":"editAdjustment","id":2,"kind":"color lookup","settings":{"rebuildProfile":true}}
```

未编辑时仍原样保存。修复配置需要完整的内嵌原表，不会按文件名查找外部资源。灰度文档的颜色查找在该版本 Photoshop 重存时会退化为空像素层。

### 验证

运行 `node tests/process-lookup.js output/plates` 后用 `tests/photoshop-reopen.jsx` 重存，再运行一遍生成命令和宿主脚本，第二轮选择 `output/plates/edited`。将这两个目录分别交给 `python tests/check-process-lookup.py`。独立读回检查原表、ICC、通道顺序、底图和所有合成色版。Windows Photoshop 27.4 两轮共 96 份，覆盖新建和从 RGB 转换、六种预设、两种位深以及接收端重存后再次编辑。关闭仿色，4,835,712 个通道值按 0–255 折算，8 位最大差 1，16 位小于 0.04。另测八份颜色配置缺失或不匹配的合成旧稿，修复后 Photoshop 都能打开并保留图层原表。
