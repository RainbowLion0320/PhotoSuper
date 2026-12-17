using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace PhotoSuper
{
    internal partial class Smoke
    {
        private static bool launches;
        private static readonly string[] example = { "二号 稿.psd", "三号's.psd", "四号&转存.psd", "五号【原】.psd" };

        private static int ForwardLaunch(string[] paths)
        {
            using (var session = new DesktopSession())
            {
                Require(!session.Primary, "Concurrent owner");
                session.Forward(paths).GetAwaiter().GetResult();
            }
            return 0;
        }

        private static Task SendFiles(params string[] names)
        {
            return Task.Run(() => {
                var info = new ProcessStartInfo(Application.ExecutablePath, "--send " +
                    string.Join(" ", names.Select(name => "\"" + name + "\"")));
                info.UseShellExecute = false;
                info.WorkingDirectory = Here("来稿");
                info.CreateNoWindow = true;
                info.WindowStyle = ProcessWindowStyle.Hidden;
                using (var child = Process.Start(info))
                {
                    Require(child.WaitForExit(18000), "Explorer child hung");
                    Require(child.ExitCode == 0, "Explorer child did not hand off files");
                }
            });
        }

        private static void Launches()
        {
            Reject(() => DesktopSession.Files(new[] { "a.psd\nb.psd" }));
            Reject(() => DesktopSession.Files(new string[513]));
            Directory.CreateDirectory("来稿");
            foreach (var file in example.Concat(new [] { "首发.psd" }))
                File.Copy(Path.Combine(root, "type.psd"), Path.Combine("来稿", file));
            using (var session = new DesktopSession())
            using (var form = new Smoke())
            {
                Require(session.Primary, "Missing initial owner");
                form.Listen(session);
                // Deliver before the message loop and WebView exist.
                SendFiles("首发.psd").GetAwaiter().GetResult();
                Application.Run(form);
            }
            using (var next = new DesktopSession()) Require(next.Primary, "Owner lock leaked");
        }

        private async Task LaunchCheck()
        {
            await Until(() => Ready && Text.Contains("首发.psd") && OpenHandles == 0, "cold handoff");
            await WaitForPage("document.querySelectorAll('#tabs .tab').length === 3");
            await EditText("EDIT ME", "Explorer draft");
            await Command("closeTab");
            await WaitForPage("document.querySelector('#modal[open] [data-discard]')");
            await Task.WhenAll(SendFiles(example[0], example[1]), SendFiles(example[2]), SendFiles(example[3]));
            await Task.Delay(350);
            Require(OpenHandles == 0 && Text.Contains("首发.psd") && Text.StartsWith("●"),
                "Launch interrupted an unfinished edit");
            await Web.ExecuteScriptAsync("document.querySelector('#modal[open]').querySelector('.cancel').click();void 0");
            await WaitForPage("document.querySelectorAll('#tabs .tab').length === 7");
            await Until(() => OpenHandles == 0, "handoff released sources");
            var titles = await Web.ExecuteScriptAsync("document.querySelector('#tabs').innerText");
            foreach (var title in example) Require(titles.Contains(title), "Missing handoff: " + title);
            Require(!titles.Contains("来稿"), "Native path leaked into tabs");
            WindowState = FormWindowState.Minimized;
            await SendFiles();
            await Until(() => WindowState != FormWindowState.Minimized, "empty launch restores window");
            await Web.ExecuteScriptAsync("[...document.querySelectorAll('#tabs .tab')].find(t=>t.textContent.includes('首发.psd')).click()");
            await Until(() => Text.Contains("首发.psd") && Text.StartsWith("●"), "draft preserved");
            await EditText("Explorer draft", "Restored from Explorer");
            await Save("连续打开.psd");
            Require(OpenHandles == 0 && failure == null, failure ?? "leaked launch handle");
            Console.WriteLine("Cold start, concurrent relative paths, modal, restore and dirty draft re-edit passed");
        }
    }
}
