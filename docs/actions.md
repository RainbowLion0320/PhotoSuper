# 录制、回放与数据批处理

## 录制一次，换图回放

支持[按主色匹配另一张图](hue.md)的动作。选图像主色调节色相、饱和度或明度时可选择按排名重新取样。

1. 在「窗口 → 动作」打开面板，也可以按 F9。Mac 可用 ⌥F9，在部分键盘需按住 fn。选一个图层，点面板底部的圆形录制按钮。指定名称、动作组、按钮颜色和可选的功能键。
2. 用 ⌘J 复制，按 ⇧→ 将副本右移 10 像素。录制时撤销和重做会同步增减步骤。按方块停止。切换文档也会结束录制。
3. 切到另一份稿件，选目标图层，点「预览动作」。确认起始图层和其他目标。可以只看到某一步，切换编辑前后，确认整套动作后再应用。一次撤销就能回到播放前。无需改参数的动作也能直接按播放、用已分配的功能键或在按钮模式下点击。
4. 选步骤可禁用、移动或删除。调整顺序会同时修正引用。删除了仍被后续步骤引用的内容、将步骤移到所依赖步骤之前或遇到无法识别的启用步骤时会给出提示。
5. 双击步骤，给文字、尺寸或颜色等字段「设为变量」。同一变量复用时默认值须一致。勾选「回放前显示参数」或填写提示，会在执行前要求确认。在动作菜单中还可以插入步骤或编辑整份 JSON。

面板布局和常用操作参考 [Adobe 动作面板说明](https://helpx.adobe.com/photoshop/desktop/automate-tasks/automation-settings-and-presets/use-the-actions-panel.html)。本机动作库最多 256 个动作，每个最多 256 步。动作组、单个动作可以导出和重新载入。网页存储受浏览器和打开地址影响。迁移电脑或清除缓存前，请先保存重要动作。动作包含录制的文字和参数，共享前请检查。

## 从一个模板生成多份设计

打开自带的 Dolomiti 示例稿，选择更换标题的内置动作，点「批处理」。可以处理打开的多个文档、手选多个文件，或让当前稿件对应 CSV、TSV 中的每一行。

```csv
$name,标题,颜色
Alps,Alpine,#fff1b0
North,Frost,#d0eeff
Coast,"Sun, Sea",#ffbf8c
```

表头要和动作变量名一致。保留列 `$name` 指定输出名。表格用 UTF-8，英文逗号分隔，含逗号、换行或双引号的内容用一对英文双引号包裹，字段内部的双引号写两次。省略整列会使用默认值，空字符串会替换文字。数字和布尔变量会先检查类型。表格内容作为数据读取，不计算公式。将含外来文本的 CSV 交给电子表格软件前，请按纯文本导入。

预览中点击总览图可逐份翻看。所有作业先在独立副本上执行，保存分层稿并重开核对，再按需要导出分层 PSD / PSB、PNG、JPEG 或 WebP。原稿保持不变。每批最多 256 项，作品数据合计最多 512 MiB。如果某个步骤或文件出错，将提示位置，不产生半份 ZIP。成功的 ZIP 还包含总览图 `index.png` 和清单 `report.json`。如果需要不同尺寸的分层稿，请把图像大小录进动作。

## CLI 与 MCP

下面用新文档生成一份动作、一个分层版本和一批 PNG。请从仓库根目录运行，使用尚不存在的输出文件名。

```sh
node cli/index.js new --width 480 --height 180 --background '#183242' \
  --ops '[{"op":"text","name":"TypeTarget","x":36,"y":106,"size":52,"text":"Cover","color":"#ffffff"}]' -o cover.psd
cat > titles.json <<'JSON'
{
  "version": 1,
  "name": "标题替换",
  "targets": { "title": { "path": ["TypeTarget"], "type": "text" } },
  "steps": [
    { "operation": { "op": "editText", "id": "@title", "text": { "$param": "title", "default": "Cover" } } },
    { "operation": { "op": "effect", "id": "@title", "kind": "dropShadow", "size": 5, "distance": 3 } }
  ]
}
JSON
node cli/index.js action --action titles.json
node cli/index.js action cover.psd --action titles.json --params '{"title":"Pacific"}' --dry-run
node cli/index.js action cover.psd --action titles.json --params '{"title":"Pacific"}' -o pacific.psd
printf '%s\n' '$name,title' 'Pacific,Pacific' 'Arctic,Arctic' > regions.csv
node cli/index.js batch --action titles.json --template cover.psd --data regions.csv --format png -o regions.zip
```

- 用 `photosuper_action` 传 `{"action":"titles.json"}` 先检查步骤、参数、目标和 `actionSha256`。也可将单个动作对象直接作为 `action` 的值。接着设置 `input`、`params`、`expectAction` 与 `dryRun:true`，确认后改为 `output`。CLI 的 `--expect-action` 核对动作，`--expect` 核对输入。
- 分层格式 `layered` 逐一沿用当前版本，`psd` 和 `psb` 可将不同输入统一成[指定版本](version.md)。
- 用 `photosuper_batch` 传 `{"action":"titles.json","data":"regions.csv","template":"cover.psd","output":"regions.zip","format":"layered"}`。不同输入文件可在表中指定 `$input` 替代 `template`，或用 `jobs` 数组替代数据表。每项可以独立指定 `input`、`expect`、`name`、`params`、`targets` 和 `active`。CLI 使用 `--jobs` 参数接收 JSON 数组。MCP 的文件路径相对于许可的项目目录。
- 有提示的步骤须先阅读，确认后使用 `acknowledge:true` 或 `--acknowledge`。默认禁止动作自行读取步骤中的文件。检查所有步骤、引用路径及其内容后，确有需要时可授权 `allowFiles:true` 或 `--allow-files`。批处理新增智能对象请嵌入素材。
- `@active` 绑定播放开始时的图层。无人操作时默认最上层，可以传 `--active ID`。`@title` 按 `targets.title` 中的完整分组路径和图层类型查找。单段路径找不到顶层目标时，会继续查找子组。重名不会随意选择，改用 `--targets '{"title":4}'` 显式指定图层 ID。`$1` 等标记引用前面步骤的结果。针对普通文字输入的 `$1` 保持为文字。

录制对象是编辑器中可序列化的编辑命令。视图切换、文件对话框和依赖剪贴板二进制内容的操作不能可靠录制。无法表达的编辑会停止录制并保留此前步骤。选区、位置及画笔采样等可能依赖当前文档和绝对像素。请用目标稿件试播。可查看[所有可查询的操作](automation.md)。

## 与 Photoshop 交换 ATN

在动作面板菜单点「载入 ATN 或 JSON」。先看每个动作的启用步骤中有多少能转译，勾选要载入的动作。警告符号表示存在仅能保留的原始记录。双击步骤可以检查事件名、描述符字段及原因。遇到不能执行的启用步骤，整组回放会停止，不会把做了一半的结果应用到当前文档。可在步骤菜单预览到该步之前。只在明白影响时停用步骤。导出 ATN 仍可能保留原文件中的脚本或文件操作，载入 Photoshop 前应核对来源和内容。

保存动作组可选 ATN 或 JSON。要跨应用使用单个动作，可以先另存为独立 ATN。保留数字引用、提示和变量的 PhotoSuper 原稿请用 JSON。原始 ATN 以数据保留在 JSON 中，可能含脚本名称、路径、作者写入的信息及其他未显示的数据。转发前请检查。PhotoSuper 不调用这些脚本，也不会执行 ATN 的存盘、关闭或外部程序命令。原 ATN 功能键记录可保留，载入时不会替你绑定到键盘。

```sh
node cli/index.js action --action validation/photoshop/PhotoSuper.atn
node cli/index.js action --action validation/photoshop/PhotoSuper.atn --index 0
node cli/index.js action validation/photoshop/cases/layers.psd --action validation/photoshop/PhotoSuper.atn --index 0 --dry-run
node cli/index.js action --action validation/photoshop/PhotoSuper.atn -o example-actions.json
node cli/index.js action --action example-actions.json -o example-roundtrip.atn
cmp validation/photoshop/PhotoSuper.atn example-roundtrip.atn
```

在 MCP 中先调用 `photosuper_action`，传 `{"action":"PhotoSuper.atn"}` 列出组，设 `index:0` 查看第一项。用同一索引和 `actionSha256` 作为 `expectAction` 试跑。`photosuper_batch` 也可以按索引处理一组文档。组内动作序号从 0 开始，动作中的步骤序号从 1 开始。没有文档输入时，指定 `output` 会转换动作文件。只有明确核对后才应授权含未转译记录的 ATN 导出。

### 可转译范围

- 保留版号 16 的动作组、名称、原始字节、描述符、动作键、颜色和启用状态。支持旧版 12 号描述符的基本读取及原样保留。未识别的事件可保留，连字段长度也无法确定的未知类型会拒绝读入。限 32 MiB，每个可载入动作含原始数据最多 200 万字符。未知步骤、分隔行和关掉的步骤仍占位置。
- 常见可回放操作包含图层查找和属性、复制与编组、选区和蒙版、填充、画布变换、智能对象转换及部分滤镜。数字坐标和单位按当前文档求值。自动插值、内容识别、图层边界、图层复制命名、插值采样、组选择及默认参数可能和原应用有差异。暂停提示在整组开始前集中确认。转译成功只表示能生成操作，还需要目标文档满足选区、图层、位深等条件。
- 适合导出成新 ATN 的有常用选区、复制和移动、图层属性、填充、部分滤镜、尺寸和翻转。Photoshop 播放动作时针对当前图层，多目标引用、任意 ID、参数变量、外部素材和含专用设置的操作可能无法写成 ATN。无法表达时保留为 JSON。原样保留测试、代码表和桌面往返边界见[验证记录](verification.md)。
- 图像大小和画布大小可以传 `unit: "percent"` 或 `"points"`。图层变换可传 `scalePercent:[50,50]`、`offset:[10,0]` 和 `offsetUnit:"pixels"`。`targetLayer` 能按唯一名称或相邻位置解析目标。`checkpoint` 可以在一次批次里标记、恢复或移除命名快照，批次结束后失效。可从操作查询中查看完整约束。

文件结构参考 [Photoshop Actions File Format](https://github.com/Investigamer/json-photoshop-scripting/blob/master/Documentation/Photoshop-Actions-File-Format/README.md) 和 [PhotoCraft 的事件及格式笔记](https://github.com/storytold/photocraft/blob/f58d30c04719237d61e2cfd0c93938de957e1221/docs/atn.md)。
