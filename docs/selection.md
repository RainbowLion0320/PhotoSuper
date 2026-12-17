# 选区、前景识别与蒙版

## 在画布上操作

| 工具与快捷键 | 用法 |
| --- | --- |
| M 选框 | 矩形、椭圆、单行、单列。可右键切换工具，也可以用 ⇧M 循环。拖动选区内部可移动边界 |
| L 套索 | 自由套索、多边形、磁性套索。多边形用回车或双击闭合，退格删除上一个点，Esc 取消 |
| W 魔棒 | 在顶部改取样大小、颜色匹配、容差、连续与合并取样。⇧W 切换快速选择和对象框选。快速选择可连续补画 |
| ⇧、⌥、⇧⌥ | 在已有选区上添加、减去、取交集。也可使用选项栏的四个模式按钮 |
| ⌘ 点击缩略图 | 载入图层透明度、图层蒙版、智能滤镜蒙版、Alpha、专色、分量或合成亮度 |
| Q 快速蒙版 | 红色区域受到保护。B 画笔用黑色遮住，E 橡皮擦或白色画笔恢复。右键快速蒙版按钮可调叠加颜色和透明度 |
| ⌥⌘R 选择并遮住 | R 在局部重估边缘，B 补选，E 擦除，空格拖动视图。可切换透明、黑底、白底与黑白蒙版，检查半透明边缘 |
| ⇧F6、⇧⌘I、⌘D、⇧⌘D | 羽化、反向、取消选择、重新选择 |
| ⌘J、⇧⌘J | 在像素图层上从选区拷贝或剪切到新图层。通过剪切会清除原图层中的对应像素 |

浏览器在 Windows 或 Linux 上用 Ctrl、Alt 代替 ⌘、⌥。浏览器可能先截获部分按键，可以改用菜单。选区只存在于当前文档的编辑历史。要在另一台电脑继续使用，先用「选择 → 存储选区」写为 Alpha 通道，或输出为图层蒙版或路径。存储路径以 50% 覆盖率的轮廓为准，会丢失灰阶过渡。

填充、渐变、清除、绘画、滤镜和蒙版画笔会考虑选区的灰度。新建调整图层或首次添加智能滤镜时可以把选区附在蒙版上。编辑已有蒙版前，先确认图层面板里的目标缩略图。

## 椭圆选框

拖出椭圆后，边缘取决于原始拖动框及「消除锯齿」设置。移出画布时只裁掉画布外的选区，剩余轮廓保持原位。取消「消除锯齿」可只保留覆盖率达到一半的像素。CLI 和 MCP 对应 `{"op":"select","kind":"ellipse","x":8,"y":9,"width":153,"height":80,"antialias":true}`。

Windows Photoshop 27.4 复验覆盖 RGB、灰度、CMYK 和 Lab 共 10 组模式与位深。60 个原生选区、合计 5,408,280 个覆盖率与存储通道及像素图层透明度一致。第二轮从回存稿重新取色、载入选区并添加形状。两轮独立核对 14,376,276 个图层通道值，8 和 32 位原值一致，16 位最大差 1 个文件单位。未编辑图层的 6,599,592 个值在第二次另存时完全保留。

复验用 `node tests/ellipse-native.js output/ellipse-native` 生成输入，在 Photoshop 运行 [photoshop-ellipse.jsx](../tests/photoshop-ellipse.jsx)，选该目录。给生成命令添加 `--edit` 后再运行，使用 [photoshop-reopen.jsx](../tests/photoshop-reopen.jsx) 回存 `edited` 子目录。最后运行 `python tests/check-ellipse-native.py output/ellipse-native`。运行[浏览器拖绘用例](../tests/browser.ellipse.js)后可附加 `--browser` 校验撤销和重做后的 7 份下载稿。

## 魔棒、油漆桶与魔术橡皮擦

在三个工具的选项栏选择「颜色匹配」。按 Ctrl+K 或 ⌘K 搜「原始通道」也能找到这些工具。魔棒可用单点或 3 × 3 到 101 × 101 的方形平均取样。平均时按不透明度加权。

| 匹配方式 | 适用情况 | `colorMatch` |
| --- | --- | --- |
| Photoshop | 8、16 位常规修图。比较工作色值和分量之间的差。CMYK 计入黑版后比较，Lab 直接比较三个分量。相邻的 16 位数值可能落到同一档 | `photoshop`，默认 |
| 原始通道 | 精确分色和 HDR 修图。保留四个印刷分量、16 位细节和 32 位负值或亮部。单点、容差 0 时仅匹配完全相同的颜色，消除锯齿也不会越过该边界 | `channels` |
| 预览 RGB | 复用旧流程，按 8 位 RGB 预览的最大分量差匹配，沿用旧版的平滑边缘 | `display` |

勾选「连续」时从点击处向上下左右查找，否则包括不相邻的色块。「消除锯齿」按边缘色差为外侧一圈生成部分覆盖。完全透明的区域按透明度识别。已有选区会限制油漆桶和魔术橡皮擦的范围。

勾选「对所有图层取样」会读可见合成图。原始通道指当前取样来源的数值。要分开颜色相同、黑版不同的印刷色，请用单点、原始通道、容差 0，关闭合并取样，直接点击目标像素层。复杂层叠的缓存合成图可能已经舍入。32 位文档中的魔棒、油漆桶和魔术橡皮擦默认使用原始通道。固定色版文档沿用可用的预览取样。

CLI 与 MCP 可传 `{"op":"select","kind":"wand","id":"$base","x":12,"y":13,"sampleSize":1,"merged":false,"colorMatch":"channels","tolerance":0}`。用 `saveSelection` 将结果写入 Alpha 通道。`bucket` 支持相同的取样参数，清除用 `blendMode: "clear"`。

## 扩大选取与选取相似

先用矩形选框圈住一小块颜色，在「选择」菜单中选「扩大选取」查找相连区域，或用「选取相似」查找整张图里的同类颜色。两项都沿用魔棒的颜色匹配、容差、消除锯齿和合并取样设置。

想边看边调，可在同一菜单或快捷搜索打开「相似颜色预览」。按住「取样区」看当前取样，按住「原图」看底图。按 B 增加取样，E 移除取样，Ctrl+Z 或 ⌘Z 可撤销画笔操作。可输出为选区、新通道或图层蒙版。点「确定」一次提交，取消不改变原选区。

- Photoshop 匹配会综合考虑选区覆盖率与像素不透明度。选区色值两端的少量极端值不会拉大范围。32 位高光有单独的对数刻度。原选区的柔边和新覆盖会叠加。
- 原始通道匹配在容差 0 时只查找取样中已有的完整颜色组合。即使黑版不同的两个印刷色预览一样，也能分开。非零容差会分别扩展各分量范围。
- 预览 RGB 保留 8 位预览图上的旧匹配方式。固定色版文档沿用预览取样。

CLI 与 MCP 用同一组操作。例如，以下指令基于当前像素层的矩形选区精确查找全图同色区域，存入新的 Alpha 通道。把 `similar` 改成 `grow` 可只选相连区域。

```json
[
  {"op":"select","kind":"rectangle","x":12,"y":13,"width":10,"height":13},
  {"op":"select","kind":"similar","id":"$base","merged":false,"colorMatch":"channels","tolerance":0},
  {"op":"saveSelection","name":"Matched"}
]
```

## AI 预览与应用

在还没有同名输出文件的目录执行。下面的例子先建立一个分层样本，让 AI 先看选区，再用相同的指令生成带蒙版的文件。

```sh
mkdir -p artwork
node cli/index.js new --width 384 --height 256 --background '#152843' \
  --ops '[{"op":"ellipse","name":"圆","x":98,"y":34,"width":188,"height":188,"color":"#f78440"}]' \
  -o artwork/disk.psd
node cli/index.js selection artwork/disk.psd --ops - --view cutout -o artwork/edge.png <<'JSON'
[
  {"op":"select","kind":"wand","x":190,"y":120,"tolerance":35},
  {"op":"select","kind":"refine","radius":3,"smartRadius":true,"feather":0.6}
]
JSON
node cli/index.js apply artwork/disk.psd --ops - -o artwork/masked.psd <<'JSON'
[
  {"op":"select","kind":"wand","x":190,"y":120,"tolerance":35},
  {"op":"select","kind":"refine","radius":3,"smartRadius":true,"feather":0.6},
  {"op":"saveSelection","name":"圆形选区"},
  {"op":"maskFromSelection","id":"$base"}
]
JSON
```

`photosuper_selection` 接受 `input`、`ops`、`view`、`maxSize`、`expect` 和可选的 `output`。预览只运行 `select`。`area` 是像素覆盖率总和，`partial` 是部分覆盖的像素数。原图、蒙版、覆盖色和透明背景分别用 `original`、`mask`、`overlay`、`cutout`。实际写入使用 `photosuper_apply`。可以用 `expect` 绑定刚刚预览过的输入文件哈希。未选中任何像素的操作会报错，避免 AI 误将下一步编辑作用于整幅画面。

| `select.kind` | 主要参数 |
| --- | --- |
| `rectangle`、`ellipse`、`object`、`row`、`column` | `x,y,width,height`。单行只需 `y`，单列只需 `x` |
| `lasso`、`polygon`、`magnetic`、`quick`、`brush` | `points` 为坐标对列表。笔刷提供 `size`。磁性套索有 `radius` 与 `contrast` |
| `subject`、`people`、`sky` | 主体、人物或天空。可用 `invert:true` 反选背景 |
| `wand`、`grow`、`similar` | 魔棒传 `x,y`、`tolerance` 和 `contiguous`。扩大选取与选取相似从现有选区取样，可设 `merged`、`colorMatch`、`antialias` 和 0 至 255 的整数容差 |
| `colorRange` | `points` 或 `colors`、`fuzziness`、`distance`，也可用 `range` 选择指定色相、肤色、高光、中间调或阴影 |
| `transparency`、`mask`、`filterMask`、`vector` | 用 `id` 指定图层 |
| `channel`、`component`、`luminance`、`path` | `index` 是从 0 开始的额外通道、颜色分量或路径编号。工作路径传 -1，亮度无需编号 |
| `expand`、`contract`、`smooth`、`border`、`feather` | 传 `radius`，`edges` 控制是否作用于画布边缘 |
| `refine` | `radius,smartRadius,smooth,feather,contrast,shift` |
| `transform` | `quad` 为左上、右上、右下、左下四角的 8 个数，也可用 `matrix` 等参数 |
| `all`、`none`、`reselect`、`invert` | 全选、取消、恢复、反向 |

创建新区域时可传 `mode` 为 `replace`、`add`、`subtract`、`intersect`、`exclude`。传图层 `id` 取样时若要改用合成图，请同时指定 `merged:true`。完整参数见 [操作定义](../cli/selection-schema.js)。

## 实现与边界

- 普通矩形只存边界，其他选区在紧致包围框中存储 8 位覆盖率。高位深文档里的选区也使用 8 位权重。缩放、复杂孔洞、图案、半透明边缘与像素混合需要核对。
- `engine: "local"` 使用颜色聚类和图割，结合前景、背景标记与空间连续性。天空从画布上沿寻找相连的蓝色或浅色区域。修边使用 RGB 引导滤波。背景接近主体、毛发、半透明玻璃、阴天、细线和相互遮挡都可能误选。
- `auto` 优先使用可用的 [Apple Vision](https://developer.apple.com/documentation/vision/vninstancemaskobservation/generatescaledmaskforimage%28forinstances%3Afrom%3A%29)，其次使用内置离线模型。主体和对象都失败时可回退到颜色分割。人物识别未找到可信目标会停止，不会改动已有选区。仅 `vision` 强制使用系统识别。
- Windows、Mac、独立 HTML、CLI 和 MCP 都可用 `offline` 精细模式。人物模型先估计全身轮廓，精细模式再用保持长宽比的人像模型检查衣物和发丝，仅在轮廓相符时采纳。主体模式优先识别占比较大的人像，其他物体使用通用前景模型。`quick` 跳过额外的人像细化，适合先在一批图片中试选。不同图片的语义边界可能不同，例如手持物可能被保留。多人、遮挡或服饰和背景相近时，建议切换黑白视图检查边缘。
- 使用「选择 → 人物」选择整幅画面的人物。在「对象选择」选项栏把目标改成人物，点候选框或自行拖框识别。点「候选」可隐藏提示。框表示目标的大致位置，选区在选中时按像素计算。多人照片里点选会额外压低相邻目标的微弱覆盖。可按 Shift 加选、Alt 减选。在「选择并遮住」中切换引擎并重新选择，修边后可输出到图层蒙版、新图层或 Alpha 通道。识别中按 Esc 取消。对有原生蒙版的图层，请先另存选区或复制图层，避免覆盖原蒙版。
- 用 `node cli/index.js objects photo.psd --threshold 0.45` 或 MCP 的 `photosuper_objects` 获取候选框、类别、检测置信度及建议的取样区域。支持用 `--id` 仅分析某一图层。置信度不等于蒙版精度。返回的 `region` 包含外围背景，便于手动框选。用 `{"op":"select","kind":"people","x":180,"y":124}` 点选经过该坐标的候选人物，`object` 适用于其他类别。多人重叠、远景、剪影及不常见题材可能被漏检，可拖框或使用快速选择。
- 例如，先用 `{"op":"select","kind":"people","engine":"offline","x":0,"y":0,"width":512,"height":512}` 在文档坐标内框选。接着用 `{"op":"saveSelection","name":"左侧人物"}` 保存 Alpha 通道。框选人物使用离线引擎，不指定四个坐标时识别整幅画面。
- 内置模型无需联网。浏览器通过独立线程处理最长边不超过 2048 像素的临时取样，蒙版回到文档尺寸后按原图修边。Mac 系统模型接收最长边 1792 像素的 PNG，CLI 和 MCP 的 Vision 选项依赖 `npm run mac` 生成的本机辅助程序。独立 HTML 无需系统组件。将预览交给外部 AI 的数据流向取决于客户端配置。模型来源和重建方式见 [assets](../assets/README.md)。
- 快捷操作参考 [Adobe 的主体选择说明](https://helpx.adobe.com/photoshop/desktop/quick-actions/select-subject-in-images.html) 与 [扩展和收缩说明](https://helpx.adobe.com/ie/photoshop/desktop/make-selections/refine-modify-selections/expand-or-contract-selection.html)。选区算法独立实现，实机数据只覆盖下列测试条件。

## 魔棒回存测试

1. 用 `node tests/wand-native.js output/wand-native` 生成 10 份合成 PSD 和 PSB，包含 RGB、灰度、CMYK、Lab 的 8、16 位文档及两种 32 位文档。
2. 在没有打开文档的 Photoshop 里运行 [魔棒测试](../tests/photoshop-wand.jsx)，选择上述目录。Photoshop 会独立重做 8、16 位文件的选区，存为带 `PS_` 前缀的通道。32 位文件只回存。
3. 运行 `node tests/wand-native.js output/wand-native --edit`。从回存稿载入选区，用魔术橡皮擦清除左侧色块，再用油漆桶填充相邻色块。在 Photoshop 用 [回存脚本](../tests/photoshop-reopen.jsx) 打开 `edited` 子目录。
4. 用 `python tests/check-wand-native.py output/wand-native --edit` 独立读回。另可运行 [浏览器测试](../tests/browser.wand-native.js) 并给检查命令加 `--browser`。

Windows Photoshop 27.4 实测首轮 140 个原有选区通道均保留。Photoshop 重做 104 个单点选区，共 8,166,184 个覆盖值，折算到 8 位后逐个一致。第二轮 244 个通道均通过读回。另测浏览器下载的 6 份改稿。平均取样和 32 位魔棒为 PhotoSuper 自测，以上结果不涵盖任意用户文件。

### 扩大选取和选取相似的实机复测

1. 用 `node tests/similar-native.js output/similar-native` 生成 10 个 PSD 和 PSB 样本。
2. 在没有打开文档的 Photoshop 中运行 [相似颜色测试](../tests/photoshop-similar.jsx)，选择该目录。Photoshop 根据矩形和渐变选区各自取样，将结果另存为 `PS_` 通道。
3. 用 `node tests/similar-native.js output/similar-native --edit` 载入回存稿、复制实机选区并按原始通道扩大选取。再用 [回存脚本](../tests/photoshop-reopen.jsx) 打开 `edited` 子目录，保存第二轮结果。
4. 用 `python tests/check-similar-native.py output/similar-native --edit` 独立读回。运行 [浏览器测试](../tests/browser.similar.js) 后，可加 `--browser` 同时核对菜单、通道与蒙版输出。

Windows Photoshop 27.4 在这批文档中重做了 120 个选区。按 8 位覆盖率比较，9,422,520 个值全部相同。第二轮的 260 个原通道与第一轮回存结果逐值一致。两轮比较了 5,653,512 个图层样本，16 位首次回存的最大差为 1，其他结果相同。浏览器另存的 6 份文件也通过通道与图层蒙版读回。原始通道模式由独立脚本按像素分量验证。
