# 修补与内容识别填充

按 M 或 L 选中要清理的物体，留一圈窄边，选择「编辑 → 内容识别填充」。在左图修改绿色取样范围，右图检查结果。运算在本机完成。

- 点「排除」涂掉不需要的物体，「取样」加入可参考的位置，「填充区」修改红色目标。按住 Alt 或 Option 反向涂抹。用方括号改笔径，用 Ctrl 或 ⌘ Z 撤销一笔。
- 「自动」从目标以外寻找图块。「矩形」限定在目标附近。「自定」从空白开始，先标记希望复制的区域。可选用其他图层或另一份同尺寸的打开文档，来源需先对齐。参考其他图像时允许使用同一位置的像素。
- 滚轮同步缩放，拖动右图平移。点「定位选区」看细节。按住「对比原图」检查边缘。撤销或改参数会中止之前的计算，按确定时使用最后一次完成的预览。
- 平滑延伸适合没有纹理的区域。纹理合成可控制颜色、结构、旋转、镜像和缩放。纹理不合适可以重新取样，或者切到修补工具手动指定来源。算法通过周围像素推断被遮挡的区域，无法还原真实的隐藏内容。
- 默认输出独立像素层，可单独隐藏、变形、擦除或加蒙版。也可以直接处理像素层或创建该层副本。当前和下方图层取样时，默认插入当前图层上方。平面特殊模式只写当前层。

## 手动修补和移动

右键或长按工具栏 J，选「修补」或「内容感知移动」。可以直接圈选，也能沿用现有选区。Shift 加选，Alt 减选。拖动选区时按 Shift 限定水平或垂直。

| 选项 | 拖动行为 | AI 参数 |
|---|---|---|
| 修补 · 源 | 将选区拖向干净的参考区域，修复起点 | `patch` |
| 修补 · 目标 | 将取样内容贴到目标区域，保留起点 | `extend` |
| 移动 | 移动选中的物体，同时填补原位置 | `move` |
| 扩展 | 复制物体并与新位置的背景衔接 | `extend` |
| 内容识别填充 | 自动搜索合适的纹理，替换选区内的内容 | `fill` |

## 给 AI 的操作示例

```sh
node cli/index.js new --width 720 --height 460 --background '#88a796' -o base.psd --ops '[
  {"op":"fill","id":"$base","color":"#be512a","selection":{"x":115,"y":110,"width":80,"height":70}},
  {"op":"fill","id":"$base","color":"#8b314f","selection":{"x":367,"y":257,"width":6,"height":6}}
]'
node cli/index.js apply base.psd -o repaired.psd --ops '[
  {"op":"repair","id":"$base","action":"fill","selection":{"x":360,"y":250,"width":20,"height":20},"output":"new","name":"清理杂点"},
  {"op":"select","kind":"rectangle","x":110,"y":105,"width":90,"height":80},
  {"op":"repair","id":"$1","action":"move","offset":[210,0],"colorAdapt":0.15,"output":"new","name":"移动主体"},
  {"op":"repair","id":"$3","action":"extend","offset":[210,140],"colorAdapt":0.1,"output":"new","name":"扩展主体"}
]'
node cli/index.js render repaired.psd -o result.png
```

`repair` 使用现有选区或传入 `selection` 矩形，支持 `sample` 为 `current`、`below`、`all`。`offset` 使用从拖动起点到终点的整数像素差。移动或扩展从活动选区开始时，选区会跟随物体。显式指定矩形时用 `moveSelection: true` 更新选区。

- `output` 为 `new`、`duplicate` 或 `current`。`above` 指定新层放在哪一层上方。`sourceId` 指定取样层，`sourceArea` 用矩形指定允许取样的范围。也可用 `sourceChannel` 指定已存储选区的通道序号，从 0 开始。两种取样范围只参与自动填充和移动补洞。
- `method` 为 `auto`、`smooth` 或 `texture`。`structure`、`colorAdapt`、`opacity` 范围为 0 到 1。`diffusion` 为 1 到 7。`rotation` 为 `none`、`low`、`medium`、`high`、`full`。`mirror`、`scale` 启用仿射图块搜索，`seed` 控制随机取样。`transparent` 把目标的部分纹理混合进修补内容。
- 处理采用 8 位显示颜色。单次填充范围含边缘限制为 1600 万像素，超出时分区处理。复杂纹理、透视、多重曝光和大范围遮挡可能留下重复或接缝。在调整层上方创建新像素层会固定该处的合成外观。未实现 Photoshop 的所有多图配准和移动后变形选项。

`node tests/retouch-fixture.js` 生成输入，`tests/browser.repair.js` 检查取样、红色区、撤销、取消和移动，`python tests/check-repair.py` 用独立读回核对四个修图层、渐变接缝与原始通道。
