# 内容识别缩放

打开一张照片，按 ⇧⌥⌘C，或在「编辑」中选择「内容识别缩放」。Mac 上使用 ⌘，Windows、Linux 上使用 Ctrl。按 [Photoshop 的使用习惯](https://helpx.adobe.com/my_en/photoshop/desktop/crop-resize-transform/resize-adjust-resolution/preserve-visual-content-when-scaling-images.html)，可以设置锚点、普通缩放与内容识别缩放的比例、保护通道及肤色保护。

1. 选择「完整图层」或「选区内像素」。框选主体后打开面板时，默认保留整层，把选区用作保护范围。只想缩放选区内的内容时切换范围。
2. 在左图用绿色画笔涂出需要保留的主体。红色标记优先收窄的区域。按住 Alt 或 Option 临时交换两种颜色。可从现有蒙版、额外通道或自动识别的主体开始，继续涂抹修整。按方括号调大小，⌘Z 撤销标记。
3. 输入宽高，或拖动右图的白色控制点。九点锚点决定图层在文档内的固定位置。选 1∶1、16∶9 或 4∶5 会在原有尺寸内取一个新比例。左右预览可联动缩放，拖动右图内部平移。
4. 按住「对比普通缩放」检查主体。调低「数量」可混合常规缩放。建筑、产品和文字背景适合提高「保持直线」。保护范围过大或太窄时，目标比例仍可能使主体变形。肤色保护通过像素颜色估计，不能代替精确蒙版。
5. 铺满画布的完整像素层可同步调整画布。其他图层跟随锚点平移，保留原尺寸和类型。需要复核文字版式时，可先选「复制图层」，结果和原稿分开保存。智能对象或文字的当前像素预览可输出到新像素层，原图层保持可编辑。

## AI 示例

```sh
node cli/index.js new --width 360 --height 240 --background '#205168' -o source.psd --ops '[
  {"op":"fill","id":"$base","selection":{"x":142,"y":60,"width":90,"height":112},"color":"#f4c369"},
  {"op":"select","kind":"rectangle","x":138,"y":56,"width":98,"height":120},
  {"op":"saveSelection","name":"主体"}
]'
node cli/index.js apply source.psd -o square.psd --ops '[
  {"op":"contentScale","id":"$base","scope":"layer","width":240,"height":240,
   "protectChannel":0,"resizeCanvas":true,"anchor":"center","rigidity":0.65,
   "strokes":[{"mode":"remove","size":34,"points":[[60,0],[60,240]]}]}
]'
node cli/index.js inspect square.psd
```

- 尺寸和画笔轨迹均使用文档像素。省略宽度或高度时该轴保持原尺寸。`amount` 和 `rigidity` 为 0 到 1。`order` 用 `width`、`height` 或 `auto`。`quality` 可选 `draft`、`normal`、`precise`。
- `protect`、`remove` 可指定 `selection`、`mask`、`transparency`、`vector`。额外通道用 `protectChannel` 和 `removeChannel`，从 0 开始。若同时指定同一区域则优先保护。`strokes` 按顺序覆盖保护或移除标记，`erase` 清空涂抹范围内的标记。
- `scope` 可选 `layer`、`selection`。缩放选区时 `copy:true` 保留原位置的像素。`output` 可选 `current`、`duplicate`、`new`。完整图层的用户像素蒙版默认一起变换，传 `linkedMask:false` 可保留原蒙版。选区缩放时保留整层蒙版。
- `resizeCanvas:true` 要求图层尺寸与画布完全一致，且不指定偏移、画板或局部选区缩放。更改画布和图层内容合并为一次历史操作。单独缩放图层时用 `x,y` 指定左上角坐标，部分像素可以在画布外。

## 算法和检查

基于 [Seam Carving 论文](https://pages.cs.wisc.edu/~dyer/cs534/papers/AvidanShamir2007-SeamCarving.pdf)的思路，用边缘变化、移除后的邻接差异、颜色频率、透明度和保护标记计算路径。扩展画面时可重复使用安全路径。小图直接搜索，大图限制分析网格尺寸，再从原始图层采样。高位深层保留原生数值。该运算会改变目标层的像素，结果不保证与 Adobe 算法相同。

运行 `node tests/retouch-fixture.js` 后用 Playwright 执行 `tests/browser.scale.js`，再用安装了 psd-tools 和 NumPy 的 Python 运行 `tests/check-scale.py`。检查内容包括主体尺寸与颜色、目标移除、选区输出坐标和原图层压缩通道。
