import AppKit
import WebKit

extension EditorApp {
    func buildMenus() {
        let main = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            main.addItem(item)
            item.submenu = NSMenu(title: title)
            return item.submenu!
        }
        func bind(_ menu: NSMenu, _ title: String, _ key: String, _ action: Selector,
                  _ mask: NSEvent.ModifierFlags = [.command]) {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mask
        }
        func command(_ menu: NSMenu, _ title: String, _ key: String, _ id: String,
                     _ mask: NSEvent.ModifierFlags = [.command]) {
            let item = menu.addItem(withTitle: title, action: #selector(dispatchEditorCommand(_:)),
                                    keyEquivalent: key)
            item.keyEquivalentModifierMask = mask
            item.representedObject = id
            item.target = self
        }
        let shifted: NSEvent.ModifierFlags = [.command, .shift]
        let app = menu("PhotoSuper")
        bind(app, "关于 PhotoSuper", "", #selector(NSApplication.orderFrontStandardAboutPanel(_:)))
        app.addItem(.separator())
        bind(app, "隐藏 PhotoSuper", "h", #selector(NSApplication.hide(_:)))
        bind(app, "隐藏其他应用", "h", #selector(NSApplication.hideOtherApplications(_:)), [.command, .option])
        bind(app, "显示全部", "", #selector(NSApplication.unhideAllApplications(_:)))
        app.addItem(.separator())
        bind(app, "退出 PhotoSuper", "q", #selector(NSApplication.terminate(_:)))

        let file = menu("文件")
        command(file, "新建…", "n", "new")
        command(file, "从剪贴板新建文档", "", "clip:new")
        command(file, "打开…", "o", "open")
        command(file, "打开最近使用的文件…", "o", "recent", [.command, .option, .shift])
        command(file, "文稿浏览器…", "o", "library", [.command, .option])
        command(file, "分区打开大文档…", "", "largeOpen")
        command(file, "打开相机 RAW…", "", "rawOpen")
        command(file, "置入嵌入对象…", "", "smart-place")
        command(file, "置入链接对象…", "", "smart-link")
        file.addItem(.separator())
        command(file, "保存副本…", "s", "save")
        command(file, "另存为…", "s", "smart-saveCopy", shifted)
        command(file, "存储 PSD 或 PSB 副本…", "s", "saveCopy", [.command,.option])
        command(file, "存回大文档副本…", "", "largeSave")
        command(file, "存储 EPS / DCS 副本…", "", "eps")
        command(file, "存储 OpenEXR / HDR / PFM 副本…", "", "lightWrite")
        command(file, "存储 Photoshop PDF 副本…", "", "pdf")
        command(file, "导出多页 PDF…", "", "pdfBook")
        command(file, "存储 TIFF 副本…", "", "tiff")
        command(file, "导出多页 TIFF…", "", "tiffBook")
        command(file, "保存命名版本…", "", "checkpoint")
        command(file, "版本与恢复…", "", "versions")
        let automate = NSMenu(title: "自动")
        file.addItem(withTitle: "自动", action: nil, keyEquivalent: "").submenu = automate
        command(automate, "批处理…", "", "action:batch")
        command(automate, "Photomerge 全景图…", "", "combine:panorama")
        command(automate, "合并到 HDR Pro…", "", "combine:hdr")
        command(automate, "景深合成…", "", "combine:focus")
        command(automate, "曝光融合…", "", "combine:exposure")
        let scripts = NSMenu(title: "脚本")
        file.addItem(withTitle: "脚本", action: nil, keyEquivalent: "").submenu = scripts
        command(scripts, "将文件载入堆栈…", "", "combine:layers")
        command(scripts, "统计…", "", "combine:statistics")
        command(file, "导出切片与网页…", "", "slice:archive")
        command(file, "画板导出到文件…", "", "board:archive")
        command(file, "导出图像…", "w", "export", [.command,.shift,.option])
        command(file, "导入变量数据组…", "", "variables:import")
        command(file, "数据组作为文件…", "", "variables:export")
        command(file, "导出颜色查找表…", "", "lutExport")
        command(file, "导出动画…", "", "frame:export")
        command(file, "渲染视频…", "", "video:export")
        command(file, "图层复合导出到文件…", "", "comp:archive")
        command(file, "文件简介…", "i", "fileInfo", [.command, .shift, .option])
        command(file, "检查兼容性…", "", "compatibility")
        command(file, "PSD 迁移检查…", "", "migration")
        command(file, "打包文档与素材…", "", "linkPackage")
        file.addItem(.separator())
        command(file, "关闭文档", "w", "closeTab")
        command(file, "全部关闭", "w", "closeAll", [.command, .option])
        bind(file, "关闭窗口", "w", #selector(NSWindow.performClose(_:)), shifted)

        let edit = menu("编辑")
        command(edit, "撤销", "z", "undo")
        command(edit, "重做", "z", "redo", shifted)
        edit.addItem(.separator())
        command(edit, "剪切", "x", "clip:cut")
        command(edit, "拷贝", "c", "clip:copy")
        command(edit, "合并拷贝", "c", "clip:merged", shifted)
        command(edit, "粘贴", "v", "clip:center")
        command(edit, "原位粘贴", "v", "clip:inPlace", shifted)
        command(edit, "贴入", "v", "clip:inside", [.command, .option, .shift])
        command(edit, "贴入外部", "", "clip:outside")
        command(edit, "粘贴为像素", "", "clip:pixels")
        command(edit, "剪贴板历史…", "v", "clip:history", [.command, .option])
        edit.addItem(.separator())
        command(edit, "自由变换…", "t", "resizeLayer")
        command(edit, "自动对齐图层…", "", "autoAlign")
        command(edit, "自动混合图层…", "", "autoBlend")
        command(edit, "填充…", "", "area:fill")
        command(edit, "描边…", "", "area:stroke")
        command(edit, "局部重绘与智能消除…", "", "inpaint")
        command(edit, "内容识别填充…", "", "repair")
        command(edit, "内容识别缩放…", "c", "contentScale", [.command, .option, .shift])
        command(edit, "定义画笔预设…", "", "brush:capture")
        command(edit, "定义图案…", "", "pattern:define")

        edit.addItem(.separator())
        command(edit, "指定配置文件…", "", "profile:assign")
        command(edit, "转换为配置文件…", "", "profile:convert")

        command(edit, "键盘快捷键…", "k", "shortcuts", [.command,.shift,.option])
        command(edit, "菜单…", "m", "editMenus", [.command,.shift,.option])
        command(edit, "工具栏…", "", "workspace:tools")
        let image = menu("图像")
        let mode = NSMenu(title: "模式")
        image.addItem(withTitle: "模式", action: nil, keyEquivalent: "").submenu = mode
        command(mode, "位图…", "", "mode:Bitmap")
        command(mode, "索引颜色…", "", "mode:Indexed")
        command(mode, "RGB 颜色…", "", "mode:RGB")
        command(mode, "CMYK 颜色…", "", "mode:CMYK")
        command(mode, "Lab 颜色…", "", "mode:Lab")
        command(mode, "灰度模式…", "", "mode:Grayscale")
        command(mode, "双色调…", "", "mode:Duotone")
        command(mode, "多通道…", "", "mode:Multichannel")
        mode.addItem(.separator())
        command(mode, "8 位/通道…", "", "mode:8")
        command(mode, "16 位/通道…", "", "mode:16")
        command(mode, "32 位/通道…", "", "mode:32")
        command(mode, "颜色模式与位深…", "", "mode:dialog")
        command(mode, "颜色表…", "", "mode:table")
        command(image, "调整…", "", "menu:调整")
        command(image, "色阶…", "l", "tone:levels")
        command(image, "曲线…", "m", "tone:curves")
        command(image, "色相 / 饱和度…", "u", "tone:hue/saturation")
        command(image, "调整颜色…", "", "adjustColors")
        command(image, "色彩平衡…", "b", "tone:color balance")
        command(image, "反相", "i", "invert")
        command(image, "自动色调", "l", "autoTone:tone", [.command, .shift])
        command(image, "自动对比度", "l", "autoTone:contrast", [.command, .shift, .option])
        command(image, "自动颜色", "b", "autoTone:color", [.command, .shift])
        command(image, "黑白…", "b", "tone:black & white", [.command, .shift, .option])
        command(image, "色调均化", "", "autoTone:equalize")
        image.addItem(.separator())
        let variables = NSMenu(title: "变量")
        image.addItem(withTitle:"变量",action:nil,keyEquivalent:"").submenu = variables
        command(variables, "定义…", "", "variables:define")
        command(variables, "数据组…", "", "variables:sets")
        command(image, "应用数据组…", "", "variables:apply")
        let analysis = NSMenu(title: "分析")
        image.addItem(withTitle:"分析",action:nil,keyEquivalent:"").submenu = analysis
        for (title,key) in [("设置测量比例…","analysis:scale"),("置入比例标记…","analysis:marker"),
                            ("记录测量…","analysis:record"),("查看测量日志…","analysis:table"),
                            ("导出测量数据…","analysis:export"),("颜色取样器工具","tool-sampler"),
                            ("标尺工具","tool-rulerTool"),("注释工具","tool-note"),("计数工具","tool-count"),
                            ("从选区自动计数…","analysis:auto")] { command(analysis,title,"",key) }
        command(image, "图像大小…", "i", "imageSize", [.command, .option])
        command(image, "画布大小…", "c", "canvasSize", [.command, .option])
        let rotate = NSMenu(title: "图像旋转")
        image.addItem(withTitle: "图像旋转", action: nil, keyEquivalent: "").submenu = rotate
        command(rotate, "180°", "", "rotate180")
        command(rotate, "90° 顺时针", "", "rotateCW")
        command(rotate, "90° 逆时针", "", "rotateCCW")
        command(rotate, "任意角度…", "", "rotateCustom")
        rotate.addItem(.separator())
        command(rotate, "水平翻转画布", "", "flipCanvasX")
        command(rotate, "垂直翻转画布", "", "flipCanvasY")
        command(image, "裁剪到选区", "", "crop")
        command(image, "修边…", "", "trim")
        command(image, "显示全部", "", "revealAll")

        let layer = menu("图层")
        command(layer, "新建图层", "n", "newLayer", shifted)
        command(layer, "复制图层", "", "duplicateLayer")
        command(layer, "通过拷贝的图层", "j", "duplicate")
        command(layer, "通过剪切的图层", "j", "sel:cut", shifted)
        command(layer, "从选区拷贝所有可见图层", "", "sel:copyMerged")
        command(layer, "编组", "g", "group")
        command(layer, "新建空白组", "", "layers:empty")
        command(layer, "取消编组", "g", "layers:ungroup", shifted)
        command(layer, "锁定图层…", "", "layers:protect")
        command(layer, "链接所选图层", "", "layers:link")
        command(layer, "取消图层链接", "", "layers:unlink")
        command(layer, "暂停或恢复链接", "", "layers:toggleLink")
        command(layer, "颜色标记…", "", "menu:图层标记")
        command(layer, "对齐与分布…", "", "menu:对齐与分布")
        command(layer, "混合选项…", "", "layers:blend")
        command(layer, "创建或释放剪贴蒙版", "g", "clipLayer", [.command, .option])
        command(layer, "图层样式…", "", "styles")
        let styleMenu = NSMenu(title: "管理样式")
        layer.addItem(withTitle: "管理样式", action: nil, keyEquivalent: "").submenu = styleMenu
        command(styleMenu, "样式库…", "", "style:library")
        command(styleMenu, "拷贝图层样式", "", "style:copy")
        command(styleMenu, "粘贴图层样式", "", "style:paste")
        command(styleMenu, "清除图层样式", "", "style:clear")
        command(styleMenu, "显示或隐藏效果", "", "style:visible")
        command(styleMenu, "缩放效果…", "", "style:scale")
        command(styleMenu, "全局光…", "", "style:light")
        command(layer, "蒙版属性…", "", "maskOptions")
        command(layer, "新建填充图层…", "", "path-fill")
        command(layer, "新建图案填充…", "", "pattern:layer")
        command(layer, "编辑图案填充…", "", "pattern:edit")
        command(layer, "形状属性…", "", "path-edit")
        command(layer, "添加矢量蒙版", "", "path-mask")
        command(layer, "矢量蒙版属性…", "", "path-maskOptions")
        command(layer, "移除矢量蒙版", "", "path-removeMask")
        command(layer, "基于图层新建切片", "", "slice:fromLayer")
        let board = NSMenu(title: "画板")
        let boardEntry = layer.addItem(withTitle: "画板", action: nil, keyEquivalent: "")
        boardEntry.submenu = board
        for (title, key) in [("画板工具", "tool-artboard"), ("新建画板…", "board:create"),
                             ("从图层建立画板…", "board:fromLayers"), ("将组转换为画板…", "board:convert"),
                             ("复制画板…", "board:duplicate"), ("生成多尺寸画板…", "board:variants"), ("画板属性…", "board:update"),
                             ("将画板转为组", "board:release"), ("当前画板参考线版面…", "board:guide"),
                             ("清除当前画板参考线", "board:clear"), ("排列画板…", "board:layout"),
                             ("画布贴合所有画板", "board:fit"), ("画板首选项…", "board:settings"),
                             ("导出画板联系表…", "board:sheet"), ("画板导出到文件…", "board:archive")] {
            command(board, title, "", key)
        }
        let smart = NSMenu(title: "智能对象")
        let entry = layer.addItem(withTitle: "智能对象", action: nil, keyEquivalent: "")
        entry.submenu = smart
        command(smart, "转换为智能对象", "", "smart-convert")
        command(smart, "按完整画布转换为智能对象", "", "smart-full")
        command(smart, "转换为图层…", "", "smart-layers")
        command(smart, "堆栈模式…", "", "stackMode")
        command(smart, "编辑内容…", "", "smart-edit")
        command(smart, "编辑已显影的 PSB…", "", "smart-pixels")
        command(smart, "提取相机原稿…", "", "smart-rawSource")
        command(smart, "替换内容…", "", "smart-replace")
        command(smart, "导出内容…", "", "smart-extract")
        command(smart, "通过拷贝新建智能对象", "", "smart-copy")
        command(smart, "重新链接到文件…", "", "smart-relink")
        command(smart, "嵌入外部文件…", "", "smart-embed")
        command(smart, "栅格化智能对象", "", "smart-raster")
        command(layer, "置于顶层", "]", "layers:front", shifted)
        command(layer, "置于底层", "[", "layers:back", shifted)
        command(layer, "选择全部图层", "a", "layers:all", [.command,.option])
        command(layer, "合并所选或向下合并", "e", "layers:merge")
        command(layer, "合并可见图层", "e", "layers:visible", shifted)
        command(layer, "盖印可见图层", "e", "layers:stamp", [.command,.shift,.option])
        command(layer, "栅格化所选图层", "", "layers:raster")
        command(layer, "拼合图像…", "", "layers:flatten")
        command(layer, "删除图层", "", "delete")

        let selections = menu("选择")
        command(selections, "全选", "a", "selectAll")
        command(selections, "取消选择", "d", "deselect")
        command(selections, "重新选择", "d", "sel:reselect", shifted)
        command(selections, "反向", "i", "sel:invert", shifted)
        selections.addItem(.separator())
        command(selections, "色彩范围…", "", "sel:colorRange")
        command(selections, "主体", "", "sel:subject")
        command(selections, "人物", "", "sel:people")
        command(selections, "背景", "", "sel:background")
        command(selections, "天空", "", "sel:sky")
        command(selections, "移除背景", "", "sel:removeBackground")
        command(selections, "选择并遮住…", "r", "sel:refine", [.command, .option])
        let modify = NSMenu(title: "修改")
        selections.addItem(withTitle: "修改", action: nil, keyEquivalent: "").submenu = modify
        for (label, key) in [("边界", "border"), ("平滑", "smooth"), ("扩展", "expand"), ("收缩", "contract"), ("羽化", "feather")] {
            command(modify, label + "…", "", "sel:" + key)
        }
        command(selections, "变换选区…", "", "sel:transform")
        command(selections, "载入选区…", "", "sel:load")
        command(selections, "存储选区…", "", "sel:save")
        let filters = menu("滤镜")
        command(filters, "重复上次滤镜", "f", "fx-repeat", [.command, .option])
        command(filters, "转换为智能滤镜", "", "smart-convert")
        command(filters, "Camera Raw 滤镜…", "a", "fx:camera raw", shifted)
        command(filters, "液化…", "x", "fx:liquify", shifted)
        struct FilterItem: Decodable { let title: String, id: String }
        struct FilterGroup: Decodable { let group: String, items: [FilterItem] }
        if let url = Bundle.main.url(forResource: "filters", withExtension: "json"),
           let data = try? Data(contentsOf: url),
           let groups = try? JSONDecoder().decode([FilterGroup].self, from: data) {
            filters.addItem(.separator())
            for group in groups {
                let entry = filters.addItem(withTitle: group.group, action: nil, keyEquivalent: "")
                let submenu = NSMenu(title: group.group)
                entry.submenu = submenu
                for item in group.items { command(submenu, item.title + "…", "", item.id) }
            }
        }

        let view = menu("视图")
        command(view, "32 位预览选项…", "", "lightView")
        command(view, "校样设置…", "", "profile:proof")
        command(view, "校样颜色", "y", "profile:toggle")
        command(view, "色域警告", "y", "profile:gamut", shifted)
        view.addItem(.separator())
        command(view, "像素与结构对照…", "", "proof")
        command(view, "放大", "=", "zoomIn")
        command(view, "缩小", "-", "zoomOut")
        command(view, "适合窗口", "0", "fit")
        command(view, "实际大小", "1", "actual")
        view.addItem(.separator())
        command(view, "显示或隐藏标尺", "r", "rulers")
        command(view, "显示或隐藏网格", "", "grid")
        command(view, "显示或隐藏注释", "", "analysis:showNotes")
        command(view, "显示或隐藏计数", "", "analysis:showCount")
        command(view, "显示或隐藏颜色取样点", "", "analysis:showSamples")
        command(view, "显示或隐藏切片", "", "slice:show")
        let slice = NSMenu(title: "切片")
        let sliceEntry = view.addItem(withTitle: "切片", action: nil, keyEquivalent: "")
        sliceEntry.submenu = slice
        for (title, key) in [("切片工具", "tool-slice"), ("切片选择工具", "tool-sliceSelect"),
                             ("基于参考线新建切片…", "slice:fromGuides"), ("网格切片…", "slice:grid"),
                             ("切片选项…", "slice:update"), ("提升为用户切片", "slice:promote"),
                             ("划分切片…", "slice:divide"), ("组合切片", "slice:combine"),
                             ("链接切片", "slice:link"), ("取消链接", "slice:unlink"),
                             ("排列与对齐…", "slice:arrange"), ("锁定或解锁切片", "slice:lock"),
                             ("清除切片…", "slice:clear"), ("导出切片与网页…", "slice:archive")] {
            command(slice, title, "", key)
        }
        command(view, "显示或隐藏参考线", ";", "guide:show")
        command(view, "智能参考线", "", "guide:smart")
        command(view, "对齐", ";", "guide:snap", shifted)
        command(view, "锁定参考线", ";", "guide:locked", [.command, .option])
        command(view, "新建参考线…", "", "guide:add")
        command(view, "新建参考线版面…", "", "guide:layout")
        command(view, "清除参考线", "", "guide:clear")
        bind(view, "进入全屏幕", "f", #selector(NSWindow.toggleFullScreen(_:)), [.control, .command])

        let windows = menu("窗口")
        bind(windows, "最小化", "m", #selector(NSWindow.performMiniaturize(_:)), [.command, .control])
        bind(windows, "缩放", "", #selector(NSWindow.performZoom(_:)))
        let arrange = NSMenu(title:"排列")
        windows.addItem(withTitle:"排列", action:nil, keyEquivalent:"").submenu = arrange
        for (label,id) in [("为当前文档新建窗口","window"),("双联垂直","columns"),("双联水平","rows"),
                           ("三联","three"),("四联","four"),("六联","six"),("平铺所有文档","tile"),
                           ("将全部合并到选项卡","single"),("全部适合窗口","fitAll"),("匹配缩放","zoom"),
                           ("匹配位置","position"),("全部匹配","all"),("联动视图 / 恢复独立","link"),
                           ("放大编辑与全图导航","detail"),
                           ("与上次保存对照","saved"),("固定当前画面作参考","pin"),("下一文档","next"),("上一文档","previous")] {
            command(arrange,label,"","arrange:"+id)
        }
        let spaces = NSMenu(title: "工作区")
        windows.addItem(withTitle:"工作区",action:nil,keyEquivalent:"").submenu = spaces
        for (title,id) in [("基本功能","use:basic"),("摄影","use:photo"),("绘画","use:paint"),
                           ("图形与 Web","use:graphic"),("动感","use:motion"),("校对","use:review"),
                           ("切换自定工作区…","picker"),("工作区设置…","manage"),("新建工作区…","new"),
                           ("复位当前工作区","reset"),("管理自定工作区…","delete"),
                           ("导出当前工作区…","export"),("导入工作区…","import")] {
            command(spaces,title,"","workspace:"+id)
        }
        command(windows, "直方图", "", "histogram")
        command(windows, "信息", "\u{f70b}", "analysis:info", [.option])
        command(windows, "注释", "", "analysis:notes")
        command(windows, "测量日志", "", "analysis:log")
        command(windows, "动作", "\u{f70c}", "action:togglePanel", [.option])
        command(windows,"录制新动作…","","action:create")
        command(windows, "画笔设置…", "", "brush:panel")
        command(windows, "图案…", "", "pattern:library")
        command(windows, "样式…", "", "style:library")
        command(windows, "仿制源…", "", "brush:source")
        command(windows, "颜色", "", "upper:color")
        command(windows, "色板", "", "upper:swatches")
        command(windows, "属性", "", "upper:properties")
        command(windows, "时间轴", "", "frame:toggle")
        command(windows, "创建视频时间轴…", "", "video:create")
        command(windows, "图层复合", "", "upper:comps")
        command(windows, "图层", "", "page:layers")
        command(windows, "通道", "", "channels")
        command(windows, "路径", "", "path-show")
        command(windows, "历史记录", "", "page:history")
        NSApp.windowsMenu = windows
        let help = menu("帮助")
        command(help, "搜索命令…", "k", "palette")
        command(help, "键盘快捷键", "", "shortcuts")
        command(help, "检查更新…", "", "checkUpdates")
        NSApp.helpMenu = help
        NSApp.mainMenu = main
    }

    // Only update existing editor items. Never create selectors, file commands
    // or application-level menu entries from a user's shortcut preset.
    func applyMenuKeys(_ keys: [String: [String: Any]]) {
        guard let menu = NSApp.mainMenu else { return }
        var assigned = Set<String>()
        func visit(_ parent: NSMenu) {
            for item in parent.items {
                if let submenu = item.submenu { visit(submenu) }
                guard item.target === self, let id = item.representedObject as? String,
                      let spec = keys[id], let key = spec["key"] as? String else { continue }
                item.isHidden = spec["hidden"] as? Bool ?? false
                item.allowsKeyEquivalentWhenHidden = true
                item.keyEquivalent = ""
                let parts = key.components(separatedBy: "+")
                guard let code = parts.last, code.count == 1, code.unicodeScalars.first?.isASCII == true,
                      parts.contains("Mod"), !assigned.contains(key),
                      !["Mod+Q", "Mod+H", "Mod+Alt+H", "Mod+Shift+W", "Control+Mod+M"].contains(key)
                    else { continue }
                var flags: NSEvent.ModifierFlags = [.command]
                if parts.contains("Alt") { flags.insert(.option) }
                if parts.contains("Shift") { flags.insert(.shift) }
                if parts.contains("Control") { flags.insert(.control) }
                item.keyEquivalent = code.lowercased()
                item.keyEquivalentModifierMask = flags
                assigned.insert(key)
            }
        }
        visit(menu)
    }

    @objc private func dispatchEditorCommand(_ sender: NSMenuItem) {
        guard let command = sender.representedObject as? String else { return }
        // Preserve editing in native save panels as well as the editor's text fields.
        let textActions = ["selectAll": #selector(NSText.selectAll(_:)),
                           "clip:copy": #selector(NSText.copy(_:)), "clip:cut": #selector(NSText.cut(_:)),
                           "clip:center": #selector(NSText.paste(_:)), "clip:inPlace": #selector(NSText.paste(_:)),
                           "undo": Selector(("undo:")), "redo": Selector(("redo:"))]
        if NSApp.keyWindow !== window || window.attachedSheet != nil {
            if let selector = textActions[command] { NSApp.sendAction(selector, to: nil, from: sender) }
            return
        }
        var chord = ""
        if NSApp.currentEvent?.type == .keyDown, !sender.keyEquivalent.isEmpty {
            let mask = sender.keyEquivalentModifierMask
            if mask.contains(.control) { chord += "Control+" }
            chord += "Mod+"
            if mask.contains(.option) { chord += "Alt+" }
            if mask.contains(.shift) { chord += "Shift+" }
            chord += sender.keyEquivalent.uppercased()
        }
        let script = """
        if (window.photoSuperCaptureKey?.(chord)) return true
        const el = document.activeElement
        if (el && (el.isContentEditable || el.matches('input, textarea')) &&
            ['clip:center', 'clip:inPlace', 'clip:copy', 'clip:cut'].includes(command)) return false
        if (el && (el.isContentEditable || el.matches('input, textarea')) &&
            ['undo', 'redo', 'selectAll'].includes(command)) {
            document.execCommand(command)
        } else {
            await window.photoSuperCommand(command)
        }
        return true
        """
        Task {
            do {
                let handled = try await web.callAsyncJavaScript(script, arguments: ["command": command, "chord": chord],
                                                                in: nil, contentWorld: .page)
                if handled as? Bool == false, let selector = textActions[command] {
                    NSApp.sendAction(selector, to: nil, from: sender)
                }
            } catch {
                showAlert("操作未完成", error.localizedDescription)
            }
        }
    }
}
