using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: InternalsVisibleTo("PhotoSuper.Smoke")]

namespace PhotoSuper
{
    internal class Editor : Form
    {
        private const string Page = "https://photosuper.invalid/editor";
        private const string Product = "PhotoSuper";
        private readonly Assembly assembly = typeof(Editor).Assembly;
        internal readonly WebView2 Web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(28, 30, 32) };
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 1200000, RecursionLimit = 6 };
        private readonly Dictionary<string, Source> sources = new Dictionary<string, Source>();
        private readonly Dictionary<string, ProjectFile> projects = new Dictionary<string, ProjectFile>();
        private readonly string userData;
        private readonly List<string> pending = new List<string>();
        private bool waitingForOpen;
        private bool dirty, closing, requestedExit, restarting;
        private Output writer;
        private readonly ClipboardTransfer clipboard;
        private readonly RecoveryVault recovery;
        private readonly RecentFiles recent;
        private readonly DesktopUpdates updates;
        private readonly ImageEdits imageEdits;
        internal bool Ready { get; private set; }
        internal int OpenHandles => sources.Count;
        internal int ProjectCount => projects.Count;

        [STAThread]
        private static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            if (args.Length == 2 && args[0] == UpdateStage.Apply)
            {
                UpdateStage.ApplyPortable(args);
                return;
            }
            var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Product, "WebView2");
            try
            {
                using (var session = new DesktopSession())
                {
                    if (!session.Primary)
                    {
                        session.Forward(args).GetAwaiter().GetResult();
                        return;
                    }
                    using (var editor = new Editor(DesktopSession.Files(args), data))
                    {
                        _ = UpdateStage.CleanLater(Path.GetDirectoryName(data));
                        editor.Listen(session);
                        Application.Run(editor);
                    }
                }
            }
            catch (Exception ex)
            {
                MessageBox.Show("无法打开 PhotoSuper 窗口，请检查文件并重试。\n" + ex.Message,
                    Product, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }

        internal Editor(string[] args, string storage, IImageBoard imageBoard = null, ReleaseFeed updateFeed = null)
        {
            clipboard = new ClipboardTransfer(imageBoard ?? new ImageBoard(() => {
                if (!ContainsFocus) throw new IOException("请切换到 PhotoSuper 窗口后再使用剪贴板。");
                return Handle;
            }));
            pending.AddRange(args);
            userData = storage;
            var root = Path.GetDirectoryName(Path.GetFullPath(storage));
            recovery = new RecoveryVault(Path.Combine(root, "Recovery"));
            recent = new RecentFiles(root);
            imageEdits = new ImageEdits(root);
            updates = new DesktopUpdates(root, percent => {
                if (!closing && !IsDisposed && Web.CoreWebView2 != null)
                    Web.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { updateProgress = percent }));
            }, updateFeed);
            Text = Product;
            Icon = Icon.ExtractAssociatedIcon(assembly.Location);
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleMode = AutoScaleMode.Dpi;
            BackColor = Web.DefaultBackgroundColor;
            MinimumSize = new Size(880, 560);
            Size area = Screen.PrimaryScreen.WorkingArea.Size;
            Size = new Size(Math.Min(area.Width, 1640), Math.Min(area.Height, 1060));
            if (area.Width <= 1640 || area.Height <= 1020) WindowState = FormWindowState.Maximized;
            Controls.Add(Web);
        }

        internal void Listen(DesktopSession session)
        {
            // Create the UI handle before the first child can enqueue a request.
            _ = Handle;
            session.Listen(paths => {
                lock (pending)
                {
                    if (closing || restarting || !IsHandleCreated || pending.Count + paths.Length > 1024) return false;
                    pending.AddRange(paths);
                    BeginInvoke(new Action(() => {
                        if (closing || IsDisposed) return;
                        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
                        Activate();
                        if (!Ready || waitingForOpen) return;
                        lock (pending) if (pending.Count == 0) return;
                        waitingForOpen = true;
                        Web.CoreWebView2.PostWebMessageAsJson("{\"openPending\":true}");
                    }));
                    return true;
                }
            });
        }

        private string[] TakePending()
        {
            lock (pending)
            {
                waitingForOpen = false;
                var paths = pending.ToArray();
                pending.Clear();
                return paths;
            }
        }

        protected override async void OnShown(EventArgs args)
        {
            base.OnShown(args);
            try { await StartEditor(); }
            catch (Exception e)
            {
                Problem("编辑器启动失败。请确认已安装 Microsoft Edge WebView2 运行时。\n" + e.Message);
                Close();
            }
        }

        private string Script(string name)
        {
            using (var sr = new StreamReader(assembly.GetManifestResourceStream(name))) return sr.ReadToEnd();
        }

        private async Task StartEditor()
        {
            var env = await CoreWebView2Environment.CreateAsync(null, userData);
            await Web.EnsureCoreWebView2Async(env);
            var view = Web.CoreWebView2;
            var settings = view.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.IsPinchZoomEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.AreHostObjectsAllowed = false;
            settings.AreDevToolsEnabled = false;
            view.NavigationStarting += (_, e) => e.Cancel = e.Uri != Page || Ready;
            view.NewWindowRequested += (_, e) => e.Handled = true;
            view.DownloadStarting += (_, e) => e.Cancel = true;
            view.PermissionRequested += (_, e) => {
                if (e.PermissionKind != CoreWebView2PermissionKind.ClipboardRead || !e.IsUserInitiated)
                    e.State = CoreWebView2PermissionState.Deny;
            };
            // A stable, local origin gives the journal and preferences a persistent store.
            // Only the embedded file is served, never its directory or a network fallback.
            view.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            view.WebResourceRequested += (_, e) => {
                if (e.Request.Uri == Page && e.Request.Method == "GET" &&
                    e.ResourceContext == CoreWebView2WebResourceContext.Document)
                    e.Response = env.CreateWebResourceResponse(assembly.GetManifestResourceStream("editor.html"),
                        200, "OK", "Content-Type: text/html; charset=utf-8\r\nCache-Control: no-store");
                else if (!e.Request.Uri.StartsWith("blob:") && !e.Request.Uri.StartsWith("data:"))
                    e.Response = env.CreateWebResourceResponse(null, 403, "Forbidden", "");
            };
            await view.AddScriptToExecuteOnDocumentCreatedAsync(
                "if (window === top && location.href === '" + Page + "') {\n" +
                Script("windows.js") + "\n" + Script("transfer.js") + "\n}");
            view.WebMessageReceived += (_, e) => {
                if (e.Source != Page || closing) return;
                var payload = e.WebMessageAsJson;
                // A native dialog must run after the WebView event finishes.
                BeginInvoke(new Action(() => Receive(payload)));
            };
            view.ProcessFailed += (_, e) => {
                if (e.ProcessFailedKind != CoreWebView2ProcessFailedKind.RenderProcessExited &&
                    e.ProcessFailedKind != CoreWebView2ProcessFailedKind.BrowserProcessExited) return;
                BeginInvoke(new Action(() => {
                    if (closing) return;
                    ReleaseFiles();
                    Problem("编辑器进程已停止。请重新启动 PhotoSuper，并检查「文件 → 版本与恢复」。");
                    dirty = false;
                    Close();
                }));
            };
            view.Navigate(Page);
            Web.Focus();
        }

        private readonly FontCatalog fontCatalog = new FontCatalog();
        private readonly ColorCatalog colorCatalog = new ColorCatalog();
        private async void Receive(string payload)
        {
            if (closing || IsDisposed) return;
            var id = 0;
            try
            {
                var msg = json.Deserialize<Dictionary<string, object>>(payload);
                id = Convert.ToInt32(msg["id"]);
                object value = Dispatch(msg);
                if (value is Task<object> pending) value = await pending;
                if (closing || IsDisposed || Web.CoreWebView2 == null) return;
                Web.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { id, value }));
            }
            catch (Exception e)
            {
                if (!closing && Web.CoreWebView2 != null)
                    Web.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { id, error = e.Message }));
            }
        }

        internal virtual string[] Pick(bool large)
        {
            string masks = string.Join(";", Source.Extensions.Split(' ').Select(x => "*." + x));
            using (var dialog = new OpenFileDialog {
                Title = large ? "分区打开大文档" : "打开文件",
                Multiselect = true,
                CheckFileExists = true,
                RestoreDirectory = true,
                Filter = (large ? "" : "支持的图像|" + masks + "|") + "Photoshop 文档|*.psd;*.psb;*.psdt;*.pdd"
            }) return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileNames : Array.Empty<string>();
        }

        internal virtual string SavePath(string name)
        {
            string ext = Path.GetExtension(name).TrimStart('.');
            if (ext.Length > 12 || !ext.All(char.IsLetterOrDigit)) ext = "";
            using (var dialog = new SaveFileDialog {
                Title = "存储副本", FileName = name, DefaultExt = ext, OverwritePrompt = true,
                RestoreDirectory = true, AddExtension = true, CheckPathExists = true,
                Filter = ext == "" ? "文件|*.*" : ext.ToUpperInvariant() + " 文件|*." + ext
            }) return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : null;
        }

        internal virtual void Problem(string message) =>
            MessageBox.Show(this, message, Product, MessageBoxButtons.OK, MessageBoxIcon.Warning);

        private object Import(string[] paths, bool large)
        {
            var files = new List<object>();
            foreach (string path in paths)
            {
                try
                {
                    var f = new Source(path, large);
                    sources.Add(f.Token, f);
                    files.Add(new { name = f.Name, token = f.Token, large = f.Large, size = f.Length, type = f.Mime });
                }
                catch (Exception e) { Problem("打开失败\n" + e.Message); }
            }
            return files;
        }

        private async Task<object> RestartForUpdate()
        {
            lock (pending)
            {
                // Check again after the asynchronous transfer, including
                // other tabs, Explorer requests and any native writer.
                if (!Ready || dirty || writer != null || waitingForOpen || pending.Count != 0)
                    throw new UpdateProblem("请先完成文件操作，保存所有作品后再更新。");
                restarting = true;
            }
            try
            {
                await updates.Install();
                lock (pending) closing = true;
                BeginInvoke(new Action(Close));
                return true;
            }
            finally { lock (pending) restarting = false; }
        }

        internal object Dispatch(Dictionary<string, object> msg)
        {
            if (restarting) throw new UpdateProblem("正在重启 PhotoSuper，请稍候。");
            string Str(string key) => msg[key] as string ?? throw new IOException("消息格式无效。");
            long Number(string key) => Convert.ToInt64(msg[key]);
            Source FileForToken() => sources.TryGetValue(Str("token"), out var input)
                ? input : throw new IOException("读取已结束，请重新打开原稿。");
            Output Active() => writer ?? throw new IOException("未选择保存位置。");
            byte[] Block(bool copy)
            {
                int count = checked((int)Number("count"));
                if (!copy && count > Source.Chunk) throw new IOException("分片过大。");
                return FileForToken().Range(Number("offset"), count);
            }
            switch (Str("action"))
            {
                case "ready":
                    Ready = true;
                    return Import(TakePending(), false);
                case "openPending": return Import(TakePending(), false);
                case "open": return Import(Pick(false), false);
                case "openLarge": return Import(Pick(true), true);
                case "recent":
                    return recent.Handle(Str("step"), msg.ContainsKey("token") ? Str("token") : null);
                case "openRecent": return Import(new [] { recent.Resolve(Str("token")) }, Convert.ToBoolean(msg["large"]));
                case "remember":
                    recent.Remember(FileForToken().Location);
                    return true;
                case "read": return Convert.ToBase64String(FileForToken().Next());
                case "source": return Convert.ToBase64String(Block(false));
                case "releaseSource":
                    FileForToken().Dispose();
                    sources.Remove(Str("token"));
                    return true;
                case "verifySource": FileForToken().Verify(); return true;
                case "clearDigest": FileForToken().ClearDigest(); return true;
                case "archiveDigest":
                    return FileForToken().ArchiveDigest(Number("offset"), checked((int)Number("count")),
                        Convert.ToBoolean(msg["begin"]), Convert.ToBoolean(msg["end"]));
                case "clipboard": return clipboard.Handle(msg);
                case "recovery": return recovery.Handle(msg);
                case "forgetProject":
                    projects.Remove(Str("token"));
                    return true;
                case "beginProject":
                    if (writer != null) throw new IOException("另一个文件正在保存。");
                    string ticket = Str("token");
                    int version = Convert.ToBoolean(msg["psb"]) ? 2 : 1;
                    ProjectFile previous = null;
                    if (ticket.Length > 0 && !projects.TryGetValue(ticket, out previous))
                        throw new IOException("工作副本已失效。请用 Ctrl+Shift+S 另存为新文件。");
                    string chosen = previous?.Destination ?? SavePath(Output.SuggestedName(Str("name")));
                    if (chosen == null) return false;
                    writer = new Output(chosen, Number("size"), version, previous);
                    return true;
                case "beginArchive":
                    if (writer != null) throw new IOException("另一个文件正在保存。");
                    string bundle = SavePath(Output.SuggestedName(Str("name")));
                    if (bundle == null) return false;
                    writer = Output.Archive(bundle);
                    return true;
                case "begin":
                    if (writer != null) throw new IOException("另一个文件正在保存。");
                    string path = SavePath(Output.SuggestedName(Str("name")));
                    if (path == null) return false;
                    writer = new Output(path, Number("size"));
                    return true;
                case "write":
                    var bytes = Convert.FromBase64String(Str("chunk"));
                    if (bytes.Length > Source.Chunk) throw new IOException("分片过大。");
                    Active().Append(bytes);
                    return true;
                case "copyRange": Active().Append(Block(true)); return true;
                case "regionBatch":
                    Active().Append(FileForToken().RegionBatch(msg["ops"] as System.Collections.IList,
                        Convert.FromBase64String(Str("chunk"))));
                    return true;
                case "finishArchive":
                    try
                    {
                        Active().CommitArchive(Number("size"));
                        return true;
                    }
                    finally { CancelWrite(); }
                case "finish":
                    try
                    {
                        Active().Commit();
                        recent.Remember(writer.Destination, true);
                        var saved = writer.Saved;
                        if (saved == null) return true;
                        foreach (var old in projects.Values.Where(p =>
                            string.Equals(p.Destination, saved.Destination, StringComparison.OrdinalIgnoreCase)).ToArray())
                            projects.Remove(old.Token);
                        projects.Add(saved.Token, saved);
                        return new { token = saved.Token, name = Path.GetFileName(saved.Destination), psb = saved.Version == 2 };
                    }
                    finally { CancelWrite(); }
                case "cancel": CancelWrite(); return true;
                case "problem": Problem(Str("message")); return true;
                case "status":
                    dirty = Convert.ToBoolean(msg["dirty"]);
                    bool activeDirty = msg.ContainsKey("activeDirty") ? Convert.ToBoolean(msg["activeDirty"]) : dirty;
                    long others = msg.ContainsKey("otherDirty") ? Number("otherDirty") : 0;
                    Text = (activeDirty ? "●  " : "") + Str("title") +
                        (others > 0 ? "  ·  另有 " + others + " 份未保存" : "") + "  —  " + Product;
                    return true;
                case "inpaint": return imageEdits.Dispatch(msg);
                case "update":
                    switch (Str("step"))
                    {
                        case "check": case "download": return updates.Run(Str("step"));
                        case "cancel": updates.Cancel(); return true;
                        case "releases": DesktopUpdates.OpenReleases(); return true;
                        case "install": return RestartForUpdate();
                        default: throw new UpdateProblem("未知的更新操作。");
                    }
                case "finishClose":
                    if (!requestedExit || dirty || writer != null) return false;
                    requestedExit = false;
                    BeginInvoke(new Action(Close));
                    return true;
                case "colorProfiles": return colorCatalog.List();
                case "colorProfileChunk": return colorCatalog.Read(Str("token"), Number("offset"), checked((int)Number("count")));
                case "fontMissing":
                    return fontCatalog.Missing(Str("name"), Str("characters"));
                case "fontFaces":
                    return fontCatalog.Page(checked((int)Number("offset")),
                        msg.ContainsKey("refresh") && Convert.ToBoolean(msg["refresh"]));
                case "fonts":
                    using (var fonts = new InstalledFontCollection())
                        return fonts.Families.SelectMany(x => new [] { x.Name, x.GetName(1033) })
                            .Distinct().OrderBy(x => x).ToArray();
                default: throw new IOException("未知的桌面操作。");
            }
        }

        private void CancelWrite() { writer?.Dispose(); writer = null; }
        private void ReleaseFiles()
        {
            updates.Dispose();
            imageEdits.Dispose();
            CancelWrite();
            clipboard.Dispose();
            recovery.Dispose();
            foreach (var pair in sources) pair.Value.Dispose();
            sources.Clear();
            projects.Clear();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            if (e.Cancel) return;
            if (restarting && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; return; }
            if (dirty && Ready && !closing && e.CloseReason == CloseReason.UserClosing && Web.CoreWebView2 != null)
            {
                // Keep the window live through Save As, cancellation, and
                // nested smart-object updates. Only the last clean tab can
                // request a second, successful close.
                e.Cancel = true;
                requestedExit = true;
                BeginInvoke(new Action(async () =>
                {
                    if (closing || IsDisposed) return;
                    try { await Web.ExecuteScriptAsync("window.photoSuperRequestClose();void 0"); }
                    catch (Exception ex) { if (!closing) Problem("无法检查未保存的文档。\n" + ex.Message); }
                }));
                return;
            }
            if ((dirty || writer != null) && MessageBox.Show(this,
                writer != null ? "正在保存副本。确定中断保存并退出？" : "仍有未保存的文档。确定放弃这些修改并退出？",
                Product, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
            {
                e.Cancel = true;
                return;
            }
            lock (pending) closing = true;
            ReleaseFiles();
        }
    }
}
