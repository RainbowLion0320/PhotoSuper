# 液化与置换

## 液化

按 ⇧⌘X 或进入「滤镜 → 液化」。在 Windows 或 Linux 浏览器中把 ⌘ 换成 Ctrl。已有智能滤镜可在图层面板单击其名称打开。新建时，默认保留智能滤镜。需要直接改动普通像素层时，取消「转为智能对象并保留滤镜」。

| 快捷键 | 工具 | 操作 |
| --- | --- | --- |
| W | 向前变形 | 顺着拖动方向推移 |
| R、E | 重建、平滑 | 恢复局部或平顺变形 |
| C | 顺时针旋转 | 按住持续生效，Alt 或 Option 反向 |
| S、B | 褶皱、膨胀 | 向内收拢、向外扩张 |
| O | 左推 | 向上拖动时向左推 |
| F、D | 冻结、解冻 | 红色标记保护范围，Alt 临时反转 |
| A | 人脸工具 | 识别后可单独校正一张脸的参考点 |

- 方括号调整画笔大小。滚轮缩放，空格拖动。按住「按住看原图」查看原始输入，⌘Z 和 ⇧⌘Z 在面板内撤销、重做。取消面板不会修改文档。
- 可以从选区、像素蒙版、透明度、矢量蒙版、额外通道开始冻结。冻结用于约束网格，边缘有插值。如需严格限定像素，请预先框选编辑区，直接对像素层应用或创建带选区蒙版的智能滤镜。已有滤镜组沿用组蒙版。
- 拖动时展示当前滤镜输入和变形。WebGL 2 可用时按视口采样，不可用时用缩略图。选择「松开画笔时预览合成图」检查上下层、滤镜组蒙版、混合模式和不透明度。确定时以完整分辨率渲染。
- 「存储网格」保存 .msh，「载入网格」会把位移映射到新画面。变形量支持负值。100 为当前网格，50 将位移减半，0 忽略变形。确定后保存的是最终位移。冻结蒙版、笔触历史和变形量滑块的旧值不会写到 PSD。
- 「全部重建」清空变形。若想保留所有笔触以便修改，请保留 CLI 操作文件。智能对象仍保留原始内容。

## 人脸感知液化

按 A 检测当前滤镜输入。Mac 版优先使用 [Apple Vision 的五官关键点](https://developer.apple.com/documentation/vision/vndetectfacelandmarksrequest)。Windows 和浏览器默认使用离线 YuNet 检测人脸、双眼、鼻子和两个嘴角。未找到脸时，自动模式会再用 [pico 人脸分类器](https://github.com/nenadmarkus/pico) 定位，并从局部明暗与颜色估计五官。CLI 的 `faces` 和 MCP 可指定 `engine` 为 `auto`、`offline`、`vision` 或 `portable`。所有检测都在本机完成，不判断身份。

1. 用「人脸」下拉菜单选择一张脸，点「定位」放大。如有漏检，选择「手动画框」，从额头上方拖到下巴下方。
2. 选择「校正位置」拖动眼、鼻、嘴和下巴的橙色点。上方圆环调整旋转角度，右侧和顶部的点校正参考框，框内拖动平移。估计位置可能偏离，特别是侧脸、遮挡和小脸。
3. 选择「调整五官」。在画布上左右拖动鼻子和轮廓，上下拖动眼、嘴、下巴和前额。眼睛可以左右独立，也可同时调整。左右按屏幕方向区分。右侧面板提供[与常用液化项目对应的控制项](https://helpx.adobe.com/lt/photoshop/how-to/face-aware-liquify.html)。双击滑块还原该项。
4. 手绘和冻结先计算，人脸控制再合成到同一个原生液化网格。保存后可继续编辑网格。重新打开不会还原每个五官滑块值，需要复用参数时请保留操作 JSON。此实现与 Photoshop 的五官算法有差异。

CLI 使用 `node cli/index.js faces portrait.psd --engine auto`。指定 `--id 2` 可以读取某一图层。也可用 `photosuper_faces`。结果的 `faces` 按画面从左到右排列。用 `example` 作为编辑模板，检查目标图层 ID 和参数后再传给 `apply`。输入 `region` 使用文档中的像素坐标。下面的参数只是手动定位示例。

```json
{"op":"smartFilter","id":2,"kind":"liquify","liquify":{"faces":[
  {"region":{"x":160,"y":70,"width":210,"height":266,"angle":3,"mouth":[263,267]},
   "adjust":{"leftEyeSize":10,"noseWidth":-4,"smile":12}}
]}}
```

`adjust` 的每一项可设为 −100 到 100。双眼用 `eyeSize`、`eyeWidth`、`eyeHeight`、`eyeTilt`、`eyeDistance`。除间距外，单眼参数以 `left` 或 `right` 开头，例如 `rightEyeTilt`。其余参数为 `noseHeight`、`noseWidth`、`smile`、`upperLip`、`lowerLip`、`mouthWidth`、`mouthHeight`、`forehead`、`chin`、`jaw`、`faceWidth`。

## 置换

「滤镜 → 扭曲 → 置换」手动选择置换图。建议用与目标同尺寸的拼合 RGB 或灰度 PSD。PhotoSuper 也能读取 PNG 等图像。以显示用 RGB 的红、绿分量控制水平和垂直位移，灰色两轴共用同一强度。128 是中性值，100% 的位移范围为 −128 到 127 像素。可选拼贴、伸展、重复边缘像素或折回。

智能置换使用 PSD 原生外部文件引用。请把置换图和作品一起带走。浏览器记录文件名，本地命令保存相对路径。PhotoSuper 不会自动读取作品中写入的磁盘路径。重新计算该滤镜之前需要在面板点击「重新链接置换图」或用命令指定 `map`。路径变化、使用未拼合的置换图或非 Photoshop 格式时，Adobe 端也可能需要重新选择素材。

## 命令行与 MCP

```sh
node cli/index.js new --width 280 --height 200 --background '#808080' -o source.psd --ops '[
 {"op":"fill","id":"$base","selection":{"x":94,"y":50,"width":80,"height":100},"color":"#db742f"}
]'
node cli/index.js apply source.psd -o bend.psd --ops '[
 {"op":"convertSmart","id":"$base"},
 {"op":"smartFilter","id":"$1","kind":"liquify","liquify":{"strokes":[
  {"tool":"freeze","points":[[95,70],[95,130]],"size":40,"strength":1},
  {"tool":"forward","points":[[165,90,0.8],[197,108,1]],"size":92},
  {"tool":"twirl","points":[[143,102]],"size":88,"rate":0.6}
 ]}}
]'
node cli/index.js inspect bend.psd
node cli/index.js extract bend.psd --id 2 --mesh 0 -o bend.msh
node cli/index.js apply source.psd -o half.psd --ops '[
 {"op":"pixelFilter","id":"$base","kind":"liquify","liquify":{"mesh":"bend.msh","amount":0.5}},
 {"op":"pixelFilter","id":"$base","kind":"displace","map":"source.psd",
  "params":{"horizontalScale":12,"verticalScale":8,"displacementMap":"tile","undefinedAreas":"wrap around"}}
]'
```

使用 `photosuper_filters` 查询示例，`photosuper_apply` 传同样的动作数组。`photosuper_inspect` 给出智能滤镜顺序、位移网格尺寸和外部素材状态。`photosuper_extract` 的 `mesh` 为液化滤镜索引，从 0 开始。`action:"update"` 未指定 `mesh` 时接着原网格编辑。`reset:true` 从空白网格开始。

工具依次为 `forward`、`reconstruct`、`smooth`、`twirl`、`pucker`、`bloat`、`pushLeft`、`freeze`、`thaw`。轨迹点使用文档像素，可给第三项压感。`rate`、`strength`、`density`、压感范围均为 0 到 1。`reverse:true` 反向。可在 `strokes` 数组中插入 `{"action":"all"}`、`none`、`invert` 处理冻结范围，`reset` 清空网格。通过 `liquify.freezeChannel` 指定从 0 开始的通道，或用 `liquify.freeze` 选择 `mask`、`transparency`、`selection`、`vector`。

## 兼容性检查

参照 [Adobe 液化工具](https://helpx.adobe.com/uk/photoshop/desktop/effects-filters/artistic-stylize-filters/use-liquify-to-distort-an-image.html)和[置换参数](https://helpx.adobe.com/my_ms/photoshop/using/applying-specific-filters.html)。网格实现参考 [Adobe 社区的版本记录](https://community.adobe.com/questions-712/liquify-msh-file-format-specifications-1069317)和[压缩格式分析](https://reverseengineering.stackexchange.com/questions/19952/any-ideas-on-how-to-decode-photoshop-liquify-msh-files)，并通过开放 PSD 样本校准采样位置。读取已识别的 2、3、4 版布局，写入第 4 版。不同 Photoshop 版本、网格边缘、非整倍数尺寸和色彩空间仍需实机核验。

在 ag-psd 的 `read-write/smart-filters-2/src.psd` 和其对照文件上，33,344 字节原始网格能按原样编码。使用滤镜输入重算后，按项目的预乘颜色与透明度对比，平均误差约 0.087，最大误差 35，量程为 255。两份文件来自同一幅图像。此结果不能代表其他文件。

运行 `node tests/retouch-fixture.js`，用 Playwright 执行 `tests/browser.liquify.js` 后再运行 `tests/check-liquify.py`。独立脚本用 psd-tools 核对网格、嵌入对象、两次置换参数和三个工作流生成的合成图。
