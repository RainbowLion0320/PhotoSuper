# 可重新计算的图像堆栈

## 设置模式

先[对齐照片](align.md)。选择相邻的同级照片图层，或选择一个含有分层 PSD / PSB 的智能对象。从「图层 → 智能对象 → 堆栈模式」或命令搜索打开。多选时会先把各层合成一个智能对象。面板的「操作前」可比较效果。若其他图层也引用同一素材，可选择所有实例或只修改当前实例。确定后一次撤销即可退回原状态。

双击堆栈缩略图即可编辑源图层。按 Ctrl+S 或 ⌘S 写回父文档。多个实例共享素材时，选「全部关联实例」可同步更新照片，并按各自的模式重算。要改显示方式，从「属性」打开堆栈并选择模式。设为「无」就能恢复普通智能对象。

- **自动（原生优先）** 会把标准模式和未调节的增益、偏移量写成 Photoshop 原生智能对象堆栈。不同实例可以显示不同统计结果。导出的内稿只有可继续编辑的源层。旧版分层配方仍默认保留原有存储方式。
- **Photoshop 原生** 要求 11 种标准模式之一，增益为 1，偏移量为 0。切换已有原生稿的模式只改置入参数和预览，嵌入内容逐字节保留。扩展参数不满足时会提示。
- **分层结果与配方** 包含可见结果层、隐藏的源图层与参数。可自定义百分位、剔除离群值、统计样本数等。只改一个实例时会拆分素材，其他实例不受影响。

| 目标 | 模式 | 作用 |
| --- | --- | --- |
| 多帧降噪 | mean、median | 平均值或中间值。偶数个样本取中间两项的平均 |
| 消除短时遮挡 | median、percentile | 中间值或任意百分位，0 到 100，按相邻次序线性插值 |
| 夜景星轨、暗色笔迹 | maximum、minimum | 逐分量选取最亮或最暗的值 |
| 提取运动区域 | range、standardDeviation、variance | 极差、样本标准差、样本方差 |
| 分析分布 | entropy、skewness、kurtosis | 各精确通道值的熵（比特）、偏度、峰度 |
| 加法累积 | summation | 各个样本的和 |
| 剔除异常、估计能量 | sigmaMean、mad、rms、count | 迭代剔除离群值后平均、绝对中位差、均方根、样本数 |

计算在内层文档进行，隐藏图层不参与。一组剪贴层及其基底合为一份观察值，支持最多 512 个可见来源。未剪贴的调整层需要与照片编入一组。原生模式只计入不透明度达到 50% 的样本，在智能对象范围内输出不透明像素。需要保留连续透明度时选分层结果，任意非透明样本都参与，输出透明度按覆盖并集计算。

8 / 16 位样本以白场为 1。每个结果乘以增益 `gain` 再加偏移 `offset`，整型输出会裁切到 0 至 1。面板报告被裁切的通道样本数。方差、偏度和峰度的分母按有效样本数减一计算。样本不足或标准差为零时，对应无定义的结果记为 0。使用 32 位文档可保留负值与超过 1 的结果。`sigmaMean` 默认按两倍样本标准差筛选，最多三轮。

原生模式的最小、最大、中间、平均和范围直接使用各色版，其余统计按线性输出处理。CMYK 文档请沿用[原稿配置](color.md)，缺少输出配置时通用分色只能近似。第三方配置、复杂混合、非默认色彩空间仍需对照。32 位的无样本区域中，Photoshop 27.4 的均值、最小值和范围可能写出 NaN 或极端数值。未经修改的原稿保留原值，重新计算时写入有限的 0，防止后续滤镜传播异常值。

## 自动化

`stackMode` 需要智能对象图层 ID，多层先用 `convertSmart`。`photosuper_apply`、动作和 AI 控制台可使用相同步骤。`storage` 支持 `auto`、`photoshop`、`layered`。原生模式默认只改当前实例，明确指定 `scope: "all"` 可同时改所有实例。仅在更新分层配方时默认沿用旧的全部实例行为。`inspect` 的 `smart.stack` 提供模式及存储方式，分层配方还会给出结果层和原先可见的源层 ID。试跑会返回观察数、参与统计的像素数、裁切计数和适用的颜色提示。

```sh
node cli/index.js new --width 200 --height 160 --ops - -o stack.psd <<'JSON'
[
  {"op":"rect","name":"A","x":0,"y":0,"width":200,"height":160,"color":"#237c7c"},
  {"op":"rect","name":"B","x":0,"y":0,"width":200,"height":160,"color":"#ace7db"},
  {"op":"rect","name":"C","x":0,"y":0,"width":200,"height":160,"color":"#54869b"},
  {"op":"convertSmart","ids":["$1","$2","$3"],"name":"Stack"},
  {"op":"stackMode","id":"$4","mode":"median"}
]
JSON
node cli/index.js apply stack.psd --ops '[{"op":"stackMode","id":5,"mode":"percentile","percentile":80}]' --dry-run
```

## 与 Photoshop 交接

原生模式对应 [Adobe 图像堆栈](https://helpx.adobe.com/photoshop/using/image-stacks.html) 的 11 种渲染器。PhotoSuper 同步更新 `SoLd` 与 `PlLd`，保留其他描述符。无法识别的渲染参数按原样保留并阻止覆盖。标准模式支持 ATN。分层配方使用嵌入文件的 4991 号资源并检查结果层指纹，外部已经修改的结果不会被自动重算覆盖。

### 可重复的桌面验证

1. 用 `node tests/stack-migration.js output/stack-run` 生成 10 份合成素材。关闭个人文档后，在 Photoshop 中运行 `tests/photoshop-stack.jsx`，选刚才生成的测试目录。脚本为 CMYK 参照稿嵌入本机工作配置。
2. 再运行同一条 Node 命令。用 `python tests/check-stack-migration.py output/stack-run --before` 核对原始对照稿，再运行同一个 JSX。此时 Photoshop 会对 121 份输出逐一切换统计再切回，重建缓存并保存。
3. 用 `python tests/check-stack-migration.py output/stack-run` 独立检查原生事件、渲染器、素材 ID 和哈希、源图层及其可见性、图像通道。浏览器还覆盖撤销与重做、编辑共享内稿、只禁用一个实例、分离配方。用 `tests/check-native-stack.py` 读回这四份导出稿。

Windows 的 Photoshop 27.4 对 121 份文档中的 122 个置入实例完成了强制重算和回存。覆盖 RGB、灰度 8/16/32 位，Lab、CMYK 8/16 位。按 255 为白场比较 4,000,296 个样本，其中 3,753,465 个完全相同，平均绝对差 0.02141。统计渲染器最大差 1，恢复普通合成后最大差 2。另核查 24,792 个空区域的异常浮点值，排除 29,952 个双方透明处的隐藏颜色。这些数字只代表该组合成稿。

- 统计公式参考 [Adobe 堆栈渲染模式](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/create-layer-compositions/image-stack-rendering-modes.html)。Photoshop 的[操作顺序](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/create-layer-compositions/create-and-process-image-stacks.html)可用于桌面端对照。前 11 种标准模式以及「无」可通过 ATN 交换。相应动作类标识参考 [PhotoCraft 的实测表](https://github.com/storytold/photocraft/blob/adfaf707e4992c631dee2975ac54bb4d8c59732b/docs/atn.md)。自定义数值、额外统计及单独实例请保存为 JSON 动作。
- 保存的是普通嵌入式 PSD / PSB 智能对象。内层最上面是运算结果，原来可见的源图层被隐藏。重新计算参数由内层插件资源 4991（`PsST`）保存。若外部应用修改了结果层，指纹不再匹配时停止自动重算，保留修改。其他应用移除此记录后仍能逐层查看源图和结果。PhotoSuper 会保留已识别的原生 Photoshop 图像堆栈，原生渲染器的直接写回仍待桌面端样本确认。
- 要在 Photoshop 用其自身的堆栈菜单重新计算，可在副本中打开嵌入内容，选中并显示源图层，隐藏结果层。把源照片转成智能对象后应用所需的堆栈模式。验证时请保留原文件。验收包会让 Photoshop 生成独立的原生对照稿，记录 11 种模式在固定像素处的差异。
