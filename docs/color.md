# ICC 色彩管理和软校样

## 沿用印刷厂或旧项目的配置

在「指定配置文件」「转换为配置文件」「自定校样条件」或「图像模式」中点「载入配置…」。可直接选有嵌入配置的 PSD、PSB、PSDT、PDD，也可选 ICC、ICM。只读取文件头和图像资源区，不用打开源稿的图层或加载大图。缺失、重复、损坏或标为不管理颜色的配置会给出提示。请核对配置名称和用途。指定保留原始通道值，转换会改变通道值来尽量保留外观。

CLI 和 MCP 的 `profileFile`、`proof` 以及配置查询的 `file` 同样接受这些文档。对只有源图的分层印刷件，先双击进入智能对象，在源文档中指定与原工作环境相同的 CMYK 色彩配置。未标记文档不会自动改成其他印刷标准。

## 从 Photoshop 颜色设置迁移

选择「载入配置…」打开 Photoshop 保存的 `.csf`。同一套设置可能包含 RGB、CMYK、灰度和专色四份 ICC。在目标列表核对实际配置名称，尤其是年份和纸张。指定配置时仅允许文档当前颜色模式。图像模式对话框可以在同一套设置中切换目标颜色模式。灰度和专色分开列出，选用专色条目只会使用对应的灰度响应，不会改变文档的专色定义。

桌面版点「本机配置」列出系统与 Adobe 标准目录内的 ICC、ICM 和 CSF。文件更新后点「刷新列表」。其他位置请手动载入。选取配置不会修改系统或 Photoshop 的颜色设置。网页版使用文件选择器。

只读入 CSF 中实际附带的工作空间。依赖当前显示器的空条目无法迁移，颜色管理策略、弹窗选项、转换引擎、混合伽马等不自动套用。单个配置最大 16 MiB，整个 CSF 最大 68 MiB。

## 未标记的 CMYK 稿件

选择「编辑 → CMYK 工作空间」，点「本机配置」或「载入配置…」，从原项目的 CSF、印刷厂提供的 ICC 或使用同一印刷条件的旧稿读取配置。拖动滑块比较原始墨量在两种条件下的外观。需要同时支持输入和输出的 CMYK 配置。已有嵌入配置时使用「指定配置文件」或「转换为配置文件」。

应用后，状态栏显示「临时」和配置名。默认仅对当前文档生效。单独切换工作空间不会把文件标为待保存，也不会改变已有墨量、ICC 记录或无配置标记。新绘画和渐变会按所选空间分色。可从历史记录撤销，也可选「通用分色」恢复。要把配置带给对方，可在「编辑 → 指定配置文件」确认后另存一份。

需要连续处理同一批稿件时，选「应用范围 → 也用于本次会话后续打开的未标记稿」。新打开的常规 PSD、PSB、PSDT 和 PDD 会沿用该配置。已打开的其他标签、已有嵌入或异常配置的文档不变。分区打开、自动化和文档恢复不继承这个选择。撤销当前文档的设置不会清除会话默认值。可在同一对话框选择「清除会话默认值」，当前文档按上方选项处理。退出程序或刷新页面后失效。

照片滤镜和部分渐变映射的重新计算依赖工作空间。请先选择原配置再编辑。原样另存仍保留源文件的合成预览和图层，设置本身不会强制重算旧图。

## 三种常用工作流

- **客户说打开后偏色**　先在状态栏核对源空间。若已知正确的源配置，在「编辑 → 指定配置文件」选择内置配置或载入 ICC / ICM。拖动滑块比较同一位置。指定保留像素数值，会改变数值的解释方式。选择「不对此文档进行色彩管理」可移除 ICC。RGB 未标记时预览按 sRGB，灰度按 sGray。
- **输出给其他设备**　在「编辑 → 转换为配置文件」选目标，设置渲染意图及黑场补偿。RGB 或灰度同模式可保留图层，转换图层颜色并保留透明度。复杂混合、曲线或效果在新空间重算后可能不同。选择合并副本可在新标签中得到单层结果，原文档仍可编辑。跨模式或转换到 CMYK 时，这个对话框会自动选中合并副本。
- **屏幕检查打印效果**　在「视图 → 校样设置」载入打印服务商的输出配置，可模拟纸张颜色。⌘Y 切换校样颜色，⇧⌘Y 切换色域警告，Windows 用 Ctrl。可单独调整警告颜色和不透明度。每个标签页独立记忆本次校样。关闭校样不会改变像素、历史记录或存档。保留色值适用于源和目标为同一 RGB 或灰度模式时。感知映射取决于设备配置文件提供的色域表。

画布和普通导出目标为 sRGB。PNG、WebP 和命令行常规渲染默认转为 sRGB。界面导出 [JPEG](jpeg.md) 时可保留原色和原配置，兼容 8/16 位灰度、RGB 和 CMYK 稿件，输出为 8 位。可单独选择校样结果用于沟通。打开色域警告不会自动把警告色混入正常导出或 PSD。图层复合、帧、切片和画板的静态栅格批量导出也使用 sRGB。

要在跨模式转换时保留图层、蒙版与额外色版，请使用[图像 → 模式](modes.md)。

## 命令行与 MCP

下面的例子建立一份含高饱和色的 Display P3 文档，输出仅用于检查的警告图，再把分层稿转换成 sRGB。所有输出都需要新文件名。

```sh
node cli/index.js profiles
node cli/index.js profiles --profile display-p3 -o wide.icc
node cli/index.js new --width 640 --height 360 --background '#00ff70' -o wide.psd --ops '[
 {"op":"text","text":"GAMUT","x":32,"y":240,"size":128,"color":"#7333ff"},
 {"op":"colorProfile","action":"assign","profileFile":"wide.icc"}
]'
node cli/index.js profiles --document wide.psd
node cli/index.js render wide.psd --proof srgb --gamut --warning-color '#ff00cc' -o proof.png
node cli/index.js render wide.psd --color-space document -o wide.jpg
node cli/index.js apply wide.psd -o converted.psd --ops '[
 {"op":"colorProfile","action":"convert","profile":"srgb","intent":"relative","black":true}
]'
node cli/index.js profiles --document converted.psd
```

- 用 `profiles --file 旧项目.csf` 查看全部空间，加 `--space CMYK -o 印刷.icc` 提取其中一份。MCP 的对应参数为 `file` 和 `space`。可选 `RGB`、`CMYK`、`Grayscale` 或 `Spot`。在 `colorProfile` 操作中传入 CSF 时可显式指定 `space`，默认按当前模式选取，`convertMode` 使用目标模式。`--working-profile` 与 `--proof` 传入 CSF 时均选择 CMYK，要模拟其他输出可先提取相应 ICC。
- `photosuper_profiles` 可列出预设，检查 `file`、`document` 或指定 `profile`，可选 `output` 单独导出 ICC。`photosuper_render` 可传 `proof`、`paper`、`gamut`、`warningColor`、`intent`、`black`、`preserveNumbers` 和 `colorSpace`。支持 `perceptual`、`relative`、`saturation`、`absolute` 四种意图。
- `photosuper_apply` 的 `colorProfile` 操作支持 `assign`、`discard`、`convert`、`working` 和 `resetWorking`。移除或重置时不传配置。指定和转换可用内置 `profile` 或本地 `profileFile`，转换时 `flatten: true` 仅保留合并后的可见像素。画布控制台不能读取本地文件，临时配置请通过界面载入。MCP 文件路径受项目目录限制。
- 命令行 `render` 可加 `--working-profile 印刷参考.psd`，对应 `photosuper_render` 的 `workingProfile`。工作空间用于解释源色版，`proof` 用于模拟输出。要在无标记 CMYK 稿件上编辑，可把 `{"op":"colorProfile","action":"working","profileFile":"印刷参考.psd"}` 放在同一批操作的开头。`colorProfile.working` 返回临时空间信息。后续命令不会继承本次的工作空间。

## 验证及边界

- ICC v2/v4 文件最大 16 MiB。配置随 1039 图像资源保存，移除时写入 1041 标记。可识别的 XMP 配置名同时更新。异常或重复标签会提示风险。保留原稿未识别的内容。字号、锚点、蒙版、智能对象嵌入文件本身不随工作空间转换。智能对象的外层图像和可识别滤镜输入会转换。更新嵌入文件、跨稿粘贴或重绘后仍需检查效果。
- 预览由离线 [Little CMS](https://github.com/mm2/Little-CMS) 计算，32 位 RGB 矩阵配置与灰度按线性样本处理。合并预览经显示空间，8 位校样会裁切 HDR 及超出工作色域的部分颜色。CGATS TR 001 内置 CMYK 只支持输入，需要印刷厂的双向 ICC 才能分色。CMYK 缺少有效配置时采用估算。Lab 和双色调、专色、叠印、纸白、总墨量、显示器校准及混合结果均需另行检查。不能保证与 Adobe ACE 或真实印样一致。
- `scripts/color-roundtrip.js` 和 `scripts/verify-color.py` 分别负责生成和独立读回。后者用 psd-tools、Pillow / Little CMS、NumPy 核验资源内容、图层名称和类型、透明度，以及 8 位 RGB 有效图层的像素误差。运行 `tests/browser.color.js` 后可用 `tests/check-color.py` 检查浏览器存档。
- `node tests/working-ink.js output/working-ink 本机印刷配置.icc` 生成 16 份未标记测试稿和各自的嵌入配置对照稿。使用与 Photoshop 当前 CMYK 工作空间一致的配置。将最后一个参数改为同一印刷条件的 CSF，会额外生成 16 份照片滤镜稿。运行 `tests/photoshop-reopen.jsx` 后，用 `python tests/check-working-ink.py output/working-ink` 独立检查。另运行 `tests/browser.working-ink.js` 后可加 `--web` 比较原字节和显式嵌入的结果。
- 参考 [Adobe 配置文件操作](https://helpx.adobe.com/photoshop/desktop/adjust-color/color-profiles/change-a-documents-color-profile.html)、[软校样](https://helpx.adobe.com/ro/photoshop/using/proofing-colors.html) 和 [ICC 规范](https://www.color.org/icc-1_specification/)。内置资源来源及编译方法见 [assets](../assets/README.md)。
- 执行 `node tests/color-settings.js` 后运行 `tests/browser.color-settings.js`，核对取消、会话默认、清除、嵌入配置优先级与三份原样另存的字节。Windows 打包测试另覆盖本机配置选择和分片传输。
