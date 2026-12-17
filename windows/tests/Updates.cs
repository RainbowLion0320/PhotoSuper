// This fake transport exists only in the isolated WebView smoke-test executable.
// No product URLs, manifests, or user files are changed by these exercises.
using System;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

namespace PhotoSuper
{
    internal partial class Smoke
    {
        private sealed class OfflineUpdates : ReleaseFeed
        {
            internal volatile bool Available;
            internal int Checks, Transfers;
            internal override SignedRelease Check(CancellationToken cancel)
            {
                Interlocked.Increment(ref Checks);
                Version v = typeof(Editor).Assembly.GetName().Version;
                return new SignedRelease {
                    version = Available ? new Version(v.Major, v.Minor, v.Build + 1).ToString() : v.ToString(3),
                    notes = new [] { "测试升级 · 保留正在编辑的文件", "请勿解析 <b>任意标签</b>" },
                    zip = new ReleaseFile { size = 4096, sha256 = new string('0',64) }
                };
            }
            internal override void Download(SignedRelease record, bool installed, Stream file,
                CancellationToken cancel, IProgress<int> progress)
            {
                Interlocked.Increment(ref Transfers);
                file.Write(new byte[4096], 0, 4096);
                progress.Report(42);
                if (Transfers == 1) cancel.WaitHandle.WaitOne(12000);
                cancel.ThrowIfCancellationRequested();
            }
        }

        private static readonly OfflineUpdates Feed = new OfflineUpdates();

        private async Task Updates()
        {
            string before = Text;
            await Until(() => Feed.Checks > 0, "quiet update check");
            await WaitForPage("!document.querySelector('dialog[open]') && document.querySelector('#updateNotice').hidden");
            Require(Feed.Checks == 1 && Feed.Transfers == 0, "Startup should only check");
            await ClickMenu("nav [data-menu=帮助]");
            await ClickMenu("#menuPane-0 [data-action=checkUpdates]");
            await WaitForPage("document.querySelector('#updateDialog[open][data-phase=current]')");
            await ClickMenu("#updateDialog [data-go]");
            Feed.Available = true;
            await Command("checkUpdates");
            await WaitForPage("document.querySelector('#updateDialog[open][data-phase=available]')");
            await WaitForPage("document.querySelector('#updateDialog ul').innerText.includes('<b>') && !document.querySelector('#updateDialog li b')");
            await ClickMenu("#updateDialog [data-later]");
            Require(Feed.Transfers == 0, "Deferral fetched an update");
            await Command("checkUpdates");
            await WaitForPage("document.querySelector('#updateDialog[data-phase=available]')");
            await ClickMenu("#updateDialog [data-go]");
            await WaitForPage("document.querySelector('#updateDialog output').textContent === '42%'");
            await ClickMenu("#updateDialog [data-go]");
            await WaitForPage("!document.querySelector('dialog[open]')");
            await Until(() => !Directory.GetDirectories(".", ".PhotoSuper-Update-*").Any(), "Cancelled update removed");
            await Command("checkUpdates");
            await WaitForPage("document.querySelector('#updateDialog[data-phase=available]')");
            await ClickMenu("#updateDialog [data-go]");
            await WaitForPage("document.querySelector('#updateDialog[data-phase=error]')?.textContent.includes('校验失败')");
            await ClickMenu("#updateDialog [data-dismiss]");
            Require(Feed.Transfers == 2 && before == Text, "Update failure affected work");
            Feed.Available = false;
            Console.WriteLine("PhotoSuper native update checks passed: startup, help, current, new, later, progress, cancel, integrity failure");
        }
    }
}
