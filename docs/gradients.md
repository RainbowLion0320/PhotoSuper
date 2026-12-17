# 渐变、油漆桶与填充

按 G，拖出一条线。选「渐变」可随时返回图层调色，选「经典渐变」直接写入当前像素目标。先画选区再建渐变层，选区会成为独立图层蒙版。选中文字、形状或智能对象时，可在上方新建渐变层，保留原对象。

- 拖动两端调整角度和范围。按 Shift 吸附到 45°，按住 ⌘ 或 Ctrl 拖动整条线。选中已有渐变层可直接继续编辑。按 Option 或 Alt 拖动可另建一层。
- 点顶部色带，分别编辑色标和透明度标，拖动中点控制过渡。可选线性、径向、角度、对称、菱形，或用杂色渐变调整随机种子、粗糙度和各分量的范围。形状填充也能使用同一编辑器。
- Shift G 切换到油漆桶。调低容差限制颜色范围，取消「连续」处理所有相似的像素。选「所有图层」时可以从合成外观取样，在空白层上填色。Shift E 切换橡皮擦组，魔术橡皮擦用相同取样规则清除。
- Shift F5 或 Shift 退格打开填充。选择前景色、背景色、指定颜色、图案或[内容识别](repair.md)。编辑菜单可以对选区做内侧、居中、外侧描边。Option 或 Alt 加退格用前景色，⌘ 或 Ctrl 加退格用背景色。同时按 Shift 保留透明区域。

按图像明度映射颜色、从参考图提取渐变见[渐变映射](gradient-map.md)。

## AI 调用

```sh
node cli/index.js gradients -o ramps.grd
node cli/index.js gradients --library ramps.grd --index 2 -o example.png
node cli/index.js gradients --library ramps.grd --index 2 -o example.ggr
node cli/index.js new --width 720 --height 480 --background '#17435b' -o poster.psd --ops '[
  {"op":"bucket","id":"$base","x":80,"y":60,"color":"#213039","tolerance":5},
  {"op":"gradientLayer","name":"天光","gradientLibrary":"ramps.grd","gradientPreset":2,"line":[0,0,500,360]},
  {"op":"select","kind":"rectangle","x":90,"y":65,"width":540,"height":350},
  {"op":"gradientLayer","name":"倒影","line":[360,300,640,400],"gradient":{
    "style":"radial","method":"perceptual",
    "stops":[{"color":"#eace88"},{"color":"#ec7848","offset":0.45,"midpoint":0.6},{"color":"#261932"}],
    "opacityStops":[{"offset":0,"opacity":1},{"offset":0.85,"opacity":0.4},{"offset":1,"opacity":0}]
  }},
  {"op":"gradient","target":"mask","id":"$4","color":"#fffaff","end":"#212121","line":[0,60,0,420]}
]'
```

MCP 用 `photosuper_gradients` 查询预设，`library` 指定工作区内的文件，`index` 从 0 开始。内置前景色、背景色预设可传 `foreground`、`background`。`gradientLayer` 省略 `id` 新建，指定时修改现有渐变。`line` 是文档像素坐标。径向等类型以第一点为中心，线性渐变以两点的中点为中心。色标和透明度标用 0 到 1 的相对位置。

`fill`、`gradient`、`bucket` 和 `strokeSelection` 共用 `target`。可选 `pixels`、`mask`、`filterMask`、`channel`、[`component`](components.md)，颜色分量和额外通道用从 0 开始的 `index`。图案用文档内的 `patternId` 或 `@checker`、`@diagonal`、`@dots`、`@grid`。`opacity` 范围 0 到 1，`blendMode` 用英文。魔术橡皮擦对应 `bucket` 的 `clear` 模式。

## 格式和边界

- PSD 使用原生渐变填充记录和图层蒙版。16 位、32 位蒙版按覆盖率保存。32 位蒙版不经过 RGB 的明暗转换。32 位形状与渐变会在读写时转换描述符里的线性颜色。经典渐变按相邻色标、平滑度和中点插值，支持同一原生空间的 CMYK 和 Lab 色标。
- 支持 [GRD v5](https://github.com/Investigamer/json-photoshop-scripting/blob/master/Documentation/Photoshop-Gradients-File-Format/README.md) 读写和 [v3](https://www.selapa.net/swatches/gradients/fileformats.php) 导入，JSON 可保留 PhotoSuper 预设选项。保存到浏览器的预设只在当前设备上可用。跨设备请导出文件。
- [GIMP GGR](https://developer.gimp.org/core/standards/ggr/) 可读写单条渐变。导出采样为 256 段固定 RGB。非线性、HSV 或复杂长渐变导入时会近似。需要保留原插值规则时请留好原库。
- 经典、线性、感知、平滑四种插值使用各自的颜色和透明度曲线。平滑模式会让曲线通过中点。线性模式在 D50 XYZ 空间处理相邻色标，多色过渡可以在 32 位图里保留负值和超过白点的亮部。非线性透明度曲线是按实机样本拟合的近似值。
- 写入 PSD 时，色标位置按 4096 级、色标中点按百分数存储。实际渲染使用相同的位置刻度，按 Photoshop 的 5% 到 95% 范围显示中点，保留原始参数。靠得很近或重合的色标可保持硬边。拖出新渐变时，编辑器校正整数像素边界附近的角度和缩放舍入。已有渐变的数值保持原样。
- 带像素蒙版的独立填充层在适用时把兼容像素缩到蒙版可见范围。停用、变换、羽化、调整密度或移除蒙版后，编辑器从填充参数还原新露出的部分。依赖外部缺失图案的旧稿仍需原始图案数据。
- [实机对照](verification.md#渐变和独立填充层)覆盖 RGB 8、16 和 32 位的五种几何样式及四种插值方法。任意嵌入 ICC 配置、极小或超画布尺寸、其他版本的渲染仍需按稿件核对。杂色使用本地随机算法，保留限制颜色参数，预览暂未模拟该限制。抖动和杂色填充不保证逐点一致。

## 高位深像素填色

在 CMYK 或 Lab 的像素图层按 Shift+F5，选「颜色…」直接输入分量。单黑按钮将青、品红和黄归零，黑设为 100%。Lab 的中性灰按钮保留明度并清零 a 和 b。选区描边使用相同的颜色控件。在 G 工具中选择「经典渐变」会直接绘制像素，选「渐变图层」则保留可改的色标。

像素填充、油漆桶、选区描边和像素渐变按文档位深写入。CMYK 和 Lab 使用原始通道混合，32 位 RGB 在直线光下保留亮部和负值。选中「保留透明区域」可以只改颜色。选区以外的值保持不变。通道、蒙版、内置双色图案仍用十六进制颜色取样。

命令行和 MCP 的 `fill`、`bucket`、`strokeSelection`、`gradient` 在像素目标上支持与文档匹配的 CMYK 或 Lab 数值。示例在 CMYK 像素层建立单黑渐变并在局部覆盖 50% 黑色。

```json
[{"op":"gradient","id":"$base","line":[0,0,1024,0],
  "color":{"c":0,"m":0,"y":0,"k":100},"end":{"c":0,"m":0,"y":0,"k":0}},
 {"op":"fill","id":"$base","color":{"c":0,"m":0,"y":0,"k":50},
  "selection":{"x":8,"y":4,"width":48,"height":16},"preserveAlpha":true}]
```

### 重开与对照

用 `node tests/area-native.js output/area-native --profile "<CMYK ICC 路径>"` 生成像素层和相同的可编辑参考层。使用 [Photoshop 回存脚本](../tests/photoshop-reopen.jsx) 选择该目录。给生成命令加 `--edit`，从返回稿隐藏参考层，执行填充、描边、油漆桶和软选区改色，再回存 `edited` 子目录。执行 `python tests/check-area-native.py output/area-native --edit`。也可运行 [浏览器测试](../tests/browser.area-native.js)，在检查命令后加 `--browser` 验证真实下载文件。省略配置文件时只生成 24 份基础样本。

Windows Photoshop 27.4 实测两轮各 30 份合成稿，包含 8、16 位 CMYK 和 Lab 以及 16、32 位 RGB，CMYK 用 Japan Color 2001 Coated。两轮共核对 8,519,680 个图层通道值和 6,553,600 个合成通道值。像素层 8 位和 32 位原值一致，16 位最多差 1 个文件单位。第二轮在 PhotoSuper 编辑时，选区外颜色及透明度共 3,923,440 个值逐项保持。按满幅 255 级计，首轮可编辑参考层与 Photoshop 合成图最大差 1 级，编辑后只看像素层的合成图最大差低于 0.008 级。此范围不含任意笔刷、混合模式或其他印刷配置。
