// Measure completion of real WebView2 input dispatch, not inferred frame rates.
using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace PhotoSuper
{
    internal sealed class Performance : IsolatedEditor
    {
        Performance() : base(1440, 900) {}
        readonly JavaScriptSerializer json = new JavaScriptSerializer();

        async Task Mouse(string type, int x, int y, int buttons)
        {
            bool move = type == "mouseMoved";
            var input = new {
                type, x, y, buttons, clickCount = move ? 0 : 1, pointerType = "mouse",
                button = move && buttons == 0 ? "none" : "left"
            };
            await Web.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", json.Serialize(input));
        }

        async Task Page(string step)
        {
            await Web.ExecuteScriptAsync("trial.run('" + step + "');void 0");
            var watch = Stopwatch.StartNew();
            for (;;) {
                if (failure != null) throw new Exception(failure);
                var state = await Web.ExecuteScriptAsync("trial.state");
                if (state == "\"ok\"") return;
                if (state != "null" || watch.ElapsedMilliseconds > 30000)
                    throw new Exception(step + " " + state);
                await Task.Delay(10);
            }
        }

        async Task<object> Stroke(string tool, int count, int row)
        {
            await Page(tool);
            var point = json.Deserialize<int[]>(await Web.ExecuteScriptAsync("trial.point(" + row + ")"));
            int x = point[0], y = point[1], px = x, py = y;
            await Mouse("mouseMoved", x, y, 0);
            await Web.ExecuteScriptAsync("trial.moves = 0;void 0");
            var timer = Stopwatch.StartNew();
            await Mouse("mousePressed", x, y, 1);
            long down = timer.ElapsedMilliseconds;
            for (int i = 1; i <= count; i++) {
                px = x + 6 * i;
                py = y + (int)Math.Round(13 * Math.Sin(i * .4));
                await Mouse("mouseMoved", px, py, 1);
            }
            long end = timer.ElapsedMilliseconds;
            await Mouse("mouseReleased", px, py, 0);
            long up = timer.ElapsedMilliseconds - end;
            await Page("settle");
            int moves = int.Parse(await Web.ExecuteScriptAsync("trial.moves"));
            if (moves != count) throw new Exception(tool + " event count " + moves + " / " + count);
            return new { moves, x, y, px, py, down, move = end - down, up };
        }

        protected override async Task Run()
        {
            await OpenSample();
            await Web.ExecuteScriptAsync(File.ReadAllText("page.js"));
            await Page("prepare");
            var move = await Stroke("move", 14, 0);
            var brush = await Stroke("brush", 20, 1);
            var erase = await Stroke("erase", 15, 2);
            await Page("history");
            var timer = Stopwatch.StartNew();
            await SaveCopy();
            long save = timer.ElapsedMilliseconds;
            await Page("settle");
            var viewport = json.Deserialize<int[]>(await Web.ExecuteScriptAsync("[innerWidth, innerHeight]"));
            Console.WriteLine(json.Serialize(new {
                version = typeof(Editor).Assembly.GetName().Version.ToString(3),
                webview = Web.CoreWebView2.Environment.BrowserVersionString,
                viewport, move, brush, erase, save
            }));
        }
        [STAThread] static int Main()
        {
            return Test(() => new Performance());
        }
    }
}
