// Compile only in the isolated, unpacked distribution. Exercises the actual
// editor assembly and WebView2 without adding test commands to the release.
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace PhotoSuper
{
    internal partial class Smoke : Editor
    {
        private string[] selection = new string[0];
        private string destination, failure;
        private int saves;
        private static int status = 1;
        private static readonly ProbeBoard Board = new ProbeBoard();
        private static bool saveSession;
        private static string root, native, bundleFile;
        private static string Here(string name) { return Path.GetFullPath(name); }

        [STAThread]
        private static int Main(string[] args)
        {
            if (args[0] == "--send") return ForwardLaunch(args.Skip(1).ToArray());
            root = args[0];
            launches = args.Length > 1 && args[1] == "--launch";
            if (args.Length > 1)
            {
                saveSession = args[1] == "--save-session";
                if (args[1] == "--zip64") {
                    bundleFile = args[2];
                    File.Copy(Path.Combine(root, "type.psd"), "原稿.psd");
                }
                else if (!saveSession) native = args[1];
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (launches) { Launches(); return status; }
            if (saveSession)
            {
                ProbeBoard.Verify();
                VaultTests.Verify(root);
                RecentTests();
                Files();
                File.Copy(Path.Combine(root, "type.psd"), "原稿.psd");
            }
            using (var form = new Smoke()) Application.Run(form);
            return status;
        }

        private static void Require(bool ok, string s) { if (!ok) throw new Exception(s); }
        private static void Reject(Action action)
        {
            try { action(); }
            catch (IOException) { return; }
            throw new Exception("Incomplete transfer accepted");
        }

        private static void Files()
        {
            var target = Here("原件.bin");
            File.WriteAllText(target, "untouched");
            using (var w = new Output(target, 5))
            {
                w.Append(new byte[] { 0, 1 });
                Reject(w.Commit);
                Reject(() => w.Append(new byte[4]));
            }
            Require(File.ReadAllText(target) == "untouched", "Short write replaced target");
            using (var w = new Output(target, 2)) w.Append(new byte[] { 2, 3 });
            Require(File.ReadAllText(target) == "untouched", "Cancel replaced target");
            using (var w = new Output(target, 2)) { w.Append(new byte[] { 3, 4 }); w.Commit(); }
            Require(File.ReadAllBytes(target).SequenceEqual(new byte[] { 3, 4 }), "Replace failed");
            using (var w = new Output(target, 2))
            {
                w.Append(new byte[] { 1, 2 });
                File.WriteAllText(target, "a newer version");
                File.SetLastWriteTimeUtc(target, DateTime.UtcNow.AddSeconds(-15));
                Reject(w.Commit);
            }
            Require(File.ReadAllText(target) == "a newer version", "Changed destination was overwritten");
            var archive = Here("分块边界测试.zip");
            Reject(() => Output.Archive(Here("文稿.psd")).Dispose());
            var data = new byte[124];
            data[0] = data[102] = 80;
            data[1] = data[103] = 75;
            data[2] = 3; data[3] = 4; data[104] = 5; data[105] = 6;
            using (var w = Output.Archive(archive)) { w.Append(data); Reject(w.Commit); }
            using (var w = Output.Archive(archive)) { w.Append(data); Reject(() => w.CommitArchive(123)); }
            using (var w = Output.Archive(archive))
            {
                w.Append(data.Take(107).ToArray());
                Reject(() => w.CommitArchive(107));
            }
            using (var w = Output.Archive(archive)) w.Append(data);
            Require(!File.Exists(archive), "Abandoned archive committed");
            using (var w = Output.Archive(archive))
            {
                w.Append(data.Take(1).ToArray());
                w.Append(data.Skip(1).ToArray());
                w.CommitArchive(data.Length);
            }
            Require(File.ReadAllBytes(archive).SequenceEqual(data), "ZIP chunks changed");
            Reject(() => Output.Archive(archive).Dispose());
            string race = Here("冲突.zip");
            using (var w = Output.Archive(race))
            {
                w.Append(data);
                File.WriteAllText(race, "untouched");
                Reject(() => w.CommitArchive(data.Length));
            }
            Require(File.ReadAllText(race) == "untouched", "Archive overwrote another file");
            var project = Here("工作文件.psd");
            var source = File.ReadAllBytes(Path.Combine(root, "type.psd"));
            ProjectFile saved;
            using (var w = new Output(project, source.Length, 1))
            {
                w.Append(source.Take(3).ToArray());
                w.Append(source.Skip(3).ToArray());
                w.Commit();
                saved = w.Saved;
            }
            Require(saved != null && saved.Version == 1, "Missing project ticket");
            Reject(() => new Output(Here("错名.psb"), source.Length, 1).Dispose());
            Reject(() => new Output(Here("其他.psd"), source.Length, 1, saved).Dispose());
            using (var w = new Output(project, source.Length, 1, saved))
            {
                var invalid = source.ToArray();
                invalid[5] = 2;
                w.Append(invalid);
                Reject(w.Commit);
            }
            using (var w = new Output(project, source.Length, 1, saved))
            {
                w.Append(source);
                w.Commit();
                saved = w.Saved;
            }
            var other = source.ToArray();
            other[other.Length - 7] ^= 127;
            DateTime when = File.GetLastWriteTimeUtc(project);
            using (var w = new Output(project, source.Length, 1, saved))
            {
                w.Append(source);
                File.WriteAllBytes(project, other);
                File.SetLastWriteTimeUtc(project, when);
                Reject(w.Commit);
            }
            Require(File.ReadAllBytes(project).SequenceEqual(other), "Same-size same-date external edit overwritten");
            File.Move(project, Here("已移动.psd"));
            Reject(() => new Output(project, source.Length, 1, saved).Dispose());
            Require(!Directory.GetFiles(".", ".photosuper-*.tmp").Any(), "Leaked temporary file");
            using (var r = new Source(Path.Combine(root, "profile.psb"), true))
            {
                Require(r.Large && r.Range(0, 4)[0] == 56, "Wrong header");
                Reject(() => r.Range(-1, 1));
                Reject(() => r.Range(r.Length - 1, 2));
                Reject(() => r.Range(0, Source.MaxCopy + 1));
                var edits = new byte[] { 3, 5, 7 };
                Require(r.RegionBatch(new object[] { 0, 3, -1, 1, 3L, 1, -1, 2 }, edits)
                    .SequenceEqual(new byte[] { 56, 66, 80, 3, 83, 5, 7 }), "Mixed region transfer");
                Reject(() => r.RegionBatch(new object[] { 0, 3, -1, 2 }, edits));
                Reject(() => r.RegionBatch(new object[] { r.Length, 1, -1, 3 }, edits));
                Reject(() => r.RegionBatch(new object[] { -2, 3 }, edits));
                Reject(() => r.RegionBatch(new object[] { -1, 3, 0, Source.MaxCopy }, edits));
                Reject(() => r.RegionBatch(new object[] { -1, 3.1 }, edits));
                Reject(() => r.RegionBatch(new object[2050], edits));
            }
            var bytes = new byte[26];
            bytes[0] = 56; bytes[1] = 66; bytes[2] = 80; bytes[3] = 83; bytes[18] = 1;
            File.WriteAllBytes("header.psb", bytes);
            using (var r = new Source(Here("header.psb"), false)) Require(r.Large, "Header limit missed");
            Require(!Output.SuggestedName(@"C:\..\test.psd").Contains(@"\"), "Path escaped");
            Console.WriteLine("Atomic write, cancel, range, format, moved file, same-date content conflict checks passed");
        }

        private Smoke() : base(new [] { Here("原稿.psd") }, Here(launches ? "来稿/profile" : "profile"), Board, Feed)
        {
            ShowInTaskbar = false;
            Opacity = 0;
            WindowState = FormWindowState.Normal;
        }
        internal override string[] Pick(bool large) { return selection; }
        internal override string SavePath(string name) { saves++; return destination; }
        internal override void Problem(string message) { failure = message; }

        private async Task Until(Func<bool> test, string label)
        {
            var watch = Stopwatch.StartNew();
            while (!test())
            {
                if (failure != null) throw new Exception(failure);
                if (watch.ElapsedMilliseconds > 18000)
                {
                    string ui = Web.CoreWebView2 == null ? "" : await Web.ExecuteScriptAsync(
                        "document.title+' '+document.body.innerText.slice(-420)+' '+typeof window.photoSuperWindows");
                    throw new Exception("Timeout: " + label + " " + Text + " " + ui);
                }
                await Task.Delay(60);
            }
        }
        private async Task Command(string command)
        {
            await Web.ExecuteScriptAsync("window.photoSuperCommand('" + command + "');void 0");
        }
        private async Task WaitForPage(string expression, int attempts = 240)
        {
            for (var i = 0; i < attempts; i++)
            {
                if (failure != null) throw new Exception(failure);
                if (await Web.ExecuteScriptAsync("!!(" + expression + ")") == "true") return;
                await Task.Delay(70);
            }
            throw new Exception("Timeout: " + expression + " " +
                await Web.ExecuteScriptAsync("(Array.from(document.querySelectorAll('dialog[open]')).pop()||document.querySelector('#modal'))?.innerText.slice(-500)"));
        }
        private async Task ConvertRegionally()
        {
            selection = new [] { Path.Combine(root, "profile.psb") };
            destination = Here("分区转换.psd");
            await Command("largeOpen");
            await WaitForPage("document.querySelector('#modal[open] .largePanel [data-large-loading]')?.hidden");
            await Web.ExecuteScriptAsync("document.querySelector('[data-large=convert]').click()");
            await WaitForPage("document.querySelector('#modal .primary:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('#modal .primary').click()");
            await Until(() => File.Exists(destination) && OpenHandles == 0, "native copyRange and release");
        }
        private async Task Save(string filename)
        {
            destination = filename == null ? null : Here(filename);
            int count = saves;
            if (filename == "已编辑.psd")
            {
                Require(await Web.ExecuteScriptAsync(
                    "document.querySelector('header [data-action=save]').title.includes('Ctrl+S')") == "true",
                    "Windows save shortcut missing");
                await Web.ExecuteScriptAsync(
                    "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'s',code:'KeyS',ctrlKey:true,bubbles:true,cancelable:true}))");
            }
            else await Command("save");
            // Path text deliberately shows the compatibility report before
            // Save As. Accept only that specific notice on these fixtures.
            await Web.ExecuteScriptAsync(@"(() => {
                const dialog = document.querySelector('#modal[open]')
                if (dialog?.querySelector('.dialog-title')?.textContent.trim() === '检查 PSD 副本' &&
                    dialog.querySelector('.actions .primary')?.textContent === '继续保存')
                    dialog.querySelector('.actions .primary').click()
            })()");
            await Until(() => saves > count, "save dialog");
            if (filename != null) await Until(() => File.Exists(filename) && !Text.StartsWith("●"), "commit");
            else await Task.Delay(160);
        }
        private async Task SaveAs(string filename, bool alternate = false)
        {
            destination = filename == null ? null : Here(filename);
            int count = saves;
            await Web.ExecuteScriptAsync("document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'S',code:'KeyS',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true}))");
            await WaitForPage("document.querySelector('#modal[open] select[name=format]')");
            if (alternate)
                await Web.ExecuteScriptAsync("(()=>{const f=document.querySelector('#modal select[name=format]');f.value='alternate';f.dispatchEvent(new Event('input',{bubbles:true}))})()");
            await Web.ExecuteScriptAsync("document.querySelector('#modal[open] button[type=submit]').click()");
            await Until(() => saves > count, "Save As picker");
            if (filename == null)
            {
                await WaitForPage("document.querySelector('#modal[open] [data-save-info]')?.textContent.includes('已取消')");
                await Web.ExecuteScriptAsync("document.querySelector('#modal[open] .cancel').click()");
            }
            else await Until(() => File.Exists(filename) && !Text.StartsWith("●") && Text.Contains(filename), "Save As commit " + filename);
            await WaitForPage("!document.querySelector('#modal[open]')");
        }
        private async Task Resave()
        {
            const string file = "连续保存.psd";
            await SaveAs(file);
            var before = File.ReadAllBytes(file);
            await EditText("Windows 已重开", "Windows 续存");
            await SaveAs(null);
            int count = saves;
            await Command("save");
            await Until(() => !Text.StartsWith("●"), "repeat Ctrl+S");
            Require(saves == count && !File.ReadAllBytes(file).SequenceEqual(before), "Repeat save did not use its approved file");
            Require(Text.Contains(file), "Save As cancel changed project");
            await SaveAs("连续保存.psb", true);
            await EditText("Windows 续存", "Windows 大型文档");
            count = saves;
            await Command("save");
            await Until(() => !Text.StartsWith("●"), "repeat Ctrl+S after PSB conversion");
            Require(saves == count && File.ReadAllBytes("连续保存.psb")[5] == 2, "Lost PSB target");
            Require(ProjectCount == 1, "Stale target after Save As");
            await EditText("Windows 大型文档", "Windows 冲突另存");
            var independent = File.ReadAllBytes("连续保存.psb");
            File.SetLastWriteTimeUtc("连续保存.psb", DateTime.UtcNow.AddMinutes(-1));
            await Command("save");
            await WaitForPage("document.querySelector('#modal[open] .dialog-title')?.textContent.includes('无法更新工作副本')");
            Require(Text.StartsWith("●") && File.ReadAllBytes("连续保存.psb").SequenceEqual(independent), "Conflict lost data");
            destination = Here("冲突另存.psb");
            await Web.ExecuteScriptAsync("document.querySelector('#modal[open] button[type=submit]').click()");
            await Until(() => File.Exists(destination) && !Text.StartsWith("●") && Text.Contains("冲突另存.psb"), "conflict Save As");
            await EditText("Windows 冲突另存", "Windows 关闭保存");
            Close();
            await WaitForPage("document.querySelector('#modal[open] [data-discard]')");
            await Web.ExecuteScriptAsync("document.querySelector('#modal[open] .cancel').click()");
            await WaitForPage("!document.querySelector('#modal[open]')");
            Require(Text.StartsWith("●") && ProjectCount == 1, "Closing cancellation lost document");
            await Command("closeTab");
            await WaitForPage("document.querySelector('#modal[open] [data-discard]')");
            await Web.ExecuteScriptAsync("document.querySelector('#modal[open] button[type=submit]').click()");
            await Until(() => ProjectCount == 0, "close releases save target");
            Console.WriteLine("Approved target, cancellation, repeat save, PSD to PSB retarget, conflict recovery, close and release passed");
        }
        private async Task Open(string path)
        {
            selection = new [] { path };
            await Command("open");
            await Until(() => Text.Contains(Path.GetFileName(path)) && OpenHandles == 0, "open " + path);
        }
        private async Task EditText(string before, string after, string layerName = "TypeTarget")
        {
            var opened = await Web.ExecuteScriptAsync(@"(() => {
                const name = [...document.querySelectorAll('#stack .layer .name')].find(el => ['" + layerName + @"','" + before + @"'].includes(el.textContent))
                if (!name) return false
                name.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
                return true
            })()");
            Require(opened == "true", layerName + " missing from Layers");
            await WaitForPage("document.querySelector('.typePanel [name=text]')");
            var changed = await Web.ExecuteScriptAsync(@"(() => {
                const field = document.querySelector('.typePanel [name=text]')
                if (!field || field.value !== '" + before + @"') return {
                    actual: field?.value, tabs: document.querySelector('#tabs')?.innerText,
                    editor: !!field, dialog: document.querySelector('dialog[open]')?.className
                }
                field.value = '" + after + @"'
                field.dispatchEvent(new Event('input', { bubbles: true }))
                document.querySelector('.typePanel [data-commit]').click()
                return true
            })()");
            Require(changed == "true", "Expected " + before + " in " + layerName + ", got " + changed);
            await Until(() => Text.StartsWith("●"), "edited type");
        }

        private async Task SessionDraft()
        {
            await EditText("EDIT ME", "Windows 自动恢复");
            await Command("checkpoint");
            await WaitForPage("document.querySelector('.recoveryPanel[open] [data-folder]')");
            await Web.ExecuteScriptAsync(@"(()=>{
              document.querySelector('.recoveryPanel [name=version]').value='启动前校样'
              document.querySelector('.recoveryPanel [data-capture]').click()
            })()");
            await WaitForPage("document.querySelector('.revRows')?.textContent.includes('启动前校样')");
            await Web.ExecuteScriptAsync("document.querySelector('.recoveryPanel [data-close]').click()");
            // Leave a second edit unsaved. End this isolated test message loop
            // without sending the editor's close/discard action.
            await Command("newLayer");
            await Open(Path.Combine(root, "profile.psb"));
            await Command("newLayer");
            await Task.Delay(12000);
            await WaitForPage("document.querySelector('#recover')?.textContent.includes('已备份')");
            await Until(() => Directory.GetDirectories(Here("Recovery")).Length == 3, "two automatic drafts");
            Console.WriteLine("First run left a named version and two unsaved automatic drafts");
        }

        private async Task RecoverDraft()
        {
            await WaitForPage("document.querySelector('#recover')?.textContent.includes('待恢复 2')");
            await Command("versions");
            await WaitForPage("document.querySelectorAll('.revRows [data-version]').length === 3");
            await Web.ExecuteScriptAsync("document.querySelector('.recoveryPanel [data-show=auto]').click()");
            await WaitForPage("document.querySelectorAll('.revRows [data-version]').length === 2");
            await Web.ExecuteScriptAsync("document.querySelector('.recoveryPanel [data-resume]').click()");
            await WaitForPage("!document.querySelector('.recoveryPanel') && document.querySelectorAll('#tabs .tab').length === 4");
            await Web.ExecuteScriptAsync("[...document.querySelectorAll('#tabs .tab')].find(t=>t.textContent.includes('profile - ')).click()");
            await Until(() => Text.StartsWith("●") && Text.Contains("profile - "), "PSB draft rehydrated");
            await Save("恢复大型文档.psb");
            Require(Text.Contains("另有 1 份未保存"), "Sibling draft is still unsaved");
            await Command("closeTab");
            await WaitForPage("document.querySelectorAll('#tabs .tab').length === 3");
            await Web.ExecuteScriptAsync("[...document.querySelectorAll('#tabs .tab')].find(t=>t.textContent.includes('原稿 - ')).click()");
            await Until(() => Text.StartsWith("●") && Text.Contains("原稿 - "), "PSD draft rehydrated");
            await Save("恢复文档.psd");
            Require(!Text.Contains("未保存"), "Stale sibling indicator");
            await WaitForPage("!document.querySelector('#recover').textContent.includes('待恢复')");
            Require(Directory.GetDirectories(Here("Recovery")).Length == 3, "Old versions must be retained");
            await Command("closeTab");
            await Until(() => Text.Contains("原稿.psd") && ProjectCount == 0, "recovered tab closed");
            Console.WriteLine("Second process restored both drafts and saved separate layered files");
        }

        private async Task ClipboardRoundtrip()
        {
            await Web.ExecuteScriptAsync(@"[...document.querySelectorAll('#stack .layer .name')]
                .find(el => el.textContent === 'TypeTarget').closest('.layer').click()");
            await Command("clip:copy");
            await Until(() => Board.Writes == 1, "copy layer as PNG");
            await Command("clip:new");
            await Until(() => Text.Contains("剪贴板") && Board.Inspects > 0, "new from layer");
            await Save("剪贴板文字.psd");
            await Command("closeTab");
            await Until(() => Text.Contains("原稿.psd"), "return to original");
            Board.External(ClipboardPixels.FromDib(ClipboardPixels.Dib(ProbeBoard.Tiles(), true)));
            await Command("clip:new");
            await Until(() => Text.Contains("剪贴板") && Board.Inspects > 1, "new from external DIBV5");
            await WaitForPage("document.querySelector('#picture').width === 3");
            await Save("剪贴板图像.psd");
            await Command("closeTab");
            await Until(() => Text.Contains("原稿.psd"), "close clipboard tab");
            int count = Int32.Parse(await Web.ExecuteScriptAsync("document.querySelectorAll('#stack .layer').length"));
            await Web.ExecuteScriptAsync(
                "document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'v',code:'KeyV',ctrlKey:true,bubbles:true,cancelable:true}))");
            await WaitForPage("document.querySelectorAll('#stack .layer').length === " + (count + 1));
            await Command("undo");
            await WaitForPage("document.querySelectorAll('#stack .layer').length === " + count);
            Console.WriteLine("Clipboard layer, new tab, replacement, Ctrl+V and undo passed");
        }

        private async Task PickMigrationFiles(string query, string[] files, string folder = "migrate")
        {
            string js = "(()=>{const dt=new DataTransfer();";
            foreach (string path in files)
            {
                string bytes = Convert.ToBase64String(File.ReadAllBytes(Here("output/playwright/" + folder + "/" + path)));
                js += "{const f=new File([Uint8Array.from(atob('" + bytes +
                    "'),c=>c.charCodeAt(0))],'" + Path.GetFileName(path) + "');" +
                    "Object.defineProperty(f,'webkitRelativePath',{value:'" + path + "'});dt.items.add(f)}";
            }
            await Web.ExecuteScriptAsync(js + "const input=document.querySelector('" + query +
                "');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()");
        }

        private async Task Zip64()
        {
            var watch = Stopwatch.StartNew();
            selection = new [] { bundleFile };
            await Command("open");
            await WaitForPage("document.querySelector('.projectLibrary[open] [data-archive-result]')?.innerText.includes('已校验 2 份')", 12000);
            await WaitForPage("document.querySelectorAll('.libGrid canvas').length===2");
            Require(OpenHandles == 1, "ZIP64 verification lost its shared source");
            Console.WriteLine("Desktop ZIP64 read and verified in " + watch.ElapsedMilliseconds + " ms");
            await Web.ExecuteScriptAsync(@"Array.from(document.querySelectorAll('.libGrid [data-index]'))
              .find(el=>el.innerText.includes('wide.psb')).click();
              document.querySelector('.projectLibrary [data-region]').click()");
            string ready = "document.querySelector('#modal[open] .largePanel [data-large-loading]')?.hidden && document.querySelector('#modal .primary:enabled')";
            await WaitForPage(ready, 1200);
            await Web.ExecuteScriptAsync(@"(()=>{
                const form=document.querySelector('#modal form')
                for (const [k,v] of [['width',128],['height',96],['x',52357],['y',40887]]) {
                  const f=form.elements[k]; f.value=v; f.dispatchEvent(new Event('change',{bubbles:true}))
                }
            })()");
            await WaitForPage(ready);
            await Web.ExecuteScriptAsync("document.querySelector('#modal .primary').click()");
            await WaitForPage("!document.querySelector('#saveLarge').hidden && !document.querySelector('#modal[open]')");
            await Command("library");
            await WaitForPage("document.querySelector('.projectLibrary[open]')");
            await Web.ExecuteScriptAsync(@"document.querySelector('.projectLibrary [data-clear]').click();
              document.querySelector('.projectLibrary [data-close]').click()");
            await WaitForPage("!document.querySelector('.projectLibrary[open]')");
            Require(OpenHandles == 1, "Clearing the library closed the region tab's source");
            await Command("console");
            await WaitForPage("document.querySelector('.ps-console [data-ui=source]')");
            await Web.ExecuteScriptAsync(@"(()=>{
              const f = document.querySelector('.ps-console [data-ui=source]');
              f.value = JSON.stringify([{op:'rect',x:2,y:1,width:8,height:4,color:'#ffffff'}]);
              f.dispatchEvent(new Event('input',{bubbles:true}));
              document.querySelector('.ps-console [data-ui=run]').click()
            })()");
            await WaitForPage("document.querySelector('.ps-console [data-ui=apply]:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('.ps-console [data-ui=apply]').click()");
            await Until(()=> Text.StartsWith("●"), "edited region");
            await Command("largeSave");
            await WaitForPage("document.querySelector('#modal[open] .largeReturn [name=name]')?.value==='区域 52357 · 40887'");
            destination = Here("迁移区域.psb");
            Console.WriteLine("Right edge editable after clearing ZIP library");
            watch.Restart();
            await Web.ExecuteScriptAsync("document.querySelector('#modal .primary').click()");
            await WaitForPage("!document.querySelector('#modal[open]') || document.querySelector('#formerror')?.innerText.length>0", 12000);
            Require(File.Exists(destination), "Missing ZIP64 member write-back: " + await Web.ExecuteScriptAsync("document.querySelector('#formerror')?.innerText"));
            Console.WriteLine("Desktop ZIP64 regional transfer in " + watch.ElapsedMilliseconds + " ms");
            await Command("closeTab");
            await Until(()=>OpenHandles==0, "ZIP64 source not released");
            Console.WriteLine("Reopened ZIP64 member with one pinned handle and released it");
        }

        private async Task ProtectLibrary()
        {
            await PickMigrationFiles(".projectLibrary [data-tree]", new [] { "Design/HDR.psb", "Design/Lab.psdt",
                "Design/Print.pdd", "Design/RGB.psd", "Design/Slices.psd", "Design/TIFF.tif", "Design/PDF.pdf" }, "delivery");
            await WaitForPage("document.querySelectorAll('.libGrid button[data-index]').length===7 && document.querySelector('.projectLibrary [data-migrate]:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('.projectLibrary [data-migrate]').click()");
            await WaitForPage("document.querySelector('.projectMigrate[open] [data-protect]')");
            if (File.Exists(Here("output/playwright/delivery/print.csf")))
            {
                await PickMigrationFiles(".projectMigrate [data-press] input", new [] { "print.csf" }, "delivery");
                await WaitForPage("document.querySelector('.projectMigrate [data-press-info]').innerText.includes('临时使用')");
            }
            await PickMigrationFiles(".projectMigrate [data-preset]", new [] { "fonts.json" }, "delivery");
            await WaitForPage("document.querySelector('.projectMigrate [data-preset-info]').innerText.includes('Arial-BoldMT')");
            destination = Here("迁移保护.zip");
            await Web.ExecuteScriptAsync(@"document.querySelector('.projectMigrate [data-protect]').click();
                document.querySelector('.projectMigrate [data-preview]').click();
                document.querySelector('.projectMigrate [data-save]').click()");
            await WaitForPage("document.querySelector('.projectMigrate [data-info]').innerText.includes('已保护 6 / 8')");
            Require(File.Exists(destination), "Missing protected migration archive");
            await Web.ExecuteScriptAsync(@"document.querySelector('.projectMigrate [data-close]').click();
                document.querySelector('.projectLibrary [data-clear]').click()");
            await WaitForPage("!document.querySelector('.projectMigrate[open]')");
        }

        private async Task MigrateLibrary()
        {
            await Command("library");
            await WaitForPage("document.querySelector('.projectLibrary[open] [data-files]')");
            await Web.ExecuteScriptAsync("document.querySelector('.projectLibrary [data-clear]').click()");
            await PickMigrationFiles(".projectLibrary [data-tree]", new [] { "Design/版面/Flyer.psdt",
                "Design/版面/Flyer.pdd","Design/Book.tif", "Design/Book.pdf","Design/Bad.psd","Design/Archive.pdf" });
            await WaitForPage("document.querySelectorAll('.libGrid button[data-index]').length===6 && document.querySelector('.projectLibrary [data-migrate]:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('.projectLibrary [data-migrate]').click()");
            await WaitForPage("document.querySelector('.projectMigrate[open]')");
            await PickMigrationFiles(".projectMigrate [data-dir]", new [] {
                "Moving/AreaA/Assets/Art.psd","Moving/AreaB/Assets/Art.psd" });
            await PickMigrationFiles(".projectMigrate [data-preset]", new [] { "fonts.json" });
            await WaitForPage("document.querySelector('.projectMigrate [data-preset-info]').innerText.includes('Arial-BoldMT')");
            await Web.ExecuteScriptAsync(@"document.querySelector('.projectMigrate [data-preview]').click();
              document.querySelector('.projectMigrate [data-dry]').click()");
            await WaitForPage("document.querySelector('.projectMigrate [data-info]').innerText.includes('预检完成')");
            await WaitForPage("document.querySelectorAll('.projectMigrate li.ok').length===7");
            destination = null;
            await Web.ExecuteScriptAsync("document.querySelector('.projectMigrate [data-save]').click()");
            await WaitForPage("document.querySelector('.projectMigrate [data-info]').innerText.includes('已取消')");
            destination = Here("冲突.zip");
            await Web.ExecuteScriptAsync("document.querySelector('.projectMigrate [data-save]').click()");
            await WaitForPage("document.querySelector('.projectMigrate [data-info]').innerText.includes('新的 ZIP')");
            Require(File.ReadAllText(destination) == "untouched", "Migration overwrote a file");
            destination = Here("迁移文稿.zip");
            await Web.ExecuteScriptAsync("document.querySelector('.projectMigrate [data-save]').click()");
            await WaitForPage("document.querySelector('.projectMigrate [data-info]').innerText.includes('已生成迁移包')");
            Require(File.Exists(destination), "Missing migration archive");
            await Web.ExecuteScriptAsync(@"document.querySelector('.projectMigrate [data-close]').click();
              document.querySelector('.projectLibrary [data-clear]').click()");
            await ProtectLibrary();
            string block = Convert.ToBase64String(File.ReadAllBytes(Path.Combine(root, "panorama.psd")));
            await Web.ExecuteScriptAsync("(()=>{const dt=new DataTransfer(),bytes=Uint8Array.from(atob('" + block + @"'),c=>c.charCodeAt(0));
              for(const name of ['A','B'])dt.items.add(new File([bytes],name+'.psd'));
              const input=document.querySelector('.projectLibrary [data-files]');
              input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()");
            await WaitForPage("document.querySelectorAll('.libGrid button[data-index]').length===2 && document.querySelector('.projectLibrary [data-migrate]:enabled')");
            destination = Here("迁移分块.zip");
            await Web.ExecuteScriptAsync(@"document.querySelector('.projectLibrary [data-migrate]').click();
              document.querySelector('.projectMigrate[open] [data-save]').click()");
            await WaitForPage("document.querySelector('.projectMigrate [data-info]').innerText.includes('已生成迁移包')");
            Require(new FileInfo(destination).Length > 3*1024*1024, "Expected multi-chunk migration");
            await Web.ExecuteScriptAsync(@"document.querySelector('.projectMigrate [data-close]').click();
              document.querySelector('.projectLibrary [data-clear]').click();
              document.querySelector('.projectLibrary [data-close]').click()");
            await WaitForPage("!document.querySelector('.projectLibrary[open]')");
            selection = new [] { Here("迁移文稿.zip") };
            await Command("open");
            await WaitForPage("document.querySelector('.projectLibrary[open] [data-archive-result]')?.innerText.includes('已校验 7 份')");
            await WaitForPage("document.querySelectorAll('.libGrid canvas').length===7");
            await Web.ExecuteScriptAsync(@"Array.from(document.querySelectorAll('.libGrid [data-index]'))
              .find(el=>el.innerText.includes('Flyer.psb')).click();
              document.querySelector('.projectLibrary [data-open]').click()");
            await Until(() => Text.Contains("Flyer.psb") && OpenHandles == 0, "open inside verified ZIP");
            await EditText("Alpha", "Archive check", "Alpha");
            await SaveAs("包内编辑.psb");
            await Command("closeTab");
            await Until(() => !Text.Contains("包内编辑.psb"), "close migrated document");
            await Open(Here("包内编辑.psb"));
            await EditText("Archive check", "Archive verified", "Alpha");
            await SaveAs("包内重开.psb");
            Console.WriteLine("Desktop migration, preflight, refused destination, linked assets, font preset, multipage and streaming writes passed");
        }

        private async Task Library()
        {
            await Command("library");
            await WaitForPage("document.querySelector('.projectLibrary[open] [data-files]')");
            string js = "(()=>{const dt=new DataTransfer();";
            foreach (string file in new [] { Here("output/playwright/thumbnail-test.psd"),
                Path.Combine(root, "profile.psb"), Path.Combine(root, "pdf-text.pdf"), Path.Combine(root, "tiff-smart.tif") })
            {
                string bytes = Convert.ToBase64String(File.ReadAllBytes(file));
                js += "dt.items.add(new File([Uint8Array.from(atob('" + bytes +
                    "'),c=>c.charCodeAt(0))],'" + Path.GetFileName(file) + "'));";
            }
            await Web.ExecuteScriptAsync(js + @"const input=document.querySelector('.projectLibrary [data-files]')
                input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()");
            await WaitForPage("document.querySelectorAll('.libGrid canvas').length === 4");
            await Web.ExecuteScriptAsync(@"document.querySelector('.projectLibrary [data-audit]').click()");
            await WaitForPage("document.querySelector('.projectLibrary [data-status]').innerText.includes('检查完成')");
            destination = Here("文稿清单.json");
            await Web.ExecuteScriptAsync("document.querySelector('.projectLibrary [data-export]').click()");
            await Until(() => File.Exists(destination), "library report");
            await Web.ExecuteScriptAsync(@"Array.from(document.querySelectorAll('.libGrid [data-index]'))
              .find(el=>el.innerText.includes('thumbnail-test.psd')).click();
              document.querySelector('.projectLibrary [data-preview]').click()");
            await WaitForPage("document.querySelector('.libZoom canvas')");
            destination = Here("更新预览.psd");
            await Web.ExecuteScriptAsync("document.querySelector('.libZoom [data-update-thumb]').click()");
            await Until(() => File.Exists(destination), "preview-only copy");
            await Web.ExecuteScriptAsync("document.querySelector('.libZoom').close();document.querySelector('.projectLibrary [data-close]').click()");
            await WaitForPage("!document.querySelector('.projectLibrary[open]')");
            Console.WriteLine("Library PSD, PSB, TIFF, PDF analysis and preview refresh passed");
        }

        private async Task RegionLayer()
        {
            selection = new [] { Here("output/playwright/thumbnail-test.psd") };
            await Command("largeOpen");
            await WaitForPage("document.querySelector('#modal[open] .largePanel [data-large-loading]')?.hidden");
            await Web.ExecuteScriptAsync(@"(()=>{const field=document.querySelector('#modal[open] .largePanel [name=target]')
                field.value='1';field.dispatchEvent(new Event('change',{bubbles:true}))})()");
            await WaitForPage("document.querySelector('#modal[open] .largePanel [data-large-loading]')?.hidden && document.querySelector('#modal [name=target]')?.value==='1' && document.querySelector('#modal .primary:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('#modal .primary').click()");
            await WaitForPage("document.querySelector('.tab.active').innerText.includes('thumbnail-test') && !document.querySelector('#saveLarge').hidden");
            await Command("invert");
            await Until(() => Text.StartsWith("●"), "region layer invert");
            await Command("largeSave");
            await WaitForPage("document.querySelector('#modal[open] .largeReturn [data-target-name]')?.innerText.includes('图层像素')");
            destination = Here("分区原层.psd");
            await Web.ExecuteScriptAsync("document.querySelector('#modal .primary').click()");
            await Until(() => File.Exists(destination), "region layer output");
            await WaitForPage("!document.querySelector('#modal[open]')");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "undo region");
            await Command("closeTab");
            await Until(() => OpenHandles == 0 && !Text.Contains("thumbnail-test"), "region handle release");
            Console.WriteLine("Windows regional layer editing and streaming export passed");
        }

        private async Task ConnectedRegions()
        {
            await Web.ExecuteScriptAsync(@"(() => {
                const open = window.photoSuperOpen
                window.photoSuperOpen = file => {
                    window.photoSuperOpen = open
                    const write = file.saveParts
                    const read = file.read
                    file.read = (offset, length) => {
                        const stats = window.regionReads
                        if (stats) { stats.calls++; stats.bytes += length }
                        return read.call(file, offset, length)
                    }
                    file.saveParts = (name, plan, signal, progress) => {
                        const m = window.regionTransfer = { rows: plan.parts.length, messages: 0,
                            prep: Math.round(performance.now()-window.regionReads.start),
                            reads:window.regionReads.calls, bytes:window.regionReads.bytes }
                        return write(name, plan, signal, n => { m.messages++; progress(n) })
                    }
                    return open(file)
                }
            })()");
            selection = new [] { Here("output/playwright/thumbnail-test.psd") };
            await Command("largeOpen");
            await WaitForPage("document.querySelector('#modal[open] .largePanel [data-large-loading]')?.hidden");
            await Web.ExecuteScriptAsync(@"(()=>{const field=document.querySelector('#modal[open] .largePanel [name=target]')
                field.value='1';field.dispatchEvent(new Event('change',{bubbles:true}))})()");
            await WaitForPage("document.querySelector('#modal[open] .largePanel [data-large-loading]')?.hidden && document.querySelector('#modal [name=target]')?.value==='1' && document.querySelector('#modal .primary:enabled')");
            await Web.ExecuteScriptAsync(@"(()=>{
                const form=document.querySelector('#modal form')
                for(const [k,v] of [['width',156],['x',0]]) {
                  const f=form.elements[k]; f.value=v; f.dispatchEvent(new Event('change',{bubbles:true}))
                }
                form.requestSubmit()
            })()");
            await WaitForPage("!document.querySelector('#modal[open]') && document.querySelector('.tab.active').innerText.includes('0,0.psd')");
            await Command("invert");
            await Until(() => Text.StartsWith("●"), "invert first half");
            await Command("largeSave");
            await WaitForPage("document.querySelector('#modal[open] .largeReturn')");
            await Web.ExecuteScriptAsync("document.querySelector('[data-large=next]').click()");
            await WaitForPage("document.querySelector('.largeStage') && document.querySelector('#modal[open] .largePanel [data-large-loading]')?.hidden && document.querySelector('#modal[open] .largePanel [name=x]').value==='156'");
            await Web.ExecuteScriptAsync(@"(()=>{const f=document.querySelector('#modal[open] .largePanel [name=width]')
                f.value=78; f.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#modal .primary').click()})()");
            await WaitForPage("!document.querySelector('#modal[open]') && document.querySelector('#saveLarge').innerText.includes('2 处')");
            await Web.ExecuteScriptAsync("document.querySelectorAll('.tab')[document.querySelectorAll('.tab').length-2].click()");
            await WaitForPage("document.querySelector('.tab.active').innerText.includes('0,0.psd')");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "undo source");
            await Command("closeTab");
            await WaitForPage("document.querySelector('.tab.active').innerText.includes('156,0.psd')");
            Require(OpenHandles == 1, "Shared source must outlive earlier tab");
            await Command("invert");
            await Command("largeSave");
            await WaitForPage("document.querySelector('#modal[open] .largeReturn .largeStages')");
            destination = Here("连续区域.psd");
            var transfer = Stopwatch.StartNew();
            await Web.ExecuteScriptAsync("window.regionReads={start:performance.now(),calls:0,bytes:0};document.querySelector('#modal .primary').click()");
            await Until(() => File.Exists(destination), "connected native copy");
            Console.WriteLine("Connected region write {0} ms, {1}", transfer.ElapsedMilliseconds,
                await Web.ExecuteScriptAsync("window.regionTransfer"));
            Require(await Web.ExecuteScriptAsync(
                "window.regionTransfer.messages<16 && window.regionTransfer.reads<250") == "true",
                "Regional I/O must be batched");
            await WaitForPage("!document.querySelector('#modal[open]')");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "undo second area after publishing");
            await Command("closeTab");
            await Until(() => OpenHandles == 0 && !Text.Contains("thumbnail-test"), "last region release");
            Console.WriteLine("Two native regions saved through one source after closing the earlier tab");
        }

        private async Task Migration()
        {
            const string fixtures = "output/playwright/";
            await Open(Here(fixtures + "batch-links.psd"));
            await Command("migration");
            await WaitForPage("document.querySelector('.migration [data-do=export]:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('.migration [data-test]').click()");
            await WaitForPage("document.querySelector('.mgRun [data-result]').innerText.includes('结构一致')");
            await Web.ExecuteScriptAsync("document.querySelector('.mgTabs [data-tab=fonts]').click()");
            await WaitForPage("document.querySelector('.mgRows').innerText.includes('未匹配')");
            destination = Here("迁移.json");
            await Web.ExecuteScriptAsync("document.querySelector('.migration [data-do=export]').click()");
            await Until(() => File.Exists(destination), "migration report");
            await Web.ExecuteScriptAsync("document.querySelector('.migration [data-close]').click()");
            await Command("linkPackage");
            await WaitForPage("document.querySelectorAll('.linkPackage .lpItem').length === 2");
            string js = "(()=>{const dt=new DataTransfer();";
            foreach (string name in new [] { "Poster.psb", "Banner.psb" })
            {
                string bytes = Convert.ToBase64String(File.ReadAllBytes(Here(fixtures + name)));
                js += "dt.items.add(new File([Uint8Array.from(atob('" + bytes + "'),c=>c.charCodeAt(0))],'" + name + "'));";
            }
            await Web.ExecuteScriptAsync(js + @"const input=document.querySelector('.linkPackage input[type=file]')
                input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()");
            await WaitForPage("document.querySelector('.linkPackage [data-go]:enabled')");
            destination = Here("素材包.zip");
            await Web.ExecuteScriptAsync("document.querySelector('.linkPackage [data-go]').click()");
            await WaitForPage("!document.querySelector('.linkPackage')");
            Require(!Text.StartsWith("●") && File.Exists(destination), "Packaging changed original or failed");
            await Command("closeTab");
            await Until(() => !Text.Contains("batch-links.psd"), "close before ZIP import");
            selection = new [] { Here("素材包.zip") };
            await Command("open");
            await Until(() => Text.StartsWith("●") && Text.Contains("batch-links.psd") && OpenHandles == 0, "ZIP import");
            await Command("migration");
            await WaitForPage("document.querySelector('.migration [data-do=export]:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('.mgTabs [data-tab=assets]').click()");
            await WaitForPage("document.querySelector('.mgRows').innerText.split('已嵌入').length === 4");
            await Web.ExecuteScriptAsync("document.querySelector('.migration [data-close]').click()");
            await Save("打包嵌入.psd");
            await Command("closeTab");
            await Until(() => !Text.Contains("打包嵌入.psd"), "close imported project");
            Console.WriteLine("Migration, font check, save simulation, ZIP handoff and embedded import passed");
        }

        private async Task MapFonts()
        {
            await Open(Here("output/playwright/font-origin.psd"));
            await Web.ExecuteScriptAsync(@"window.photoSuperWindows.fontFaces(true).then(faces=>{
                const names = new Map(faces.map(row=>[row.name,row]))
                const bold = names.get('Arial-BoldMT'), italic = names.get('Arial-ItalicMT')
                document.body.dataset.faces = faces.length > 0 && faces.length === names.size &&
                  faces.every(row => row.name && row.family && row.weight > 0 && !row.path && !row.data) &&
                  (!bold || bold.weight === 700) && (!italic || italic.italic) ? String(faces.length) : 'invalid'
              }).catch(e=>document.body.dataset.faces='error')");
            await WaitForPage("!!document.body.dataset.faces");
            string count = await Web.ExecuteScriptAsync("Number(document.body.dataset.faces)");
            int faceCount;
            Require(int.TryParse(count, out faceCount) && faceCount > 0, "DirectWrite catalog failed");
            await Command("mapFonts");
            await WaitForPage("document.querySelector('.fmRow [data-state]') && document.querySelectorAll('#fmLocal option').length >= " + faceCount);
            await Web.ExecuteScriptAsync(@"(() => {
                const values = new Map([['ArialMT','Georgia'],['Georgia','ArialMT'],
                  ['Arial-BoldMT','Arial-ItalicMT'],['PingFangSC-Semibold','MicrosoftYaHei-Bold']])
                for (const row of document.querySelectorAll('.fmRow')) {
                  const el = row.querySelector('input')
                  el.value = values.get(row.querySelector('b').textContent)
                  el.dispatchEvent(new Event('input',{bubbles:true}))
                }
            })()");
            await WaitForPage("document.querySelector('.fontMap [data-commit]:enabled') && document.querySelectorAll('.fmLayers input:checked').length===3 && document.querySelector('.fmLayers input:disabled')");
            await Web.ExecuteScriptAsync("document.querySelector('.fontMap [data-commit]').click()");
            await Until(() => Text.StartsWith("●"), "remap fonts");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "undo font migration");
            await Command("redo");
            await Until(() => Text.StartsWith("●"), "redo font migration");
            await Save("字体替换.psd");
            await Command("closeTab");
            await Until(() => !Text.Contains("字体替换.psd"), "close after migration");
            await Open(Here("字体替换.psd"));
            await Command("mapFonts");
            await WaitForPage("document.querySelector('.fmFonts')?.textContent.includes('Arial-ItalicMT') && !document.querySelector('.fmFonts')?.textContent.includes('PingFangSC')");
            await Web.ExecuteScriptAsync("document.querySelector('.fontMap [data-dismiss]').click()");
            await Command("closeTab");
            await Until(() => !Text.Contains("字体替换.psd"), "close after verifying migration");
            Console.WriteLine("DirectWrite " + faceCount + " faces and batched font migration with undo and reopen passed");
            await Open(Here("output/playwright/glyph-origin.psd"));
            await Command("migration");
            await WaitForPage("document.querySelector('.migration [data-do=export]:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('.mgTabs [data-tab=fonts]').click()");
            await Web.ExecuteScriptAsync(@"window.photoSuperWindows.fontFaces().then(faces=>{
              document.body.dataset.known = faces.some(f=>f.name==='ArialMT') ? 'yes' : 'no'
            })");
            await WaitForPage("!!document.body.dataset.known");
            if (await Web.ExecuteScriptAsync("document.body.dataset.known==='yes'") == "true")
            {
                await WaitForPage("document.querySelector('.mgRows')?.innerText.includes('缺 2 字')");
                await Web.ExecuteScriptAsync("document.querySelector('.mgTools [data-do=mapFonts]').click()");
                await WaitForPage("document.querySelector('.fmGlyphs:not([hidden])')");
                await Web.ExecuteScriptAsync(@"(() => {
                    document.querySelector('.fmGlyphs input').click()
                    const el = document.querySelector('.fmRow [data-font]')
                    el.value = 'MicrosoftYaHei'
                    el.dispatchEvent(new Event('input',{bubbles:true}))
                })()");
                await WaitForPage("document.querySelector('.fontMap [data-commit]:enabled') && document.querySelector('.fmScope').innerText.includes('1 处')");
                await Web.ExecuteScriptAsync("document.querySelector('.fontMap [data-commit]').click()");
                await Until(() => Text.StartsWith("●"), "only missing glyphs");
                await Save("修补缺字.psd");
                Console.WriteLine("Two missing characters identified and repaired within one mixed run");
            }
            else
            {
                Console.WriteLine("ArialMT unavailable, bilingual character sample not run");
                await Web.ExecuteScriptAsync("document.querySelector('.migration [data-close]').click()");
            }
            await Command("closeTab");
            await Until(() => !Text.Contains("修补缺字.psd") && !Text.Contains("glyph-origin.psd"), "close after glyph repair");
        }

        private async Task OfflineMask()
        {
            await Open(Here("output/playwright/subject-ball.psd"));
            var time = Stopwatch.StartNew();
            await Command("sel:subject");
            await WaitForPage("!document.querySelector('#selStatus').hidden");
            var selection = await Web.ExecuteScriptAsync("document.querySelector('#selStatus').innerText");
            Require(!Text.StartsWith("●"), "transient selection must not change a project");
            await Command("mask");
            await WaitForPage("document.querySelector('.layer .mask')");
            await Save("主体蒙版.psd");
            await Command("closeTab");
            await Until(() => !Text.Contains("主体蒙版.psd"), "close after selection");
            await Open(Here("主体蒙版.psd"));
            await WaitForPage("document.querySelector('.layer .mask')");
            await Command("closeTab");
            await Until(() => !Text.Contains("主体蒙版.psd"), "close after reopening mask");
            Console.WriteLine("Offline subject, mask, save and reopen passed {0} ({1} ms)", selection, time.ElapsedMilliseconds);
        }

        private async Task HighDepth()
        {
            await Open(Here("原始.png"));
            await Save("原始导入.psd");
            await Command("export");
            await WaitForPage("document.querySelector('#modal[open] [name=format]')?.value === 'png16'");
            destination = Here("再次导出.png");
            await Web.ExecuteScriptAsync(@"(() => {
                const s = document.querySelector('#modal [name=colorSpace]')
                s.value = 'untagged'
                s.dispatchEvent(new Event('change',{bubbles:true}))
                document.querySelector('#modal .primary').click()
            })()");
            await Until(() => File.Exists(destination), "16-bit PNG export");
            await Command("closeTab");
            await Until(() => !Text.Contains("原始导入.psd"), "close PNG");
            Console.WriteLine("16-bit PNG to PSD and PNG export passed");
        }

        private async Task NativeEdits()
        {
            Directory.CreateDirectory("proof");
            Directory.CreateDirectory("reopened");
            foreach (var sample in new [] { "adjustments", "masks", "multi-style", "region-alpha", "embedded", "comps", "artboards" })
            {
                string name = sample + ".psd";
                string edited = Path.Combine("proof", name);
                await Open(Path.Combine(native, name));
                await Command("newLayer");
                await Until(() => Text.StartsWith("●"), "new layer " + name);
                await Save(edited);
                await Command("closeTab");
                await Until(() => !Text.Contains(name), "close " + name);
                await Open(Here(edited));
                await Save(Path.Combine("reopened", name));
                await Command("closeTab");
                await Until(() => !Text.Contains(name), "close reopened " + name);
                Console.WriteLine("Re-edited and reopened " + name);
            }
        }

        protected override async void OnShown(EventArgs args)
        {
            base.OnShown(args);
            try
            {
                if (launches)
                {
                    await LaunchCheck();
                    status = 0;
                    return;
                }
                await Until(() => Ready && Text.Contains("原稿.psd") && OpenHandles == 0, "initial document");
                Require(await Web.ExecuteScriptAsync("typeof photoSuperMac") == "\"undefined\"", "Mac bridge exposed");
                if (bundleFile != null)
                {
                    await Zip64();
                    status = 0;
                    return;
                }
                if (saveSession)
                {
                    await Menus();
                    await Updates();
                    await PinTemplate();
                    await SessionDraft();
                    status = 0;
                    return;
                }
                await RecoverDraft();
                await ReuseTemplate();
                await ClipboardRoundtrip();
                await EditText("EDIT ME", "Windows 校样");
                await Command("newLayer");
                await Until(() => Text.StartsWith("●"), "dirty state");
                await Save(null);
                Require(Text.StartsWith("●"), "Cancel marked document clean");
                await Save("已编辑.psd");
                await Command("closeTab");
                await Until(() => ProjectCount == 0 && !Text.Contains("已编辑.psd"), "close");
                await Open(Here("已编辑.psd"));
                await Save("第二次保存.psd");
                await EditText("Windows 校样", "Windows 已重开");
                await SaveAs("重开再编辑.psd");
                await Resave();
                await SmartRoundTrip();
                await ProtectedRoundTrip();
                await ColorSettings();
                await CanvasType();
                await Open(Path.Combine(root, "path-type.psb"));
                await EditText("Arc in motion", "Curve 校样");
                await Save("路径文字.psb");
                await Open(Path.Combine(root, "panorama.psd"));
                await Save("panorama.psd");
                await Open(Path.Combine(root, "profile.psb"));
                await Save("profile.psb");
                await ConvertRegionally();
                await Library();
                await MigrateLibrary();
                await RegionLayer();
                await ConnectedRegions();
                await Migration();
                await MapFonts();
                await HighDepth();
                await OfflineMask();
                if (native != null) await NativeEdits();
                Require(OpenHandles == 0, "Leaked handles");
                Require(failure == null, failure);
                using (var f = File.Create("editor.png"))
                    await Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, f);
                Console.WriteLine("Desktop open, type, cancel, copy, close, reopen, re-edit, PSB path, multi-chunk and regional conversion passed");
                status = 0;
            }
            catch (Exception e) { Console.Error.WriteLine(e); }
            finally { Application.ExitThread(); }
        }
    }
}
