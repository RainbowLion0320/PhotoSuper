# 局部修图

## 在新图层上修图

1. 选中照片层，按 S 切到仿制图章。在选项栏点「修图层」，会在上方创建一个空白像素层并自动切到「当前和下方图层」取样。可隐藏修图层对照原稿。
2. 按住 Option 或 Alt 点选来源。移到目标区时，光标内显示即将复制的内容。拖动绘制，松开结束这一笔。开启「对齐」后，下一笔会沿用与取样点的相对位置。
3. 打开「窗口 → 仿制源」切换五个取样位置，修改角度、水平和垂直比例、翻转、对齐和叠加预览。可以在另一份打开的文档上取样。关闭该文档后释放来源。使用修复画笔可让取样纹理的明暗和目标周围衔接。

| 工具组 | 操作 |
|---|---|
| J | 污点修复画笔、移除、修复画笔、[修补和内容感知移动](repair.md)、红眼。污点修复自动寻找来源。移除在落笔时标出区域，松开后计算。修复画笔需先指定取样位置 |
| B | 画笔、铅笔、颜色替换、混合器画笔。颜色替换支持连续、一次、背景色取样和四种色彩分量。混合器画笔按潮湿、载入和混合量拾取颜色 |
| S | 仿制图章、图案图章。图案可使用内置样式或原稿所含的可解析图案 |
| Y | 历史记录画笔、历史记录艺术画笔。可在历史记录面板点左侧画笔图标，或在工具栏指定来源步骤。历史必须仍在当前文档的历史栈中且尺寸一致 |
| E | 橡皮擦、背景橡皮擦。支持容差、连续区域和保护前景色 |
| 水滴图标 | 模糊、锐化、涂抹。涂抹可从前景色开始，沿笔触携带颜料 |
| O | 减淡、加深、海绵。对阴影、中间调、高光或全范围设曝光，海绵改变饱和度 |

右键或长按工具图标可切换同组工具。有快捷键的组也可以按住 Shift 循环。F5 打开[画笔面板](brushes.md)。普通修图在像素层上执行，合成取样会将结果作为像素写入目标。修改原稿后需检查修图层是否仍然匹配。图章画过来源位置时，本次取样仍以落笔前的像素为准。

## CLI、MCP 和 AI 控制台

```sh
node cli/index.js new --width 700 --height 450 --background '#8fb2a2' -o original.psd --ops '[
 {"op":"rect","x":40,"y":50,"width":141,"height":76,"color":"#bd6031","name":"Tile"},
 {"op":"ellipse","x":341,"y":142,"width":21,"height":21,"color":"#d43b20","name":"Spot"}
]'
node cli/index.js apply original.psd -o edited.psd --ops '[
 {"op":"layer","name":"Touchup"},
 {"op":"retouch","id":"$1","kind":"spotHeal","sample":"all","points":[[352,152]],"size":45},
 {"op":"retouch","id":"$1","kind":"clone","sample":"below","source":[110,90],"points":[[432,270],[585,270]],"size":53,"flipX":true,"angle":15},
 {"op":"retouch","id":"$1","kind":"dodge","sample":"below","points":[[405,253],[558,253]],"size":75,"strength":0.45,"range":"midtones","brush":{"hardness":0.15}}
]'
node cli/index.js render edited.psd -o preview.png
```

`retouch` 要求图层 `id`、工具 `kind`、`points` 和像素直径 `size`。`brush`、`brushPreset`、`brushLibrary`、`selection` 与 `stroke` 相同。AI 控制台提供「独立修图层」示例。`sample` 可选 `current`、`below`、`all`，缺省为当前图层。`sourceId` 可指定其他图层，优先于 `sample`。

| `kind` | 其他参数 |
|---|---|
| `clone` / `heal` | `source: [x,y]` 对应第一点。`scaleX`、`scaleY` 用倍率，`angle` 用度，`flipX`、`flipY`、`ignoreAdjustments` 用布尔值。修复可指定 `diffusion` 1 至 7 |
| `spotHeal` / `remove` | `method` 可选 `auto`、`texture`、`smooth`。`sourceArea` 是一个可选矩形范围，用于限制纹理来源 |
| `pattern` | `patternId` 可用 `@grid`、`@dots`、`@diagonal`、`@checker` 或文档图案 ID，可设 `patternScale`、`patternAngle`、`offset` |
| `dodge` / `burn` / `sponge` | `strength` 0 至 1、`range` 取 `shadows`、`midtones`、`highlights` 或 `all`。`protectTones` 控制色调保护，`saturate`、`vibrance` 为海绵选项 |
| `blur` / `sharpen` / `smudge` | `radius`、`strength`、`protectDetail`。涂抹使用 `strength`、`fingerPainting` 和 `color` |
| `replaceColor` / `backgroundErase` | `color`、`background`、`tolerance` 0 至 255、`sampling` 为 `continuous`、`once` 或 `background`，另有 `contiguous`、`replacementMode`、`protectForeground` |
| `redEye` / `mixer` | 红眼使用 `strength` 和 `pupil`。混合画笔使用 `color`、`wet`、`load`、`mix`，各比例为 0 至 1 |
| `history` / `artHistory` | CLI 使用 `sourceId` 指向提前保留的快照像素层。艺术笔触支持 `style` 为 `dab`、`short`、`long` 或 `curl` |

## 验证与限制

参照 Adobe 的[仿制源](https://helpx.adobe.com/photoshop/desktop/repair-retouch/heal-clone/clone-source-panel.html)、[污点修复](https://helpx.adobe.com/photoshop/desktop/repair-retouch/clean-restore-images/spot-healing-brush-tool.html)、[混合器画笔](https://helpx.adobe.com/photoshop/desktop/apply-painting-techniques/create-fill-with-patterns/paint-with-mixer-brush.html)和[历史画笔](https://helpx.adobe.com/photoshop/desktop/get-started/set-up-toolbars-panels/paint-image-states.html)设计操作。

本地移除用相邻图块、边界色差扩散和纹理搜索。对重复结构、细线、脸部、镜面和大缺失区域可能产生不自然的接缝或错误纹理。笔触、明度保护、颜料携带和艺术画笔属于独立实现，和 Photoshop 之间不保证逐像素一致。修图在 8 位显示颜色上执行。

`node tests/retouch-fixture.js` 生成测试稿，随后运行 `tests/browser.retouch.js` 和 `python tests/check-retouch.py` 检查两个取样位置、对齐、翻转、两处修复和原层压缩数据。`scripts/paint-roundtrip.js` 配合 `scripts/verify-paint.py` 验证压力绘制、对称、图章、局部加深在 PSD 与 PSB 里的覆盖范围及原始通道。
