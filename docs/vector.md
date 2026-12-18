# 形状、路径与矢量蒙版

## 用原色绘制像素形状

按 U 选矩形或椭圆，把选项栏的绘制模式改成「像素」。点「填充」设置前景色，也可先用 I 从画布取色。椭圆可以取消「消除锯齿」来画硬边。拖动时显示预览，释放后生成新的像素图层。像素形状可直接用画笔修改，需继续调整路径和描边时选「形状」模式。

CLI、MCP 用 `rect`、`ellipse`，和[画笔](brushes.md#原生颜色取样与绘制)一样可用十六进制、`screen`、同模式的 CMYK 或 Lab 分量及取色结果的 `pixelColor`。例如给 CMYK 文档画单黑硬边椭圆。

```json
[{"op":"ellipse","x":10,"y":8,"width":76,"height":37,"antialias":false,"color":{"c":0,"m":0,"y":0,"k":100}}]
```

普通尺寸的像素椭圆和椭圆选框采用同样的覆盖率。画布外的部分保留在图层内。只有 1 像素宽或高时，像素工具画线，椭圆选框会得到空选区。矢量椭圆保留贝塞尔曲线，边缘可能与像素工具不同。

## 给印刷稿改色

双击形状图层，或在快捷搜索里输入“分色”，打开「形状属性」。选择「填充」或「描边」，在颜色下方直接输入文档通道数值。CMYK 输入 0 到 100 的百分数，面板汇总总墨量。「单黑」将 C、M、Y 清零并把 K 设为 100。Lab 输入 0 到 100 的 L 以及 −128 到 127 的 a、b。「中性灰」保留 L 并将 a、b 清零。可输入两位小数。

在 CMYK 与 Lab 文档里，选色器显示的是屏幕预览。不同的印刷色可能看起来相同。需要精确复用时请复制通道数值。旧稿如果保存的是另一种色彩模式，面板会注明换算值。改颜色或点「固定分色」「转为 Lab」才写入新的颜色记录。只改路径或描边宽度会保留原来的颜色。未标记的 CMYK 文档建议先在「编辑 → CMYK 工作空间」指定原稿的印刷条件。

CLI 与 MCP 的 `shape` 和 `editShape` 均接受 `#rrggbb`，也可以按文档模式提供完整通道。下面的操作在 CMYK 文档里创建带单黑描边的图层。

```json
[{"op":"shape","kind":"rectangle","x":18,"y":18,"width":260,"height":90,
  "color":{"c":83,"m":37.5,"y":29.4,"k":5.2},
  "strokeWidth":2,"strokeColor":{"c":0,"m":0,"y":0,"k":100}}]
```

Lab 可使用 `{"l":63.15,"a":-33.17,"b":-18}`。通过 `inspect` 查看图层的 `vector.nativeColor` 和 `vector.nativeStrokeColor`。输入时用 `color`、`strokeColor`。通过颜色选择器或十六进制值创建的新纯色采用文档的分色，8 位 Lab 重映射回屏幕时可能相差一个色阶。

## 在画布上编辑

- 按 U 画形状，选项栏可切换圆角矩形、椭圆、直线、多边形和星形。按住 Shift 等比绘制或约束直线角度，按住 Option 或 Alt 从中心绘制。矩形和椭圆也可切换到像素模式。
- 按 P 开始路径。单击添加角点，拖出平滑手柄，按住 Option 或 Alt 单独拉出手柄。点起点闭合，Enter 完成开放路径，Shift Enter 闭合。Delete 撤回上一个点，Esc 放弃当前草稿。钢笔也可输出形状图层。
- 按 A 选择锚点或切到整个子路径。拖动方块或圆柄，Shift 多选，方向键微移。Option 或 Alt 单击线段加点、单击锚点切换角点和平滑点。加点时对原曲线做三次贝塞尔细分。
- 双击形状图层编辑填充、描边、尺寸和矢量蒙版。点渐变条增加色标。切到「路径」面板可将工作路径存为命名路径、指定印刷剪贴路径、创建矢量蒙版或沿第一条子路径排字。命名路径与工作路径可以分开改动。
- 蒙版缩略图用于像素蒙版。矢量蒙版在路径面板中编辑。像素蒙版和矢量蒙版各自支持浓度、羽化和停用，可分别移除。移除形状的矢量蒙版后会保留填充层。

## 批量处理

以下操作可用于 AI 控制台、CLI 和 MCP。坐标单位是文档像素。`paths` 的每条子路径含 `knots`、`open` 和可选的 `operation`、`fillRule`。角点写为 `[x,y]`，贝塞尔锚点写为 `[入柄X,入柄Y,x,y,出柄X,出柄Y]`。联动手柄时用 `{"points":[0,10,8,10,16,10],"linked":true}`。

```json
[
  {"op":"shape","kind":"rectangle","name":"标签","x":20,"y":24,"width":320,"height":160,
   "radius":[18,18,56,18],"strokeColor":"#173338","strokeWidth":3,"dashes":[14,8],
   "gradient":{"angle":25,"method":"perceptual","stops":[{"color":"#ffdd98"},{"color":"#c54454"}]}},
  {"op":"editShape","id":"$1","append":true,"operation":"subtract",
   "kind":"ellipse","x":46,"y":56,"width":24,"height":24},
  {"op":"path","action":"save","id":"$1","name":"外轮廓"},
  {"op":"path","action":"clip","index":0,"flatness":1.25},
  {"op":"path","action":"work","paths":[{"open":true,"knots":[[10,80,10,80,35,20],[70,10,160,30,160,30]]}]},
  {"op":"shape","sourcePath":-1,"fillEnabled":false,"strokeWidth":4,"strokeColor":"#ffffff","cap":"round"}
]
```

在已有路径的文档上，使用 `inspect` 返回的 `savedPaths` 索引，`-1` 表示工作路径。`path` 可执行 `work`、`clear`、`save`、`update`、`rename`、`remove`、`clip` 和 `unclip`。`vectorMask` 与 `editShape` 可传入形状、路径、`sourcePath` 或六项仿射矩阵 `matrix`。支持 `combine`、`subtract`、`intersect` 和 `exclude` 四种运算。`radius` 的四项顺序为左上、右上、右下、左下。`shape` 的 `kind:"fill"` 创建无限填充。完整字段可查看 `node cli/index.js schema`。

## 保存与验证

按照 [Adobe 文件格式说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/) 处理路径坐标和图像资源。图层保留填充、矢量蒙版、描边、形状原型和兼容像素。修改锚点后可能转换为自由路径。单独改命名路径时保留图层及合成图字节，名称写入 Unicode 记录 `pths`，剪贴路径的旧名称字段沿用相同的备用编码。遇到双蒙版，-2 可以是兼容缓存，-3 才是用户蒙版通道。

对 [两组公开样本](preservation.md) 逐一更改可编辑形状和矢量蒙版，再用独立读取器校验写入结果。使用空输出目录。

```sh
mkdir -p output/vector-check
PHOTOSUPER_VERIFY_DIR=output/vector-check node scripts/vector-roundtrip.js /path/to/samples > output/vector.jsonl
uv run --no-project --with psd-tools==1.28.0 python scripts/verify-vector.py output/vector-check output/vector.jsonl
```

## 虚线单位

形状面板中选择「固定像素」时，虚线长度和间距不随线宽变化。选择「线宽倍数」时，输入 `3 2` 表示画三倍线宽、空两倍线宽。线宽从 4 像素改为 6 像素，实线段从 12 变为 18 像素，间隔从 8 变为 12 像素。偏移始终用像素表示。操作参数 `dashUnit` 分别为 `"pixels"` 和 `"width"`。

保存前可在「文件 → 像素与结构对照 → 形状与填充重绘检查」查看按路径重新绘制的结果。

## 形状描边与图层描边

形状描边与填充共用路径，独立占据轮廓。剪贴图层和颜色叠加只作用于形状内部。另加的图层描边沿最终几何外沿绘制。降低填充不透明度可以保留实线外框，降低整层不透明度则同时淡化外框。半透明形状描边会露出下面的图层。

在 Windows Photoshop 27.4 中，纯色形状描边的 `strokeStyleOpacity` 数值可被原样读出，但没有反映到实际画面。PhotoSuper 写出半透明纯色描边时使用两个同色、同透明度的渐变色标，Photoshop 可继续编辑路径、粗细和色标。重新导入时若专用名称和两端色标仍匹配，面板恢复为单一颜色和透明度。若在 Photoshop 中改成不同色标，按渐变继续编辑。自定义描边混合模式及带复杂透明度曲线的渐变仍可能与 Photoshop 不同。

### 复核方法

1. 运行 `node tests/outline-migration.js output/outlines`。目标目录须尚未创建。
2. 在 Photoshop 运行 [photoshop-reopen.jsx](../tests/photoshop-reopen.jsx)，选择 `output/outlines`。再运行 `python tests/check-outline-migration.py output/outlines`，检查形状、路径、剪贴、描边样式、透明度、通道精度和合成像素。
3. 运行 `node tests/outline-migration.js output/changed output/outlines`，读取 Photoshop 回存的形状，将宽度从 8 改为 6 像素，切换实色和半透明。对 `output/changed` 重复第二步。

两轮实测各 30 份，包含 8 位和 16 位 RGB。首轮 27 份逐像素一致，其余 3 份的最大分量差折合 0.25 级。再次编辑后 21 份逐像素一致，全部 30 份最大偏差不超过 1 级。样本覆盖矩形的内、外和居中描边、剪贴层、降低填充、变更图层透明度和叠加图层描边，不能代表任意曲线的抗锯齿精度。

桌面 Photoshop 的实时形状控制、非标准变换、复杂交叠路径、特殊描边、路径文字和旧名称编码仍需实机检查。路径填充与描边使用独立的子像素扫描，在超过计算预算时回退到 Canvas。抗锯齿、渐变插值和矢量描边的端点与连接处仍可能有差异。图案取自文档。编辑属性时更新对应描述块，第三方或未识别的扩展字段可能无法保留。

## 直线和箭头

按 U 切到形状工具，选「直线」。工具栏可以调整线身粗细，勾选起点或终点箭头。按住 Shift 将方向约束到 45° 的倍数。双击图层名打开形状属性，在「形状」中输入两个端点、线身粗细、箭头宽度和长度（文档像素）及凹度（−50% 到 50%）。填充控制线身，描边沿封闭轮廓绘制。短线放不下箭头时自动缩短箭头，防止线身反向。开放路径可通过描边设置沿中心线的虚线。

CLI 和 MCP 共用下列操作。为实体直线提供 `lineWeight` 可以独立编辑 `strokeWidth`。只给旧参数 `strokeWidth` 的实线以此为线身粗细。旧式虚线和只描边的路径仍使用两个锚点。

```json
[
  {"op":"shape","kind":"line","x":30,"y":72,"x2":250,"y2":72,"lineWeight":6,"color":"#de613c","arrowEnd":true,"arrowWidth":24,"arrowLength":42,"arrowConcavity":15},
  {"op":"editShape","id":"$1","arrowStart":true,"strokeWidth":1,"strokeColor":"#242831"}
]
```

[Adobe 直线工具的箭头选项](https://helpx.adobe.com/photoshop/desktop/draw-shapes-paths/draw-lines-curves/draw-an-arrow.html)与本机保存的 Photoshop 27.4 合成样稿用于对照。运行 `node tests/arrow-fixture.js output/native-arrows`，用 Photoshop 执行 `tests/photoshop-reopen.jsx`，再用 `python tests/check-arrows.py output/native-arrows` 检查图层与已存路径中的直线参数、像素单位、轮廓锚点和合成图。Windows Photoshop 27.4 回存 21 份 8、16、32 位文件后，165 个轮廓锚点没有发生位移，3,870,720 个合成分量的最大偏差折合 2/255。

## 直线旧稿的兼容性

直线图层和「路径」面板中保存的直线需要分别记录起点和终点的箭头开关。某些旧文件即使没有使用箭头，缺少开关也会导致 Photoshop 拒绝打开整份文档。PhotoSuper 在打开时提示受影响的记录数，`inspect` 返回 `lineOriginGaps`。批量迁移、编辑后保存或 PSD 与 PSB 互转时会在缺项处补入关闭标记。对于只按端点记录的零宽或零高边界，使用实际线身粗细修复包围框。旧版两点水平线或垂直线在 Photoshop 中标为路径，保留两端坐标、原线条参数和虚线序列，仍可调整描边与锚点。已有开关、未知字段及像素数据不变。未编辑时按原格式保存仍沿用输入字节。

运行 `node tests/line-fixture.js output/native-lines`，用 Photoshop 执行 `tests/photoshop-reopen.jsx` 并选择该测试目录，再运行 `python tests/check-lines.py output/native-lines`。Windows Photoshop 27.4 已对 12 份新建与修复的 8、16、32 位 PSD 和 PSB 进行回存。独立读回检查了直线图层、路径资源、端点、粗细、箭头开关及合成图。另有 10 份曾拒绝打开的直线与复合形状测试文件在修复后可以打开和回存。

## 形状边界与抗锯齿

路径先按合并、相减、相交或排除求出可见轮廓，再处理内侧、居中或外侧描边。闭合轮廓上的虚线会按描边位置决定起点及是否延续前一个轮廓的相位。填充和描边共用边界时，在子像素层面合并覆盖范围。预览、蒙版和另存的栅格缓存使用共同的文档坐标，保留原有贝塞尔控制点。

运行 `node tests/vector-coverage.js output/native-coverage` 后，在 Photoshop 运行 `tests/photoshop-reopen.jsx`，选取生成目录。再运行 `python tests/check-vector-coverage.py output/native-coverage`。测试稿使用黑色填充和白色描边，按图层独立解码透明度及预乘红色通道，避免被上一层遮挡或计入完全透明的颜色。

Windows Photoshop 27.4 回存 27 份稿件，共比较 390 层的 40,745,600 个分量。194 层完全一致，包括 78 个复合矩形用例和 15 个亚像素矩形。总平均绝对差为 0.008307 级（满值 255），39,229 个分量偏差超过 2 级。自交自由曲线的个别点状虚线端点差异仍可达到约 174 级。

对椭圆和圆角矩形的实线描边，程序会检查当前锚点、手柄和相邻直线的切向。曲率和偏移允许时直接绘制平行圆弧。旋转后的圆弧先在水平或垂直极值处分段，再计算内外侧的平行曲线。细长椭圆、尖角、重叠、塌陷及偏移误差较大时回到分段轮廓计算。居中描边的内外曲线仍有近似。

另用 `node tests/round-strokes.js output/round-strokes` 生成 18 份测试稿，用同一 Photoshop 脚本回存后执行 `python tests/check-vector-coverage.py output/round-strokes --round`。648 层覆盖正反向手绘路径、原生形状、旋转、小数线宽和四角独立半径。56,070,144 个透明度及预乘红色分量平均绝对差为 0.013462 级，216 层完全一致，88,982 个分量相差超过 2 级。最大差 57 级，出现在长短轴比例较大的椭圆居中描边上。

### 挖孔和分离的轮廓

互不接触的圆角形状可以独立计算描边。内描边收缩外缘、扩张圆孔，外描边的方向相反。居中描边分别绘制内外两侧，弧线肩部会根据半径和线宽调整。原始路径、形状参数和描边设置保持可编辑。孔与孔、孔与外边缘之间过窄，或路径相交、转角内侧塌陷时，仍按可见边界裁剪。

`node tests/vector-rings.js output/rings` 生成 15 份测试稿。用 `tests/photoshop-reopen.jsx` 回存后运行 `node tests/vector-rings.js output/rings --returned` 和 `python tests/check-vector-rings.py output/rings`。检查内容包括 135 个形状层的锚点、控制柄、布尔运算、线宽、虚线间隔及填充开关。分别比较首次写入的图层和 Photoshop 回存后在本软件重新绘制的图层，检查透明度和白色描边的实际贡献，按 8 位取整。

Windows Photoshop 27.4 实测纯填充完全一致。实线内侧、外侧和居中三组各比较 7,188,480 个分量，超过 2 级的分别有 60、0、340 个，最大差分别为 6、2、11 级。内侧虚线另比较 7,188,480 个分量，12,164 个超过 2 级，最大差 18 级。

内侧虚线沿每一段的实际可见边界绘制。当内缘在窄转角缩短或折返时，使用最后可绘制的部分确定端点，在折返的线段内裁剪方头与圆头。仅处理绘制用的轮廓副本。

圆、椭圆和圆角矩形的平头内侧虚线按原曲线的切线计算两端，分别绘制内外弧线，再合并填充与描边的边缘覆盖。过宽的描边、距离外缘过近的挖孔仍按可见边界裁剪。上面 390 层中有 12 层专门检查这些平头虚线，包括非零偏移和奇数长度的序列。这 12 层的最大差为 16 级，1,390 个分量偏差超过 2 级。

较长的内侧虚线会在原曲线四分之一、二分之一和四分之三处检查实际线宽。误差超过 0.1 像素时，先平分原曲线，再分别拟合两段内缘。PSD 的定点坐标有时会在锚点前产生一个几乎重合的极值点。测量虚线时优先保留锚点，使后续曲线仍有自己的切线。

用 `node tests/vector-arcs.js output/arcs` 生成 12 份测试稿，运行 `tests/photoshop-reopen.jsx` 回存，再运行 `node tests/vector-arcs.js output/arcs --returned` 和 `python tests/check-vector-rings.py output/arcs --arcs`。这组样本有 384 个透明底白色描边层，包含圆与椭圆、整段与部分弧线、负偏移和小数线宽。Windows Photoshop 27.4 回存后的路径、控制点及描边设置通过独立核对。PhotoSuper 首次保存和重开回存稿后强制重绘的 23,372,032 个透明度值逐项一致。与 Photoshop 图层相比，11,049 个值相差超过 2 级，最大差 31 级。

### 虚线预览与旧稿

在形状属性的「描边」中选择实线、短划线、长划线、圆点或点划线，或在「虚线序列」交替输入线段与间隔，单位为像素。点线预设会根据当时的线宽留出空隙。预览条使用当前端点、线宽和偏移，按比例显示重复样式。选择实线可清空序列。取消不会改动文档，确定后可撤销、重做。

平头、圆头、方头分别忽略短于 0.5、1、1.5 像素的间隔。平头忽略短于 0.5 像素的线段，圆头和方头允许零长度的点。空白相连时相加，线段相连时保留较长的一段。例如平头的 `3 8 0 9` 实际绘制 `3 17`，保存的 `vstk` 仍保留四个输入值。单个数值会显示为实线，Photoshop 27.4 另存时会清空单值序列，需要虚线时请补上间隔。

CLI 和 MCP 的 `shape`、`editShape` 以 `dashes` 数组设置，传入 `[]` 恢复实线。通过 `inspect` 查看图层的 `vector.dashes` 与 `vector.dashPreview`。后者的 `pattern` 是实际重复序列，`period` 为周期，`warning` 提示合并或单值丢失的风险。混合开放、闭合路径的图层以闭合路径为例，开放路径按居中描边计算。

运行 `node tests/dash-patterns.js output/dash-patterns`，在 Photoshop 运行 `tests/photoshop-reopen.jsx`，选择该目录，再执行 `python tests/check-vector-coverage.py output/dash-patterns --dashes`。Windows Photoshop 27.4 回存 72、144、300 PPI 共 27 份稿件。独立检查 1,161 层，路径、线宽、偏移和端点均保留。27 层的单值序列被 Photoshop 清空，其余序列保留。40,867,200 个分量平均绝对差 0.000607，2,472 个分量相差超过 2 级。平头 387 层全部一致，方头 384 层、圆头 228 层完全一致，局部最大差分别为 15 和 27 级。

### 多边形与星形

旧版 PhotoSuper 保存的多边形和星形可能只有形状专用边界，缺少常规外框和像素横向比例。Photoshop 可能已显示文稿，却在打开操作上报错。打开这类文稿后可在迁移检查中查看提示，`inspect` 返回 `polygonOriginGaps`。批量迁移、编辑后保存或 PSD 与 PSB 互转时会补齐缺项，沿用原有角点、边数、星形比例和变换。未编辑的文稿按原格式直接保存时保留输入字节。

用 `node tests/polygon-fixture.js output/polygons` 生成合成稿，用 Photoshop 运行 `tests/photoshop-reopen.jsx` 并选取该目录，再运行 `python tests/check-polygons.py output/polygons`。Windows Photoshop 27.4 成功打开并回存 24 份 8、16、32 位 PSD 与 PSB。独立读回核对 48 个形状图层和 48 条保存路径的两类边界和形状参数。

### 弯曲路径上的居中虚线

虚线沿每段三次曲线的水平、垂直极值分段计长。缩放画布或分块绘制时使用同一套距离，避免后面的线段跟着预览精度跳动。曲线内部折返处用圆弧连接，锚点仍按用户选定的连接方式绘制。

执行 `node tests/dash-curves.js output/native-dash`，用 Photoshop 运行 `tests/photoshop-reopen.jsx` 并选取该目录，再执行 `python tests/check-dash-curves.py output/native-dash`。用例覆盖正向、反向、细分、缩放、不同线宽、不同虚线序列、极短曲线及共线折返。每一条曲线后都留一段直线，用于单独检查虚线间距累计误差。

Windows Photoshop 27.4 回存 18 份 PSD，750 层的锚点、控制点、线宽、虚线序列和起始偏移全部保留。独立比较 60,264,000 个透明度值，平均绝对差为 0.011795 级，8 个值差异超过 50 级，最大为 76 级。直线末段的最大差为 30 级。最紧的弯曲处仍可能有局部边缘差异。

## 印刷色与 Lab 实机回读

1. 运行 `node tests/shape-color.js output/shape-color`，在 Photoshop 中执行 [回存脚本](../tests/photoshop-reopen.jsx)，选择该测试目录。
2. 运行 `node tests/shape-color.js output/shape-color --edit`。在 Photoshop 中对 `output/shape-color/edited` 执行同一脚本。
3. 在 Photoshop 中运行 [改色脚本](../tests/photoshop-shape-color.jsx)，选择最外层的 `output/shape-color`。脚本在每份回存稿中只修改最后一个形状的填充和描边，另存后重开检查。
4. 运行 `python tests/check-shape-color.py output/shape-color --native`。仅检查首轮本地生成结果可省略 `--native`。界面操作可用 [浏览器测试](../tests/browser.shape-color.js) 复核。

Photoshop 27.4 实测 8 份合成稿，覆盖 PSD、PSB，CMYK、Lab 和 8、16 位。每份含 64 个矩形和一个纯色填充层。两轮各改写 512 个矩形，另在 Photoshop 改色后重开 8 份。独立检查 1,290,240 个合成通道值，所有值均符合预期，并核对了两轮本地文件的形状图层像素以及各阶段的原生颜色记录。该组测试使用整数坐标、不透明外描边和实色填充，未覆盖任意印刷条件、透明叠印或渐变。

### 内侧圆弧虚线

虚线从平滑锚点出发或在锚点结束时，对外沿短弧细分。保存的锚点、控制柄、线宽、间距和起始偏移保持原值。

用 `node tests/vector-arcs.js output/arcs` 生成测试稿。在 Photoshop 运行 [回存脚本](../tests/photoshop-reopen.jsx) 并选择 `output/arcs`。执行 `node tests/vector-arcs.js output/arcs --returned` 从返回的路径强制重绘，再用 `python tests/check-vector-arcs.py output/arcs` 独立比较。

Photoshop 27.4 回存了 12 份合成 PSD，384 个图层的路径和虚线参数均保留。PhotoSuper 在回存前和回存后重绘的 23,372,032 个透明度值完全相同。与 Photoshop 自己绘制的图层比较，23,718 个值有差异，8,782 个相差超过 2 级，平均绝对差 0.002902 级，最大 31 级。极短或跨锚点的虚线仍需放大核对。

### 半透明彩色描边

很浅的彩色描边需要保留原始 RGB 值。在 8 位文档中，即使边缘像素的透明度低到 1/255，重新打开仍能取回原来的颜色。实色填充和半透明实色描边叠在不透明底图上时，显示和合成图会先把描边和底图混合，再按边缘覆盖率混入填充色。图层本身仍可独立修改。

执行 `node tests/vector-colors.js output/vector-colors` 生成 13 份合成 PSD。在 Photoshop 运行 [回存脚本](../tests/photoshop-reopen.jsx)，选择 `output/vector-colors`。最后执行 `python tests/check-vector-colors.py output/vector-colors`，独立比较返回的图层和合成图。

Windows Photoshop 27.4 实测，20 个圆角矩形含不同透明度和有无填充两种情况，127,800 个 8 位 RGBA 像素（含完全透明的像素）与回存数据一致。平铺色卡的 629,280 个 8 位合成通道值也一致。同图的 16 位差异最大为 3/65535，32 位最大约为 0.00000346。另测内侧、居中、外侧描边的圆角矩形与椭圆共 6 张合成图，4 张一致。外侧圆角矩形有 5 个通道值相差 1 级，居中椭圆的局部边缘最大差为 27 级。虚线边缘、其他混合模式和复杂效果仍需逐稿核对。

## 渐变填充和描边的色标

双击形状图层，在「填充」或「描边」页选择渐变。两页各自保存色标、方向和缩放。点开完整的渐变编辑器后，在 CMYK 文档中可直接输入青、品红、黄、黑的百分比，在 Lab 文档中可直接输入 L、a、b。复制色标、移动位置或修改中点会保留未改动的分量。独立的渐变填充层也可用 G 工具编辑，渐变预设可另存为 GRD。

命令行和 MCP 的 `shape`、`editShape` 支持 `gradient` 和 `strokeGradient`，`gradientLayer` 支持同一组色标。下面的例子在 CMYK 文档里创建单黑描边渐变。

```json
[{"op":"shape","kind":"rectangle","x":12,"y":16,"width":240,"height":72,
  "color":{"c":0,"m":0,"y":0,"k":0},"strokeWidth":12,
  "strokeGradient":{"angle":15,"method":"classic","stops":[
    {"color":{"c":0,"m":0,"y":0,"k":100},"offset":0},
    {"color":{"c":0,"m":0,"y":0,"k":20},"offset":1}]}}]
```

`inspect` 同时返回屏幕色 `color` 和可读到的原生分量 `nativeColor`。把检查结果传回编辑命令时，保留 `nativeColor` 就会采用它的值。想换成屏幕色，请删去该色标的 `nativeColor` 再改 `color`。新建色标也可直接把 `color` 写为分量对象，须与文档模式一致。

用 `node tests/shape-gradients.js output/shape-gradients --profile "<CMYK ICC 路径>"` 生成合成稿。在 Photoshop 中运行 [回存脚本](../tests/photoshop-reopen.jsx)，选择测试根目录。给生成命令追加 `--edit` 再运行一次，选择其 `edited` 子目录再回存。执行 `python tests/check-shape-gradients.py output/shape-gradients --host --edit` 独立检查。省略配置文件可只生成 38 份基础用例。可用 [界面测试](../tests/browser.shape-gradients.js) 验证填充与描边分别修改、保存、重开和导出导入预设。

Windows Photoshop 27.4 以 Japan Color 2001 Coated 为 CMYK 工作空间，实测两轮各 102 份 PSD 或 PSB。覆盖 8、16 位 CMYK 和 Lab，嵌入或临时指定的印刷配置、经典、线性、感知、平滑插值、抖动和透明度。第二轮从 Photoshop 回存稿修改原生色标、位置和方向，再次交给 Photoshop。独立核对色标记录和 38,043,648 个通道值。按满幅 255 级计，实色渐变和描边最大差 1 级，含透明度和抖动的渐变最大差 2 级，所有单份的平均绝对差均低于 0.26 级。未指定 CMYK 配置时只测了原生色标的经典插值。其他工作空间和印刷条件需另行比较。
