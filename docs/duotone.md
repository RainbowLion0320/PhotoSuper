# 双色调与分色

在「图像 → 模式 → 双色调」中选择一到四种油墨。新建时会在副本中合并可见内容，透明区域合入白底，原稿仍在原标签页中。已有双色调可以直接修改油墨，保存历史支持撤销。将同一份图的左右两侧拖开，可比较原稿和叠印预览。

1. 点选油墨，指定名称和颜色。ADO 使用传统的定长名称字段，新名称支持最多 63 个可编码的 Mac Roman 字符。专色库编号没有可用替代颜色时，单独的 ADO 文件需要补充色值。原稿有内嵌替代值时，单独调整曲线会沿用原印刷色编号。
2. 曲线的横轴从纸白到实地黑，纵轴是当前油墨的输出百分比。直接在曲线上拖动，或指定输入位置后填写精确到 0.1% 的输出。可移除中间点、改为线性、还原原曲线。
3. 「叠印」选择参与混合的印版。勾选「自定」可为组合指定颜色。勾选前使用计算值。预览优先使用 PSD 内嵌的 256 项 Lab 色表。改变曲线或颜色时会重新估算色表。混色、曲线插值和三、四色叠印组合顺序需要继续与 Adobe 实机及实际油墨校对。
4. 「存储 ADO」导出 524 字节的预设。预设不存底版像素和 PSD 专用替代色表。保留 PSD 或 PSB 可保留完整记录。读到不支持的版本、重复或损坏的色表时会提示并阻止覆盖油墨定义。
5. 转为灰度得到未着色底版，转成 RGB、Lab 或 CMYK 使用叠印颜色。「多通道」为每种油墨建立独立专色通道，保留已有附加色版。改动色版前另存双色调原件。

## CLI 与 MCP

```sh
node cli/index.js new --width 200 --height 120 --background '#79747b' -o print.psd --ops '[
  {"op":"rect","color":"#000000","x":40,"y":40,"width":80,"height":40},
  {"op":"convertMode","mode":"Duotone","flatten":true,"inks":[
    {"name":"Black","color":"#191919","curve":[0,null,null,null,null,null,36,null,null,null,null,null,100]},
    {"name":"Warm Red","color":"#c65c38","curve":[0,null,null,17,null,null,52,null,null,82,null,null,100]}
  ],"overprints":["#361209"]}
]'
node cli/index.js duotone --document print.psd -o warm.ado
node cli/index.js duotone --library warm.ado
node cli/index.js new --width 240 --height 120 --background '#53545c' -o alternate.psd --ops '[
  {"op":"convertMode","mode":"Duotone","flatten":true,"inkFile":"warm.ado"}
]'
node cli/index.js apply print.psd -o plates.psd --ops '[
  {"op":"convertMode","mode":"Multichannel","depth":16,"flatten":true}
]'
```

调用 `photosuper_duotone` 时用 `document` 传入 PSD/PSB，或用 `library` 指定 ADO。加上 `output` 会新建 ADO。`photosuper_apply`、`photosuper_new`、动作和画布预览都使用 `convertMode`。画布 JSON 只能用内联数据。`inkFile` 从 CLI 或 MCP 指定的项目目录读取预设。

- `inks` 每项包含 `name`、`color` 和可选的 `curve`。曲线输入值依次为 0、5、10、20、30、40、50、60、70、80、90、95 和 100%。首尾必填，中间位置用 `null` 插值。省略曲线表示线性。
- `overprints` 按从低位到高位代表油墨 1 到 4 的位掩码递增排列。单色至四色分别有 0、1、4、11 项。三色调依次为 1+2、1+3、2+3 和 1+2+3。空值使用自动混合。

文件结构参照 [Adobe 文件格式说明](https://www.adobe.com/devnet-apps/photoshop/fileformatashtml/)，操作参照 [Adobe 的油墨曲线](https://helpx.adobe.com/photoshop/desktop/print/adjust-duotone-ink-curves.html)与[叠印色说明](https://helpx.adobe.com/photoshop/desktop/print/adjust-duotone-overprint-colors-for-print.html)。实机读写与实际印样仍待核实。
