// Compiled only in a disposable copy of the portable distribution.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

namespace PhotoSuper
{
    internal abstract class IsolatedEditor : Editor
    {
        sealed class OfflineFeed : ReleaseFeed
        {
            internal override SignedRelease Check(CancellationToken cancel)
            {
                return new SignedRelease {
                    version = typeof(Editor).Assembly.GetName().Version.ToString(3),
                    notes = new[] { "Offline" }, zip = new ReleaseFile {size = 1, sha256 = new string('0',64)}
                };
            }
        }

        static int status = 1;
        protected string failure;
        protected IsolatedEditor(int width, int height)
            : base(new string[0], Path.GetFullPath("profile/WebView2"), null, new OfflineFeed())
        {
            Size = new Size(width, height);
            WindowState = FormWindowState.Normal;
            ShowInTaskbar = false;
            Opacity = 0;
        }

        protected override bool ShowWithoutActivation { get { return true; } }
        internal override void Problem(string error) { failure = error; }
        internal override string[] Pick(bool large) { return new[] { Path.GetFullPath("input.psd") }; }
        internal override string SavePath(string name) { return Path.GetFullPath("result.psd"); }
        async Task Until(Func<bool> test, string label)
        {
            var time = Stopwatch.StartNew();
            while (!test()) {
                if (failure != null) throw new Exception(failure);
                if (time.ElapsedMilliseconds > 45000) throw new Exception("Timeout " + label);
                await Task.Delay(25);
            }
        }
        protected async Task OpenSample()
        {
            await Until(() => Ready, "ready");
            await Web.ExecuteScriptAsync("photoSuperCommand('open'); void 0");
            await Until(() => Text.Contains("input.psd") && OpenHandles == 0, "open");
        }
        protected async Task SaveCopy()
        {
            await Web.ExecuteScriptAsync("photoSuperCommand('save'); void 0");
            await Task.Delay(250);
            await Web.ExecuteScriptAsync("if(document.querySelector('#modal[open] .dialog-title')?.textContent.trim()==='检查 PSD 副本') document.querySelector('#modal .actions .primary').click()");
            await Until(() => File.Exists("result.psd") && !Text.StartsWith("●"), "save");
        }
        protected abstract Task Run();
        protected override async void OnShown(EventArgs e)
        {
            base.OnShown(e);
            try { await Run(); status = 0; }
            catch (Exception ex) { Console.Error.WriteLine(ex.ToString()); }
            finally { Application.ExitThread(); }
        }
        protected static int Test(Func<IsolatedEditor> create)
        {
            Console.OutputEncoding = new UTF8Encoding(false);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var editor = create()) Application.Run(editor);
            return status;
        }
    }
}
