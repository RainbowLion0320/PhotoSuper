# 注释、计数与测量

用 I 切换到吸管，Shift+I 依次选择颜色取样器、标尺、注释和计数。也可以长按或右键吸管。F8 打开「信息」，Mac 原生菜单还支持 ⌥F8。「图像 → 分析」集中放置比例、记录和导出命令。面板顶部可以切换视图或拖动位置。

## 从画布到日志

- **吸管与颜色取样器**。Shift 单击吸管可固定取样点。拖动移位，拖出画布或按住 ⌥ 单击删除。可新增到 10 个点。选择单点或从 3 × 3 到 101 × 101 的邻域平均值。信息面板同时显示两种读数，点击色块设为前景色。
- **标尺**。拖出第一段，按 Shift 约束到 45° 的倍数。按住 ⌥ 从任一端拖出第二段查看夹角。拖线身平移，拖端点调整。拉直按第一段旋转整幅画布到最近的水平线或垂直线。在「设置测量比例」用当前线段标定实际长度，可命名为本机预设。「置入比例标记」生成独立形状及可选的可编辑文字，可以在图层面板移动或隐藏。
- **注释**。单击创建，输入内容，移开焦点或按 ⌘↵ 确认。Esc 放弃本次输入。可以设置作者、颜色、拖动、翻页和删除。声音注释保留本体，只编辑位置、颜色等属性。旧式作者字段有 255 字节限制，建议跨应用交接时作者使用 ASCII，中文放正文。
- **计数**。点击放置标记，拖动移动，按住 ⌥ 点击删除。面板分别管理各组的颜色、标记大小、字号、显隐与顺序。用选区圈出目标后，点「自动计数」，设置最小面积去除小杂点。可将角点相接的物体算作一个或分别计数。质心落在空洞里时，标记定位到距质心最近的选中像素。
- **日志**。用「记录」写入选区、标尺、颜色读数或各组数量，保留记录时的比例、数值和标签。选区包含多个独立物体时，首行是合计。表格支持排序、搜索、导出筛选结果。可撤销、重做，或录制为[动作](actions.md)。选区随编辑历史保留，写回 PSD 前如需再次分析同一选区，可先存为通道。

「视图」可隐藏标注。注释和计数不会烘焙到合成图里，比例标记是可见图层。裁剪、缩放和旋转画布会同步移动坐标。等比改图像尺寸也会调整当前比例。非等比缩放后请重新标定。日志保留历史测量值。

## 让 AI 测量

`measure` 对副本执行 `--ops` 后返回读数。`apply` 另存带标记和日志的文档。MCP 对应 `photosuper_measure` 和 `photosuper_apply`。操作索引使用 `note`、`sampler`、`count`、`measurement` 和 `scaleMarker`。操作参数中的组和条目索引从 0 开始，界面标记从 1 编号。

```sh
node cli/index.js new --width 360 --height 240 --background '#203947' -o field.psd
node cli/index.js apply field.psd --ops '[
 {"op":"measurement","action":"ruler","points":[{"x":10,"y":10},{"x":210,"y":10}]},
 {"op":"measurement","action":"scale","scale":{"pixels":200,"length":25,"units":"mm"}},
 {"op":"measurement","action":"record","kind":"ruler","label":"标定线"},
 {"op":"scaleMarker","length":10,"fontSize":16,"thickness":3},
 {"op":"note","action":"add","author":"Lin","x":52,"y":70,"text":"检查边缘"},
 {"op":"sampler","action":"add","x":10.5,"y":15.5},
 {"op":"select","kind":"ellipse","x":80,"y":60,"width":100,"height":100},
 {"op":"count","action":"fromSelection","minPixels":20},
 {"op":"measurement","action":"record","kind":"selection","label":"圆形","histogram":true}
]' -o annotated.psd
node cli/index.js measure annotated.psd --kind log -o log.csv
node cli/index.js measure annotated.psd --kind notes -o review.json
node cli/index.js measure annotated.psd --kind sampler --diameter 5
node cli/index.js measure annotated.psd --kind ruler --points '[{"x":0,"y":0},{"x":30,"y":40}]'
node cli/index.js measure annotated.psd --kind selection --ops '[{"op":"select","kind":"ellipse","x":80,"y":60,"width":100,"height":100}]' --min-pixels 20 --connectivity 4 --histogram -o objects.tsv
```

`inspect` 不列出注释原文或作者。`measure` 的 `overview` 和 `notes` 会返回这些信息，日志也会含文件名和标签。注意检查分享范围。CSV 和 TSV 在疑似表格公式前加单引号，JSON 保留原文。

## 测量口径与文件边界

- 长度和面积使用当前单位和平方单位，坐标、质心和标记位置使用画布像素。选区覆盖阈值默认 128/255，面积按通过阈值的像素数计算，`coverage` 给出其加权面积。周长使用暴露的像素边，包含孔洞。计数上限为每次一万个物体，附带直方图时为 1024 个，日志不超过两万行及 16 MiB。
- 灰度使用合成图 RGB 加权。8 位范围 0–255，16 位范围 0–32768，32 位按线性值统计，256 档直方图按 0–10 分箱，超界值归入端点。`integratedDensity` 是灰度样本之和。读数算法与 Adobe 的细节可能不同。
- 取样按不透明度加权，边缘只取画布内像素。信息面板显示合成 RGB、经配置文件转换的 sRGB、HSB、Lab、CMYK 和总墨量。CMYK 和 Lab 文档优先取相应原生分量。其他模式由屏幕读数近似换算，不能代替印刷校样。
- 原生标记分别写入文档级 `Anno`、图像资源 1080、1038 或 1073。新建 1073 取样器使用 v3 的 14 字节浮点记录，也能读早期 PhotoSuper 数据。未知注释或冲突取样记录保留原数据并限制相应操作。原有 Adobe 1074 比例记录原样保留。
- PhotoSuper 的标定、标尺和测量日志使用独立的 `PsML` 插件资源。Photoshop 27.4.0 另存时可能移除该资源。PhotoSuper 写入时还会在 `extn` 文档设置里备份符合大小限制的记录，实测可在返回稿读回。跨应用请同时输出可见比例标记和日志副本，另行确认目标软件的测量面板。详见[实测记录](windows-photoshop.md)。

文件结构参考 [Adobe 文件格式规范](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)。操作参考 Adobe 的[注释说明](https://helpx.adobe.com/photoshop/desktop/save-and-export/metadata-content-credentials/work-with-notes-in-photoshop.html)、[计数工具](https://helpx.adobe.com/photoshop/desktop/draw-shapes-paths/create-shapes/count-objects-in-an-image.html)、[测量数据](https://helpx.adobe.com/photoshop/desktop/use-grids-measurement-guides/measure-scale/measurement-data-points-overview.html)及[设置测量比例](https://helpx.adobe.com/photoshop/desktop/use-grids-measurement-guides/measure-scale/manage-measurement-scales.html)。
