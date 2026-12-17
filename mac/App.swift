import AppKit
import UniformTypeIdentifiers
import WebKit

@main @MainActor
final class EditorApp: NSObject, NSApplicationDelegate, NSWindowDelegate,
                       WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply {
    static func main() {
        let app = NSApplication.shared
        let delegate = EditorApp()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    private(set) var window: NSWindow!
    private(set) var web: WKWebView!
    private var entry: URL!
    private var ready = false
    private var pending = [(URL, Bool)]()
    private var largeReaders = [String: ImageReader]()
    private var reader: ImageReader?
    private var writer: ImageWriter?
    private var opening = false
    private var closing = false
    private var segmenting = false
    private let recovery = RecoveryStore()
    private let recent = RecentFiles()
    private let colorCatalog = ColorCatalog()
    private lazy var clipboard = ImageClipboard(board: .general)

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let index = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "Editor"),
              let bridge = Bundle.main.url(forResource: "bridge", withExtension: "js"),
              let script = try? String(contentsOf: bridge, encoding: .utf8) else {
            showAlert("找不到 PhotoSuper 编辑器资源", "请重新构建应用。")
            NSApp.terminate(nil)
            return
        }
        entry = index
        buildMenus()

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "photoSuper")
        config.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart,
                                                                forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.underPageBackgroundColor = .init(white: 0.105, alpha: 1)
        web.allowsMagnification = false
        web.allowsBackForwardNavigationGestures = false

        let frame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let size = NSSize(width: min(1680, frame.width), height: min(1080, frame.height - 34))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.title = "PhotoSuper"
        window.contentMinSize = NSSize(width: 880, height: 560)
        window.contentView = web
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = .init(white: 0.105, alpha: 1)
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("PhotoSuperMain")
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate(ignoringOtherApps: true)
        web.loadFileURL(entry, allowingReadAccessTo: entry.deletingLastPathComponent())
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        pending += urls.filter(\.isFileURL).map { ($0, false) }
        window?.makeKeyAndOrderFront(nil)
        Task { await drainQueue() }
    }

    @discardableResult
    private func drainQueue() async -> Bool {
        guard ready, !opening else { return false }
        opening = true
        defer { opening = false }
        var opened = false
        while !pending.isEmpty {
            let (file, large) = pending.removeFirst()
            do {
                let input = try ImageReader(url: file)
                if large && !input.isPhotoshop { throw EditorError("分区打开需要 PSD 或 PSB 文件") }
                if try large || input.needsRegion() {
                    let token = UUID().uuidString
                    largeReaders[token] = input
                    var retained = false
                    defer { if !retained { largeReaders.removeValue(forKey: token) } }
                    let result = try await web.callAsyncJavaScript(
                        "return await window.photoSuperMac.receiveLarge(name, size, token)",
                        arguments: ["name": input.name, "size": input.size, "token": token],
                        in: nil, contentWorld: .page)
                    retained = result as? Bool == true
                    guard retained else { continue }
                    recent.remember(file)
                    opened = true
                    continue
                }
                reader = input
                defer { reader = nil }
                let accepted = try await web.callAsyncJavaScript(
                    "return await window.photoSuperMac.receive(name, type, size)",
                    arguments: ["name": input.name, "type": input.mimeType, "size": input.size],
                    in: nil, contentWorld: .page)
                guard accepted as? Bool == true else { continue }
                recent.remember(file)
                opened = true
            } catch {
                showAlert("无法打开「\(file.lastPathComponent)」", error.localizedDescription)
            }
        }
        return opened
    }

    private func openPanel(multiple: Bool, media: Bool = false, large: Bool = false) async -> [URL] {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = ImageFormat.types + (media ? ["cube","itx","3dl","csp","look","cc","ccc","cdl","spimtx","spi1d","spi3d","wav","aiff","aif","mp3","msh","abr","grd","ggr","pat","asl","acv","amp","alv","ahu","asv","act","ado","atn","json","csv","tsv","txt","icc","icm","xmp","dcp"].compactMap { UTType(filenameExtension: $0) } : [])
        if large { panel.allowedContentTypes = ["psd","psb","psdt","pdd"].compactMap { UTType(filenameExtension: $0) } }
        panel.allowsMultipleSelection = multiple
        panel.canChooseDirectories = false
        panel.prompt = "打开"
        guard await panel.beginSheetModal(for: window) == .OK else { return [] }
        return panel.urls
    }

    private func beginSave(_ name: String, _ size: Int, archive: Bool = false) async throws -> Bool {
        let filename = (name as NSString).lastPathComponent
        let ext = (filename as NSString).pathExtension.lowercased()
        guard (ImageFormat.supported + ["cube","itx","3dl","csp","look","cc","ccc","cdl","spimtx","spi1d","spi3d","icc","icm","svg", "pdf", "tif", "bin", "zip", "mp4","webm","msh","abr","grd","ggr","pat","asl","acv","amp","alv","ahu","asv","act","ado","atn","json","csv","tsv","xmp","dcp"]).contains(ext), let type = UTType(filenameExtension: ext) else {
            throw EditorError("无法保存此文件格式")
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = filename
        panel.allowedContentTypes = [type]
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        panel.prompt = "保存"
        guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return false }
        guard writer == nil else { throw EditorError("另一个文件正在保存") }
        writer = try ImageWriter(target: url, size: size, archive: archive)
        return true
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) async -> (Any?, String?) {
        do { return (try await dispatch(message), nil) }
        catch { return (nil, error.localizedDescription) }
    }

    private func dispatch(_ message: WKScriptMessage) async throws -> Any? {
        guard message.frameInfo.isMainFrame, message.webView === web,
              let value = message.body as? [String: Any], let action = value["action"] as? String else {
            throw EditorError("无效的文件请求")
        }
        switch action {
        case "updatesAtLaunch":
            let key = "PhotoSuperCheckUpdatesAtLaunch"
            if let enabled = value["enabled"] as? Bool { UserDefaults.standard.set(enabled, forKey: key) }
            return UserDefaults.standard.object(forKey: key) as? Bool ?? true
        case "updatePage":
            guard let page = URL(string: "https://github.com/RainbowLion0320/PhotoSuper/releases/latest"),
                  NSWorkspace.shared.open(page) else { throw EditorError("无法打开发行页面") }
        case "menuKeys":
            guard let keys = value["keys"] as? [String: [String: Any]], keys.count <= 2048 else {
                throw EditorError("快捷键设置无效")
            }
            applyMenuKeys(keys)
        case "ready":
            ready = true
            Task { await drainQueue() }
        case "segment":
            guard !segmenting else { throw EditorError("上一次主体识别尚未结束") }
            segmenting = true
            defer { segmenting = false }
            return try await VisionMasks.process(value)
        case "recovery": return try recovery.perform(value)
        case "clipboard": return try clipboard.perform(value)
        case "colorProfiles": return await colorCatalog.list()
        case "colorProfileChunk": return try colorCatalog.read(value)
        case "fontMissing":
            guard let name = value["name"] as? String, !name.isEmpty, name.utf16.count <= 127,
                  let characters = value["characters"] as? String, characters.utf16.count <= 8192,
                  let font = NSFont(name: name, size: 14), font.fontName == name else {
                throw EditorError("无法核对指定字体")
            }
            let supported = font.coveredCharacterSet
            var missing = ""
            for scalar in characters.unicodeScalars where !supported.contains(scalar) {
                missing.unicodeScalars.append(scalar)
            }
            return missing
        case "fontFaces":
            let names = NSFontManager.shared.availableFonts.filter { !$0.hasPrefix(".") }.sorted()
            guard let offset = value["offset"] as? Int, offset >= 0, offset <= names.count else {
                throw EditorError("字体列表已变化，请刷新")
            }
            let items: [[String: Any]] = names.dropFirst(offset).prefix(256).map { name in
                let font = NSFont(name: name, size: 14)
                return [
                    "name": name,
                    "family": font?.familyName ?? name,
                    "display": font?.displayName ?? name,
                    "style": font?.fontDescriptor.object(forKey: .face) as? String ?? "",
                    "italic": font?.fontDescriptor.symbolicTraits.contains(.italic) ?? false
                ]
            }
            return ["items": items, "total": names.count]
        case "fonts":
            return NSFontManager.shared.availableFonts.filter { !$0.hasPrefix(".") }.sorted()
        case "status":
            let title = String((value["title"] as? String ?? "").prefix(240))
            window.title = title.isEmpty || title == "PhotoSuper" ? "PhotoSuper" : title + " — PhotoSuper"
            window.isDocumentEdited = value["dirty"] as? Bool ?? window.isDocumentEdited
        case "recent":
            return try recent.handle(value["step"] as? String ?? "", value["token"] as? String)
        case "openRecent":
            let url = try recent.resolve(value["token"] as? String)
            pending.append((url, value["large"] as? Bool == true))
            return await drainQueue()
        case "open", "openLarge":
            let large = action == "openLarge"
            let urls = await openPanel(multiple: !large, large: large)
            guard !urls.isEmpty else { return false }
            pending += urls.map { ($0, large) }
            return await drainQueue()
        case "regionBatch":
            guard let writer, let token = value["token"] as? String, let file = largeReaders[token] else {
                throw EditorError("大文档或输出文件已关闭")
            }
            try writer.appendData(file.regionBatch(value))
        case "source", "copyRange", "releaseSource", "verifySource", "archiveDigest", "clearDigest":
            guard let token = value["token"] as? String, let file = largeReaders[token] else {
                throw EditorError("大文档已关闭，请重新打开")
            }
            if action == "releaseSource" { largeReaders.removeValue(forKey: token); return true }
            if action == "verifySource" { try file.validate(); return true }
            if action == "clearDigest" { file.clearDigest(); return true }
            guard let offset = value["offset"] as? Int, let count = value["count"] as? Int else {
                throw EditorError("请指定读取范围")
            }
            if action == "archiveDigest" {
                return try file.archiveDigest(offset, count, begin: value["begin"] as? Bool == true,
                                              end: value["end"] as? Bool == true)
            }
            if action == "source" {
                guard count <= 768 * 1024 else { throw EditorError("请求的区段过大") }
                return try file.readRange(offset, count).base64EncodedString()
            }
            guard let writer else { throw EditorError("没有等待保存的文件") }
            try writer.appendData(file.readRange(offset, count))
        case "read":
            if let reader { return try reader.next() }
            throw EditorError("没有等待读取的文件")
        case "beginArchive":
            guard writer == nil, let name = value["name"] as? String, name.lowercased().hasSuffix(".zip") else {
                throw EditorError("无法开始保存迁移包")
            }
            return try await beginSave(name, Int.max, archive: true)
        case "begin":
            guard writer == nil, let name = value["name"] as? String, let size = value["size"] as? Int else {
                throw EditorError("无法开始保存")
            }
            return try await beginSave(name, size)
        case "write":
            guard let writer, let chunk = value["chunk"] as? String else { throw EditorError("无法写入文件") }
            try writer.append(chunk)
        case "finishArchive":
            guard let writer, let size = value["size"] as? Int else { throw EditorError("没有等待保存的迁移包") }
            defer { self.writer = nil }
            try writer.finish(archiveSize: size)
        case "finish":
            guard let writer else { throw EditorError("没有等待保存的文件") }
            defer { self.writer = nil }
            try writer.finish()
            recent.remember(writer.target, exported: true)
        case "cancel":
            writer = nil
        default:
            throw EditorError("未知的文件请求")
        }
        return true
    }

    // Only load the local editor, including after a failed drop or a link click.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, url.isFileURL, url.standardizedFileURL == entry.standardizedFileURL,
              action.targetFrame?.isMainFrame == true else { return .cancel }
        return .allow
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo) async -> [URL]? {
        let urls = await openPanel(multiple: parameters.allowsMultipleSelection, media: true)
        return urls.isEmpty ? nil : urls
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async {
        showAlert("PhotoSuper", message)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo) async -> Bool {
        showAlert(message, "", ["确定", "取消"]) == .alertFirstButtonReturn
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo) async -> String? {
        let alert = NSAlert()
        alert.messageText = prompt
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.window.initialFirstResponder = field
        return alert.runModal() == .alertFirstButtonReturn ? field.stringValue : nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        ready = false
        largeReaders.removeAll()
        reader = nil
        writer = nil
        window.isDocumentEdited = false
        recovery.reset()
        showAlert("编辑器进程已停止", "重新载入后可在“文件 → 版本与恢复”中查看本机副本。保存副本之后的修改可能丢失。", ["重新载入"])
        web.loadFileURL(entry, allowingReadAccessTo: entry.deletingLastPathComponent())
    }

    @discardableResult
    func showAlert(_ title: String, _ detail: String, _ buttons: [String] = ["好"]) -> NSApplication.ModalResponse {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        buttons.forEach { alert.addButton(withTitle: $0) }
        return alert.runModal()
    }

    private func confirmClose() -> Bool {
        guard !closing, let window else { return true }
        if writer != nil || window.attachedSheet != nil {
            NSSound.beep()
            return false
        }
        guard window.isDocumentEdited else { return true }
        if showAlert("仍有文档尚未保存", "退出前建议逐个保存文档。自动恢复副本只记录最近一次成功备份的内容。",
                     ["返回编辑器", "仍然退出"]) == .alertSecondButtonReturn {
            closing = true
            return true
        }
        return false
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool { confirmClose() }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        confirmClose() ? .terminateNow : .terminateCancel
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
