using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace PhotoSuper
{
    internal sealed class EditRegions : IsolatedEditor
    {
        readonly string url;
        readonly string profile = Path.GetFullPath("profile/ImageEdit-compatible.dat");
        EditRegions(string endpoint) : base(1280, 780)
        {
            if (!endpoint.StartsWith("http://127.0.0.1:", StringComparison.Ordinal))
                throw new Exception("Only loopback is permitted");
            url = endpoint;
        }
        protected override async Task Run()
        {
            await OpenSample();
            var source = "window.editUrl=" + new JavaScriptSerializer().Serialize(url) + ";\n" + File.ReadAllText("page.js");
            await Web.ExecuteScriptAsync(source);
            var timer = Stopwatch.StartNew();
            bool checkedProfile = false, pending = false;
            while (true) {
                if (failure != null) throw new Exception(failure);
                var step = await Web.ExecuteScriptAsync("window.editStatus");
                if (step == "\"passed\"") break;
                if (step == "\"profile\"" && !checkedProfile) {
                    string data = Encoding.UTF8.GetString(File.ReadAllBytes(profile));
                    if (data.Contains("test-value") || data.Contains(url)) throw new Exception("Unprotected profile");
                    checkedProfile = true;
                    await Web.ExecuteScriptAsync("window.checkedProfile=true");
                }
                if (step == "\"pending\"" && !pending && File.Exists("pending")) {
                    pending = true;
                    await Web.ExecuteScriptAsync("window.receivedPending=true");
                }
                if (step.StartsWith("\"error", StringComparison.Ordinal)) throw new Exception(step);
                if (timer.ElapsedMilliseconds > 90000) throw new Exception("Page timeout " + step);
                await Task.Delay(40);
            }
            if (!checkedProfile || !pending || File.Exists(profile)) throw new Exception("Profile/cancel checks incomplete");
            await SaveCopy();
            Console.WriteLine("WebView2 " + Web.CoreWebView2.Environment.BrowserVersionString + " saved and forgot credentials");
        }
        [STAThread] static int Main(string[] args)
        {
            return Test(() => new EditRegions(args[0]));
        }
    }
}
