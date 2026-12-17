# 画笔、铅笔、橡皮擦与预设

## 画布上操作

- B 画笔，Shift+B 轮换同组工具，E 橡皮擦。颜色替换、涂抹、混合画笔及图章见[修图工具](retouch.md)。右键单击画面、按 F5 或使用「窗口 → 画笔设置」。面板内可试画笔迹，再修改设置实时回放，确定后才会应用到当前工具。
- 方括号调整大小，Shift 加方括号按 25% 调整硬度。数字键设不透明度，连续按 6 和 5 得到 65%，按 0 得到 100%。Shift 加数字设流量。按住 Option 或 Alt 单击可临时吸取画布颜色。Shift 单击连接上一笔的末点。
- 流量决定每次落笔的累积量，不透明度限制这一笔达到的最高覆盖率。喷枪按停留时间持续上色。压感、倾斜和旋转取决于设备与浏览器提供的指针数据。没有压力信号的鼠标使用满压力。
- 画笔设置支持大小、角度、圆度、间距、硬度、散布、数量、渐隐、色相、浓度变化、噪点、湿边和纹理等。笔尖大小和覆盖率可跟随压感。角度可跟随切线、起始方向、笔倾角或笔杆旋转。
- 在选项栏打开对称并点十字准星，可在图像上点选对称中心。用「对称…」输入坐标、角度和分段。引导线和笔尖轮廓不写入 PSD。
- 可在普通像素层、用户蒙版、智能滤镜蒙版、额外通道或快速蒙版中绘制。图层蒙版上用白色显示、黑色隐藏，橡皮擦写入黑色。绘制结果保存在相应的像素或蒙版通道中。单笔可撤销，保存后不含可重放的独立笔迹历史。

## 保存与迁移

1. 选择画面局部后执行「编辑 → 定义画笔预设」。使用合成图，黑色最实，白色和透明区域不着色。选择范围也可用作纹理。
2. 输入名称，点「存为预设」。导入、删除或新增后按确定写入本机画笔库，取消可恢复。可使用「导出库」将个人预设另存为 JSON，在另一台机器导入。内置预设独立保留。存储空间不足时请在退出前导出。
3. 导入支持 ag-psd 可解析的 ABR 版本 1、2、6、7、9、10。内含 16 位采样的笔尖在解码时转为 8 位。复杂毛发、磨损、姿势、纹理和双重笔尖通过现有画笔参数近似。部分记录可能被解码器跳过，导入后请核对数量与外观。
4. 界面中的「导出 ABR」保存当前笔尖为版本 2 的具名 8 位采样，按当前硬度、角度和纹理生成，最大边 2048 像素。导出库保留全部本应用参数。导出的 ABR 不包含完整动态设置，仍需在 Adobe 应用中验证。

## CLI、MCP 与 AI 控制台

```sh
node cli/index.js brushes
node cli/index.js brushes --index 5 -o sample.png
node cli/index.js brushes -o studio.json
node cli/index.js brushes --library studio.json --index 5 -o brush.abr
node cli/index.js brushes --library brush.abr
node cli/index.js new --width 720 --height 480 --background '#152837' -o radial.psd --ops '[
  {"op":"layer","name":"Ink"},
  {"op":"stroke","id":"$1","color":"#ffbe7d","size":37,"brushLibrary":"studio.json","brushPreset":5,
    "points":[[360,240,0.2],[405,258,0.75],[472,256,1],[510,206,0.8],[526,138,0.12]],
    "brush":{"symmetry":"mandala","segments":5,"minSize":0.12,"smoothing":0.36,"pressureSize":true,"seed":23}}
]'
node cli/index.js render radial.psd -o radial.png
```

`photosuper_brushes` 使用可选的 `library` 和从零开始的 `index`。选择一支时返回试画图、参数和命令示例，指定 `output` 可另存 PNG、ABR 或 JSON。`photosuper_apply` 和 `photosuper_new` 用 `brushPreset` 选笔刷，参数 `brush` 可覆盖其设置。`brushLibrary` 为项目内的文件路径，省略时使用内置库。AI 控制台可选「压感笔迹」示例，只访问内置库。

| 字段 | 约定 |
|---|---|
| `points` | 每项为 `[x,y,压力,水平倾角,垂直倾角,笔杆旋转,经过毫秒]`，前两项必填。压力 0 至 1，角度用度。默认压力 1 |
| `brush` | `stroke`、`maskStroke`、`channel` 或 `filterMask` 的 `stroke` 动作、`select` 的 `brush` 类型使用相同的笔尖参数 |
| `hardness`、`flow`、`opacity`、`roundness`、`smoothing` | 比例 0 至 1，圆度最小 0.01 |
| `spacing`、`scatter` | 笔尖直径的倍数。`spacing: 0.12` 表示 12% |
| `pressureSize`、`pressureOpacity`、`pressureFlow` | 是否按压力变化。`angleControl` 可选 `direction`、`initial`、`tilt`、`twist`、`off` |
| `symmetry` | `off`、`vertical`、`horizontal`、`dual`、`diagonal`、`opposite`、`radial`、`mandala`。`center` 格式为 `[x,y]`，`segments` 取 2 至 24 |
| `seed` | 指定随机种子以复现散布和抖动。UI 会逐笔改变种子。使用 `schema` 查询其他数值范围 |

## 检查

参考 Adobe 的[画笔动态](https://helpx.adobe.com/photoshop/desktop/apply-painting-techniques/fill-objects-selections-layers/brush-dynamics-settings.html)、[对称绘画](https://helpx.adobe.com/photoshop/desktop/apply-painting-techniques/create-fill-with-patterns/paint-symmetrical-patterns.html)、[画笔平滑](https://helpx.adobe.com/photoshop/desktop/repair-retouch/clean-restore-images/create-smoother-more-polished-brush-strokes-with-stroke-smoothing.html)和[预设导入](https://helpx.adobe.com/uk/photoshop/desktop/apply-painting-techniques/brushes-presets/import-brushes-brush-packs.html)。

运行 `node --test tests/brush.test.js` 检查压感覆盖、角度、对称、笔尖、预览、混合、遮罩与失败回退。运行 `tests/browser.brush.js` 后使用 `python tests/check-brush.py` 独立检查透明度、镜像和 ABR 布局。笔迹主要在 8 位显示色中合成。16/32 位未修改的样本尽量保留，已绘制区域、纹理、色彩与数位板手感仍可能存在差别。

## 原生颜色取样与绘制

点工具栏前景色或背景色，亦可从「编辑 → 拾色器」进入。选中 H、S、B 或 R、G、B 中的一项，用竖条调这一项，色块调同组的另外两项。方向键微调，按住 Shift 每次调 10 格。从黑色开始时可以先指定色相和饱和度，再提高亮度。点「从画布取色」可暂时收起面板，移动时显示坐标和预览，单击取样，Esc 返回。也可直接点面板外的画布。

面板上方的 HSB、RGB 和十六进制数值使用 sRGB。下方显示目标文档的配置和实际通道值。CMYK 支持按百分比输入四色和单黑，Lab 可输入明度与两个色轴。RGB 和灰度的 8 位文档可输入 0 到 255，16 位文档可输入 0 到 65535，32 位文档输入线性值，允许负值及超过白点 1 的亮部。点「当前颜色」可恢复打开面板前的值，取消不会改色。

- 按 I 取前景色，Alt 单击取背景色。画笔模式下 Alt 单击临时取前景色。X 交换，D 恢复黑白。取样用可见合成图，原始图层的通道值可能与它不同。
- 在相同模式和位深的文档内，画笔、铅笔、填充、选区描边和油漆桶可以直接复用取样通道。切换 RGB 或灰度文档时，如果配置或位深变了，前景色和背景色按屏幕色转换。32 位普通像素顶层完全不透明且没有混合限制、蒙版或效果时，优先读取原始浮点值，绕过 Photoshop 合成图带来的舍入。换到不同位深的同模式 CMYK 或 Lab 文档时采用分量读数，跨模式使用屏幕色。CMYK 或 Lab 的形状和渐变使用分量读数。选择新的屏幕色会替换原取样。
- 画笔压力、间距、形状和流量决定覆盖率。橡皮擦按覆盖率降低不透明度，保留其下的颜色。8 位 RGB 和灰度也直接读写未预乘的颜色，极低不透明度下仍能复用原值。颜色动态中的色相、饱和度、亮度和前背景色抖动仍通过屏幕 RGB 计算。蒙版与通道按单通道处理。仿制、修复、混合器等另走修图工具路径。

命令行 `measure INPUT --kind sampler --points '[{"x":25,"y":32}]'` 及 MCP 的 `photosuper_measure` 可以返回 `rows[].pixelColor`。将整个对象传给 `stroke`、`fill`、`bucket` 或 `strokeSelection` 的 `color`。支持 CMYK 和 Lab 8、16 位，RGB 和灰度 8、16、32 位。原始值包含模式和位深，必须匹配目标。`channels` 按文件通道顺序排列，不包含透明度。CMYK 文件数值 0 表示满墨，满幅表示无墨。若直接输入百分比，用 `{"c":0,"m":0,"y":0,"k":100}` 表示单黑即可。

命令行和 MCP 也可用 `"color":{"screen":"#af5248"}` 指定 sRGB 屏幕色。例如同一颜色在 8 位 Display P3 中写入 163、87、76，在 Adobe RGB 中写入 154、83、74。直接传字符串 `"color":"#af5248"` 仍按原有方式解释，在这两份 RGB 文档里都写入 175、82、72。蒙版和通道用普通十六进制颜色。

### 拾色器回存测试

用 `node tests/picker-native.js output/picker-native` 生成合成输入，在 Photoshop 运行[回存脚本](../tests/photoshop-reopen.jsx)，选择该目录。给生成命令追加 `--edit` 后再运行一次，回存 `edited` 子目录。执行 `python tests/check-picker-native.py output/picker-native`。运行[浏览器用例](../tests/browser.picker.js)后，可给检查命令加 `--browser` 核对下载稿。

Windows Photoshop 27.4 实测 sRGB、Display P3、Adobe RGB 和 sGray 的 8、16、32 位文档。每轮 12 份，首轮填充，重开取色后第二轮绘制铅笔线。独立读回 5,241,600 个图层通道值，8 位和 32 位完全一致，16 位最大差 1 个文件单位。Photoshop 首轮把 4 份 32 位配置改写成线性曲线。按 ICC 矩阵和曲线独立复算，两个取色点与显示读数的差均低于 0.48 级（满幅 255）。6 份浏览器下载稿的图层通道和嵌入配置与同参数生成的测试稿一致。

### 笔触回存测试

用 `node tests/brush-native.js output/brush-native` 生成合成输入，在 Photoshop 中运行 [回存脚本](../tests/photoshop-reopen.jsx) 并选择该目录。对生成命令追加 `--edit` 再运行一次，回存 `edited` 子目录。执行 `python tests/check-brush-native.py output/brush-native --edit`。运行 [浏览器测试](../tests/browser.brush-native.js) 后可给检查命令追加 `--browser`。

Windows Photoshop 27.4 实测上述八种模式与位深组合，每轮 8 份 PSD 或 PSB。首轮验证取样、压感笔触、普通线条、铅笔和半透明擦除。第二轮移动图层至画布左上方外 7 和 5 像素，重画和擦除。独立读回两轮共 3,154,650 个图层通道值。8、32 位原值一致，16 位仅首轮存在最多 1 个文件单位的舍入。第二轮未绘制区域的 1,485,600 个通道值完全保留。两轮合成差按满幅 255 级计均小于 0.012 级。此项检验保存与重开，不代表不同笔刷引擎的笔尖轨迹相同。
