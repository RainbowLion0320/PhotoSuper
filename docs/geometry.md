# 裁剪、尺寸和变换

## 画布操作

| 意图 | 操作 |
| --- | --- |
| 保留边缘素材 | 按 C，拖出取景范围或移动边框。默认保留画布外的像素。按回车提交，Esc 取消。以后可用「图像 → 显示全部」扩展到现有图层的外接矩形 |
| 校正水平与透视 | 点「拉直」沿水平线拖动，按 O 切换构图线。透视模式可移动四个角。含可编辑文字的透视裁剪，请先将相关图层转为智能对象 |
| 只改打印尺寸 | ⌥⌘I 打开「图像大小」，取消重新采样后修改分辨率或纸面尺寸。保留像素数，分辨率写入 PSD 资源 1005 |
| 改像素尺寸 | 同一窗口启用重新采样。可锁定比例、选择插值方式以及决定是否一同缩放图层样式 |
| 留白或扩图 | ⌥⌘C 打开「画布大小」。可输入相对增减量，九宫格指定保持原位的部分。外扩底色可独立编辑 |
| 变换 | ⌘T 进入自由变换，可输入位置、宽高、角度、翻转或拖动手柄。支持多选、组、单个像素蒙版和活动选区中的像素。按住 ⌘ 拖角点可做透视。文字直接变换仅支持仿射 |
| 排版对齐 | 按 ⌘R 显示标尺。从标尺拖出参考线，移回画布外删除。「视图」里可设行列、间距、边距、颜色、吸附和锁定。⌘ 加分号显示或隐藏参考线，拖动时按 ⌘ 临时取消吸附 |

Windows 使用 Ctrl 和 Alt。操作习惯可对照 Adobe 的[裁剪](https://helpx.adobe.com/photoshop/desktop/crop-resize-transform/crop-straighten/resize-canvas-using-the-crop-tool.html)、[画布大小](https://helpx.adobe.com/photoshop/desktop/crop-resize-transform/resize-adjust-resolution/change-the-canvas-size.html)、[图像大小](https://helpx.adobe.com/in/photoshop/desktop/crop-resize-transform/resize-adjust-resolution/set-image-size-and-resolution.html)和[变换](https://helpx.adobe.com/uk/photoshop/desktop/crop-resize-transform/resize-adjust-resolution/transform-images-shapes-and-paths.html)说明。

## 批量制作带出血边和参考线的版式

```sh
node cli/index.js new --width 1200 --height 800 --background '#e6d8bb' --ops - -o cover.psd <<'JSON'
[
  {"op":"text","text":"Open Studio","x":96,"y":410,"font":"ArialMT","size":120,"color":"#193745"},
  {"op":"transform","id":"$1","rotation":-6},
  {"op":"imageSize","width":900,"resolution":300,"interpolation":"area"},
  {"op":"canvasSize","relative":true,"width":72,"height":72,"anchor":"center","background":"#ffffff"},
  {"op":"guide","action":"layout","columns":3,"rows":2,"gutter":18,"margins":[36,36,36,36],"color":"#16aacc"}
]
JSON
node cli/index.js inspect cover.psd
```

`imageSize` 只指定一个方向时按比例计算另一个方向。`canvasSize` 的相对值可为负。`rotateCanvas` 的角度按顺时针度数，可指定 `flipX`、`flipY` 或关闭 `expand`。`trim` 支持透明、左上角和右下角颜色取样，四边可独立关闭。`guide` 支持 `add`、`move`、`remove`、`clear`、`layout`，序号由零开始，边距顺序为上、右、下、左。

裁剪的 `quad` 是原画布内希望保留的四角，变换的 `quad` 是四角的新位置。顺序为左上、右上、右下、左下。不指定裁剪边界时使用活动选区的外接矩形。`deletePixels` 明确为 `true` 时截去普通像素图层范围外的像素。`transform` 支持 `id` 或 `ids`，父组和子级同时选择只变换一次。`target` 可选 `layers`、`mask` 或 `selection`，选区内容另有 `copy` 模式。`matrix` 按 [a,b,c,d,tx,ty] 顺序应用于绝对坐标。完整字段请用 `node cli/index.js schema` 查询。

## 存储与限制

- 画布平移、直角旋转、像素网格翻转和整数裁剪会优先复制可用的原始通道样本，保留透明区域底色、黑版及浮点字值。若输入已修改、需重新合成或超出原有范围，部分区域需要重算。文档含有无法识别的外观时，合成图可能出现差异。
- 缩小可选面积平均，另有最近邻、双线性与双三次。彩色像素使用预乘透明度滤波。投影时面积模式改用双线性。高位深保留可用的原生数据。色彩模型、插值、蒙版羽化、样式半径和字体栅格化需在目标环境复核。
- 位图、索引色和多通道属于平面文件，无法保留边界外像素。形状、文字、嵌入素材和命名路径可能仍包含画布外信息。裁剪不能用于彻底清除隐私信息。
- 透视曲线以三次贝塞尔段逼近。斜向参考线由最接近的水平或垂直方向表示。参考线位置精度为 1/32 像素。非方形像素、特殊联动关系、切片、图层复合和动画元数据需另行核查。

## 可复现验证

使用[保存测试](preservation.md)所列版本的两组外部样本，另准备 psd-tools 1.28.0 和 NumPy。下面的脚本读取原稿，在新的临时目录写入副本和逐文件记录。

```sh
result=$(mktemp -d)
PHOTOSUPER_VERIFY_DIR="$result" node scripts/geometry-roundtrip.js /path/to/ag-psd /path/to/psd-tools > "$result/in.jsonl"
python scripts/verify-geometry.py "$result" "$result/in.jsonl" > "$result/verified.jsonl"
```

[独立检查](../scripts/verify-geometry.py)比较版本、位深、模式、图层 ID、文字内容、矢量与蒙版是否存在、通道尺寸及可对照的原始样本。重新采样只检查结构和分辨率。该测试没有调用 Photoshop。
