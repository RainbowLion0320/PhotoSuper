# 帧动画

在「窗口 → 时间轴」点「创建帧动画」。第一帧会记录当前图层。复制这一帧，再改变图层的位置、显隐和不透明度。点击帧缩略图切换，拖动改变顺序。若每个顶层图层已经画好一帧，选择「从图层建立帧」，默认从底部开始，也能反向或仅使用所选顶层图层。

- 底部播放按钮预览作品，再次点击、按空格或 Esc 返回编辑的那一帧。预览不增加撤销步骤。Page Up、Page Down 逐帧切换，Home 和 End 跳到首尾。
- 缩略图下方设置停留时间和处置方式，可一次应用到全部帧。左下角可设一次、三次、持续循环或自定义次数。
- 「过渡」在相邻帧间插入中间状态。选中末帧可过渡到首帧。可以只处理选中图层，分别过渡位置、不透明度和可插值的效果参数。
- 「统一图层」让同一图层在所有帧里共享位置、可见性或样式。「传播第 1 帧」让对第一帧的位置调整按相同位移传播，显隐和样式按新状态传播。绘制的像素及文字内容由图层共享，需要逐帧变化时用不同图层。
- 时间轴菜单可输出分镜表或逐帧 ZIP 包。导出时可保留为单独的分层 PSD 或 PSB。原稿图层与播放顺序仍在各副本内，当前帧不同。

操作参考 [Adobe 的时间轴控件](https://helpx.adobe.com/photoshop/desktop/add-video-and-animation/create-animation-frames/timeline-panel-controls-and-features.html)和[过渡功能](https://helpx.adobe.com/photoshop/desktop/add-video-and-animation/create-animation-frames/create-frames-using-tweening.html)。

## AI 操作

以下示例在透明画布上生成简单的位移与渐隐，保留可编辑的形状和原生帧状态。

```sh
node cli/index.js new --width 480 --height 240 -o motion.psd --ops '[
  {"op":"shape","kind":"ellipse","x":30,"y":70,"width":100,"height":100,"color":"#4385fc"},
  {"op":"frame","action":"create","delay":0.1,"repeats":0},
  {"op":"frame","action":"duplicate","delay":0.3},
  {"op":"transform","ids":["$1"],"matrix":[1,0,0,1,320,0]},
  {"op":"set","id":"$1","opacity":0.35},
  {"op":"frame","action":"tween","index":0,"count":6}
]'
node cli/index.js render motion.psd --frame 4 -o middle.png
node cli/index.js render motion.psd --storyboard -o storyboard.png
node cli/index.js animate motion.psd --max-size 360 -o motion.gif
node cli/index.js animate motion.psd -o animated.png
node cli/index.js export motion.psd --group frames --format png -o frames.zip
```

`inspect` 的 `animation.frames` 按播放顺序排列。`index` 从 0 开始，`frameId` 是持久标识。未指定则使用当前帧。`frame` 操作接受以下 `action`。

| 动作 | 参数 |
| --- | --- |
| `create`、`fromLayers` | `delay` 为秒，`repeats` 为播放次数，0 表示持续循环。按图层建立时可设 `ids` 和 `reverse`，覆盖现有动画需 `replace:true` |
| `apply`、`add`、`duplicate` | 切换、插入当前画面、复制指定帧。插入和复制可设 `delay`、`dispose` |
| `timing`、`loop` | `indices` 或 `all:true` 批量改延迟或 `dispose`。处置方式有 `auto`、`none`、`dispose`。循环次数使用 `repeats` |
| `reorder`、`reverse`、`delete`、`clear` | 通过 `to` 指定移动终点或反转区间末尾。`delete` 删除指定帧。`clear` 清空动画并保留当前画面 |
| `tween` | `count` 为插入帧数。`position`、`opacity`、`effects` 控制过渡项目。`ids` 限定图层，`wrap:true` 从末帧过渡到首帧 |
| `unify` | `ids` 指定图层。`unifyLayerPosition`、`unifyLayerVisibility`、`unifyLayerStyle`、`propagateFrameOne` 为开关 |
| `show`、`update` | `show` 使用 `ids` 和 `visible` 控制显隐，`update` 把现有图层状态记录到指定帧。`all:true` 对所有帧生效 |
| `sequence` | 使用 `to` 切换有多个动画序列的源文件 |

MCP 的 `photosuper_animate` 可传 `input`、`output`、`maxSize`、`colors`、`repeats`、`start`、`end` 和 `expect`。起止序号均含在内。`photosuper_render` 用 `frame` 或 `storyboard:true`。批量导出用 `photosuper_export` 和 `group:"frames"`。

## 格式与边界

PSD 使用 `mani`、`mfri`、`shmd/mlst`、`shmd/mdyn`。更新时按签名识别插件记录，不占用其他插件的资源编号。保留与本次修改无关的元数据。对只有一帧且没有图层帧数据的静态文件，不主动打开时间轴。

GIF 输出使用 [gifenc](https://github.com/mattdesl/gifenc)，读取使用 [omggif](https://github.com/deanm/omggif)。支持最多 256 色，透明度以 50% 为界。需要保留半透明像素时选[动画 PNG](https://www.w3.org/TR/png-3/)。打开动图后每帧生成独立像素层。延迟按百分之一秒记录。当前导入上限为 560 帧、各帧画布总计 1 亿像素。创建时最多 4,096 帧、32 万个图层状态。

外部样本验证覆盖帧索引、位置、显隐、部分样式与延迟。未通过 Adobe 桌面实测，蒙版独立位移、文字变形、复杂效果参数插值、多个并行序列和合成一致性仍有待验证。
