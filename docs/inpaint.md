# 局部重绘与智能消除

**编辑 → 局部重绘与智能消除**。在画布上先选好范围时，也可以直接点顶部的「局部重绘」。

## 先圈范围

- **知道准确边界**　沿用已有选区，或点「选框」重新画。套索、画笔选区、图层蒙版转选区都可以先在编辑器中准备。
- **只知道大致位置**　用「智能框选」单击物体，或沿着外轮廓稍往外拖一个框。矩形识别结果不会越过原框。已有选区时，点「识别主体」只在原范围里收窄。
- **物体独占图层**　先选中那一层，再点「图层轮廓」。如果已有选区，只取两者重叠的部分。

绿色覆盖的部分允许修改。加选用画笔或按住 Shift，减选按住 Alt。要让接缝柔和，向内柔化几像素。拖动滑块只收窄边缘。滚轮放大，空格拖动画面。按住「看原图」检查原来的细节。

![智能框选识别宝石，白色虚线框显示将用作参考的背景](inpaint.png)

## 选一种处理方式

| 目的 | 怎么操作 | 哪些内容会离开本机 |
| --- | --- | --- |
| 去掉污点、杂物或多余的图案 | 「智能消除 → 预览消除效果」从附近纹理补全 | 无 |
| 变更材质、换一个新物体 | 「AI 重绘」填写描述，核对服务和发送图片，再点「生成 1 张」 | 所选服务接收裁切图、蒙版、描述及必要请求参数 |
| 已有其他绘图工具 | 「AI 重绘 → 手动导出与导入」导出素材，处理后导入对应的 PNG | PhotoSuper 不自动发送素材 |

例如「把红宝石换成蓝色月光石，保留金边和光影」。**白色虚线内的背景会一起发给服务**，小稿可能包含整张合成画面。可以调整「留边」缩小或扩大背景范围。先看「查看发送图片」，避开不想分享的文字、人物和其他素材。不会发送 PSD 图层树、路径或历史记录。

生成中可点「后台处理」，从右下角回来看结果。如果此时修改了原稿，结果不会直接覆盖新状态。停止等待后服务端仍有可能计费，请先核对用量。不会自动再次提交。

## 看结果，留后路

点「左右对比」拖动竖线，或按住「看原图」。想保留一部分旧细节，点「调整蒙版」，减掉要露出的部分，再点「预览调整」。加选只能恢复这次生成范围内的内容。以上操作不重新生成。

![在选择范围内用左右对比核对原稿和导回的 PNG](inpaint-compare.png)

点「应用为新图层」，结果会作为带蒙版的像素层放在原图层上方。隐藏它可以看原稿，撤销一步可以撤回这次应用。另存 PSD 或 PSB 副本后再检查。外部模型可能修改整张裁切图，PhotoSuper 只让原选区内的结果显示。**蒙版外的裁切内容仍可能留在新图层里**，交付前请按项目保密要求检查隐藏内容。

## 图像服务

- OpenAI 预设使用 `gpt-image-2.6-flare`，默认快速画质，每次请求一张 1024 × 1024 PNG。外部服务可能计费，账户需有对应模型权限。网页或 macOS 受网络及跨域限制时，可改用手动模式。
- Windows 还有「自定义兼容服务」。在服务设置里填入模型和完整的图像编辑地址，或以 `/v1` 结尾的接口前缀。使用 HTTPS，本机回环地址也可用 HTTP。需要支持下文列出的图片编辑协议。
- 密钥默认只在当前窗口中使用。Windows 可选「记在本机」，保存在当前用户的加密配置中。设置里的「清除」会删除对应服务的本机配置。网页没有此存储选项。不要把密钥发给 AI、写进描述、文档、命令参数或仓库。
- 远程或手动模式将裁切范围等比放入 1024 × 1024，短边用边缘像素补齐。透明处用中性灰作参考。保留导出的尺寸、方向和位置，导回 8 位 PNG。结果图片上限 16 MB。接口需要支持 multipart 的 `image`、`mask`、`model`、`prompt`、`quality`、`size`、`n`、`output_format`，返回一个 `data[0].b64_json`。不会跟随重定向或下载回复里的链接。
- 适用于可编辑且支持颜色往返转换的 RGB 8/16 位普通文档。原稿位深保留，生成和消除素材按 8 位处理。智能消除用最长边 768 像素的本地工作图，复杂结构、超大区域建议分次处理。选区最长边 4096 像素，外接矩形最多 1200 万像素，需留出参考背景。画板、固定通道或不支持的颜色模式请在副本中处理。

## 给 AI 助手

优先使用本地模式。先检查图层和原稿哈希，用实际尺寸替换下面的矩形。坐标相对画布左上角，依次为 x、y、宽、高。保留精确框时省略 `--smart`，粗框才交给 PhotoCraft。工作目录中用新文件名输出。

```sh
node cli/index.js inspect source.psd
node cli/index.js inpaint source.psd --region 782,294,536,531 --smart --dry-run
node cli/index.js inpaint source.psd --region 782,294,536,531 --smart --expect INPUT_SHA256 --plan PLAN_SHA256 -o erased.psd
node cli/index.js render erased.psd -o erased.png
```

也可以用 `--ops "@selection.json"` 替代矩形，内容为 1 到 32 步 `select`。例如先框选再取交集，或直接取图层透明度。用 inspect 结果里的真实图层 ID。

```json
[
  { "op": "select", "kind": "object", "engine": "photocraft", "merged": true, "x": 782, "y": 294, "width": 536, "height": 531 },
  { "op": "select", "kind": "transparency", "id": 3, "mode": "intersect" }
]
```

手动交换时，两条命令使用相同的原稿、选区、柔化与留边。把导出时的 `plan` 填入第二条命令。ZIP 内 `image.png` 是裁切图，`mask.png` 的透明区域允许修改，`selection.png` 是标记预览，`plan.json` 记录坐标与校验信息。

```sh
node cli/index.js inpaint source.psd --region 804,314,492,492 --provider file --context 266 --packet patch.zip
node cli/index.js inpaint source.psd --region 804,314,492,492 --provider file --context 266 --image result.png --plan PLAN_SHA256 -o edited.psb
```

MCP 使用 `photosuper_inpaint`，字段为 `input`、`region` 或 `ops`、`provider`、`dryRun`、`packet`、`image`、`output` 等。文件路径限项目内。预览返回图像和结构化数据。示例调用参数如下。

```json
{"input":"source.psd","region":[782,294,536,531],"smart":true,"provider":"local","feather":2,"dryRun":true}
```

远程生成需事先获得用户对服务、外发内容和费用的授权。服务由运行者通过环境配置，模型、密钥和地址不由 MCP 调用者指定。

| provider | 运行环境 | 额外参数 |
| --- | --- | --- |
| `local` | 无，默认离线 | 可选 `smart`、`feather`、`context` |
| `file` | 无 | 导出 `packet` 或导回 `image` |
| `openai` | `OPENAI_API_KEY` | `prompt`，可选 `quality` |
| `compatible` | `PHOTOSUPER_EDIT_URL`、`PHOTOSUPER_EDIT_MODEL`、`PHOTOSUPER_EDIT_KEY` | 同上，仅限回环 HTTP 服务可免密钥 |

MCP 的外发开关默认关闭。服务器运行者需显式配置 `PHOTOSUPER_ALLOW_IMAGE_EDITS=1` 才能发送。桌面版保存的密钥不会自动提供给 CLI 或 MCP。

1. 先用 `dryRun: true` 或 `--dry-run`，核对选区、裁切框、服务、模型、画质和描述。预览及素材导出不请求生成。
2. 使用相同参数去掉 dryRun，传回 `plan`，把 `inputSha256` 作为 `expect`，指定新的 `output`。令牌只标识预览内容，不能替代用户授权。一次只提交一张，不要自动重试。
3. 检查 `verified`、`changed`、`changedOutside`、`protectedPixels` 和 `mask`。从磁盘重开并渲染，核对内容和图层。选区外对照的是本地渲染出的像素。生产交付仍需在目标软件核实。
