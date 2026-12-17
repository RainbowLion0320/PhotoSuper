# 切片与网页导出

## 画布上操作

长按裁剪工具图标或右键展开工具组。Shift+C 依次切换裁剪、切片与切片选择。可在「视图 → 切片」找到网格、设置、对齐、锁定与显示选项。

- 拖出矩形，按 Shift 拖正方形，Option 或 Alt 从中心绘制。也可设固定比例或像素大小。空白区域会自动补上切片。选中自动切片后可提升为用户切片。
- 用切片选择工具拖拽边框和手柄，按 Shift 多选，按 Option 或 Alt 拖动复制，方向键微移，Shift 加方向键移动 10 像素。双击或按 Enter 可编辑尺寸、URL、替代文本、目标、背景与文字内容。链接切片可以一起移动。
- 需要跟随某一层时，选中图层并用「图层 → 基于图层新建切片」。这类切片随图层变化，提升后才能单独调整边界。删除切片会保留图层。
- 「文件 → 导出更多内容 → 导出切片与网页」可生成 ZIP。选择网页时默认补上自动区域。只导出图像时跳过无图像单元。分层选项会按切片区域裁切画布，文档可能仍有外部像素、关联资源和元数据。请勿将分层文件用于脱敏。

## CLI、MCP 与 AI 控制台

```sh
node cli/index.js new --width 960 --height 540 -o web.psd --ops '[
  {"op":"rect","x":0,"y":0,"width":960,"height":540,"color":"#143644"},
  {"op":"text","text":"Open studio","x":42,"y":134,"color":"#f7ebd6","size":82},
  {"op":"guide","action":"add","direction":"vertical","location":620},
  {"op":"slice","action":"fromGuides","baseName":"Studio"},
  {"op":"slice","action":"update","sliceId":"$4","url":"https://example.com/","altTag":"Open studio","target":"_blank"}
]'
node cli/index.js inspect web.psd
node cli/index.js render web.psd --slices -o map.png
node cli/index.js export web.psd --group slices --html -o website.zip
node cli/index.js export web.psd --group slices --format psd -o layers.zip
```

`inspect` 的 `slices.items` 给出切片标识、原点、大小和来源。画面序号按阅读位置排列，传给命令时使用 `sliceId`。操作返回一个切片 ID 时，可用 `"$4"` 引用第 4 步的结果。网格返回第一个切片。`render --slice ID` 和 `photosuper_render` 的 `slice` 获取单张图像，`slices: true` 查看带编号的预览。`photosuper_export` 使用 `group: "slices"`，可指定 `html`、`includeAuto`、`sliceIds`，对应命令行的 `--html`、`--include-auto`、`--slice-ids 2,5`。

| `slice.action` | 参数 |
|---|---|
| `add` / `fromLayer` | `x`、`y`、`width`、`height` 为整数像素，图层切片用图层 `id` |
| `grid` / `fromGuides` | `columns` 和 `rows` 或现有参考线，后者可限定 `boardId`。默认替换已有切片，追加时指定 `replace: false` |
| `update` / `duplicate` / `promote` / `remove` | 用 `sliceId` 或 `sliceIds` 选取目标。属性含 `name`、`type`、`url`、`target`、`message`、`altTag`、`cellText`、`cellTextIsHTML`、`horizontalAlignment`、`verticalAlignment`、`background` |
| `link` / `unlink` / `divide` / `combine` | 指定 `sliceIds`。划分使用 `columns` 和 `rows`，组合取外接矩形 |
| `order` / `align` / `distribute` | `where` 可用 `front`、`back`、`forward`、`backward`。`edge` 可用 `left`、`centerX`、`right`、`top`、`centerY`、`bottom`，分布还可用 `gapX`、`gapY` |
| `baseName` / `clear` | 设置 `baseName` 或清除当前文档的切片 |

## 兼容性

PSD 和 PSB 保留原生图像资源 1050。版本 6 的旧表和描述符一起更新，版本 7、8 使用描述符。修改时最多支持一组、4096 个用户切片。网页按原稿宽高比缩放，不做文字重排适配。为避免文档中的代码在浏览器执行，静态页只接受有限的文字标签和链接类型。原始文字仍保存在 PSD 中。

参考 Adobe 的[切片创建](https://helpx.adobe.com/photoshop/desktop/save-and-export/save-files/create-slices-in-photoshop.html)、[切片管理](https://helpx.adobe.com/photoshop/desktop/save-and-export/save-files/manage-slices-in-photoshop.html)与[属性设置](https://helpx.adobe.com/photoshop/desktop/save-and-export/metadata-content-credentials/customize-slice-metadata-and-html-attributes.html)。

`scripts/slice-roundtrip.js` 与 `scripts/verify-slices.py` 覆盖[保留验证](preservation.md)所述样本。771 份原生资源重新编码后字节一致，824 份修改稿经 psd-tools 读回。实际样本含版本 6、8，版本 7 由合成用例补充。`tests/browser.slices.js` 操作画布并导出，`tests/check-slices.py` 检查像素和网页内容，`tests/browser.slice-output.js` 检查不同视口的区域位置。Photoshop 中的原生选取、链接、保存和导出仍需实机验证。
