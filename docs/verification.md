# 本地阶段验证

Windows 实机与合成稿的可重复步骤见[原生迁移复验](migration.md#原生迁移复验)和[Photoshop 双向检查](windows-photoshop.md)。大文档的持续编辑可运行 `tests/browser.regions.js`，使用 `tests/large-fixture.js` 生成的 panorama.psb。随后运行 `python tests/check-regions.py`，检查图层和合成图所有 36,642 行、重叠顺序、智能对象内部图层。

## 重绘与预览修复

[0.1.4 逐项记录](psd-compatibility.md)列出样本范围、原预览的差异和批量复测命令。保存后还需检查图层数据，合成图一致无法证明文字、蒙版和形状可继续编辑。回归测试分别覆盖正常合成、去掉形状缓存、预览修复和独立读回。实机只使用可重新生成的测试稿。

## 批量迁移

运行 `node tests/migration-batch-fixture.js` 后，在开发服务器运行 `tests/browser.project-migrate.js`，再用 `python tests/check-project-migrate.py output/playwright/migrate/browser.zip --fixture output/playwright/migrate` 检查 7 份副本、35 个图层、21 个智能对象实例及字体范围。验证还包含同名同大小素材、目录消歧、重复引用、故意损坏的文稿和 PDF 附加 PSB。Windows 冒烟测试对同一套原稿与多分块传输另行执行。大文件可在命令行迁移 `tests/check-huge.py` 的 wide.psb，加 `--previews` 并包含一份小稿，使用 `check-project-migrate.py` 的 `--large 原件.psb --receipt 输出回执.json` 分块比对。

本机实测 824 份样稿原样迁移全部逐字节相同，刷新缩略图后仍全部保留图层与合成区。大型 PSB 样稿 52,501 × 41,000，刷新后图层及合成区的 8,610,164,138 字节相同。浏览器生成的 7 份合成副本由 Windows Photoshop 27.4 打开、改字、再存并重开，原始素材哈希、共享实例与文字字体均经独立检查。此结论仅适用于这些样稿。

对于 ZIP64，将 `wide.psb` 和 `validation/photoshop/cases/pdf-text.pdf` 以 `--previews` 打包到 `output/plane-64/bundle1.zip` 后可运行 `tests/browser.migration-zip64.js`。Windows 版使用 `npm run win:smoke -- --zip64 output/plane-64/bundle1.zip`。用 `python tests/check-huge.py output/plane-64/wide.psb 输出文件.psb` 验证通道、原图层、合成样本、缩略图和新增的智能对象。完整复验会生成多个 8.6 GB 文件，先检查临时目录和输出盘剩余空间。

### 批量保护往返

命令行和浏览器各生成一份迁移 ZIP。每份输入包括 RGB 32 位 PSB、Lab 16 位 PSDT、CMYK 8 位 PDD、分层 TIFF 和 PDF、普通 RGB PSD 和带关联切片的 PSD。7 份中 6 份成功输出。6 个调整层受保护，另 2 个在跳过的关联切片文档中。临时 CMYK 工作空间未写入副本。屏幕预览与替换字体后的分层稿逐像素一致。

Windows Photoshop 27.4 对两包合计 12 份文件编辑外层标题、保存、关闭并重开。PhotoSuper 将自然饱和度从 58 改为 −27，Photoshop 再改标题、保存、关闭并重开。独立核对标题、字体、图层、原生调整记录和 ZIP 校验值。10 个兼容副本各轮的嵌入文件均逐字节保留。此测试只覆盖合成稿。

用 `node tests/protection-migration.js` 创建样稿，按[批量迁移](migration.md#批量保护调整层)载入同目录下的字体方案和印刷配置，打开缩略图与调整层保护。浏览器脚本为 `tests/browser.protection-migration.js`。运行 `python tests/check-protection-migration.py console.zip browser.zip --prepare output/delivery`，使用 Photoshop 运行 `tests/photoshop-reopen.jsx` 选择生成目录。用 `node tests/protection-migration.js output/delivery --edit` 更新内部调整，再在 Photoshop 中对其 `edited` 子目录执行相同步骤。最后将准备命令中的 `--prepare` 换成 `--verify`。

## 快捷键、工作区与多视图

- [快捷键与菜单](shortcuts.md)覆盖浏览器录入、冲突替换、菜单精简、刷新后恢复、KYS 和 JSON 互换、HTML 速查表与独立解析。Mac WebKit 冒烟测试还会验证从原生命令桥接录入键位。
- [工作区测试](../tests/browser.workspace.js)检查工具栏顺序、停靠、浮动、隐藏、命名保存与恢复。[多视图测试](../tests/browser.views.js)检查联动导航与撤销后的差异读数。

## 变量与数据组

用 `node tests/variable-fixture.js` 生成明信片和三份替换素材，执行[浏览器操作](../tests/browser.variables.js)，再运行 `python3 tests/check-variables.py --web`。可加 `--mac 文件.psd` 核对原生 WebKit 保存结果。psd-tools 与独立 XML 解析器检查三份 PSD 和三份 PSB 的目标图层、图片位置、单行保留策略与可见性。长标题仍为文字层，矩阵中的缩放比例和导出清单一致，基线原点保持在 (19, 168)。

另取 [ownimage 幻灯片](https://github.com/ownimage/image-processing-examples/tree/8604201bbdae765b2be2d0748de0bf28c8d8f5ed/08%20Slideshow%20-%20Photoshop)、[同项目 Python 模板](https://github.com/ownimage/image-processing-examples/tree/8604201bbdae765b2be2d0748de0bf28c8d8f5ed/08c%20Slideshow%20Python%20and%20Photoshop) 和 [NCSU Libraries Commons Wall](https://github.com/NCSU-Libraries/visualization_templates/tree/1e3e80793703a9792fe0c3632298cce305d4ce71/photoshop/commons_wall/batch_process) 的原始 PSD 在本地交叉测试。按该顺序提供原件，测试不会读取表格指向的任何图片。

```sh
node scripts/verify-variables.js proof one.psd two.psd three.psd
python3 tests/check-variables.py --proof proof one.psd two.psd three.psd
```

三份输入合计 11 处绑定、49 行数据。六段 7000 / 7001 原始负载均可逐字节再生成，逐份应用首行后另存 PSD，改名并新增多语言数据组后另存 PSB。独立核对六个结果，包括四个图片图层的范围、像素取样、剪贴状态、ICC 和图框校验值。可见性标记另参考 [psd-tools 的讨论](https://github.com/psd-tools/psd-tools/issues/375)，原始大小标记另参照 [KookaPictura 的记录](https://github.com/KookaStudio/KookaPictura/blob/c692907975b2f8ea8a434fb239490489f52bc819/openspec/specs/codec/psd-variable-resources/spec.md)。这些测试没有验证 Photoshop 重新排版或在其变量面板继续编辑。

## 图像堆栈

运行 `node tests/align-fixture.js`、`node tests/stack-fixture.js` 和[浏览器操作](../tests/browser.stack.js)，再用 `python3 tests/check-stack.py` 核验。采用 psd-tools 独立解析外层与内嵌图层，NumPy 对 16 种统计的 32 位数值进行复算，另核对 16 位均值、8 位中间值、透明区域、单一实例分离、修改后重算及去掉堆栈。ATN 回归另对 22 份外部动作文件读写，均字节相同。这 22 份中没有堆栈步骤，堆栈菜单类标识另用[合成动作](../tests/stack.test.js)测试。

`validation/photoshop/Run.jsx` 会由 Photoshop 在第一轮额外生成 7 个单色图层、普通智能对象、11 个原生渲染器输出和关闭效果后的文档。`Review.html` 读取固定的堆栈对照文件，核对每份文件的长度、校验值和尺寸，再从各个合成图取 (20, 40) 的像素与 PhotoSuper 重算的值比较。在 JSON 中记录各模式差值及智能对象描述符的类型和字段差异。该单点检查用于定位问题，不能替代图像对比。模拟宿主通过这一流程时只能说明脚本路径、文件选择和数据处理按预期工作。

## 自动对齐和自动混合

- 运行 `node tests/align-fixture.js` 和[浏览器操作](../tests/browser.align.js)，再用 `python3 tests/check-align.py` 独立读回。可追加 Mac 测试产生的对齐 PSD 路径。[单元测试](../tests/align.test.js)另检查一至四点的变换、参考层锁定、16 / 32 位蒙版、透明度、保留选区和后台复制。
- 从已知图案切出三张 384 × 236 的照片，分别降低其中两张的亮度。对齐后尺寸为 640 × 260，在 CLI 核心、Chromium 和 Mac WebKit 中另存的 PSD 都保留原始颜色通道字节、预期坐标、三张蒙版和两个剪贴曲线层。合成图 159,744 个覆盖像素全部不透明。与生成图案相比，Node 渲染在覆盖区的 RGB 8 位平均绝对差为 0.2123，最大为 2。另独立核对球面和圆柱智能对象的嵌入字节、25 × 19 网格、焦点堆叠的清晰样本与组内原蒙版。
- 外部数据使用 [opencv_extra](https://github.com/opencv/opencv_extra/tree/8044e5099303044e14312b13557c0da98a379bee/testdata) 的 graf 与 stitching。运行 `node scripts/verify-photos.js PATH_TO_TESTDATA`。graf 第 1 张映射到第 2 至 6 张，按 80 px 间距在两张照片内取网格点，与数据集矩阵比较。378 个有效采样点，分组平均距离依次为 0.31、0.39、0.37、0.70、0.61 px，最大单点距离 2.39 px。另 7 组共 25 张照片均找到连通的匹配关系。重投影误差 P90 在 0.23 至 5.20 px 之间，这里使用的是内部拟合样本，需另行核对最终视觉效果。外部图片不随源码分发。Adobe 桌面端重新编辑仍需实机验证。

## 大文档分区读写

- 使用[分区脚本](../scripts/large-roundtrip.js)从 824 份外部 PSD / PSB 中按合成图、图层和两种蒙版抽取 12,932 条平面选区，与常规解析核对。含 2,612 个图层、439 个用户蒙版、14 个真实用户蒙版。62 份无可用合成图。分区换版与整图换版结果一致，全部转回后字节一致。
- [psd-tools 独立核对](../scripts/verify-large.py)覆盖 799 份改名稿的 15,175 条原图层通道，以及 762 份局部编辑结果的 13,988 条原图层通道与 2,477 个合成平面。其中新增 737 个智能对象，24 份只改合成图，1 份没有像素变化。2 份旧智能对象使用[指定长度](../scripts/verify_linked.py)读取旧尾部。运行 `PHOTOSUPER_VERIFY_DIR=OUT node scripts/large-roundtrip.js INPUT > big.jsonl`，再执行 `python3 scripts/verify-large.py OUT big.jsonl > checked.jsonl`。输出目录须为空。
- 使用 `python3 tests/check-large-zip.py` 由 psd-tools 生成 ZIP 与 ZIP 预测合成图，涵盖 PSD 和 PSB、8/16/32 位，以及一行超过 65,535 字节的浮点画面。修改后独立复核 14 份、5,981,922 个通道样本。合成测试另覆盖损坏的行表和校验和、按位替换、跨来源拒写、半透明改动的互补蒙版和预览只读。
- 运行 `node tests/large-fixture.js`，按[浏览器流程](../tests/browser.large.js)对 18,001 × 6,107 全景图操作，再用 `python3 tests/check-large.py` 检查另存、换版和改名结果。也可传入一个额外的 Mac WebKit 测试输出文件。检查原图层数据、区域坐标、蒙版、嵌入文件及预览。另用一份 27,409 × 26,001 的 16 位灰度稀疏测试图（1,425,322,858 字节）经 `large --convert` 换成 PSB 再转回，SHA-256 相同。
- 下列压力测试会生成 52,501 × 41,000 的灰度 16 位 PSB，单层超过 4 GiB。输入文件主要是稀疏零值，另存副本会写出全部数据。请在有足够空间的本地测试目录运行。此次实测输出 8,610,266,228 字节，CLI 进程最大常驻内存约 168 MiB。独立比对原层 4,305,082,000 字节和合成区未改动的 4,305,081,936 字节，32 个修改样本符合预期。这项数据量测试不能推断复杂图层的性能，桌面 Photoshop 尚待实测。

```sh
node tests/large-fixture.js --sparse output/huge.psb
node cli/index.js large output/huge.psb --region 52357,40887,128,96 --ops '[{"op":"rect","x":2,"y":1,"width":8,"height":4,"color":"#ffffff"}]' --write-back -o output/huge-edited.psb
python3 tests/check-huge.py output/huge.psb output/huge-edited.psb
```

## PSD / PSB 互转与复制

- 777 份 PSD、47 份 PSB [转换为另一版本](../scripts/version-roundtrip.js)。直接再转回的 824 份与输入逐字节相同。另一条路径在转换后改图层名或单色像素，再存回初始版本。两份输出均由 [psd-tools 复读](../scripts/verify-version.py)。检查 3,803 条图层记录，10,484 条非空通道的解压样本一致，其中有 462 条蒙版。另核对了 4,691 条空通道和 2,658 条合成通道。原稿中一份合成内容不完整，只核对其合成区原始字节。
- [跨文档剪贴板](../scripts/clipboard-roundtrip.js)指定相反的目标版本，798 份[复核图层](../scripts/verify-clipboard.py)共 3,364 层、13,501 条通道，包含 75 个文字层、341 个智能对象、649 个矢量蒙版和 607 个图层蒙版。26 份走合并图粘贴。另有[超长压缩行和嵌套测试](../tests/version.test.js)及[浏览器改名、互转和重开](../tests/browser.version.js)。这些检查没有调用 Photoshop。
- 复现时创建两个空目录 `V` 和 `C`。执行 `PHOTOSUPER_VERIFY_DIR=V node scripts/version-roundtrip.js INPUT > v.jsonl`、`python3 scripts/verify-version.py V v.jsonl`、`PHOTOSUPER_CROSS_VERSION=1 PHOTOSUPER_VERIFY_DIR=C node scripts/clipboard-roundtrip.js INPUT > c.jsonl`、`python3 scripts/verify-clipboard.py C c.jsonl`。

## 预设和调色工作流程

- 从 [StickerCamera](https://github.com/Skykai521/StickerCamera/tree/9b5ad4ad968fa6e89165f42c66c9dcd5b1a6104e/app/src/main/res/raw)、[WeiboDM](https://github.com/dama2716588/WeiboDM/tree/f1c8394bfe919e8dabe01835d0240d45291d0572/WeiboDM/images/filter) 和 [filterizer](https://github.com/vbalnt/filterizer/blob/b4fa222becded0a0f151925f7e94e2e83c2e2dc5/Country.acv) 读取 25 份 ACV。各预设应用于 RGB 文档，经 PSD 保存、重开和导出后逐字节一致。独立解析检查四条可用曲线与第 5 条空曲线。100 条可用曲线含 394 个控制点。外部文件未随程序分发。用空目录复现可执行 `PHOTOSUPER_VERIFY_DIR=OUT node scripts/tone-presets.js INPUT/*.acv` 和 `python3 tests/check-tone.py OUT/*.acv`。
- 运行 `node tests/tone-fixture.js` 后通过[浏览器](../tests/browser.tone.js)操作取样、拖动、手绘、调整预设和导出，执行 `python3 tests/check-tone.py` 核对像素层、原生记录、ACV、AMP、ALV 和区间 CSV。另运行 `node --test tests/tone.test.js`，检查半透明、选区、HDR、专色、CMYK 黑版、Lab 和分层统计。原生 WebKit 独立测试直方图、铅笔编辑、导出及重新定位通道。

## 原生调整层写回

- 从 824 个外部 PSD / PSB 样本里筛出 78 份含调整图层的文件。逐层修改一个参数，反相层修改不透明度。16 个包含曲线的样本再生成一份铅笔曲线版本。94 份新文件由 [psd-tools 独立核对](../scripts/verify-adjustment.py)，345 条调整记录中包含 42 条手绘曲线，原 3,653 条图层通道数据流相同。Node 另检查 1,765 项相邻数据，包括预设参数、额外通道和尾部字节。
- [合成用例](../tests/adjustment-record.test.js)还覆盖稀疏曲线、保留字段、灰度与旧文件的主通道、XYZ 照片滤镜和原本没有改动过的色阶通道。单独修改中间调时输入与输出白场仍为 255。预览有独立误差，实机编辑尚待确认。
- 复现时新建输出目录，执行 `PHOTOSUPER_VERIFY_DIR=OUT node scripts/adjustment-roundtrip.js INPUT > rows.jsonl` 和 `python3 scripts/verify-adjustment.py OUT rows.jsonl`。

### 分层兼容副本

Windows Photoshop 27.4.0 实测 49 种重存时会失去调整层的组合，涉及 13 种调整层。每种分别保留一层可编辑的上层或只交付一个对象，合计 49 份 PSD、49 份 PSB。Photoshop 重算，修改上层或对象的不透明度，保存、关闭并重开。PhotoSuper 修改内部参数或反相层的不透明度，再交给 Photoshop 重复操作。

[独立读回](../tests/check-protection.py)核对调整记录与源稿、嵌入字节、隐藏状态和合成通道。两轮共 588 次 Photoshop 保存，嵌入对象均与当轮交付文件完全相同。其中 196 次为旋转 180°，或转回后缩到 82% 再恢复原尺寸的结果，与相应参考位置逐通道一致。普通回存按 0 到 255 折算，8 位两轮均完全一致。16 位首轮一致，第二轮峰值 0.0078 以内。32 位两轮峰值均在 0.000016 以内。

另外 8 份文件各有 4 个图层复合。Photoshop 切换复合后逐个回存，32 份回存文件与对应 PhotoSuper 参考图比较了 460,800 个通道值，最大差小于 0.000008。以上测试没有在 Photoshop 内部直接改动不支持的调整。

```sh
node tests/adjustment-handoff.js output/adjustment-handoff
node tests/adjustment-protection.js output/protected output/adjustment-handoff
# 在 Photoshop 运行 tests/photoshop-protection.jsx，选择 output/protected
node tests/adjustment-protection.js output/protected --edit
# 再运行同一个 JSX，选择 output/protected/edited
node tests/protection-comps.js output/protected-comps output/adjustment-handoff
# 在 Photoshop 运行 tests/photoshop-protection-comps.jsx，选择 output/protected-comps
python tests/check-protection.py output/protected output/adjustment-handoff output/protected-comps
# 启动开发服务运行 tests/browser.protection.js
```

### 通道混合器

用合成色阶、单色混合、正负常数、超白及负浮点样本核对 RGB 8、16、32 位与 CMYK 8、16 位。Windows Photoshop 27.4 分两次分别重开 60 份原稿和 60 份修改稿。另用 PhotoSuper 在从 Photoshop 返回的稿件上改回原参数，重算合成图。独立读回核对了 `mixr` 的有效系数、全部底层颜色通道以及 180 次合成结果。4,144,896 个整数样本完全一致，888,192 个浮点样本最大差小于 0.00000012。16 位色阶采用 Photoshop 可往返的工作值，普通保存仍保留导入文件的原始通道精度。

```sh
node tests/channel-mixer.js output/mix-host
# 在 Photoshop 中运行 tests/photoshop-reopen.jsx，选择 output/mix-host
node tests/channel-mixer.js output/mix-host --returned
# 再次运行相同的 Photoshop 脚本，选择 output/mix-host/changes
python tests/check-channel-mixer.py output/mix-host
```

## 图层样式的原始字段

- 读取 Krita 的[五个库](https://github.com/KDE/krita/tree/8eb57c117c68773023ff097b94563f04232a4311/sdk/tests/data/asl)和 [teststyles.asl](https://github.com/KDE/krita/blob/8eb57c117c68773023ff097b94563f04232a4311/libs/image/tests/data/teststyles.asl)。[整库重写](../scripts/style-presets.js)六份与原文件逐字节相同。三十个预设分别应用到图层、保存 PSD、重开并另存单项 ASL 到新文档再次应用。[独立读回](../scripts/verify-style-presets.py)对照 137 项效果字段及 8 份图案引用。外来库仅用于测试，未随项目分发。
- 运行 `node tests/retouch-fixture.js` 和 `node tests/pattern-fixture.js` 后，执行[浏览器流程](../tests/browser.styles.js)和 `python3 tests/check-styles.py`，检查文字保持、投影顺序与缩放、关闭的斜面及其纹理、等高线和导出的样式库。WebKit 流程另覆盖了重排、导出和导入应用。对 661 份有可用合成图的样本重新合成，242 份完全一致，582 份最大绝对误差不超过 2，642 份平均绝对误差不超过 1。溶解与含杂色的渐变描边仍有明显差异。

- 样本结果只覆盖可解析的数据。还需单独对照渲染并用 Photoshop 实机验证继续编辑。
- [测试脚本](../scripts/style-roundtrip.js)从同组 824 份 PSD / PSB 取到 219 份带现代样式记录的原稿。改动 463 份单项和 4 份列表里的不透明度或浮雕深度，另有 33 份仅含未显示的效果，切换主开关。原样编码 500 份描述符一致，修改后逐字节核对 9,724 个相邻字段。用 [psd-tools 独立读回](../scripts/verify-style.py)确认所有改值和 921 条图层记录中的 3,716 个原始通道。
- [合成测试](../tests/style.test.js)给样式、阴影和颜色嵌套自定义键，在旧版 `lrFX` 插入非零保留字段。覆盖重排、复制、删除、单项与多项互转、共享光照、历史隔离、后台序列化及冲突拒写。保留私有字段不能保证第三方插件重新识别其含义。

```sh
mkdir -p output/styles
PHOTOSUPER_VERIFY_DIR=output/styles node scripts/style-roundtrip.js /path/to/fixtures >output/styles.jsonl
python3 scripts/verify-style.py output/styles output/styles.jsonl >output/styles-check.jsonl
```

## EPS 与 DCS 印刷分色

- 用三份旧版 Photoshop 的 EPS 测试直读。取 [Photoshop 5.0.2 的灰度图](https://github.com/ccnlab/figs/blob/8727b592f110ba56c088ce8804e14c72891124c2/fig_da_cs_rew_rew.eps) 中的 EPS 段和 Photoshop 6 的 [cma](https://github.com/qusers/qsource/blob/a40e0b476b38beb7e2e7e10a6f7955ca35426a08/documentation/tutorials/cma.eps) 与 [cam](https://github.com/qusers/qtutorials/blob/73e4bc919b4b5fc7ed75868f3d8d641247be0c02/inputs/lie/cam.eps) 的图像段。全过程没有执行稿件中的 PostScript 程序。用 Python 解出原十六进制像素后对照 psd-tools 读取的新 PSD，三份共 283,544 个样本一致。原文件未提交。
- 对 824 份 PSD / PSB 按模式输出 791 份 EPS 和 33 份 DCS。用 [独立脚本](../scripts/verify-eps.py) 解出二进制、十六进制、ASCII85 行数据与内嵌色版，再用 psd-tools 核对读回 PSD。2,420 个通道、375,326,766 字节通过。55 份需显式转换，另有合成图不全的原件需要先重建。可直接检查的 2,085 个原色通道，还核对了源文件的对应样本与完全透明处的纸白值。
- 运行 `node tests/eps-render.js` 用独立 Ghostscript 测试自制的 18 份样图。用 `GS_BIN` 指定本机程序。检查无损编码之间的逐像素一致性、RGB JPEG 颜色、路径裁切和透明背景。此流程不会把外来 EPS 交给解释器。Ghostscript 不随应用分发。
- 浏览器和 WebKit 均验证了 CMYK 总墨量预检和分色重开。完成 [浏览器流程](../tests/browser.eps.js) 后运行 `node cli/index.js eps output/playwright/print-plates.dcs --settings '{"original":true}' --dry-run --proof total --ink-limit 230 > output/playwright/print-report.json`，再执行 `python3 tests/check-eps.py`。示例的四张印版在 DCS、ZIP、PSD 之间一致。总墨量峰值为 327.45%，超过 230% 的有 455,676 个像素。MCP 试算返回选定视图的图片。
- 复现批量测试时先建空目录 `OUT`。运行 `PHOTOSUPER_VERIFY_DIR=OUT node scripts/eps-roundtrip.js INPUT > rows.jsonl` 和 `python3 scripts/verify-eps.py OUT rows.jsonl`。Python 需要 psd-tools、Pillow 和 NumPy。结果不涵盖 Adobe 实机、通用矢量 PostScript、印厂输出或不同软件的专色合成外观。详见 [EPS 与 DCS](eps.md)。

## PDF 页面、图层与智能对象

- [Photoshop 双向改字与印版检查](pdf.md#分层-pdf-双向验证)覆盖 12 组、60 份文件，保留版面的改名副本与原生页渲染相同，额外通道按各自原始位深核对。

- 用 [Patchy 互操作讨论中的两份公开样本](https://github.com/SethRobinson/Patchy/issues/776#issuecomment-7491347370) 核对 16 位 RGB 和含文字、组与智能对象的 8 位 RGB。提取私有图层，改名后重建 PDF，独立 PDFium 前后渲染相同。样本未随仓库分发。
- 运行 `PHOTOSUPER_VERIFY_DIR=OUT node scripts/pdf-roundtrip.js INPUT > rows.jsonl` 和 `python3 scripts/verify-pdf.py OUT rows.jsonl`。824 份 PSD / PSB 的派生页均通过 pikepdf 语法检查与 PDFium 渲染。756 份含 Photoshop 私有图层记录，其中 31 份为 16 位。psd-tools 对比 3,208 个图层、12,886 个图层通道、2,494 个合成通道。另 68 份验证的是源稿附件字节一致。
- [浏览器验证](../tests/check-pdf.py)比对原始页、PSB/PSD 附件、页码、边界、透明度与页内图像。16 位 TIFF 预测压缩在 Poppler 26.11.0 出现空白页，现改为无预测 Flate，并用 Poppler、PDFium 双重检查页面中心颜色。macOS WebKit 验证分层 16 位 PDF 保存、栅格化和重开。
- [操作与环境](pdf.md)。以上证据不涵盖 Adobe 实机重开、字体替换、印刷分色和签名。页面外观一致不代表图层内容仍可编辑。

## 注释、计数和测量

- [标注往返](../scripts/analysis-roundtrip.js)为 824 份原稿分别添加注释、计数组、取样点、标尺、标定和日志。47 份为 PSB。比对原始图层记录、像素和压缩合成图。[独立读回](../scripts/verify-analysis.py)验证 830 条注释、1,655 个计数点、824 个取样点和 824 条标定日志，核对 3,395 个图层和 13,620 个图层通道。包含两份图层区段长度为奇数、追加文档级块时需补齐的文件。
- [浏览器流程](../tests/browser.analysis.js)验证从取样、夹角、经过标定的比例标记到自动计数、注释、筛选和导出。[独立检查](../tests/check-analysis.py)核对图层、向量路径的实际长度、可编辑比例文字、两份表格与日志。WebKit 单独完成添加注释、取样、记录、保存和再次读取。
- [合成检查](../tests/analysis.test.js)覆盖声音记录保留、未知版本隔离、取样版本和冲突、空洞与角接、灰度直方图、元数据隔离、调整图像尺寸和画布旋转。Adobe 1074 的原始字节保留与 PhotoSuper 的插件记录分别验证。未验证 Adobe 原生读写测量日志。

```sh
mkdir -p output/analysis
PHOTOSUPER_VERIFY_DIR=output/analysis node scripts/analysis-roundtrip.js /path/to/fixtures >output/analysis.jsonl
python3 scripts/verify-analysis.py output/analysis output/analysis.jsonl >output/analysis-check.jsonl
```

## 文件简介

- [PSD 与 PSB 双向实测](metadata.md#windows-双向实测)在 Photoshop 27.4.0 中交替改动文件简介和图层。6 个合成案例共 24 份文件，独立读取 1,200 个属性，核对多人署名顺序、七类多语种文本、IPTC 摘要和删定位效果。

- [元数据往返](../scripts/metadata-roundtrip.js)修改 824 份 PSD / PSB 的标题、英文译文、关键词、评级和署名行。输入中 768 份带 XMP，306 份有 IPTC，769 份有 EXIF。所有案例原来的图层区域和压缩合成图都逐字节相同。另在内存中添加、清除 GPS 并检查缩略图和历史清理。
- [独立读回](../scripts/verify-metadata.py)使用 ExifTool 13.65 和 psd-tools。824 份的字段和 IPTC 摘要通过核对，含 47 份 PSB、52 份高位深文档。比对 3,395 个图层、13,620 个图层通道。823 份合成图解压成功。`group-divider-blend-mode.psd` 原稿与副本的合成图都报解压长度不匹配，保留了原压缩字节，不计为视觉通过。
- [浏览器流程](../tests/browser.metadata.js)覆盖快捷键、模板、撤销重做、位置清除、图像导出和重开。[检查输出](../tests/check-metadata.py)用 ExifTool 与 psd-tools 验证 PSD、XMP、JPEG、WebP、PNG。WebKit 冒烟测试另改中文标题和评级，保存、重开和原样再存。
- 复现时请安装 ExifTool，并按照下文方式准备独立测试环境和样本目录。

```sh
mkdir -p output/metadata
PHOTOSUPER_VERIFY_DIR=output/metadata node scripts/metadata-roundtrip.js /path/to/fixtures >output/metadata.jsonl
python3 scripts/verify-metadata.py output/metadata output/metadata.jsonl >output/metadata-check.jsonl
```

## 相机 RAW

[传感器与对象检查](raw.md)采用 [14 份 CC0 相机文件](https://github.com/tellodaniel/revelraw-sample-raw-files/releases/tag/v1)和 [FlashRaw 样本](https://github.com/ybouane/flashraw/tree/b589404090c992b051dc314d5cbe638a2c177187/npm/tests/fixtures)及其演示 CR3。相机原稿不随项目分发。

- 19 份真实相机输入按完整传感器解码，最长边输出 768 像素。先输出 32 位线性对象，再更改裁剪、局部曝光和全局参数，保存第二版。故意截断的合成 NEF 单独核对拒绝路径。
- rawpy 和 LibRaw 读取的传感器尺寸与 19 份输入一致。psd-tools 读回 38 个输出，逐份对照内嵌原始 SHA-256、参数、ICC 和 XMP，核对 380 个通道。对象重投影的独立插值参考与缓存及合成样本最大误差低于 0.00000006，以 1 和样本绝对值的较大值归一化。
- 浏览器实测佳能 EOS D60 原尺寸 3088 × 2056、16 位、局部线性蒙版。原稿提取后逐字节一致，内部 PSB、父文档图层和合成图的 RGB 通道一致。合成色卡覆盖浏览器、WebKit、命令行和 MCP。独立读取浏览器两轮及 Mac 输出，检查参数和高位深样本。
- 这些对照验证了本机写入与再编辑。没有对 Adobe Camera Raw 的色调和模型做等值断言，Photoshop 实机结果另记。

## 分层与多页 TIFF

[转换脚本](../scripts/tiff-roundtrip.js)使用同一组 824 份 PSD 和 PSB。823 份按原模式处理，一份双色调在单独副本上先拆出油墨版。各输出大端和小端两份。每个输出再次打开，不改动保存，核对整份文件字节一致。1,630 份可分层文档追加测试层后再存回 PSD 或 PSB。固定通道格式跳过加层。

- [独立读回](../scripts/verify-tiff.py)用 tifffile 解出 1,648 份合成图，对照 psd-tools 解析的来源记录，核查 7,602 个图层记录和 30,340 个通道压缩数据，包含 1,250 个蒙版通道、150 个文字图层、682 个智能对象记录和 1,298 个矢量记录。计数包括两种字节序。对照专色和附加通道，核实已嵌入的 ICC。这里没有把所有合成图逐像素与 Photoshop 截图比较。
- [独立构造](../tests/tiff-fixtures.py)的 69 组数值数据经导入、反向字节序、切换分段布局、重新压缩后，由 [tifffile 和 psdtags](../tests/check-tiff.py) 比较完整样本、48 个图层色版及六页顺序。另测 JPEG 和 BigTIFF 读取、八种方向、畸形偏移、嵌入式 TIFF 智能对象、透明度及 EXIF 重定位。
- [网页流程](../tests/browser.tiff.js)导出分层 TIFF、原样存储、改名存为 PSD、逆序组合两页再打开。独立验证两页顺序、9 个记录、5 个文字图层和合成图像素。CLI 和 MCP 测试覆盖页码与整本复制、试算、源哈希、路径范围和拒绝覆盖。

复现步骤见[分层 TIFF](tiff.md)。大批量检查可先建空目录 `OUT`，执行 `PHOTOSUPER_VERIFY_DIR=OUT node scripts/tiff-roundtrip.js INPUT > rows.jsonl` 后运行 `python3 scripts/verify-tiff.py OUT rows.jsonl`。不要把自己的稿件和报告提交到仓库。

## 双色调与色版

[读写检查](../scripts/duotone-roundtrip.js)在 824 份 PSD 或 PSB 上分别保存双色调稿、修改中间网调值、拆出独立色版，并转回 RGB 验证可以继续加层。1 份原生双色调样本保留专色编号，另 823 份为转换而来的测试稿。用 [psd-tools 和独立字段读取](../scripts/verify-duotone.py)检查 824 组共 2,472 份输出中的油墨名称、曲线、底版、替代 Lab 表、2,029 个油墨色版和 15 个附加通道。所有曲线修改均保留图像数据及图层记录。样本底版共 117,172,241 个像素。

[浏览器测试](../tests/browser.duotone.js)从分层示例建立三色调副本、自定叠印、拖动曲线、撤销、载入 ADO、分色。[独立检查](../tests/check-duotone.py)核对原图、撤销和预设载入得到的三份 PSD 完全相同。这些检查不覆盖印刷机、专色库或 Adobe 实机。

## Photoshop ATN 互操作

使用 [PhotoCraft 公开样本清单](https://github.com/storytold/photocraft/blob/f58d30c04719237d61e2cfd0c93938de957e1221/xtask/atn-corpus.sha256)的 16 套动作，以及 [Domemaster](https://github.com/Lightfielder/Domemaster-Photoshop-Actions-Pack/tree/3978acc7e2bbbfab3da4bef3b764e9d5445cb51c) 和 [vw-Photoshop-utils](https://github.com/vesperworks/vw-Photoshop-utils/tree/c6e94d1c1ae39accb51b3c64219946a6a2f84f7c) 的 6 套动作。只在本机读取测试文件，不把第三方 ATN 或其中的数据收入程序。测试流程只执行能转译且无确认提示的本地编辑操作，输入为两份合成图，一份带选区、一份没有选区。

- 对自己准备的样本使用 `node scripts/atn-roundtrip.js MANIFEST.sha256 NEW_DIR > results.jsonl`，清单每行由 SHA-256、两个空格、相对路径组成。22 套版本 16 的 ATN 经动作模型、JSON 序列化和 ATN 重建，原件与输出逐字节相同。
- 227 个条目包括 6 个空分隔项。7,755 步中有 5,594 步能转译。45 个非空动作的启用步骤都可转译，其中 1 个带交互提示。其余 44 个非交互动作分别在两份测试稿上运行，84 次保存和重开成功，另外 4 次需要选区或取样范围。176 个动作仍有至少一个未支持的启用步骤。样本包含脚本、生成式服务、文件操作和多文档切换。不能据此推断所有 ATN 或 Photoshop 的覆盖率。
- `python3 scripts/verify-atn.py NEW_DIR results.jsonl` 使用独立的 Python 记录读取器和 psd-tools 1.28.0 验证 6,445 个描述符、84 份输出的尺寸、图层数和合成数据可读性。仅在解析 ATN 的数字标识、索引引用时额外读取对象类。版本 12 使用合成记录验证，未纳入这 22 份。
- `tests/browser.atn.js` 和 `tests/check-atn.py` 检查动作选择框、整组导出、回放后单次撤销、修改参数重新导出以及复制层的透明度、位置和通道。演示用 [PhotoSuper.atn](../validation/photoshop/PhotoSuper.atn) 仍需在真实 Photoshop 中加载和重放。

## 动作与批处理

用 `scripts/action-roundtrip.js` 在分层副本上执行带变量和步骤引用的动作，添加组、色块和可编辑文字。`scripts/verify-actions.py` 由 psd-tools 独立读回。824 份源文件中 816 份可加图层，包括 51 份高位深文件、47 份 PSB。核对尺寸、位深、版本、模式、合成通道可解压、新建文字、矩形位置、透明度和原有图层记录，13,620 个原有图层通道的压缩方式和数据一致。其余 8 份固定模式单独标为跳过。

`tests/browser.actions.js` 覆盖录制过程的撤销和重做、快捷键、逐步禁用、执行前确认、动作导入导出、参数绑定、批次总览和逐项预览。运行 `tests/check-actions.py` 检查跨稿件复制的图层位置和透明度、一个标题和三份表格生成的独立文字。`tests/action.test.js` 还覆盖错误绑定、依赖关系、批处理中断、源文件保护和 stdio MCP 服务。以上不代表 Photoshop 的像素或行为验证。

## AI 操作查询与执行

`tests/operations.test.js` 核对每一项 [CLI 和 MCP 操作](automation.md) 的查询、字段、类型、运行示例、输出重开和预览。首次接入时包括 86 项操作，其中 83 项也通过了画布控制台内核。另试跑 63 种滤镜的像素和智能对象版本，以及 16 种调整图层的新建和修改，共 158 项。所有示例基于合成小图，不能证明所有可选参数组合都成立。

`tests/cli.test.js` 使用 MCP 客户端通过 stdio 调用真实服务，检查简短的工具目录、严格参数校验和错误后没有输出文件。`tests/browser.operations.js` 检查中英搜索、外部素材限制、恢复草稿、追加步骤、单次撤销和参数错误。冒烟测试还覆盖旧的控制台操作、笔刷、修图、填充与智能对象嵌套编辑。

## Photoshop 往返验收工具

2026-12-14 在 Windows 上使用 Photoshop 27.4.0 完成了两轮[合成稿实测](windows-photoshop.md)。首轮 53 份、返回 54 份，脚本均完成另存、重开并再次编辑。下列模拟测试用于开发时重复验证异常分支，结果分开记录。

- [实机流程](photoshop.md)分成两个方向。在未安装 Photoshop 的机器，用 `tests/interop.test.js` 和模拟宿主测试 53 份首轮稿、1 份对照稿和 54 份返回稿的读写。覆盖中断、输入损坏、报告路径不合法、另存失败、已有文档保护和漏测。此处的宿主以 PhotoSuper 保存，报告会标出 `SIMULATION ONLY`。
- 运行 `npm run photoshop-kit`、`node tests/interop-host.js`，在离线的 `build/Review.html` 上执行 `tests/browser.interop.js`。测试加入一个 7 × 8 像素差异区域，验证筛选、差异图、备注、下载和反向编辑包。40 张 RGB 及灰度预览中准确找到了这 56 个像素。首轮模拟检查像素层、蒙版与附加通道共计 649 个通道、15,693,826 个原始样本。另有故障注入用例验证能发现修改过的通道、单个手绘样本、重排的投影、被替换的嵌入对象和删除的注释。
- `tests/check-interop.py` 用 psd-tools、tifffile、psdtags 和 pikepdf 独立打开 53 份合成稿和浏览器输出的 54 份模拟返回稿。40 份分层 PSD、PSB 及 41 份返回稿覆盖 457 个图层和 1,756 个非空通道。独立确认了手绘通道的每个值、两项投影的顺序、两项描边的大小、嵌入区域的位深和修改以及互补蒙版。另检查了全景和焦点蒙版浓度、堆栈统计配方与源图、HDR 原片及去重影通道、EXR 原始字节校验、两类颜色查找、色相范围、可选颜色、渐变标记、溶解不透明度与两种位深的 30 条杂色渐变参数。四组 Photoshop PDF 另含 34 个图层和 115 个非空通道。五组分层 TIFF 独立核对两轮共 47 个图层和 161 个非空通道。四组印刷稿核对六个原始版值数组、索引色表、双色调油墨与返回后的画布方向。以上未提供桌面 Photoshop 可编辑性的证明。

## 本机版本与恢复

- [后台保存](recovery.md)在 824 份文件上与常规保存逐字节比对。两种方式都对同一文档执行编辑，覆盖 4,722 个画布和 21,915 个文字记录片段。重建后均能回读，输出字节一致。运行 `node scripts/background-roundtrip.js 样本目录` 可复测。
- `tests/browser.recovery.js` 在独立浏览器环境创建命名版本，模拟页面意外关闭，恢复两个未手动保存的图层。`tests/check-recovery.py` 核对正常保存与后台版本、文本、通道和合成图。Mac 桥接另测拒绝短写、拒绝无效编号、读取完整副本和保护原件。
- 磁盘空间不足、校验错误、同名标签、备份时继续编辑、关闭时仍在写入和暂停自动恢复由 `tests/recovery.test.js` 覆盖。测试模拟出错的存储，不会占满用户磁盘。

## 渐变和独立填充层

Windows 的 Photoshop 27.4.0 实测，全部使用本地合成稿。误差按一个通道的满幅为 255 级归一化，浮点值按原值比较，保留负值和超过白点的值。

| 样本 | 实际操作 | 覆盖 | 结果 |
| --- | --- | --- | --- |
| 渐变填充 | 新建、Adobe 打开切换可见性并回存、从各层重新合成、逐个反向再恢复并重新写入 | 128 份 PSD，5,437 个原生渐变层。384 次图像比较，233,097,822 个色值 | 平均绝对误差 0.00653，峰值 2 |
| 带蒙版的独立填充 | 纯色、图案、图层对齐和文档对齐的渐变。移动、羽化、调整密度、反相、停用或移除蒙版 | 84 份 PSD，168 次比较，8,184,960 个色值 | 平均绝对误差 0.00552，峰值 1.008 |
| 图案缓存范围 | 对相同的 42 份旋转图案测试稿在缩小缓存前后逐项比较 | 2,190 个图层，8,760 个通道，69,149,880 个区域采样 | 全部合并图和对应区域一致。总字节从 1,867,803,895 降到 110,291,087，仅代表这些小蒙版测试稿 |

渐变测试覆盖 8、16、32 位 RGB，五种几何样式，经典、线性、感知、平滑，独立透明度、非均匀中点、重合色标、整数和分数端点。独立 Python 检查器核对每层原生填充、类型、蒙版、色标位置以及三个阶段的合并像素。范围不含随机抖动、杂色和所有 ICC 组合。

复现时，为每次测试使用新的目录。在 Photoshop 没有打开任何文稿时，运行 `tests/photoshop-reopen.jsx`，选择相应测试根目录。脚本从 `input` 打开副本并将结果写入 `returned`。两组测试分别运行脚本。

```sh
node tests/gradient-grid.js output/native-gradients
# 运行 Photoshop 脚本，选择 output/native-gradients
node tests/gradient-grid.js output/native-gradients --returned
node tests/gradient-grid.js output/native-gradients --edit
python tests/check-gradient-grid.py output/native-gradients

node tests/masked-fills.js output/native-fillcrop
# 运行 Photoshop 脚本，选择 output/native-fillcrop
node tests/masked-fills.js output/native-fillcrop --returned
python tests/check-masked-fills.py output/native-fillcrop
```

### 矢量渐变与描边

形状渐变、矢量描边、渐变叠加和图层样式描边共 60 份合成稿，包含 3,270 个形状。Windows Photoshop 27.4 另存后，分别测试从路径重绘，以及把每个形状移动一像素再移回并保存。独立解析器读取原稿、Adobe 另存稿和编辑稿，核对渐变记录、锚点及手柄。坐标无位移。180 次合成比较中，避开抗锯齿边缘的 34,535,700 个颜色分量全部一致。含边缘的整图共 203,420,160 个颜色分量，按 255 标度平均绝对差 0.00304，最大 2。独立检查对每份整图都要求最大差不超过 2。

另用 4 份 8 位 RGB 稿检查 207 个纯色形状，覆盖亚像素平移、斜边、重叠多边形、椭圆和带多个极值的三次曲线。在 Photoshop 中另存后，用 psd-tools 分别解压读出原稿和返回稿的每层透明度，再用返回稿的锚点在 PhotoSuper 重绘。两组比较合计 35,627,008 个透明度样本全部一致。此项只检查形状填充，描边和虚线另测。

```sh
node tests/path-gradients.js output/path-gradients
# 在 Photoshop 中运行 tests/photoshop-reopen.jsx，选择 output/path-gradients
node tests/path-gradients.js output/path-gradients --returned
python tests/check-path-gradients.py output/path-gradients

node tests/vector-grid.js output/aa-grid
# 在 Photoshop 中运行 tests/photoshop-reopen.jsx，选择 output/aa-grid
node tests/vector-grid.js output/aa-grid --returned
python tests/check-vector-grid.py output/aa-grid
```

### 发光与描边

Windows Photoshop 27.4.0 实测 90 份 PSD 和 48 份 PSB，各位深 46 份。含内外发光、渐变叠加、内外和居中描边。先由 Photoshop 重新合成并保存，再把活动效果不透明度改为 62%，保存、关闭并重开检查。PhotoSuper 读取修改稿，改变大小或角度，再交给 Photoshop 重算。独立读取器对照两轮的原生参数、564 个颜色与透明度标记和合成通道。

按 0 到 255 计算，每种位深两轮共比较 12,048,438 个 RGB 分量。8 位平均绝对差 0.04186，峰值 3。16 位平均 0.00213，峰值 2.4981。32 位平均 0.00222，峰值 2.4963。这些数字不覆盖所有杂色、抖动、混合模式或第三方样式。

```sh
node tests/lighting-fixture.js output/lighting
# 在 Photoshop 运行 tests/photoshop-lighting.jsx，选择 output/lighting
node tests/lighting-fixture.js output/lighting --edit
# 在 Photoshop 运行 tests/photoshop-reopen.jsx，选择 output/lighting/edited
python tests/check-lighting.py output/lighting
# 在开发服务运行 tests/browser.lighting.js，检查恢复透明度、撤销、重做和下载 PSB
```

## 图案

- [图案](patterns.md)由 `scripts/pattern-roundtrip.js` 和 `scripts/verify-patterns.py` 独立核对。816 份可添加图层的 PSD 或 PSB 写入新图案和填充层，原有 13,620 个通道和 47 份嵌入图案保持一致。8 份固定通道文档不能添加图层。51 份高位深文档按位深检查对应的图案表。
- `tests/browser.patterns.js` 与 `tests/check-patterns.py` 核对取样、图层相位、链接状态、PAT 和 GPAT 格式及 31,104 个 RGBA 样本。另用 3 个外部 Photoshop PAT 文件核对 16 份记录，含 CMYK、Lab 和多通道样本。

## 视频时间轴

- [关键帧](timeline.md)的 `scripts/timeline-roundtrip.js` 与 `scripts/verify-timeline.py` 在 802 份文件上核对 812 份输出、3,395 条图层记录，其中包括 5 份已启用视频时间轴的 PSD 和 PSB。现有 14 份帧动画、8 份固定通道稿另测。逐项比对音轨、剪辑范围、原生变换及附加参数中的重复键值。
- 先运行 `python3 tests/check-timeline.py --fixture` 创建 0.5 秒测试音，再执行 `tests/browser.timeline.js`。用 `uv run --no-project --with psd-tools==1.28.0 --with av==19.1.0 --with numpy python tests/check-timeline.py` 读回两版标题 PSD，并检查 MP4 和 WebM 的 20 帧画面与 48,000 个采样点。两者声音起止误差均小于 2 毫秒。部分 FFmpeg 8.0.1 本机解码在读完 Opus 后报告包头警告，对照文件也可复现。另用 PyAV 核对实际采样数。

## 帧动画

- [帧动画](frames.md)在 811 份可处理的样本中建立或编辑帧，逐一应用 14 份原稿中的 88 帧。`scripts/frame-roundtrip.js` 与 `scripts/verify-frames.py` 独立验证 899 份存档和 3,578 条图层记录。另有 8 份固定通道和 5 份视频时间轴文档单独处理。
- `tests/browser.frames.js` 通过界面做文字位移与淡出，插入两帧，拖动排序，播放并输出 PSD、GIF、动画 PNG。`tests/check-frames.py` 用 psd-tools 和 Pillow 确认帧顺序、位移、不透明度、时长及循环设置。

## 图层与混合

- [图层复合](comps.md)在 816 份文件中新增记录，另逐个应用外部原稿的 19 个方案。`scripts/comp-roundtrip.js` 与 `scripts/verify-comps.py` 共验证 835 份输出及 3,524 条图层记录。新增记录时原有图层通道、合成和无关元数据未变。`tests/browser.comps.js` 和 `tests/check-comps.py` 覆盖在面板录制、切换、重排、导出、重开，以及再作为智能对象置入。
- [图层往返](layers.md)覆盖 816 份可使用图层操作的 PSD 或 PSB，另 8 份固定通道的平面文件跳过。颜色、位置锁和链接的修改保留已有合成与图层载荷。追加灰度混合阈值、深挖空和内部混合后，原图层通道字节仍相同。1,632 份输出通过独立检查。
- [浏览器流程](../tests/browser.layers.js)操作多选、链接移动、跨组拖放、解组、分离滑块、盖印与撤销。[独立检查](../tests/check-layers.py)核对分组索引、原生混合阈值、图层标记及锁定。命令行与 MCP 还覆盖批量对齐、引用和嵌套目标。
- [单元测试](../tests/layers.test.js)覆盖保护位、高位深读回、不可见图层、不同合并方式和组内锁定。主界面编辑流程核对新图层位于所选层正上方，并逐像素比对导出 PNG 与存档内的合成图。

## 裁剪、尺寸和变换

- [分层变换测试](geometry.md)分别对 824 份原稿执行裁剪、旋转 90°、缩小至约 65% 并设为 300 PPI。2,472 份输出通过独立结构检查。裁剪和旋转额外比对 16,584 个像素层或合成图的通道平面。按位比较不适用于重采样。
- [界面流程](../tests/browser.geometry.js)覆盖裁剪后恢复、拉直、分辨率、九点锚定、拖动参考线、选区翻转和文字变换。[独立读回](../tests/check-geometry.py)核对 5 个文字矩阵、分组、像素层边界、两条参考线、300 PPI 和最终 544 × 832 画布。
- [单元测试](../tests/geometry.test.js)覆盖连续旋转后字节一致性、HDR 负值、蒙版与路径对齐、图层组变换和受保护后代导致的整体回滚。

## 选区与蒙版

- [内置模型](../assets/README.md) 由 [固定版本转换器](../scripts/build-selection-models.py) 编译。分别运行 `node tests/selection-models.js` 和 `python tests/check-selection-models.py`，核对全部 23 组输出。独立 ONNX Runtime 使用未经转换的同一模型，检查的是实现偏差。模型是否正确识别图像需要另测。
- 运行 `node tests/face-fixture.js 本机的astronaut.png`，再执行 [断网浏览器用例](../tests/browser.subject.js) 和 `python tests/check-subject.py`。验证取消、换文档、单人框选、双人、选区预览、透明背景、点选右侧人物、Shift 加选、手动框选、图层蒙版与三个命名 Alpha 通道。独立检查器比较 524,288 个蒙版采样点和局部的前景与背景。图像不随仓库或安装包分发，未送入 Photoshop。
- 运行 `node tests/subject-batch.js output/subject-batch` 生成几何测试图并执行实际 CLI 动作。通过 Photoshop 运行 [原生编辑脚本](../tests/photoshop-subject.jsx)，选择这次输出目录，再执行 `python tests/check-subject-batch.py output/subject-batch`。Photoshop 27.4.0 核验 8、16、32 位 PSD / PSB 六份，每份改名保存、反相蒙版另存并重新打开。原始 RGB 图层样本未变，返回的蒙版与独立 Alpha 共 3,483,648 个样本逐值匹配。两处不同圆心测试的最低轮廓交并比为 0.99924。程序对新建的 16 位选区通道使用与蒙版相同的字值换算，原有通道不额外取整。
- `npm run win:smoke` 还从本次 Windows 安装包直接运行主体识别、建立蒙版、保存并重开，检查轮廓大小。

- [浏览器流程](../tests/browser.selection.js) 覆盖选框切换、组合、重新选择、快速蒙版、修边、色彩范围、透视选区、工作路径、Alpha 通道和再次打开。[独立读回](../tests/check-selection.py) 在 1536 × 1024 图像的 1,572,864 个位置逐一比对图层蒙版和 Alpha 通道。
- [单元测试](../tests/selection.test.js) 覆盖局部取样、透明度、剪切、蒙版、子像素、孔洞、等亮度异色边缘、图割和识别失败时不改动文档。[CLI 和 MCP 测试](../tests/cli.test.js) 覆盖预览与写入边界。
- [Mac 测试](../mac/README.md) 通过 WebKit 运行本机识别并保存带蒙版的 PSD。在 [scikit-image 示例](https://scikit-image.org/docs/stable/api/skimage.data.html) 的 coffee、astronaut、chelsea 上，主体均得到非空蒙版，人物识别仅通过 astronaut。独立解析 coffee 输出，蒙版的灰阶范围为 0 到 255。三张图片仅用于本机验证，未随项目分发，不能代表其他题材的识别精度。

## 转换为智能对象

Windows Photoshop 27.4 对 43 份相同来源的合成稿分别执行原生转换，或打开 PhotoSuper 的副本。涵盖隐藏、剪贴、硬蒙版、羽化、透明度、组、出血、图层样式、文字、形状、调整层，以及 RGB、灰度、CMYK 和 Lab 的可用位深。子稿尺寸和放置坐标均一致，额外测量的 269 个样式和形状组合边界也与原生结果相符。

- 43 份都在 Photoshop 打开子文档，3 份改字、40 份改透明度，另存父文档并重开后再次编辑。PhotoSuper 接着修改同一份子文档并回存父文档。独立读取器核对 82,800 个原生颜色通道值，包含 CMYK 的黑版。分离出的像素与父稿原值相同。
- 打开 PhotoSuper 成稿重算，4,674,000 个颜色样本平均绝对差 0.000009，最大 0.0039，按 0 到 255 计。另一路让 Photoshop 从源稿重新执行转换，平均绝对差 0.00534，超过 2 的 501 个像素均在 3 份文字稿中，峰值 111。文字基线与实际着色范围相同，字边覆盖尚有差异。
- 浏览器用快捷搜索先按整页转换并撤销，再按图层范围转换，编辑标题、更新父稿并重开。独立读取确认 810 × 510 父稿中只有选中的文字进入 170 × 64 的 PSB。文档级排版记录补齐后，3 份内部文字稿均可直接打开，不再弹出更新文字提示。HDR 显示关闭的电脑仍可能提示检查显示设置。
- [单元测试](../tests/smart-convert.test.js)还检查父稿的 XMP 和参考线留在外层，共享素材、颜色配置、图层锁和旧版脚本的图层复合均可继续使用。

```sh
node tests/smart-fixture.js
# 在本地开发服务运行 tests/browser.smart-convert.js
node tests/smart-convert.js output/smart-convert
# 在 Photoshop 运行 tests/photoshop-smart-convert.jsx，选择 output/smart-convert
node tests/smart-convert-back.js output/smart-convert
python tests/check-smart-convert.py output/smart-convert --edited --browser output/playwright/smart-convert.psd
```

## 转换为图层

在 Windows Photoshop 27.4 中分别执行原生转换和强制重算 PhotoSuper 导出的 PSD。12 份「按原始尺寸居中」与原生结果的类型、范围、模式和不透明度一致。文字变换各项差值小于 0.00001。原生结果和导出结果的 RGB 平均绝对差为 0.000798，峰值 3，按 0 到 255 计。

25 份两种放置方式的导出稿包含 8、16、32 位、倾斜、镜像、画布外出血、嵌套滤镜、蒙版和浏览器实操。与 Photoshop 重算比较 6,755,076 个颜色样本，平均绝对差 0.000452，24 份峰值不超过 2。浏览器文字稿有 29 个像素超过 2，峰值 9。原尺寸模式移除变换、外层滤镜不再参与合成，转换前后另行统计，不能以重算差值代表这个变化。

Photoshop 对其中 21 份改字、4 份改透明度，另存、关闭、重开后再改。PhotoSuper 再次修改并保存。独立读取器检查各轮的文字、坐标、透明度、蒙版逐点值、嵌套素材和隐藏的原对象字节。25 份均通过。此组结果只覆盖合成稿。

```sh
node tests/smart-fixture.js
# 启动本地开发服务并运行 tests/browser.smart-layers.js
node tests/smart-layers.js output/unpack --browser
# 在 Photoshop 中运行 tests/photoshop-smart-layers.jsx，选择 output/unpack
node tests/smart-layers-back.js output/unpack
python tests/check-smart-layers.py output/unpack --edited
```

## 智能对象与智能滤镜

- [智能对象](smart.md)覆盖 44 份文件中的 341 个置入实例。平移、复制、替换和透视变换的三轮检查共写出 132 份分层文件。另一次整体回归对 824 份原稿检查字节一致性，并独立读回 1,640 份改动副本。
- [滤镜](filters.md)的 8、16、32 位组合测试覆盖 189 种类型和位深组合。另有 117 组文件内的效果进行视觉对照，其中 115 组可强制重算。独立的[保留检查](../scripts/verify-filters.py)对 27 份修改输出核验蒙版、混合与还原的图层像素。
- [浏览器嵌套编辑](../tests/browser.smart.js)、[滤镜与蒙版](../tests/browser.filters.js)、[AI 控制台](../tests/browser.smart-console.js)分别配套 [check-smart.py](../tests/check-smart.py)、[check-filters.py](../tests/check-filters.py)、[check-smart-console.py](../tests/check-smart-console.py)。CLI 与 MCP 还验证了嵌套操作不能读取工作目录外的文件。
- 在下方浏览器复现命令中替换测试文件名即可。`browser.smart.js` 需要先在空输出目录准备 324 × 204 像素、四层的置入素材。

```sh
mkdir -p output/playwright
node cli/index.js new --format PSB --width 324 --height 204 --ops - -o output/playwright/inset.psb <<'JSON'
[
  {"op":"shape","kind":"rectangle","x":4,"y":4,"width":316,"height":196,"radius":16,"color":"#1f3c41","strokeWidth":4,"strokeColor":"#ffd796"},
  {"op":"text","text":"SUMMIT","x":30,"y":105,"font":"Arial-BoldMT","color":"#ffca86","size":44},
  {"op":"text","text":"DOLOMITI   •   2026","x":34,"y":146,"font":"ArialMT","color":"#fdf9f2","size":16}
]
JSON
```

## 形状与路径

- [矢量往返](vector.md) 涉及 246 份文件，写入 706 次填充更改，其中 606 次同时更新描边，另改 41 个独立矢量蒙版。再次保存命名和剪贴路径后，两轮共 492 份输出通过独立解析器的指定检查。
- [界面测试](../tests/browser.vector.js) 使用矩形工具、钢笔、直接选择、形状属性和路径面板。[独立检查](../tests/check-vector.py) 核对四角半径、三色渐变、虚线、贝塞尔手柄、蒙版浓度、羽化和路径资源。
- [组合测试](../tests/vector.test.js) 还覆盖 PSD、PSB、高位深、双通道蒙版、属性分离与移除、锚点插入和原始图层字节保留。

## 文字与排版

- [文字往返](type.md) 检查 42 份样本中的 75 个文字图层。两轮共 84 份编辑输出通过结构回读和独立检查。
- [界面测试](../tests/browser.type.js) 操作局部选区、路径控制柄、段落、文字变形和批量替换。[独立脚本](../tests/check-type.py) 检查保存所得 PSD 中 6 个编辑对象、字号与颜色、路径、段落对齐及弯曲值。
- 全局文字编辑现已支持两种可识别的排版结构。下方早期预览阶段的保护策略仅作历史对照。

### 字偶距和旧版文字记录

在 Windows Photoshop 27.4 用相同的字体、字号和排版引擎做两组对照。一组使用数字键的 `Txt2`，一组使用合成的旧版具名记录。每组分别在 RGB 8 位、16 位检查 16 个标题，覆盖中英文、正负值、手动 0、相邻相同值、混合字号、光学模式和 7 种抗锯齿设置。

- 两种记录共 64 个标题，208 对手动值。Photoshop 重新排版 PhotoSuper 保存的 PSD，与在 Photoshop 中直接设置相同字偶距的对照层比较，11,366,400 个透明度样本完全一致。
- PhotoSuper 读取 Photoshop 创建的字偶距，插入或删除前缀、替换数字或恢复度量设置，保存后还剩 192 对。两轮共核对 512 次 Photoshop 字偶距读数。Python 通过 psd-tools 分别核对局部 `TySh` 的右字符、全局记录的左字符索引、抗锯齿和光学设置。旧版使用 `KernRun.RunData.ManualKern`，新版使用模型中的数值键 8。
- 原始两组的本地预览和 Photoshop 重排相比，透明度按 255 归一化的平均绝对偏差约 0.662，79,004 个样本差值大于 2，峰值 255。光学字距暂按字体度量预览。上述原生对照使用同一排版引擎。新旧引擎之间的渲染可能不同。
- Photoshop 再编辑用例追加感叹号。通过脚本整体替换 `textKey` 时，Photoshop 自身会重置部分手动值，测试脚本在替换后显式恢复原字偶距。不能据此推断其他脚本整体替换文字时会自动保留所有手动值。

在项目根目录用空目录名执行。测试只操作生成的合成稿。

1. 运行 `node tests/type-kern.js output/pairs`。另一轮使用 `node tests/type-kern.js output/pairs-old --legacy`。
2. 在 Photoshop 执行 [photoshop-type-kern.jsx](../tests/photoshop-type-kern.jsx)，选择本轮目录，核对首轮 128 条读数。
3. 重复前两步，脚本会使用第一轮的 Photoshop 对照稿。运行 `python tests/check-type-kern.py output/pairs` 或换成对应目录。
4. [浏览器操作](../tests/browser.type-kern.js)使用 `node tests/inline-text-fixture.js` 生成的空白稿，检查光标、选区、快捷键、撤销和重开。Windows 包另测画布编辑、切换到字符面板及保存。

### 段落框和文字溢出

Windows Photoshop 27.4 重新排版 128 个合成段落框。样稿包括中英文、数字、混合字号、缩进、段间距和固定行距。PhotoSuper 先保存并重开，再对每组 32 个框调整框高、32 个框缩小字号。Photoshop 强制重排、保存、关闭、重开，将每个框加高到 900 px，再编辑原文字层并保存。

| 检查 | 单行排版，8 位 | 整段排版，16 位 |
|---|---:|---:|
| 逐层比较，加高后像素未变 | 64 / 64 | 64 / 64 |
| Photoshop 可继续编辑 | 64 / 64 | 64 / 64 |
| 本地与 Photoshop 断行相同 | 64 / 64 | 63 / 64 |
| 行数 | 211 | 208 |
| 最大水平行首偏差，px | 0.035 以内 | 2.36 以内 |
| 最大基线偏差，px | 0.002 以内 | 0.002 以内 |
| 每层全画布透明度平均绝对差，0 到 255 | 0.2732 | 0.4082 |

独立读回检查文字、字号、局部框、变换、排版模式和每层透明度。每组对照 23,808,000 个透明度值，包括透明区域。加高前后相同只说明没发现被截的文字。PhotoSuper 与 Photoshop 的字形栅格化仍有差异，两组最大偏差都达到 255。整段排版的 Georgia 示例中，单词 and 出现在不同的行。

```sh
node tests/paragraph-fit.js output/paragraph
# 在 Photoshop 运行 tests/photoshop-paragraph-fit.jsx，选择 output/paragraph
python tests/check-paragraph-fit.py output/paragraph
node tests/paragraph-lines.js output/paragraph
node tests/inline-text-fixture.js
# 在开发服务运行 tests/browser.paragraph.js 和 tests/browser.inline-text.js
```

### 修改价格和日期

Windows Photoshop 27.4 为 8 位与 16 位 RGB 测试稿创建 192 个可编辑标题，覆盖 8 种字体、18 到 72 像素字号、日期、时间、价格、百分比和连续数字。其中 64 个标题更改了字符数。对每层单独测量，不用叠在一起的合成预览判断字形。

- 以 Photoshop 原生改字为对照，比较 19,718,400 个透明度样本。关闭原始排版提示并整行重画时，130,148 个值有差异。保留原始字形后为 7,688 个，192 个标题的绝对误差总和均下降，58 个完全相同。仍有个别字边差异较大，最大值 159.38，按 0 到 255 计。独立读取的 1,328,928 个着色通道值均与原生字体填色相符。
- Photoshop 重算 PhotoSuper 成稿，192 层透明度均未变化。再次改字、保存、关闭、重开和继续编辑后，PhotoSuper 可接着改字并保存。独立读取核对各次文字、字体、字号和坐标。
- 在同一次编辑中直接键入原值，不用撤销命令，两份输出共 4,005,401 字节均与输入相同。[界面测试](../tests/browser.type-digits.js)另查改价、撤销、重做和重开。8 位与 16 位的浏览器输出对照原生改字，各有 18 和 19 个透明度值不同，最大偏差 32。
- 结果只适用于这组字体和稿件。复杂混排、变化字形、字体替代和手工调整过的字距仍需在目标电脑核对。

```sh
node tests/type-digits.js output/type-digits
# 在 Photoshop 运行 tests/photoshop-type-digits.jsx，选择 output/type-digits
node tests/type-digits.js output/type-digits
node tests/type-digits-ui.js output/type-digits
# 在开发服务运行 tests/browser.type-digits.js
# 再次运行相同 JSX，选择相同目录
node tests/type-digits.js output/type-digits
python tests/check-type-digits.py output/type-digits --returned --browser output/playwright
```

## ICC 读写与校样

- [颜色配置验证](color.md)在 824 份样本中使用了 813 份。5 份位图、5 份 Lab 和 1 份多通道未使用。独立解析 1,971 份输出，含 813 次指定、379 次移除、779 次同模式转换。指定和移除的 1,192 份在图像资源段之后逐字节不变。
- 转换后核对 3,084 条图层记录。8 位 RGB 图层中有 104,263,442 个 Alpha 大于零的像素与 Pillow / Little CMS 结果相同。两边使用同源色彩引擎，这项结果没有验证 Adobe 的渲染器。另用浏览器和 macOS WebKit 检查带配置的存档、软校样与重新打开。浏览器独立测试检查 8 个图层、5 个文字层、灰度副本和 4 份嵌入 ICC 的光栅输出。

## 多种颜色与高位深

- [文件结构测试](preservation.md) 递归读取 824 个 PSD 和 PSB 样本，检查无修改另存，另用 psd-tools 读回 1,640 份编辑结果。
- [通道界面](../tests/browser.channels.js) 将示例合成亮度保存为专色，复制、反相并用画笔修改，建立图层蒙版。保存后检查重新打开、删除通道与撤销。[独立脚本](../tests/check-channels.py) 核对中文名称、专色值、不透明度及蒙版与通道数据。
- [PSB 界面](../tests/browser.precision.js) 从打印预设创建 300 PPI Lab 16 位透明文档，绘制矩形，保存后重开。[检查脚本](../tests/check-precision.py) 独立核对文件头、图层和分辨率。
- [精度测试](../tests/precision.test.js) 涵盖用不同版本、位深、模式创建的 20 种文件组合，并单独检验单点修改后的 CMYK 色版原值、16 位细节、浮点负值和高光。测试未覆盖所有 ICC、颜色转换、油墨、透明混合和滤镜。
- 原生 Mac 构建通过签名校验，WebKit 验证了示例保存、重开、原样另存和分块文件处理。

## 早期 0.1.0 记录

本阶段以本机生成稿和公开的 [psd-tools 测试文件](https://github.com/psd-tools/psd-tools/tree/62d8a13ead3b50e20656be9770438fdbe0763ba1/tests/psd_files) 为输入。测试样本未随仓库分发。

| 检查 | 结果与适用范围 |
| --- | --- |
| [二进制写入](preservation.md) | 扫描 69 个小样本，59 个符合 RGB 8 位分层编辑条件。每个样本改名一次，再增层一次，118 个输出通过独立读取和指定字段核对 |
| 文字保护 | 在浏览器打开带 Txt2 的外部 text.psd，文字内容修改被拦截，未修改下载副本与原文件逐字节一致 |
| 画布编辑 | 在示例内双击改标题，添加曲线，重开曲线面板，查找嵌套图层，绘制笔迹和蒙版，撤销与重做，重新打开保存的 PSD，导出 PNG |
| 独立回读 | psd-tools 读出 10 个图层和组、修改后的文字、曲线和蒙版。该示例的 PNG 与 PSD 内嵌合成图 RGBA 四通道最大绝对差均为 0 |
| macOS | 测试 [WebKit 桥接](../mac/README.md)、原生分块保存、取消保存、短写、示例重新打开及第二次导出相同字节 |
| CLI 与 MCP | 使用 SDK 客户端测试限定目录、只读检查、预览、不覆盖原文件、过期输入和批量操作。没有修改用户全局客户端配置 |
| Drive | 在隔离的私有目录测试真实双向新增、原位修改、单文件删除和整目录归档。人为制造同名分歧时写入数为 0，两个版本都还在。另有模拟异常测试 |

上表未验证 Adobe Photoshop 的渲染或编辑行为。内嵌合成图由 PhotoSuper 生成，与导出图片相同只能证明该路径一致。正式使用前还需 [Photoshop 实机检查](photoshop.md)，尤其是文字排版、色彩、智能对象、链接、蒙版与效果。

## 复现浏览器测试

先运行 `npm start`。在另一个终端从项目根目录运行下面的命令。需要 Chrome、Playwright CLI、Python 和 psd-tools。测试使用单独的浏览器会话，输出到 `output/playwright`。

```sh
mkdir -p output/playwright
npx --yes --package @playwright/cli playwright-cli --session photosuper-check open http://127.0.0.1:4317
npx --yes --package @playwright/cli playwright-cli --session photosuper-check run-code "$(cat tests/browser.flow.js)"
uv run --no-project --with psd-tools==1.28.0 python tests/check-flow.py
npx --yes --package @playwright/cli playwright-cli --session photosuper-check close
```

## 后续验收顺序

1. 在真实 Photoshop 中执行另存、重开、继续编辑、再次保存，记录按版本和特性划分的失败样本。
2. 优先扩充文档级文字缓存、智能对象内容、蒙版和剪贴混合，逐项建立原始块和视觉差异检查。
3. 扩充大尺寸与多位深样本，验证色彩管理、分块解码、内存上限与恢复能力。
