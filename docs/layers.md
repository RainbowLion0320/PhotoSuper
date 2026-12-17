# 图层、链接、排列与混合选项

## 日常操作

- 单击图层名选中。Shift 选择范围，⌘ 加单击增减单个图层，⌘ 加单击缩略图载入透明度或蒙版。Windows 用 Ctrl。⌥ 加单击眼睛可以单独显示，立即再次操作可还原。
- 拖到行上缘或下缘改变堆叠位置，拖到文件夹中央移入组。可同时移动多层。⌘G 编组，⇧⌘G 取消编组，⌘J 复制。新图层插在当前层上方。
- 图层面板的锁定栏可分别限制透明像素、图像像素、位置、画板嵌套或全部编辑。锁定透明像素后，可用画笔、填充或渐变改已有内容的颜色。点图层上的锁可解除保护。被上级组锁定的内容须先解锁父组。
- 多选后点链条链接图层。再点图层行上的链条可以选中链接组，按住 Shift 点击可以单独暂停或恢复一项。移动工具和自由变换会带动其余已启用链接的图层。单独变换选区或蒙版不会带动其他图层。
- 标记按钮提供 11 种颜色和清除选项。也可右击图层的眼睛选取。移动工具上方有六种对齐按钮，更多菜单可按画布、选区或所选图层进行对齐或等间距分布。当前以图层矩形为依据，透明留白也计入范围。
- ⌘E 合并所选或向下合并，⇧⌘E 合并可见图层，⇧⌥⌘E 盖印可见图层。盖印会保留原图层。⇧⌥⌘W 导出图像。栅格化、合并、拼合会生成画布范围内的普通像素层，可编辑属性和画布外内容会丢失。请为原稿保留副本。

## 混合选项

图层面板锁定栏最右的滑杆按钮可打开混合选项。支持不透明度、填充、参与混合的通道、挖空、剪贴及内部效果混合、蒙版隐藏效果等。可从灰度和分量的下拉菜单切换颜色带。上排控制本层，下排控制底图。四个数依次是黑色过渡起止、白色过渡起止。按住 ⌥ 或 Alt 拖动分离滑块，双击颜色带还原。

混合和样式通过本地合成器预览。通道预览以 RGB 为主，复杂剪贴、挖空、非 RGB 分量、半透明过渡和组样式请在 Photoshop 对比。参考 Adobe 的[选择图层](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/transform-manipulate-layers/select-layers.html)、[链接图层](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/transform-manipulate-layers/link-and-unlink-layers.html)和[高级混合](https://helpx.adobe.com/photoshop/desktop/create-manage-layers/apply-layer-effects/use-advanced-blending-options.html)。

## CLI 和 MCP

```sh
node cli/index.js new --width 640 --height 320 --background '#12374b' --ops - -o labels.psd <<'JSON'
[
  {"op":"rect","x":80,"y":100,"width":132,"height":80,"color":"#ff815a"},
  {"op":"rect","x":280,"y":200,"width":154,"height":80,"color":"#80ecd4"},
  {"op":"rect","x":490,"y":140,"width":80,"height":80,"color":"#ffe980"},
  {"op":"distribute","ids":["$1","$2","$3"],"edge":"gapX"},
  {"op":"align","ids":["$1","$2","$3"],"edge":"centerY","relative":"canvas"},
  {"op":"layerOptions","ids":["$1","$3"],"label":"green","link":"link"},
  {"op":"blending","id":"$2","blendIf":[{"channel":"gray","underlying":[0,80,220,255]}]},
  {"op":"group","ids":["$1","$3"],"name":"标记"},
  {"op":"reorder","ids":["$2"],"where":"insideTop","relativeTo":"$8"},
  {"op":"layerOptions","id":"$8","protect":{"position":true}}
]
JSON
```

`transform` 可用 `linked:false` 显式限定目标。`align` 和 `distribute` 只处理显式选中的图层。颜色带可用 `gray` 或通道号，0 为合成灰度，1 起为颜色分量。`excludeChannels` 按 PSD 从 0 开始的分量序号记录不参与混合的通道。`knockout` 支持 `none`、`shallow`、`deep`。

## 独立检查

```sh
result=$(mktemp -d)
PHOTOSUPER_VERIFY_DIR="$result" node scripts/layer-roundtrip.js /path/to/ag-psd /path/to/psd-tools > "$result/in.jsonl"
python scripts/verify-layers.py "$result" "$result/in.jsonl" > "$result/verified.jsonl"
```

检查图层的保护标志、颜色、混合颜色带、挖空字节、两组链接索引与原始像素载荷。复核请使用[文件保存测试](preservation.md)中固定的样本版本和 psd-tools 1.28.0。
