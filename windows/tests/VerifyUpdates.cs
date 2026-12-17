// Compiled against the unpacked release, with no changes to product binaries.
// Local checks use the exact files in build. Online compares the published feed.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Web.Script.Serialization;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

namespace PhotoSuper
{
    internal class VerifyUpdates
    {
        private sealed class LocalFeed : ReleaseFeed
        {
            internal string Root;
            internal override void Download(SignedRelease release, bool installed, Stream output,
                CancellationToken token, IProgress<int> progress)
            {
                using (var stream = File.OpenRead(Path.Combine(Root, Windows + (installed ? ".exe" : ".zip"))))
                    stream.CopyTo(output);
                progress.Report(100);
            }
        }

        private sealed class Meter : IProgress<int>
        {
            internal int Percent;
            public void Report(int p) { Check(p >= Percent && p <= 100, "progress"); Percent = p; }
        }

        static void Check(bool ok, string message)
        {
            if (!ok) throw new InvalidOperationException(message);
        }

        static void Reject(Action action)
        {
            try { action(); }
            catch (UpdateProblem) { return; }
            throw new Exception("Unverified update accepted");
        }

        static void CheckRollback()
        {
            string[] files = {
                "PhotoSuper.exe.config", "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll",
                "WebView2Loader.dll", "WebView2-LICENSE.txt", "WebView2-NOTICE.txt", "LICENSE.txt",
                "THIRD_PARTY_NOTICES.txt", "README.txt", "PhotoSuper.exe"
            };
            Directory.CreateDirectory("trial");
            Directory.CreateDirectory("portable");
            foreach (var name in files)
            {
                File.WriteAllText(Path.Combine("portable",name), "original");
                File.WriteAllText(Path.Combine("trial",name + ".new"), "new");
            }
            string artwork = Path.Combine("portable", "作品.psd");
            File.WriteAllText(artwork, "untouched");
            using (var locked = File.Open(Path.Combine("portable",files[5]), FileMode.Open, FileAccess.Read, FileShare.None))
            {
                try { UpdateStage.ReplaceFiles("trial","portable"); throw new Exception("Unexpected lock bypass"); }
                catch (IOException) { }
            }
            Check(files.All(f => File.ReadAllText(Path.Combine("portable", f)) == "original"), "Partial rollback");
            foreach (var f in files) File.WriteAllText(Path.Combine("trial", f + ".new"), "new");
            UpdateStage.ReplaceFiles("trial","portable");
            Check(files.All(f => File.ReadAllText(Path.Combine("portable", f)) == "new"), "Incomplete update");
            Check(File.ReadAllText(artwork) == "untouched", "Unexpected file changed");
            Console.WriteLine("PASS portable locked-file rollback, retry and artwork preservation");
        }

        private class WindowFeed : ReleaseFeed
        {
            internal int Completed;
            internal string Local;
            internal override SignedRelease Check(CancellationToken token)
            {
                var item = Local == null ? base.Check(token) : SignedRelease.Read(Local, true);
                Interlocked.Increment(ref Completed);
                return item;
            }
        }

        private class ReleaseWindow : Editor
        {
            private readonly WindowFeed feed;
            internal Exception Failure;
            internal ReleaseWindow(WindowFeed value) : base(new string[0], Path.GetFullPath("view/profile"), null, value)
            {
                feed = value;
                ShowInTaskbar = false;
                Opacity = 0;
                WindowState = FormWindowState.Normal;
            }

            internal override void Problem(string message) { Failure = new Exception(message); }
            protected override async void OnShown(EventArgs args)
            {
                base.OnShown(args);
                try
                {
                    for (int i = 0; i < 420 && feed.Completed == 0 && Failure == null; ++i) await Task.Delay(100);
                    Check(feed.Completed == 1, "Expected one successful startup check");
                    await Task.Delay(250);
                    string opened = await Web.ExecuteScriptAsync(@"(() => {
                        if (document.querySelector('dialog[open]') || !document.querySelector('#updateNotice').hidden) return false
                        document.querySelector('nav [data-menu=帮助]').click()
                        document.querySelector('#menu [data-action=checkUpdates]').click()
                        return true
                    })()");
                    Check(opened == "true", "Unexpected startup UI");
                    string phase = "";
                    for (int i = 0; i < 340; ++i)
                    {
                        await Task.Delay(100);
                        phase = await Web.ExecuteScriptAsync("document.querySelector('#updateDialog[open]')?.dataset.phase");
                        if (phase != "\"check\"") break;
                    }
                    Check(phase == "\"current\"" && feed.Completed == 2, "Unexpected check result: " +
                        await Web.ExecuteScriptAsync("document.querySelector('#updateDialog').innerText"));
                    string summary = await Web.ExecuteScriptAsync(@"(() => {
                        const el = document.querySelector('#updateDialog')
                        el.querySelector('summary').click()
                        return el.innerText
                    })()");
                    Check(summary.Contains("已是最新版本") && summary.Contains("本版更新内容") &&
                        summary.Contains(typeof(Editor).Assembly.GetName().Version.ToString(3)), "Missing version or notes");
                    await Task.Delay(300);
                    using (var file = File.Create("checked.png"))
                        await Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, file);
                    Console.WriteLine("PASS WebView startup and Help menu version " + Path.GetFullPath("checked.png"));
                }
                catch (Exception ex) { Failure = ex; }
                finally { Close(); }
            }
        }

        [STAThread]
        static void Main(string[] args)
        {
            var build = Path.GetFullPath(args[0]);
            var json = new JavaScriptSerializer();
            var envelope = File.ReadAllText(Path.Combine(build,ReleaseFeed.Manifest));
            var release = SignedRelease.Read(envelope, false);
            var body = File.ReadAllText(Path.Combine(build,"release.md"));
            var record = new { body, tag_name = "v" + release.version, draft = false, prerelease = false };
            string response = json.Serialize(record);
            Check(release.version == typeof(Editor).Assembly.GetName().Version.ToString(3), "Editor version");
            Check(SignedRelease.Read(response, true).Envelope == release.Envelope, "API and asset diverged");
            Reject(() => SignedRelease.Read(response.Replace("v" + release.version, "v100.0.0"), true));
            Reject(() => SignedRelease.Read(response.Replace("false","true"), true));
            Reject(() => SignedRelease.Read(envelope.Replace("\"payload\":\"","\"payload\":\"AAAA"), false));
            Reject(() => SignedRelease.Read(envelope.Replace("\"signature\":\"","\"signature\":\"AAAA"), false));
            Reject(() => SignedRelease.Read("{}",false));
            Reject(() => release.exe.Verify(new MemoryStream(new byte[7])));
            Reject(() => new ReleaseFile { size = 3, sha256 = new string('0',64) }.Verify(new MemoryStream(new byte[3])));
            Check(ReleaseFeed.Trusted(new Uri(ReleaseFeed.Releases+"latest")), "Trusted release");
            foreach (var url in new [] {
                "https://github.com.evil.invalid/", "https://github.com:1234/RainbowLion0320/PhotoSuper/releases/",
                "https://github.com/Other/Project/releases/latest", "https://github.com@attacker.invalid/x",
                "https://release-assets.githubusercontent.com.evil.invalid/asset", "http://github.com/RainbowLion0320/PhotoSuper/releases/",
                "file:///C:/test", "https://api.github.com/repos/RainbowLion0320/PhotoSuper/releases/latest?unsafe"
            }) Check(!ReleaseFeed.Trusted(new Uri(url)), "Unexpected update source " + url);
            Console.WriteLine("PASS signed API and asset, version, channel, signature, origin, size and hash rejection");
            CheckRollback();
            bool online = args.Length > 1 && args[1] == "--online";
            ReleaseFeed feed = online ? new ReleaseFeed() : new LocalFeed { Root = build };
            if (online)
            {
                var live = feed.Check(CancellationToken.None);
                Check(live.Envelope == release.Envelope, "Public manifest differs from local build");
                Console.WriteLine("PASS published release metadata " + live.version);
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var window = new ReleaseWindow(new WindowFeed { Local = online ? null : response }))
            {
                Application.Run(window);
                if (window.Failure != null) throw window.Failure;
            }
            using (var timeout = new CancellationTokenSource(TimeSpan.FromMinutes(5)))
            foreach (bool installed in new [] { true, false })
            {
                var meter = new Meter();
                using (var stage = new UpdateStage(installed, Path.GetFullPath("profile"), Path.GetFullPath("sandbox")))
                    stage.Prepare(feed, release, timeout.Token, meter);
                Check(meter.Percent == 100, "Missing progress");
                Console.WriteLine("PASS " + (online ? "public " : "local ") + (installed ? "EXE" : "ZIP") +
                    " verified and staged without launching");
            }
        }
    }
}
