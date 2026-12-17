# 自动对齐与自动混合图层

## 从照片到可编辑的全景

1. 把照片放入同一文档，每张一层，建议先转成独立智能对象。选中两个以上图层，选择「编辑 → 自动对齐图层」。也可在面板左边勾选。锁定一个图层的位置可将它设为平面投影的参考层。
2. 默认按重叠关系自动选择参考照片和投影。选择「图层范围」检查边界和空隙。滚轮缩放，拖动平移，点 100% 逐像素检查。上下文中的 P90 表示 90% 对应点的重投影距离在这个值以内，单位是输出像素。手动点或重复花纹可能让误差看上去过小。
3. 需要校正时点「校对对应点」。从下拉列表中选两张照片，先在其中一张上点一个特征，再到另一张上点同一特征。蓝绿色标记是自动匹配示例，手动标记呈黄色。拖动可以微调，按住空格平移，Alt / Option 点击移除。手动点会替代这一对图的自动匹配。可校正多对照片。清空这一对后恢复自动搜索。
4. 勾选「对齐后混合」，选择「全景图」。点「更新预览」。在预览切换菜单中逐层查看蒙版。确认后再看接缝，把需要修正的部分直接涂在图层蒙版上。整次对齐与混合可一起撤销。可在「编辑 → 自动混合图层」对已经对齐的照片单独执行混合。
5. 保存 PSD / PSB 副本。回到 Photoshop 后请分别检查照片位置、智能对象的「变形」、调整图层的剪贴关系和各层蒙版。双击智能对象检查内容，再修改蒙版、保存后回读。

### 选择投影

| 用途 | projection | 手动点要求 |
| --- | --- | --- |
| 自动选择 | auto | 1 至 4 对及以上，按数量分别使用平移、拼贴、仿射和透视 |
| 三脚架轻微位移、扫描仪分区扫描 | reposition | 1 对 |
| 等比缩放、平移与旋转 | collage | 2 对 |
| 斜切与独立的横纵伸缩 | affine | 3 对不共线 |
| 减少平面物体的透视差 | perspective | 4 对，分散到不同区域 |
| 宽幅横向全景 | cylindrical | 4 对，或自动估算 |
| 多排和广角全景 | spherical | 4 对，或自动估算 |

画布可保留原尺寸、向外扩展、采用对齐后的所有图层边界，或取所有源照片同时覆盖的最大矩形。裁剪会保留画布外的图层像素。「精细」提高搜索图分辨率及候选点上限，「快速」减少匹配和重试次数。最终采样按原始分辨率执行。

### 选择混合方法

- 全景图在重叠区寻找颜色差较小的接缝。羽化单位为像素，设为 0 使用硬边。「统一色调和颜色」由重叠区的稳健增益估算生成剪贴曲线，可双击调整。32 位文件使用曝光度调整层，仅校正亮度。若要导入调色后的照片，可关闭这个选项。
- 景深堆叠在两个尺度上比较局部纹理。半径决定邻域宽度，强度决定挑选清晰图像的倾向。单色背景、传感器噪点、放大率变化或移动物体可能干扰焦点判断。边缘像素被前景虚化的照片可能需要蒙版修正。
- 曝光融合对细节、色彩和居中的曝光加权。输出保留各层原来的位深，适合制作直接展示的合成照片。需要场景线性亮度时请单独合并 HDR。
- 混合只新增可编辑蒙版和可选调整层。已有用户蒙版时把新蒙版加到外层组上。「裁去透明边缘」从合成覆盖率寻找最大矩形。关闭时可自行处理透明空隙。16 / 32 位模式按对应位深存储新蒙版。

## 使用 AI、CLI 或 MCP

下面的自包含例子用两张纯色图块演示手动对齐和混合。把第一步的局部坐标 (100, 60) 与第二步的 (20, 60) 对应起来。实际作业用 `inspect` 读取照片 ID，改用 `apply`。AI 控制台、动作和 MCP 的 `photosuper_apply` 使用同一份操作。`dryRun` 可先查验 `alignment.pairs` 与 `blending.layers`，再决定是否写出。

```sh
node cli/index.js new --width 240 --height 160 --ops - -o panel.psd <<'JSON'
[
  {"op":"rect","name":"West","width":140,"height":120,"x":0,"y":0,"color":"#c47852"},
  {"op":"rect","name":"East","width":140,"height":120,"x":0,"y":0,"color":"#4d88b3"},
  {"op":"autoAlign","ids":["$1","$2"],"projection":"reposition","extent":"bounds","reference":"$1","controls":[{"id":"$2","reference":"$1","points":[[20,60,100,60]]}]},
  {"op":"autoBlend","ids":["$1","$2"],"method":"panorama","feather":8,"seamless":false}
]
JSON
```

`autoAlign` 的 `controls` 可省略，否则用图层本地像素 `[x,y,u,v]` 将 `id` 映到 `reference`。返回参考层 ID。圆柱和球面可传参考图水平视角 `fov`，10 到 155 度。`extent` 可取 `keep`、`extend`、`bounds` 或 `common`。`interpolation` 支持 `nearest`、`bilinear` 和 `bicubic`。`autoBlend` 的 `method` 可取 `panorama`、`focus` 或 `exposure`，返回最上方蒙版所属的图层 ID。`trim` 控制裁边。`radius` 和 `strength` 用于堆叠。

## 兼容性

- 一次选择 2 至 64 张照片。自动混合要求同级可见的像素图层或智能对象，不能处在剪贴组中。遮挡估计依据普通混合的透明度。特殊混合模式、图层样式及中间夹入的其他可见层需要另外检查。
- 圆柱与球面支持 RGB 和灰度，不能直接投影带额外通道、矢量蒙版、多个状态或智能滤镜的层。可先嵌套到单独的智能对象。Photoshop 的原生曲面网格近似相机投影，桌面应用重新渲染时可能出现差异。拍摄时明显视差、镜头畸变、跨越接缝的整圈景物以及非常窄的重叠面都需要人工复核。
- 高位深原稿的检测、剪贴校正估计和接缝分析使用缩放后的显示图像。色调校正与 Photoshop 的自动混合算法独立。对齐像素图层会重采样该层，原稿如需恢复应使用智能对象并保留外部原文件。
- 操作入口参考 Adobe 的[自动对齐](https://helpx.adobe.com/uk/photoshop/desktop/create-manage-layers/create-layer-compositions/align-image-layers.html)、[自动混合](https://helpx.adobe.com/uk/photoshop/desktop/create-masks/blend-images/auto-blend-layers-command-overview.html)和[扩展景深](https://helpx.adobe.com/photoshop/desktop/create-masks/blend-images/create-a-composite-with-extended-depth-of-field.html)。检测与投影思路参考 [Lowe 的局部特征论文](https://www.cs.ubc.ca/~lowe/papers/ijcv04.pdf)及 [Brown 和 Lowe 的拼接论文](https://www.cs.ubc.ca/~lowe/papers/07brown.pdf)。[独立核验方法](verification.md)列出控制图和外部样本的结果。
