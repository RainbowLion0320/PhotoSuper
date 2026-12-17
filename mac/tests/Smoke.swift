// Verify the actual WebKit bridge and disk transfers without showing a window,
// opening a file picker, or accessing any real source documents.
import AppKit
import WebKit

@main @MainActor
final class Smoke: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    private var web: WKWebView!
    private let input = Data((0..<(768 * 1024 * 2 + 35)).map { UInt8(truncatingIfNeeded: $0) })
    private let testBoard = NSPasteboard.withUniqueName()
    private lazy var clipboard = ImageClipboard(board: testBoard)
    private let colors = ColorCatalog()
    private var reader: ImageReader?
    private var writer: ImageWriter?
    private var ready = false
    private var savedCount = 0
    private lazy var recovery = RecoveryStore(root: directory.appendingPathComponent("Recovery"))
    private let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private var destination: URL { directory.appendingPathComponent("saved.psd") }

    static func main() {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let tests = Smoke()
        Task {
            do { try await tests.run() }
            catch { print("Test failure: \(error)"); exit(1) }
            print("✓ WKWebView opened and saved a multi-chunk file. Cancellation and partial writes preserved destination.")
            exit(0)
        }
        NSApp.run()
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) async -> (Any?, String?) {
        guard message.frameInfo.isMainFrame, message.webView === web,
              let value = message.body as? [String: Any], let action = value["action"] as? String else {
            return (nil, "Incorrect origin")
        }
        do {
            switch action {
            case "menuKeys":
                let keys = value["keys"] as? [String: [String: Any]]
                precondition(keys?["tone:curves"]?["key"] as? String == "Mod+M")
            case "ready": ready = true
            case "regionBatch":
                guard let file = reader, let writer, value["token"] as? String == "test" else {
                    throw EditorError("No stream")
                }
                try writer.appendData(file.regionBatch(value))
            case "source", "copyRange", "verifySource", "releaseSource":
                guard let file = reader, value["token"] as? String == "test" else { throw EditorError("No stream") }
                if action == "releaseSource" { reader = nil; return (true, nil) }
                if action == "verifySource" { try file.validate(); return (true, nil) }
                let bytes = try file.readRange(value["offset"] as! Int, value["count"] as! Int)
                if action == "source" { return (bytes.base64EncodedString(), nil) }
                try writer?.appendData(bytes)
            case "cancel": writer = nil
            case "read": return (try reader?.next(), nil)
            case "recovery": return (try recovery.perform(value), nil)
            case "clipboard": return (try clipboard.perform(value), nil)
            case "colorProfiles": return (await colors.list(),nil)
            case "colorProfileChunk": return (try colors.read(value),nil)
            case "segment": return (try await VisionMasks.process(value), nil)
            case "status": precondition(value["dirty"] is Bool && value["title"] is String)
            case "begin":
                guard let name = value["name"] as? String, let size = value["size"] as? Int else {
                    return (nil, "Missing file parameters")
                }
                if name == "cancel.psd" { return (false, nil) }
                writer = try ImageWriter(target: destination, size: size)
            case "write": try writer?.append(value["chunk"] as! String)
            case "finish":
                try writer?.finish()
                writer = nil
                savedCount += 1
            default: return (nil, "Unknown action")
            }
            return (true, nil)
        } catch { return (nil, error.localizedDescription) }
    }

    func run() async throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { testBoard.releaseGlobally(); try? FileManager.default.removeItem(at: directory) }
        let source = directory.appendingPathComponent("测试 '层'.psd")
        try input.write(to: source)
        reader = try ImageReader(url: source)
        guard try reader?.needsRegion() == false else { throw EditorError("Small file routed to region mode") }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "photoSuper")
        let bridge = try String(contentsOfFile: "mac/bridge.js", encoding: .utf8)
        config.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart,
                                                                forMainFrameOnly: true))
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 800), configuration: config)
        let entry = directory.appendingPathComponent("index.html")
        let page = """
        <!DOCTYPE html><meta charset="utf-8"><script>
        window.photoSuperOpen = async file => { window.received = file }
        window.photoSuperCommand = () => {}
        </script>
        """
        try page.write(to: entry, atomically: true, encoding: .utf8)
        web.loadFileURL(entry, allowingReadAccessTo: directory)
        for _ in 0..<150 where !ready { try await Task.sleep(nanoseconds: 100_000_000) }
        guard ready else { throw EditorError("No ready signal") }
        let script = """
        await photoSuperMac.status(name, true)
        await photoSuperMac.receive(name, type, size)
        if (!(received instanceof File) || received.name !== name || received.size !== size) return false
        if (!await photoSuperMac.save('ok.psd', received)) return false
        return !await photoSuperMac.save('cancel.psd', new Uint8Array([1,2,3]))
        """
        let result = try await web.callAsyncJavaScript(script,
            arguments: ["name": reader!.name, "type": reader!.mimeType, "size": reader!.size], in: nil, contentWorld: .page)
        guard result as? Bool == true, try Data(contentsOf: destination) == input else {
            throw EditorError("Round trip failed")
        }
        writer = try ImageWriter(target: destination, size: 8)
        try writer?.append(Data([1, 2, 3]).base64EncodedString())
        do {
            try writer?.finish()
            throw CocoaError(.fileWriteUnknown)
        } catch is EditorError {}
        writer = nil
        guard try Data(contentsOf: destination) == input,
              try FileManager.default.contentsOfDirectory(atPath: directory.path).count == 3 else {
            throw EditorError("Partial transfers must leave no temporary or overwritten files")
        }
        if CommandLine.arguments.count > 1 {
            let editor = URL(fileURLWithPath: CommandLine.arguments[1])
            ready = false
            web.configuration.userContentController.addUserScript(WKUserScript(source: """
                window.__testErrors = []
                addEventListener('error', e => window.__testErrors.push(e.message))
                addEventListener('unhandledrejection', e => window.__testErrors.push(String(e.reason)))
                """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            let start = ProcessInfo.processInfo.systemUptime
            web.loadFileURL(editor, allowingReadAccessTo: editor.deletingLastPathComponent())
            for _ in 0..<150 where !ready { try await Task.sleep(nanoseconds: 100_000_000) }
            let elapsed = ProcessInfo.processInfo.systemUptime - start
            print(String(format: "WebKit editor startup %.2f s", elapsed))
            let errors = try await web.evaluateJavaScript("window.__testErrors") as? [String]
            guard ready, errors?.isEmpty == true else {
                let state = try? await web.evaluateJavaScript(
                    "[document.readyState, document.title, typeof window.photoSuperOpen, document.querySelectorAll('#rows .layer').length].join(' / ')")
                let detail = (errors ?? []).joined(separator: ", ")
                throw EditorError("Editor failed to start (\(String(describing: state))): " +
                                  (detail.isEmpty ? "no ready signal" : detail))
            }
            let spaces = """
            const q=s=>document.querySelector(s)
            const cmd=window.photoSuperCommand
            await cmd('shortcuts')
            if(document.querySelectorAll('#keyList button').length<500) throw Error('Missing key bindings')
            q('#keyRecord').click()
            if(!window.photoSuperCaptureKey('Mod+Alt+M')||!q('#keyRecord').textContent.includes('M'))
                throw Error('Capture from native menu failed')
            q('#modal .cancel').click()
            await cmd('workspace:use:paint')
            if(q('#desk').dataset.columns!=='2'||q('#tools [data-group]').dataset.group!=='brush')
                throw Error('Painting layout failed')
            await cmd('workspace:group:top:float')
            if(!q('.wsGroup[data-position=float]'))throw Error('Undock failed')
            await cmd('workspace:new')
            q('#modal [name=name]').value='Studio 尚'
            q('#modal .primary').click()
            await new Promise(done=>setTimeout(done,80))
            await cmd('workspace:use:basic')
            await cmd('workspace:use:my0')
            const prefs=JSON.parse(localStorage.getItem('PhotoSuper.Workspace.1'))
            if(prefs.draft.top.mode!=='float'||prefs.custom[0].name!=='Studio 尚'||document.querySelector('.tab.active').innerText.includes('•'))
                throw Error('Custom workspace failed')
            await cmd('workspace:use:basic')
            return !q('.wsGroup[data-position=float]')&&!window.__testErrors.length
            """
            let spacesOK = try await web.callAsyncJavaScript(spaces, arguments: [:], in:nil, contentWorld:.page)
            guard spacesOK as? Bool == true else { throw EditorError("Custom workspace failed") }
            print("✓ WebKit saved a two-column workspace, floated the palette group and restored defaults.")
            let views = """
            const q=s=>document.querySelector(s)
            const cmd=window.photoSuperCommand
            const wait=async check=>{
                for(let i=0;i<100;i++){
                    if(check())return
                    await new Promise(done=>setTimeout(done,40))
                }
                throw Error('Views timed out: '+q('.docView:not(.active) .viewNotice')?.textContent+
                    ' '+window.__testErrors.join(' '))
            }
            await cmd('arrange:detail')
            await wait(()=>q('.docView:not(.active) .viewPortion')?.hidden===false)
            const size=q('.docView:not(.active) .viewCopy').width
            if(size<60)throw Error('Overview empty')
            await cmd('fit')
            await cmd('arrange:saved')
            const picker=q('.docView:not(.active) [data-pane-action=compare]')
            picker.value='difference'
            picker.dispatchEvent(new Event('change',{bubbles:true}))
            const label=()=>q('.docView:not(.active) .viewNotice').textContent
            await wait(()=>label().includes('无可见差异'))
            q('#rows .layer:first-child [data-action^=eye-]').click()
            await wait(()=>label().includes('个差异像素'))
            await cmd('undo')
            await wait(()=>label().includes('无可见差异'))
            await cmd('arrange:single')
            return !q('.docView')&&!!q('#workspace #picture')&&!window.__testErrors.length
            """
            let viewsOK = try await web.callAsyncJavaScript(views, arguments: [:], in:nil, contentWorld:.page)
            guard viewsOK as? Bool == true else { throw EditorError("Tiled display failed") }
            print("✓ WebKit showed a second view, found changes and reported zero differing pixels after undo.")
            let exercise = """
            await window.photoSuperCommand('fit')
            const canvas = document.querySelector('#picture')
            const frame = canvas?.getBoundingClientRect()
            const rows = [...document.querySelectorAll('#rows .layer .name')].map(el => el.textContent)
            if (!canvas || frame.width < 100 || frame.height < 100 || getComputedStyle(canvas).visibility !== 'visible' ||
                !rows.length || !document.title.startsWith('Dolomiti.psd')) return false
            const preview = document.createElement('canvas')
            preview.width = preview.height = 16
            const g = preview.getContext('2d')
            g.drawImage(canvas, 0, 0, 16, 16)
            if (new Set(new Uint32Array(g.getImageData(0, 0, 16, 16).data.buffer)).size < 16) return false
            const installed = await window.photoSuperMac.colorProfiles()
            if (!Array.isArray(installed) || installed.some(item=>item.path || item.name.includes('/')))
                throw Error('Unexpected color catalog')
            const local = installed.find(item=>item.group==='macOS' && item.mode==='RGB')
            if (local) {
                const f = await window.photoSuperMac.colorProfile(local)
                const mark = String.fromCharCode(...new Uint8Array(await f.slice(36,40).arrayBuffer()))
                if (mark!=='acsp' || f.size!==local.size) throw Error('Local ICC transfer failed')
            }
            await window.photoSuperCommand('profile:assign')
            if (!document.querySelector('#modal [data-local-profiles]')) throw Error('Local profile selector missing')
            const target = document.querySelector('#modal [name=target]')
            target.value = 'display-p3'
            target.dispatchEvent(new Event('input', {bubbles:true}))
            if (document.querySelector('#modal .primary').disabled)
                throw Error('WebKit ICC module: '+document.querySelector('#formerror').textContent)
            document.querySelector('#modal .primary').click()
            await Promise.resolve()
            if (!document.querySelector('#iccSpace').textContent.includes('Display P3')) return false
            await window.photoSuperCommand('profile:gamut')
            if (!document.querySelector('#iccSpace').textContent.includes('色域警告')) return false
            await window.photoSuperCommand('profile:gamut')
            await window.photoSuperCommand('fileInfo')
            const title=document.querySelector('#fi-title')
            title.value='晨光 · 主稿'
            title.dispatchEvent(new Event('input',{bubbles:true}))
            document.querySelector('[data-star="4"]').click()
            document.querySelector('[data-review]').click()
            if(!document.querySelector('.fiReview').textContent.includes(title.value))throw Error('Missing metadata review')
            document.querySelector('#modal .primary').click()
            await Promise.resolve()
            await window.photoSuperCommand('tool-note')
            canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:frame.x+40,clientY:frame.y+40}))
            const note=document.querySelector('#noteMessage')
            if(!note)throw Error('Note placement failed')
            note.value='检查峰顶'
            note.dispatchEvent(new Event('change',{bubbles:true}))
            await window.photoSuperCommand('tool-sampler')
            canvas.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,clientX:frame.x+95,clientY:frame.y+30}))
            await window.photoSuperCommand('analysis:record')
            document.querySelector('#modal .primary').click()
            await Promise.resolve()
            if(!document.querySelector('[data-analysis-log]'))throw Error('Measurement not recorded')
            await window.photoSuperCommand('tool-move')
            await window.photoSuperCommand('analysis:close')
            window.__expectedLayers = rows
            window.__previousTabs = document.querySelectorAll('#tabs .tab').length
            await window.photoSuperCommand('save')
            return window.__testErrors.length === 0
            """
            let saved = try await web.callAsyncJavaScript(exercise, arguments: [:], in: nil, contentWorld: .page)
            let psd = try Data(contentsOf: destination)
            guard saved as? Bool == true, savedCount == 2, psd.count > 26,
                  psd.prefix(6) == Data([56, 66, 80, 83, 0, 1]) else {
                throw EditorError("The sample canvas, layer panel or PSD save did not pass")
            }
            reader = try ImageReader(url: destination)
            let reopen = """
            await window.photoSuperMac.receive(name, type, size)
            if (!document.querySelector('#iccSpace').textContent.includes('Display P3')) return false
            await window.photoSuperCommand('fileInfo')
            if(document.querySelector('#fi-title').value!=='晨光 · 主稿' ||
               document.querySelector('#fi-rating').dataset.value!=='4' ||
               !document.querySelector('.fiNotifications').textContent.includes('IPTC ✓'))throw Error('File info was lost')
            document.querySelector('#modal .cancel').click()
            await window.photoSuperCommand('analysis:notes')
            if(document.querySelector('#noteMessage')?.value!=='检查峰顶')throw Error('Lost annotation')
            await window.photoSuperCommand('analysis:info')
            if(!document.querySelector('.measureRow'))throw Error('Lost sampler')
            await window.photoSuperCommand('analysis:log')
            if(!document.querySelector('[data-analysis-log]'))throw Error('Lost measurement')
            await window.photoSuperCommand('analysis:close')
            const layers = [...document.querySelectorAll('#rows .layer .name')].map(el => el.textContent)
            if (document.querySelectorAll('#tabs .tab').length !== window.__previousTabs + 1 ||
                !document.title.startsWith(name) || JSON.stringify(layers) !== JSON.stringify(window.__expectedLayers)) return false
            await window.photoSuperCommand('save')
            return window.__testErrors.length === 0
            """
            let reopened = try await web.callAsyncJavaScript(reopen,
                arguments: ["name": reader!.name, "type": reader!.mimeType, "size": reader!.size], in: nil, contentWorld: .page)
            guard reopened as? Bool == true, savedCount == 3, try Data(contentsOf: destination) == psd else {
                throw EditorError("Reopening the actual sample changed its visible layers or original PSD bytes")
            }
            print("✓ WebKit rendered layers and an ICC gamut overlay, saved XMP, IPTC, a note, a sample and a measurement, reopened them and saved identical bytes.")
            // The recovery bridge must never ask for a path or mutate the saved file.
            // Reopen a named version in a fresh tab and compare the exact native bytes.
            let checkpoint = """
            const q=s=>document.querySelector(s), mac=window.photoSuperMac
            await window.photoSuperCommand('newLayer')
            const count=document.querySelectorAll('#rows .layer').length
            await window.photoSuperCommand('checkpoint')
            q('.saveRevision input').value='恢复 · 测试'
            q('[data-capture]').click()
            for(let i=0;i<600&&!q('.revDetail [data-restore]');i++){
              if(q('.revAlert.bad'))throw Error(q('.revAlert.bad').textContent)
              await new Promise(r=>setTimeout(r,50))
            }
            const [m]=await mac.recovery('list')
            if(!m || m.label!=='恢复 · 测试' || m.size<768*1024)throw Error('Missing recovery entry')
            const bytes=await mac.readRecovery(m.id,m.size)
            if(String.fromCharCode(...bytes.slice(0,4))!=='8BPS')throw Error('Recovery header')
            let refused=false
            try{await mac.recovery('load',{id:'../not-a-version'})}catch{refused=true}
            if(!refused)throw Error('Recovery accepted a path')
            const bad={...m,id:'24868613-c79c-4747-960c-34590b10fcbc',hash:'0'.repeat(64)}
            refused=false
            try{await mac.writeRecovery(bad,bytes.subarray(0,64))}catch{refused=true}
            if(!refused || (await mac.recovery('list')).length!==1)throw Error('Recovery short write accepted')
            q('.revDetail [data-restore]').click()
            for(let i=0;i<600&&q('.recoveryPanel');i++){
              if(q('.revAlert.bad'))throw Error(q('.revAlert.bad').textContent)
              await new Promise(r=>setTimeout(r,50))
            }
            if(document.querySelectorAll('#rows .layer').length!==count||!document.title.includes('恢复 · 测试'))
              throw Error('Wrong revision')
            await mac.recovery('remove',{ids:[m.id]})
            if((await mac.recovery('list')).length!==0)throw Error('Remove failed')
            await mac.recovery('configure',{enabled:false})
            if(await mac.recovery('enabled'))throw Error('Pause failed')
            await mac.recovery('configure',{enabled:true})
            return m.worker?'worker':'direct'
            """
            let backend = try await web.callAsyncJavaScript(checkpoint, arguments: [:], in: nil, contentWorld: .page)
            guard let implementation = backend as? String, try Data(contentsOf: destination) == psd else {
                throw EditorError("Named snapshot affected the original save")
            }
            print("✓ WebKit recovered a named version using \(implementation) save, rejected a truncated version and kept the source intact.")
            let clip = """
            await window.photoSuperCommand('clip:merged')
            const before = document.querySelectorAll('#rows .layer').length
            await window.photoSuperCommand('clip:inPlace')
            const after = document.querySelectorAll('#rows .layer').length
            await window.photoSuperCommand('undo')
            return after === before+1 && document.querySelectorAll('#rows .layer').length===before
            """
            let worked = try await web.callAsyncJavaScript(clip, arguments: [:], in: nil, contentWorld: .page)
            guard worked as? Bool == true, let png = testBoard.data(forType: .png), png.count > 100 else {
                throw EditorError("Internal copy or paste failed")
            }
            testBoard.clearContents()
            testBoard.setData(png, forType: .png)
            let other = """
            const pic = await window.photoSuperMac.pasteImage()
            return pic.type==='image/png' && pic.size===expected
            """
            let received = try await web.callAsyncJavaScript(other, arguments: ["expected": png.count],
                                                              in: nil, contentWorld: .page)
            guard received as? Bool == true else { throw EditorError("External paste failed") }
            _ = try clipboard.perform(["step":"start", "size":100])
            do {
                _ = try clipboard.perform(["step":"commit"])
                throw CocoaError(.fileWriteUnknown)
            } catch is EditorError {}
            guard testBoard.data(forType:.png) == png else { throw EditorError("Clipboard was cleared on failure") }
            print("✓ WebKit copied and pasted with a private NSPasteboard, undid the edit and read an external PNG.")
            if CommandLine.arguments.count > 2 {
                let subject = URL(fileURLWithPath: CommandLine.arguments[2])
                reader = try ImageReader(url: subject)
                let selectScript = """
                await window.photoSuperMac.receive(name, type, size)
                await window.photoSuperCommand('sel:subject')
                const report = document.querySelector('#toast').textContent
                if (!report.includes('Vision') || !document.querySelector('#ants path')) return report
                await window.photoSuperCommand('mask')
                if (!document.querySelector('.layer .mask')) return 'Missing mask'
                await window.photoSuperCommand('save')
                return window.__testErrors.join(' ')
                """
                let result = try await web.callAsyncJavaScript(selectScript,
                    arguments: ["name": reader!.name, "type": reader!.mimeType, "size": reader!.size],
                    in: nil, contentWorld: .page)
                guard let problem = result as? String, problem.isEmpty, savedCount == 4
                  else { throw EditorError("Vision mask failed \(String(describing: result))") }
                if CommandLine.arguments.count > 3 {
                    try FileManager.default.copyItem(at: destination, to: URL(fileURLWithPath: CommandLine.arguments[3]))
                }
                print("✓ WebKit loaded a test image, selected the foreground with Vision and saved a masked PSD.")
            }
            if CommandLine.arguments.count > 4 {
                reader = try ImageReader(url: URL(fileURLWithPath: CommandLine.arguments[4]))
                let script = """
                const q = s => document.querySelector(s)
                const wait = async test => {
                    for (let i = 0; i < 600; i++) {
                        if (test()) return
                        if (q('#rawStatus.warn')) throw Error(q('#rawStatus').textContent)
                        await new Promise(resolve => setTimeout(resolve, 100))
                    }
                    throw Error(q('#rawStatus')?.textContent || 'No RAW panel')
                }
                const request = window.photoSuperMac.receive(name, type, size)
                await wait(() => q('#rawOpen:enabled'))
                q('#rawEmbed').click()
                const exposure = () => q('[data-param="exposure"] input[type="number"]')
                exposure().value = '0.38'
                exposure().dispatchEvent(new Event('change', {bubbles:true}))
                q('#rawOpen').click()
                await wait(() => !q('#rawEditor'))
                await request
                if (!q('.tab.active').innerText.includes('16')) return 'Missing high depth tab'
                await window.photoSuperCommand('save')
                const edit = window.photoSuperCommand('smart-edit')
                await wait(() => q('#rawOpen:enabled'))
                if (+exposure().value !== 0.38) return 'Missing RAW settings'
                q('#rawEditor [data-raw="cancel"]').click()
                await edit
                return window.__testErrors.join(' ')
                """
                let result = try await web.callAsyncJavaScript(script,
                    arguments: ["name": reader!.name, "type": reader!.mimeType, "size": reader!.size],
                    in: nil, contentWorld: .page)
                guard let failure = result as? String, failure.isEmpty, savedCount == 5
                  else { throw EditorError("RAW panel failed \(String(describing: result))") }
                if CommandLine.arguments.count > 5 {
                    try FileManager.default.copyItem(at: destination, to: URL(fileURLWithPath: CommandLine.arguments[5]))
                }
                print("✓ WebKit developed a camera RAW as a 16-bit PSB smart object and reopened its exposure controls.")
            }
            let beforePDF = savedCount
            let savePDF = """
            const q=s=>document.querySelector(s)
            await window.photoSuperCommand('new')
            q('#modal [name=w]').value='72'
            q('#modal [name=h]').value='48'
            q('#modal [name=depth]').value='16'
            q('#modal .primary').click()
            await Promise.resolve()
            await window.photoSuperCommand('pdf')
            if(q('#modal [name=source]')?.value!=='layers')throw Error('Missing PDF options')
            const panel=q('#modal form')
            if(!panel.checkValidity())throw Error('Invalid PDF option '+panel.querySelector(':invalid')?.name)
            await panel.onsubmit({preventDefault(){}})
            if(q('#formerror').textContent)throw Error(q('#formerror').textContent)
            return !q('#modal[open]') && !window.__testErrors.length
            """
            let pdfOK = try await web.callAsyncJavaScript(savePDF, arguments: [:], in: nil, contentWorld: .page)
            let pdfFile = directory.appendingPathComponent("印刷.pdf")
            guard pdfOK as? Bool == true, savedCount == beforePDF + 1,
                  try Data(contentsOf: destination).starts(with: Data("%PDF-".utf8))
              else { throw EditorError("Unable to write the PDF") }
            try FileManager.default.copyItem(at: destination, to: pdfFile)
            reader = try ImageReader(url: pdfFile)
            let loadPDF = """
            const q=s=>document.querySelector(s)
            const task=window.photoSuperMac.receive(name,type,size)
            for(let i=0;i<200&&!q('#modal[open] [data-dimensions]')?.textContent;i++)
                await new Promise(r=>setTimeout(r,50))
            const mode=q('#modal [name=mode]')
            if(mode?.value!=='layers'||!q('[data-dimensions]')?.textContent.includes('72 × 48'))
              throw Error(q('#formerror')?.innerText||q('#toast')?.innerText||'No PDF layers')
            mode.value='page'
            mode.dispatchEvent(new Event('input',{bubbles:true}))
            for(let i=0;i<200&&!q('[data-dimensions]')?.textContent?.includes('144 × 96');i++)
                await new Promise(r=>setTimeout(r,50))
            const preview=q('.pdfLoad .proofImage canvas')
            if(preview?.width!==144||preview.height!==96)throw Error('PDF raster dimensions mismatch')
            mode.value='layers'
            mode.dispatchEvent(new Event('input',{bubbles:true}))
            await q('#modal form').onsubmit({preventDefault(){}})
            if(q('#formerror').textContent)throw Error(q('#formerror').textContent)
            await task
            return q('.tab.active').textContent.includes('16') && q('header [data-action=save]').textContent.includes('PDF')
                && !window.__testErrors.length
            """
            let readOK = try await web.callAsyncJavaScript(loadPDF,
                arguments: ["name": reader!.name, "type": reader!.mimeType, "size": reader!.size],
                in: nil, contentWorld: .page)
            guard readOK as? Bool == true else { throw EditorError("PDF did not reopen as layered") }
            print("✓ WebKit wrote a layered 16-bit PDF, rendered it at 144 ppi and reopened the original layers.")
            let saveEPS = """
            const q=s=>document.querySelector(s)
            await window.photoSuperCommand('eps')
            const panel=q('#modal form')
            const choose=(k,v)=>{
                const field=panel.elements[k]
                field.value=v
                field.dispatchEvent(new Event('input',{bubbles:true}))
            }
            choose('format','dcs2')
            choose('encoding','ascii85')
            if(!q('#modal .primary').disabled)throw Error('Missing conversion consent')
            panel.elements.convert.click()
            await q('[data-proof-check]').onclick()
            if(!q('[data-ink=total]'))throw Error(q('#formerror')?.textContent||'No CMYK proof')
            q('[data-ink=total]').click()
            if(!q('[data-proof-info]')?.textContent.includes('CMYK'))throw Error('No ink stats')
            await panel.onsubmit({preventDefault(){}})
            if(q('#formerror').textContent)throw Error(q('#formerror').textContent)
            return !q('#modal[open]') && !window.__testErrors.length
            """
            let epsOK = try await web.callAsyncJavaScript(saveEPS, arguments: [:], in: nil, contentWorld: .page)
            let epsFile = directory.appendingPathComponent("分色.dcs")
            guard epsOK as? Bool == true, savedCount == beforePDF + 2,
                  try Data(contentsOf: destination).starts(with: [0xc5, 0xd0, 0xd3, 0xc6])
              else { throw EditorError("Unable to write separations") }
            try FileManager.default.copyItem(at: destination, to: epsFile)
            reader = try ImageReader(url: epsFile)
            let readEPS = """
            await window.photoSuperMac.receive(name,type,size)
            return document.querySelector('.tab.active').textContent.includes('CMYK/8') && !window.__testErrors.length
            """
            let epsReadOK = try await web.callAsyncJavaScript(readEPS,
                arguments: ["name": reader!.name, "type": reader!.mimeType, "size": reader!.size],
                in: nil, contentWorld: .page)
            guard epsReadOK as? Bool == true else { throw EditorError("DCS plates did not reopen") }
            print("✓ WebKit checked total process ink and reopened ASCII85 DCS 2.0 plates from the native save panel.")
            let beforeStyle = savedCount
            let styles = """
            const q=s=>document.querySelector(s)
            const settle=()=>new Promise(done=>setTimeout(done,65))
            await window.photoSuperCommand('new')
            q('#modal [name=w]').value='120'
            q('#modal [name=h]').value='80'
            q('#modal .primary').click()
            await settle()
            await window.photoSuperCommand('styles')
            q('.fxPanel .fxRow[data-kind=dropShadow] [data-check]').click()
            q('.fxPanel [data-do=duplicate]').click()
            const field=q('.fxPanel [data-for=size]')
            field.value='19'
            field.dispatchEvent(new Event('input',{bubbles:true}))
            q('.fxPanel [data-do=up]').click()
            q('.fxPanel [data-commit]').click()
            await settle()
            if(document.querySelectorAll('.fxChildren .fxChild').length!==2)
               throw Error(q('.fxPanel .warn')?.textContent||'Missing shadow list')
            await window.photoSuperCommand('style:library')
            const source=q('.fxLibrary [name=library]')
            source.value='document'
            source.dispatchEvent(new Event('change',{bubbles:true}))
            await settle()
            q('.fxLibrary [data-preset]').click()
            await q('.fxLibrary [data-save-asl]').onclick()
            if(q('.fxLibrary .warn:not([hidden])'))throw Error(q('.fxLibrary .warn').textContent)
            q('.fxLibrary [data-commit]').click()
            await settle()
            return !q('dialog[open]')&&!window.__testErrors.length
            """
            let styleOK = try await web.callAsyncJavaScript(styles, arguments: [:], in: nil, contentWorld: .page)
            guard styleOK as? Bool == true, savedCount == beforeStyle + 1,
                  try Data(contentsOf: destination).starts(with: [0,2,56,66,83,76,0,3])
              else { throw EditorError("Style export failed") }
            print("✓ WebKit reordered two live shadows, extracted ASL, and applied the style again.")
            let tone = """
            const q=s=>document.querySelector(s)
            const settle=()=>new Promise(done=>setTimeout(done,100))
            await window.photoSuperCommand('histogram')
            await settle()
            if (!q('#histogramWindow[aria-busy=false] .histStats b')) throw Error('Missing histogram')
            q('#histogramWindow [data-close]').click()
            await window.photoSuperCommand('tone:curves')
            const field=(key,value)=>{
                const el=q('.tonePanel [name='+key+']')
                el.value=value
                el.dispatchEvent(new Event('input',{bubbles:true}))
            }
            await settle()
            q('.curvesPanel [data-channel=red]').click()
            q('.curvesPanel [data-kind=pencil]').click()
            field('curveX',93)
            field('curveY',157)
            await q('.tonePanel [data-save]').onclick()
            if(q('.toneHint.issue'))throw Error(q('.toneHint.issue').textContent)
            q('.tonePanel [data-commit]').click()
            await settle()
            await window.photoSuperCommand('editAdjustment')
            q('.curvesPanel [data-channel=red]').click()
            field('curveX',93)
            if(q('.tonePanel [name=curveY]').value!=='157')throw Error('Lost pencil table')
            q('.tonePanel .actions [data-dismiss]').click()
            await settle()
            return !q('dialog[open]')&&!window.__testErrors.length
            """
            let toneOK = try await web.callAsyncJavaScript(tone, arguments: [:], in: nil, contentWorld: .page)
            let map = try Data(contentsOf: destination)
            guard toneOK as? Bool == true, savedCount == beforeStyle + 2,
                  map.count == 1024, map[256 + 93] == 157 else { throw EditorError("Tone export failed") }
            print("✓ WebKit calculated a histogram, edited a pencil curve, exported AMP and reopened the curve.")
            let lut = """
            const q=s=>document.querySelector(s)
            const settle=()=>new Promise(done=>setTimeout(done,50))
            await window.photoSuperCommand('tone:color lookup')
            q('.lookupPanel [data-preset=spruce]').click()
            q('.lookupPanel [name=dither]').click()
            q('.lookupPanel [data-commit]').click()
            await settle()
            await window.photoSuperCommand('editAdjustment')
            if(q('.lookupPanel [name=dither]').checked ||
                q('.lookupPanel [name=tableOrder]').value!=='bgr')throw Error('Lookup changed')
            q('.lookupPanel .actions [data-dismiss]').click()
            await settle()
            await window.photoSuperCommand('lutExport')
            q('.lutExport [name=grid]').value='9'
            await q('.lutExport [data-test]').onclick()
            if(!q('.lutMetrics'))throw Error(q('#formerror').textContent || 'Missing LUT measurements')
            await q('#modal form').onsubmit({preventDefault(){}})
            await settle()
            return !q('dialog[open]')&&!window.__testErrors.length
            """
            let lutOK = try await web.callAsyncJavaScript(lut, arguments: [:], in: nil, contentWorld: .page)
            guard lutOK as? Bool == true, savedCount == beforeStyle + 3,
                  try String(contentsOf: destination, encoding: .utf8).contains("LUT_3D_SIZE 9")
              else { throw EditorError("Lookup export failed") }
            print("✓ WebKit reopened a color lookup, baked a pencil curve with it, and measured a CUBE round trip.")
            let hue = """
            const q=s=>document.querySelector(s)
            const settle=()=>new Promise(done=>setTimeout(done,70))
            await window.photoSuperCommand('tone:hue/saturation')
            q('.huePanel [data-zone=reds]').click()
            const set=(field,value,event)=>{
                const el=q('.huePanel [name="'+field+'"]')
                el.value=value
                el.dispatchEvent(new Event(event,{bubbles:true}))
            }
            set('d',63,'change')
            set('reds.hue',-27,'input')
            await q('.huePanel [data-save]').onclick()
            if(q('.hueTip.invalid'))throw Error(q('.hueTip.invalid').textContent)
            q('.huePanel [data-commit]').click()
            await settle()
            await window.photoSuperCommand('editAdjustment')
            q('.huePanel [data-zone=reds]').click()
            if(q('.huePanel [name=d]').value!=='63')throw Error('Range changed')
            q('.huePanel .actions [data-dismiss]').click()
            await settle()
            return !q('dialog[open]')&&!window.__testErrors.length
            """
            let hueOK = try await web.callAsyncJavaScript(hue, arguments: [:], in: nil, contentWorld: .page)
            let hueData = try Data(contentsOf: destination)
            guard hueOK as? Bool == true, savedCount == beforeStyle + 4, hueData.count == 100,
                  Array(hueData[22...25]) == [0,63,255,229] else {
                let errors = try? await web.evaluateJavaScript("window.__testErrors.join(', ')")
                throw EditorError("AHU export failed (\(String(describing: hueOK)), saves \(savedCount-beforeStyle), bytes \(hueData.count), \(Array(hueData.dropFirst(22).prefix(4))), \(String(describing: errors)))")
            }
            print("✓ WebKit wrote AHU, edited a hue range across red and reopened the adjustment.")
            let ramp = """
            const q=s=>document.querySelector(s)
            const settle=()=>new Promise(done=>setTimeout(done,80))
            await window.photoSuperCommand('tone:gradient map')
            q('.mapPanel [name=count]').value='4'
            await q('.mapPanel [data-sample]').onclick()
            if(q('.mapPanel .invalid'))throw Error(q('.mapPanel [data-instruction]').textContent)
            q('.mapPanel [data-ramp="5"]').click()
            q('.mapPanel [name=reverse]').click()
            await q('.mapPanel [data-rampact=export]').onclick()
            q('.mapPanel [data-commit]').click()
            await settle()
            await window.photoSuperCommand('editAdjustment')
            if(document.querySelectorAll('.mapPanel .pin.bottom').length!==4||
               !q('.mapPanel [name=reverse]').checked)throw Error('Map stops changed')
            q('.mapPanel .actions [data-dismiss]').click()
            await settle()
            return !q('dialog[open]')&&!window.__testErrors.length
            """
            let rampOK = try await web.callAsyncJavaScript(ramp, arguments: [:], in: nil, contentWorld: .page)
            let grd = try Data(contentsOf: destination)
            guard rampOK as? Bool == true, savedCount == beforeStyle + 5,
                  grd.starts(with: [56,66,71,82,0,5]) else { throw EditorError("GRD export failed") }
            print("✓ WebKit extracted a tonal ramp, saved GRD and reopened a reversed four-stop gradient map.")
            if CommandLine.arguments.count > 14 {
                let folder = URL(fileURLWithPath: CommandLine.arguments[10])
                let file = try ImageReader(url: folder.appendingPathComponent("variables.psd"))
                reader = file
                let pictures = try ["port", "hill", "snow"].map { key in
                    try Data(contentsOf:folder.appendingPathComponent(key + ".png")).base64EncodedString()
                }
                let testVariables = """
                const q=s=>document.querySelector(s)
                const wait=async check=>{
                    const until=Date.now()+20000
                    while(Date.now()<until){
                        if(check())return
                        if(q('#formerror')?.textContent)throw Error(q('#formerror').textContent)
                        await new Promise(done=>setTimeout(done,45))
                    }
                    throw Error(q('.vStatus')?.textContent||'Data sets timed out')
                }
                await window.photoSuperMac.receive(name,type,size)
                await window.photoSuperCommand('variables:apply')
                await wait(()=>q('.vStatus')?.textContent.includes('缺少'))
                const transfer=new DataTransfer()
                for(const [i,bytes] of pictures.entries()){
                    const data=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))
                    transfer.items.add(new File([data],['port','hill','snow'][i]+'.png',{type:'image/png'}))
                }
                const picker=q('[data-pictures]')
                picker.files=transfer.files
                picker.dispatchEvent(new Event('change',{bubbles:true}))
                await wait(()=>q('.vStatus')?.textContent.includes('预览 · Porto'))
                q('[data-vrow="1"] td[data-cell="0"]').click()
                await wait(()=>q('.vStatus')?.textContent.includes('预览 · Nara'))
                q('#modal .primary').click()
                await wait(()=>!q('dialog[open]'))
                await window.photoSuperCommand('variables:sets')
                if(q('.variablePanel [name=value0]').value!=='Porto')throw Error('Variable changed')
                q('[data-var=csv]').click()
                await q('.variablePanel').onclick({target:q('[data-var=write]')})
                q('#modal .actions .cancel').click()
                await wait(()=>!q('dialog[open]'))
                return window.__testErrors.join(' ')
                """
                let variablesOK = try await web.callAsyncJavaScript(testVariables, arguments: [
                    "name":file.name, "type":file.mimeType, "size":file.size, "pictures":pictures
                ], in:nil, contentWorld:.page)
                guard let issues = variablesOK as? String, issues.isEmpty, savedCount == beforeStyle + 6,
                      try String(contentsOf: destination,encoding:.utf8).contains("Ushuaia")
                      else { throw EditorError("Data set CSV export failed") }
                let saveVariables = """
                const q=s=>document.querySelector(s)
                await window.photoSuperCommand('save')
                if(q('#modal[open] .primary'))q('#modal .primary').click()
                for(let i=0;i<300&&q('dialog[open]');i++)await new Promise(done=>setTimeout(done,45))
                return window.__testErrors.join(' ')
                """
                let savedVariables = try await web.callAsyncJavaScript(saveVariables, arguments: [:], in:nil, contentWorld:.page)
                guard let errors = savedVariables as? String, errors.isEmpty, savedCount == beforeStyle + 7,
                      try Data(contentsOf:destination).starts(with:[56,66,80,83,0,1])
                      else { throw EditorError("Data set PSD export failed") }
                try FileManager.default.copyItem(at: destination, to: URL(fileURLWithPath: CommandLine.arguments[14]))
                print("✓ WebKit switched data sets, resolved local assets and exported CSV and layered PSD.")
            }
            if CommandLine.arguments.count > 9 {
                let file = try ImageReader(url: URL(fileURLWithPath: CommandLine.arguments[8]))
                reader = file
                let beforeAlign = savedCount
                let photos = """
                const q=s=>document.querySelector(s)
                const wait=async check=>{
                    for(let i=0;i<300;i++){
                        if(check())return
                        await new Promise(done=>setTimeout(done,50))
                    }
                    throw Error(q('#formerror')?.textContent||q('[data-photo-status]')?.textContent||'Alignment timed out')
                }
                await window.photoSuperMac.receive(name,type,size)
                await window.photoSuperCommand('autoAlign')
                const reference=q('.photoPanel [name=reference]')
                reference.value='1'
                reference.dispatchEvent(new Event('input',{bubbles:true}))
                q('.photoPanel [name=blend]').click()
                await wait(()=>q('[data-photo-summary]')?.textContent)
                const status=q('[data-photo-summary]').textContent
                if(!status.includes('640 × 260')||!status.includes('3 张蒙版')||!status.includes('2 个调整层'))throw Error(status)
                q('#modal .primary').click()
                await wait(()=>!q('dialog[open]'))
                if(document.querySelectorAll('.layer').length!==5)throw Error('Missing masks or curves')
                await window.photoSuperCommand('save')
                if(q('#modal[open] .primary'))q('#modal .primary').click()
                await wait(()=>!q('dialog[open]'))
                return window.__testErrors.join(' ')
                """
                let alignOK = try await web.callAsyncJavaScript(photos, arguments: [
                    "name":file.name, "type":file.mimeType, "size":file.size
                ], in:nil, contentWorld:.page)
                guard let issues = alignOK as? String, issues.isEmpty, savedCount == beforeAlign + 1,
                    try Data(contentsOf:destination).starts(with:[56,66,80,83,0,1])
                    else { throw EditorError("Auto-align failed") }
                try FileManager.default.copyItem(at: destination, to: URL(fileURLWithPath: CommandLine.arguments[9]))
                print("✓ WebKit aligned three exposures, generated masks and clipped curves, and saved a PSD.")
            }
            if CommandLine.arguments.count > 11 {
                let beforeHDR = savedCount
                let folder = URL(fileURLWithPath: CommandLine.arguments[10])
                let photos = try [0, 2, 4, 6, 8].map { n in
                    try Data(contentsOf: folder.appendingPathComponent("ev-\(n).png")).base64EncodedString()
                }
                let program = """
                const q=s=>document.querySelector(s)
                const wait=async check=>{
                    const until=Date.now()+26000
                    while(Date.now()<until){
                        if(check())return
                        if(q('#formerror')?.textContent||window.__testErrors.length)
                            throw Error(q('#formerror')?.textContent||window.__testErrors.join(' '))
                        await new Promise(done=>setTimeout(done,45))
                    }
                    throw Error(q('#formerror')?.textContent||q('[data-photo-status]')?.textContent||'HDR timed out')
                }
                await window.photoSuperCommand('combine:hdr')
                const transfer=new DataTransfer()
                for(const [i,bytes] of files.entries()){
                    const data=Uint8Array.from(atob(bytes),c=>c.charCodeAt(0))
                    transfer.items.add(new File([data],'ev-'+(2*i)+'.png',{type:'image/png'}))
                }
                const picker=q('[data-source-input]')
                picker.files=transfer.files
                picker.dispatchEvent(new Event('change',{bubbles:true}))
                await wait(()=>document.querySelectorAll('.mixEV input').length===5)
                const set=(el,v)=>{el.value=v;el.dispatchEvent(new Event('input',{bubbles:true}))}
                for(const [i,input] of Array.from(document.querySelectorAll('.mixEV input')).entries())set(input,String(i*2-4))
                const field=k=>q('.combinePanel [name='+k+']')
                field('smart').click()
                field('deghost').click()
                set(field('deghostFeather'),'0')
                set(field('reference'),'3')
                set(field('response'),'srgb')
                await wait(()=>q('.combinePanel[data-review]'))
                const status=q('[data-mix-detail]').textContent
                if(!status.includes('去重影'))throw Error(status)
                set(q('[data-light]'),'-3')
                await wait(()=>q('[data-light-reset]').textContent==='-3.0 EV')
                q('#modal .primary').click()
                await wait(()=>!q('dialog[open]'))
                if(document.querySelectorAll('.layer').length!==6)throw Error('Missing exposure layers')
                await window.photoSuperCommand('save')
                if(q('#modal[open] .primary'))q('#modal .primary').click()
                await wait(()=>!q('dialog[open]'))
                return window.__testErrors.join(' ')
                """
                let result = try await web.callAsyncJavaScript(program, arguments: ["files": photos], in: nil, contentWorld: .page)
                guard let issues = result as? String, issues.isEmpty, savedCount == beforeHDR + 1,
                    try Data(contentsOf:destination).starts(with:[56,66,80,83,0,1])
                    else { throw EditorError("HDR merge failed") }
                try FileManager.default.copyItem(at: destination, to: URL(fileURLWithPath: CommandLine.arguments[11]))
                print("✓ WebKit merged 5 exposures to 32-bit with deghosting and embedded originals.")
            }
            if CommandLine.arguments.count > 13 {
                let file = try ImageReader(url: URL(fileURLWithPath: CommandLine.arguments[12]))
                reader = file
                let before = savedCount
                let program = """
                const q=s=>document.querySelector(s)
                const wait=async test=>{
                    for(let i=0;i<300;i++){
                        if(test())return
                        await new Promise(done=>setTimeout(done,50))
                    }
                    throw Error(q('#formerror')?.textContent||q('.lightPanel [data-summary]')?.textContent||'EXR import timed out')
                }
                const loading=window.photoSuperMac.receive(name,type,size)
                await wait(()=>q('.lightPanel')&&q('#modal .primary:enabled'))
                q('.lightPanel [name=embed]').click()
                q('.lightPanel [data-auto]').click()
                q('#modal .primary').click()
                await loading
                await wait(()=>!q('dialog[open]'))
                if(q('#lightMeter').hidden||document.querySelectorAll('.layer').length!==4)throw Error('Lost EXR parts')
                await window.photoSuperCommand('lightWrite')
                const mode=q('.lightPanel [name=saveMode]')
                mode.value='update'
                mode.dispatchEvent(new Event('input',{bubbles:true}))
                q('[data-trial]').click()
                await wait(()=>q('[data-summary]')?.textContent.includes('重写 0 块'))
                q('#modal .cancel').click()
                await wait(()=>!q('dialog[open]'))
                await window.photoSuperCommand('save')
                if(q('#modal[open] .primary'))q('#modal .primary').click()
                await wait(()=>!q('dialog[open]'))
                return window.__testErrors.join(' ')
                """
                let result = try await web.callAsyncJavaScript(program, arguments: [
                    "name": file.name, "type": file.mimeType, "size": file.size
                ], in:nil, contentWorld:.page)
                guard let issues = result as? String, issues.isEmpty, savedCount == before+1,
                    try Data(contentsOf:destination).starts(with:[56,66,80,83,0,1])
                    else { throw EditorError("EXR import or save failed") }
                try FileManager.default.copyItem(at: destination, to: URL(fileURLWithPath: CommandLine.arguments[13]))
                print("✓ WebKit unpacked multipart EXR, previewed 32-bit light, checked a zero-block patch and saved a layered PSD.")
            }
            if CommandLine.arguments.count > 7 {
                let file = try ImageReader(url: URL(fileURLWithPath: CommandLine.arguments[6]))
                guard try file.needsRegion() else { throw EditorError("Large file detection failed") }
                reader = file
                let beforeLarge = savedCount
                let program = """
                const q=s=>document.querySelector(s)
                const wait=async check=>{
                    for(let i=0;i<300;i++){
                        if(check())return
                        await new Promise(done=>setTimeout(done,50))
                    }
                    throw Error(q('#formerror')?.textContent||q('[data-large-loading]')?.textContent||'Large image timed out')
                }
                const pending=window.photoSuperMac.receiveLarge(name,size,'test')
                await wait(()=>q('.largePanel')&&q('[data-large-loading]').hidden)
                const set=(key,value)=>{
                    const node=q('#modal [name='+key+']')
                    node.value=value
                    node.dispatchEvent(new Event('change',{bubbles:true}))
                }
                set('width',380)
                set('height',210)
                set('x',11200)
                set('y',3110)
                q('#modal .primary').click()
                if(!await pending)throw Error('Failed to retain reader')
                await window.photoSuperCommand('console')
                const input=q('.ps-console [data-ui=source]')
                input.value=JSON.stringify([{op:'rect',name:'局部标记',x:20,y:14,width:116,height:57,color:'#2870ee'}])
                input.dispatchEvent(new Event('input',{bubbles:true}))
                q('.ps-console [data-ui=run]').click()
                await wait(()=>q('.ps-console [data-ui=apply]:enabled'))
                q('.ps-console [data-ui=apply]').click()
                await wait(()=>!q('.ps-console'))
                await window.photoSuperCommand('largeSave')
                set('name','可再编辑的局部')
                q('#modal .primary').click()
                await wait(()=>!q('dialog[open]'))
                return window.__testErrors.join(', ')
                """
                let largeOK = try await web.callAsyncJavaScript(program,
                    arguments:["name":file.name, "size":file.size], in:nil, contentWorld:.page)
                guard let issues = largeOK as? String, issues.isEmpty, savedCount == beforeLarge + 1,
                    try Data(contentsOf:destination,options:.mappedIfSafe).starts(with:[56,66,80,83,0,2]) else {
                    throw EditorError("Large document failed")
                }
                try FileManager.default.copyItem(at: destination, to: URL(fileURLWithPath:CommandLine.arguments[7]))
                print("✓ WebKit opened a large region and returned an embedded patch using native range copies.")
            }
        }
    }
}
