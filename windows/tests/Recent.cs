using System;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;

namespace PhotoSuper
{
    internal partial class Smoke
    {
        private static object Field(object target, string key)
        {
            return target.GetType().GetProperty(key).GetValue(target, null);
        }

        private static void RecentTests()
        {
            var dir = Here("test-history");
            var history = new RecentFiles(dir);
            var path = Here("只读资料.psdt");
            var file = Path.Combine(dir, "Recent.bin");
            history.Remember(path);
            var list = (object[])Field(history.Handle("list", null), "items");
            Require(list.Length == 1 && (string)Field(list[0], "name") == "只读资料.psdt", "Display name");
            var token = (string)Field(list[0], "token");
            Reject(() => history.Resolve(path));
            Require(history.Resolve(token) == path, "Native token map");
            Require(!Encoding.UTF8.GetString(File.ReadAllBytes(file)).Contains("只读资料"), "History in plain text");
            history.Handle("pin", token);
            Reject(() => history.Resolve(token));
            for (int i = 0; i < 28; i++) history.Remember(Here("doc-" + i + ".psd"));
            list = (object[])Field(history.Handle("pause", null), "items");
            Require(list.Length == 24 && (string)Field(list[0], "name") == "只读资料.psdt", "Pinned eviction");
            var other = new RecentFiles(dir);
            other.Remember(Here("secret.psb"));
            list = (object[])Field(other.Handle("list", null), "items");
            Require((string)Field(list[1], "name") == "doc-27.psd", "Pause across instances");
            other.Handle("clear", null);
            Reject(() => history.Resolve((string)Field(list[0], "token")));
            Require(((object[])Field(history.Handle("resume", null), "items")).Length == 0, "Clear not shared");
            File.WriteAllText(file, "broken");
            history.Remember(path);
            Require((bool)Field(history.Handle("list", null), "damaged"), "Corrupt history reset without consent");
            Require((bool)Field(history.Handle("clear", null), "paused"), "Cleared unreadable profile must remain paused");
            Reject(() => new Output(path, 100).Dispose());
            Reject(() => new Output(Here("封面.PDD"), 100).Dispose());
            Console.WriteLine("History privacy, tickets, invalidation, limits, pause, clear and damaged cache passed");
        }

        private async Task PinTemplate()
        {
            File.Copy(Path.Combine(root, "type.psd"), "名片.psdt");
            selection = new [] { Here("名片.psdt") };
            await Command("open");
            await Until(() => Text.StartsWith("●") && Text.Contains("名片.psd") && OpenHandles == 0, "template as new tab");
            Require(ProjectCount == 0 && !Text.Contains("psdt"), "Template was writable");
            await Command("recent");
            await WaitForPage("document.querySelector('.recentItem bdi')?.textContent==='名片.psdt'");
            await Web.ExecuteScriptAsync("document.querySelector('.recentItem [data-pin]').click()");
            await WaitForPage("document.querySelector('.recentItem [data-pin]')?.getAttribute('aria-pressed')==='true'");
            await Web.ExecuteScriptAsync("document.querySelector('.recentFiles [data-close]').click()");
            await Command("closeTab");
            await WaitForPage("document.querySelector('#modal[open] [data-discard]')");
            await Web.ExecuteScriptAsync("document.querySelector('#modal [data-discard]').click()");
            await Until(() => Text.Contains("原稿.psd") && !Text.Contains("未保存"), "discard template");
        }

        private async Task ReuseTemplate()
        {
            await Command("recent");
            await WaitForPage("document.querySelector('.recentItem bdi')?.textContent==='名片.psdt'");
            await Web.ExecuteScriptAsync("document.querySelector('.recentFiles [data-open]').click()");
            await Until(() => Text.StartsWith("●") && Text.Contains("名片.psd") && OpenHandles == 0, "open pinned after restart");
            await EditText("EDIT ME", "Windows Template");
            await Save("模板作品.psd");
            await Command("closeTab");
            await Until(() => Text.Contains("原稿.psd") && ProjectCount == 0, "saved template release");
            await Command("recent");
            await WaitForPage("document.querySelectorAll('.recentItem bdi')[1]?.textContent==='模板作品.psd'");
            await Web.ExecuteScriptAsync(@"(()=>{
                const input=document.querySelector('.recentFiles input')
                input.value='模板作品'
                input.dispatchEvent(new Event('input'))
                document.querySelector('.recentFiles [data-open]').click()
            })()");
            await Until(() => Text.Contains("模板作品.psd") && OpenHandles == 0, "open recent saved PSD");
            Require(!Text.StartsWith("●") && ProjectCount == 0, "Reopen must not grant a write destination");
            await EditText("Windows Template", "Windows Recent");
            await Save("最近重编.psd");
            await Command("closeTab");
            await Until(() => Text.Contains("原稿.psd") && ProjectCount == 0, "close recent edit");
            Console.WriteLine("Pinned template after restart, separate save, recent open, re-edit and no inherited write permission passed");
        }
    }
}
