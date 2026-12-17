# 索引颜色、颜色表、位图和多通道

从「图像 → 模式」打开。三种目标格式只存储平面图像。界面强制在新文档合并原图，保留可以继续编辑的源标签。批处理转换有图层的稿件时需要明确传入 `flatten:true`。

## 索引颜色

- 在局部自适应、可感知、可选、精确、统一、Web 安全色、灰度阶和自定颜色表间选择。指定最多 256 个颜色，可预留黑白、六基色或透明色。精确模式遇到颜色过多会停止。统一模式以规则网格生成颜色，实际数量可能少于上限。
- 可选扩散、图案、杂色或无仿色。使用「保留精确颜色」可避免改变已经命中调色板的纯色。「透明阈值」以下像素归入一个透明索引。部分透明像素按所选杂边颜色合成。索引文件无法保留半透明阶调。
- 载入 ACT 可使用既有的映射。自定颜色表没有透明位置且已满时，可以关闭透明度或先编辑颜色表。CLI 也可以直接传 `palette` 十六进制颜色数组和从 0 开始的 `transparent` 索引。
- 在「图像 → 模式 → 颜色表」点选色块、按方向键移动或从预览取色。下方分布图标出各色号的用量。「只看选中色号」显示当前范围覆盖的像素。按住 Shift 选一段，点「插值」在两个端点间过渡。可以修改透明色，导入或导出 ACT。「应用颜色表」保留原像素索引，即使多个色号原先颜色相同。
- 量化采用局部颜色统计与加权分割，扩散沿相邻行交替方向传播误差。算法对照的是本项目的样本和规则，不能保证与 Photoshop 产生相同的调色板或网点。

## 位图

选择阈值、扩散仿色、图案、杂色、半调网屏或已有的自定图案。「半调网屏」可以改每英寸线数、角度和六种网点形状。图像分辨率决定网点的像素间距。如需改变输出分辨率，可先用「图像大小」调整。透明区域合成到白底，输出为每像素 1 位。原稿中有 Alpha 或专色时，必须明确同意从副本移除附加通道。

## 多通道

保留原生色版。RGB 拆为青、洋红、黄，CMYK 分开存储四块印版，透明度和附加通道在后。打开文件默认显示第一版。切到「通道」面板查看或修改各版。回到 RGB 时可指定三个源通道，独立色版仍然保留。叠印结果及具体印刷颜色要用实际输出条件校验。

## CLI 与 MCP

```sh
node cli/index.js new --width 321 --height 160 --background '#dda746' -o original.psd --ops '[
  {"op":"ellipse","x":40,"y":10,"width":140,"height":140,"color":"#005777"}
]'
node cli/index.js apply original.psd -o indexed.psd --ops '[
  {"op":"convertMode","mode":"Indexed","colors":32,"forced":["#ffffff","#000000"],"dithering":"diffusion","amount":0.8,"preserveExact":true,"flatten":true}
]'
node cli/index.js table --document indexed.psd -o campaign.act
node cli/index.js table --library campaign.act
node cli/index.js apply indexed.psd -o tone.psd --ops '[
  {"op":"colorTable","changes":[{"index":2,"color":"#c07024"}],"transparent":-1}
]'
node cli/index.js apply original.psd -o repeat.psd --ops '[
  {"op":"convertMode","mode":"Indexed","paletteFile":"campaign.act","flatten":true}
]'
node cli/index.js apply original.psd -o screen.psd --ops '[
  {"op":"convertMode","mode":"Bitmap","dithering":"halftone","frequency":12,"screenAngle":45,"screenShape":"diamond","flatten":true}
]'
node cli/index.js apply original.psd -o plates.psd --ops '[{"op":"convertMode","mode":"Multichannel","flatten":true}]'
```

MCP 的 `photosuper_table` 接受 `library` 或 `document`，可加 `output` 存储 ACT。`photosuper_apply` 支持上述操作。画布 AI 控制台可直接传颜色数组，无权读取项目文件路径。自定图案网屏使用 `dithering:"custom"` 和 `patternId`，比例 1 表示原始大小。

参考 Adobe 的[索引选项](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-modes/conversion-options-for-indexed-color-images.html)、[位图模式](https://helpx.adobe.com/ie/photoshop/desktop/adjust-color/color-modes/convert-an-image-to-bitmap-mode.html)与[文件格式说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)。
