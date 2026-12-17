# 视频时间轴

## 录制和预览

打开「窗口 → 时间轴 → 创建视频时间轴」，设定帧率与时长。选中图层，点「位置」或「不透明度」左侧的秒表，在起始位置录一个关键帧。将播放头拖到较晚时间，移动图层或修改不透明度，新数值会自动记录。智能对象用「变换」记录缩放、角度、斜切与中心位置。也可以记录图层样式和全局光。

- 点属性名可输入时刻和数值。菱形按钮添加或删除关键帧，左右箭头在同属性的关键帧之间切换。拖动菱形改时间，按住 Shift 或 Option 点它可编辑插值。保持插值用方形标记。暂停轨道保留已有关键帧。
- 点剪刀调整素材时长、起点偏移和入点、出点。点时间码直接定位。Page Up、Page Down 逐帧查看，Home、End 跳到工作区域首尾。播放时可用空格或 Esc 停止，返回编辑位置。播放、拖动预览和洋葱皮不会写入导出图像。
- 「添加音频」接受 WAV、MP3、AIFF。PSD 保存音轨引用，另行携带相应文件。重开后点「待连接」选同名文件。可调静音、音量、剪辑时间和同组静音。应用不会跟随 PSD 记录的旧电脑路径或网址自动读文件。
- 「渲染视频」支持 MP4、WebM、GIF 和动画 PNG。视频透明区域填黑，奇数宽高在右侧或底部补一像素。浏览器和桌面版使用运行环境提供的编解码器及 [Mediabunny](https://mediabunny.dev/guide/media-sources)。音频丢失时可重新连接或关闭声音。时间轴菜单支持分镜表和逐帧文件包。长片的分镜表最多均匀取 36 帧。
- 另一种[帧动画](frames.md)按每帧指定停留时间。两种动画编辑模式互斥。明确清空后才能在同一文档中重建另一种模式。清空操作可撤销。

## CLI、MCP 和 AI 控制台

下例在一秒内将矩形移向画布右侧，半秒处保留可编辑的中间状态。

```sh
node cli/index.js new --width 320 --height 180 -o shot.psd --ops '[
  {"op":"rect","name":"Marker","x":12,"y":70,"width":40,"height":40,"color":"#63dab7"},
  {"op":"timeline","action":"create","fps":24,"duration":1},
  {"op":"timeline","action":"key","id":"$1","kind":"position"},
  {"op":"timeline","action":"key","id":"$1","kind":"position","time":1,"x":268,"y":70},
  {"op":"timeline","action":"key","id":"$1","kind":"opacity"},
  {"op":"timeline","action":"key","id":"$1","kind":"opacity","time":1,"value":0.25},
  {"op":"timeline","action":"seek","time":0.5}
]'
node cli/index.js inspect shot.psd
node cli/index.js render shot.psd --time 0.25 -o quarter.png
node cli/index.js render shot.psd --storyboard -o story.png
node cli/index.js animate shot.psd --from 0 --to 1 --fps 12 -o preview.apng
node cli/index.js export shot.psd --group frames --format png -o stills.zip
```

本地安装含 H.264 和 VP9 编码器的 [FFmpeg](https://ffmpeg.org/ffmpeg-formats.html) 后，用 `node cli/index.js animate shot.psd -o shot.mp4` 或 `-o shot.webm`。`--audio theme.wav` 仅使用指定的音频。若与已有剪辑同名，使用它们的入点、静音、音量与时间偏移。否则作为从零秒开始的配乐。命令行一次只读一个明确指定的音频文件。`unlinkedAudio` 统计其余未混入的活动剪辑数。网页内可同时手动连接多个音频文件。

MCP 的 `photosuper_apply` 和 `photosuper_new` 接受上述操作。`photosuper_render` 可传 `time`（秒）、`frame`（从 0 开始）或 `storyboard`。`photosuper_animate` 使用 `from`、`to`、`fps`、`maxSize` 和可选的 `audio`。音视频文件必须在指定工作目录内。`photosuper_export` 中的 `group:"frames"` 使用工作区域。AI 控制台可直接使用上述 JSON 数组。

| `timeline.action` | 参数与语义 |
| --- | --- |
| `create`、`settings` | `fps`、`duration`、`repeats`。`settings` 可设工作区域 `workIn` 和 `workOut`。结束时刻不在输出范围内 |
| `seek` | `time` 或 `frame`。另存后仍停在此处 |
| `clip` | `id`、`start`、`duration`、`inTime`、`outTime` 和 `level`。在时间轴上从 `start + inTime` 显示到 `start + outTime` |
| `key` | `id`、`time`、`kind` 和可选的 `interpolation`。用 `linear` 或 `hold`。默认录入当前值 |
| `editKey`、`removeKey` | 同样的定位方式。`to` 可移动关键帧，不允许覆盖另一帧 |
| `track` | 指定 `enabled` 暂停或继续轨道。`remove:true` 删除轨道 |
| `onion` | `enabled`、`before`、`after`、`spacing`、`minOpacity`、`maxOpacity` 和 `mode` |
| `addAudio`、`audio`、`removeAudio` | `linkPath` 相对文件名和 `duration` 新建引用。`group`、`index` 均从 0 开始，另可设剪辑范围、`level`、`muted` 和 `muteGroup` |
| `clear` | 移除时间轴、洋葱皮设置和音轨引用，保留图层 |

位置键 `position` 使用绝对坐标 `x`、`y`，读出的 PSD 内部记录是相对当前位置的偏移。`opacity` 的 `value` 为 0 到 1。`transform` 的 `x` 和 `y` 为中心，可设 `scaleX`、`scaleY`、`rotation`、`skewX` 和 `skewY`。`style` 可带 `effect` 对象或 `clearStyle:true`。`globalLighting` 无需图层 ID，用 `angle` 和 `altitude`。

## 兼容性范围

原生资源编号 1075 和 1078 存放时间轴与洋葱皮，图层记录位于 `shmd/tmln`。未编辑的音频引用、参数及其他元数据按原字节保留。默认时间设置不会使静态文档进入视频编辑。存档前回读检查轨道、时间、参数和图层关系。

目前支持关键帧动画和可解析的内嵌智能对象。外部视频图层逐帧解码、复杂镜头过渡、参数化相机运动、第三方轨道、PSD 内的特定音频导入器与桌面 Photoshop 实际播放仍需验证。缺少源素材时会使用已有的预览像素。长视频和大图的渲染受内存及本机编码器限制。不要用媒体播放器测试代替在 Photoshop 中拖动播放头、改变关键帧并再次保存的验证。
