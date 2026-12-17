# 变量、数据组与批量排版

在一个可继续编辑的模板中，把地名、产品图片、可见标记等内容交给表格。每行是一张独立设计。菜单沿用 [Photoshop 的变量流程](https://helpx.adobe.com/photoshop/desktop/automate-tasks/data-driven-graphics/create-data-driven-graphics.html)。本应用另有即时草稿、缺图检查、文字适配和输出回读。

## 用界面生成一批设计

1. 选图层，打开「图像 → 变量 → 定义」。在预览上点选或从列表换图层。文字层可替换文字，像素层可替换图片，各层可控制可见性。两处使用同一名称和类型即可联动。单独改名可以拆开绑定，「统一改名」会一起更新表格。丢失目标的记录可指向新图层。
2. 在「数据组」中逐行填写，或拖入 CSV / TSV。支持复制、前后移、筛选、翻页、点击单元格定位、左右键切换和局部撤销。按「看母版」对照。选择「图像 → 应用数据组」，或勾选「同时应用当前数据组」，确认后修改画布。整次面板操作只产生一步历史。
3. 添加图片或直接把文件拖到面板上。仅使用这次打开文档后主动提供的文件。红黄色文件名表示未找到，预览暂时保留原图，应用和导出会停止。换机、关掉文档或恢复后需重新提供图片。
4. 「文件 → 导出更多内容 → 数据组作为文件」可以选全表、当前行或筛选结果。按「检查」先试跑并看联系表。生成 ZIP 时，每行从同一份母版开始，保存后在内存中重新打开分层稿，核对后再打包。可输出 PSD、PSB、PNG、JPEG 和当前环境支持的 WebP。包内有 `index.png` 和 `report.json`，后者包含每项的名称、尺寸、文件长度和文字检查结果。检查中可停止。

## 文件与表格

沿用 [Adobe 导入说明](https://helpx.adobe.com/photoshop/desktop/automate-tasks/data-driven-graphics/import-variable-data-sets-from-external-files.html) 中的逗号或制表符分列。推荐 UTF-8。也支持带字节序标记的 UTF-16。第一行填写全部变量名，顺序不限。含引号、分隔符或换行的值应按 CSV 引号规则书写。可见性填 `true` 或 `false`。变量名使用字母、下划线或冒号开头，后续可加数字、句点、短横线，推荐只用字母、数字和下划线。

勾选「用第一列命名数据组」时，首列的值也是数据组名。导出时可选 PhotoSuper 专用 `$name` 列供重新导入，上交 Photoshop 的表格请关闭该选项。含公式的内容按原文字保留，导入电子表格软件时应指定纯文本。

像素变量提供适合 `fit`、填充 `fill`、原始大小 `asIs`、符合边界框 `conform` 及九点对齐。填充和原始大小支持裁切到边界框。空白图片值沿用母版内容。遇到无像素的空层时，依次参考剪贴基底、蒙版和画布。需要明确尺寸时请先建立实心的占位图层。图片文件名先精确匹配，两边都不存在重名时才按不含目录的文件名匹配。表中路径不会触发本地读取或网络请求。

**检查数据范围。** 分层批次默认仅保留该行，去掉变量表中的母版路径。可改选移除所有变量与数据，或保留完整模板。单独保存母版保留整张表。文字、图片值本身可能含敏感信息和路径，还请一并检查隐藏图层、智能对象原件、文件简介以及其他元数据。

## 文字适配

预览和导出会检查替换后的文字。点文字根据母版的排版长度比较，也可按变量填写预留像素值，竖排按竖向长度。段落文字检查原有文字框，路径文字检查路径余量。另检查原来在页面内的文字是否越界。

- 提示模式保持排版参数。严格模式发现问题即停止整批输出。
- 等比缩小只影响输出副本，以基线或文字框原点为中心改写文字变换矩阵。段落文字保持页面上的框大小并重新折行。混合样式和文字仍可编辑。默认最小比例为 40%，仍然溢出时会停止。路径和变形文字溢出时请手动排版。
- 结果依赖本机字体和排版引擎，提示不涵盖任意图层遮挡、字形替换或特效边界。按正常字号应用回母版不自动缩小，避免下次排版以缩小后的字号为基准。

## 在命令行和 MCP 中使用

以下示例在空目录中新建模板和表格，试排后导出三份 PSB。已有同名文件会停止写入。

```sh
node cli/index.js new --width 520 --height 260 --background '#f6f3e7' -o cover.psd --ops - <<'JSON'
[
  {"op":"text","text":"Coast","x":28,"y":120,"size":56,"color":"#173746","name":"City"},
  {"op":"rect","x":28,"y":150,"width":56,"height":8,"color":"#f65b3f","name":"Badge"},
  {"op":"variable","action":"define","type":"text","id":"$1","name":"Place"},
  {"op":"variable","action":"define","type":"visibility","id":"$2","name":"Edition"}
]
JSON
printf 'Place,Edition\nPorto,true\nNara,false\nPatagonia,true\n' > towns.csv
node cli/index.js variables cover.psd --settings '{"table":"towns.csv","firstColumn":true}' -o template.psd
node cli/index.js variables template.psd
node cli/index.js variables template.psd --settings '{"names":true}' -o towns.tsv
opts='{"format":"psb","textFit":"shrink","minScale":0.5,"textWidths":{"Place":205}}'
node cli/index.js variables template.psd --settings "$opts" --dry-run
node cli/index.js variables template.psd --settings "$opts" -o postcards.zip
node cli/index.js variables template.psd --settings '{"sets":["Nara"]}' -o one.psd
```

MCP 调用 `photosuper_variables`。传 `{}` 查看参数。只传 `input` 将返回图层绑定和前 20 行值，可用 `settings.offset` 和 `settings.limit` 翻页。普通 `inspect` 省略各行内容。文件含个人信息时请先决定是否要发送给 AI 客户端。

```json
{
  "input": "poster.psd",
  "settings": {
    "assets": [{"input":"art/porto.png","key":"photos/porto.png"}],
    "sets": ["Porto"],
    "textFit": "error",
    "textWidths": {"Place":205},
    "format": "psd",
    "keep": "current"
  },
  "dryRun": true
}
```

`ops` 先编辑副本，再导入 `settings.table`。`append` 控制追加。用 `expect` 和每张图片的 `expect` 锁定各自 SHA-256。试跑通过后将 `dryRun` 改为 `output` 文件名。`keep` 可选 `current`、`none`、`all`。文字策略 `textFit` 可选 `report`、`shrink`、`error`。单份 PSD / PSB 不指定 `sets` 时存完整模板，指定一个名称则生成替换后的版本。ZIP 默认生成全部行。建议先按名称挑几行检查。

画布 AI 控制台和动作也可使用 `variable` 操作中的 `define`、`rename`、`unbind`、`relink`、`clear`。`dataSet` 提供 `set`、`import`、`rename`、`move`、`remove`、`clear`、`apply`。通过 `{"op":"dataSet","action":"apply","name":"Porto","sourceLayers":{"photos/porto.png":7}}` 可用文档中 7 号图层的原始像素，避免读取外部文件。`move` 的 `index` 从 0 开始。

## 兼容范围

[Adobe 文件格式说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)列出资源 7000 和 7001。这里读取和写回原生变量和数据组 XML，未修改的记录按字节保留。若图像替换改变了边界，PhotoSuper 会用额外的 `PsVF` 记录记住原图框。其他软件可能移除此记录。未知 XML 结构、重复的目标编号和不支持的选项会保护原始数据。文字内容不能为空，需要留白时请使用可见性变量。

可编辑范围为 256 个不同名称、4096 处绑定、4096 行、10 万个单元格，数据累计约 400 万字符。批次至多 256 组，输出合计 512 MiB。超限请分批处理。已交叉核对的模板见[验证记录](verification.md)。原始大小、符合边界框、可见性、空白图层、非居中对齐等组合仍需在 Photoshop 中实测。
