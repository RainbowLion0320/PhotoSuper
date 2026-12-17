using System;
using System.Threading.Tasks;

namespace PhotoSuper
{
    internal partial class Smoke
    {
        // Exercise the actual embedded menu with pointer input in this test's
        // private WebView. It must neither cover its trigger nor alter the PSD.
        private async Task ClickMenu(string selector)
        {
            foreach (var phase in new[] { "mouseMoved", "mousePressed", "mouseReleased" })
            {
                var position = await Web.ExecuteScriptAsync(@"(() => {
                    const b = document.querySelector('" + selector + @"')
                    if (!b || !b.getClientRects().length) return null
                    const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
                    if (!b.contains(document.elementFromPoint(x,y))) return null
                    return {type: '" + phase + @"', x, y, button: 'left', clickCount: 1,
                        buttons: " + (phase == "mousePressed" ? "1" : "0") + @"}
                })()");
                Require(position.StartsWith("{"), "Missing or obscured menu " + selector);
                await Web.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", position);
            }
        }

        private async Task DockResized()
        {
            // WebView can report the new viewport before delivering resize to
            // the dock. Wait for its measured height, then assert geometry separately.
            await WaitForPage("Math.abs(innerWidth * devicePixelRatio - " + Web.ClientSize.Width + ") <= 2 && " +
                "Math.abs(innerHeight * devicePixelRatio - " + Web.ClientSize.Height + ") <= 2 && " +
                "document.querySelector('#desk').style.getPropertyValue('--tool-room') === document.querySelector('#desk').clientHeight + 'px'");
        }

        private async Task FitSmallWindow()
        {
            var before = Size;
            try
            {
                Size = MinimumSize;
                await DockResized();
                var layout = await Web.ExecuteScriptAsync(@"(() => {
                    const tools = document.querySelector('#tools')
                    const panel = document.querySelector('#panel')
                    const rows = document.querySelector('#rows')
                    const compact = document.querySelector('#wsCompact')
                    const exportButton = document.querySelector('header [data-action=export]')
                    return { width:innerWidth, height:innerHeight, columns:document.querySelector('#desk').dataset.columns,
                      measured:document.querySelector('#desk').style.getPropertyValue('--tool-room'),
                      tools:[tools.clientHeight,tools.scrollHeight], panel:[panel.clientHeight,panel.scrollHeight],
                      fits:tools.scrollWidth <= tools.clientWidth + 1 && tools.scrollHeight <= tools.clientHeight + 1 &&
                        panel.scrollHeight <= panel.clientHeight + 1 && (rows.clientHeight >= 38 || !compact.hidden) &&
                        exportButton.getBoundingClientRect().right <= innerWidth }
                })()");
                Require(layout.Contains("\"fits\":true"), "Small window clipping " + layout);
                await ClickMenu("nav [data-menu=文件]");
                await ClickMenu("#menuPane-0 [data-action=new]");
                await WaitForPage("document.querySelector('#modal[open] [data-swap-size]')");
                await ClickMenu("#modal [data-swap-size]");
                await WaitForPage("document.querySelector('#modal [name=w]').value === '1080' && document.querySelector('#modal [name=h]').value === '1920'");
                await ClickMenu("#modal .actions .cancel");
                await WaitForPage("!document.querySelector('dialog[open]')");
                Console.WriteLine("Small window, new document and cancel " + layout);
            }
            finally
            {
                Size = before;
            }
            await DockResized();
        }

        private async Task Menus()
        {
            var initial = Text;
            var inventory = await Web.ExecuteScriptAsync(@"(() => {
                const host = document.querySelector('#menu')
                const nav = [...document.querySelectorAll('nav [data-menu]')]
                let width = 0, branches = 0, actions = 0
                const seen = new Set()
                for (const btn of nav) {
                    const key = btn.dataset.menu
                    btn.click()
                    const pane = host.querySelector('#menuPane-0')
                    if (!pane || host.hidden || pane.getAttribute('aria-label') !== key) return 'missing ' + key
                    const top = btn.getBoundingClientRect().bottom
                    const fits = p => {
                        const r = p.getBoundingClientRect()
                        width = Math.max(width, r.width)
                        return r.width <= 360 && r.left >= 0 && r.right <= innerWidth && r.top >= top &&
                            r.bottom <= innerHeight && p.scrollWidth <= p.clientWidth + 1
                    }
                    if (!fits(pane)) return 'bounds ' + key
                    for (const child of pane.querySelectorAll('[data-submenu]')) {
                        child.scrollIntoView({block: 'nearest'})
                        child.click()
                        const list = host.querySelector('#menuPane-1')
                        if (!list || !fits(list) || !list.querySelector('button[data-action]'))
                            return 'submenu ' + child.dataset.submenu
                        for (const item of list.querySelectorAll('[data-action]')) seen.add(item.dataset.action)
                        document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape', bubbles:true}))
                        if (host.hidden || host.querySelector('#menuPane-1')) return 'back ' + key
                        branches++
                    }
                    for (const item of pane.querySelectorAll('[data-action]:not([data-submenu])')) {
                        seen.add(item.dataset.action)
                        actions++
                    }
                    btn.click()
                    if (!host.hidden || btn.getAttribute('aria-expanded') !== 'false') return 'toggle ' + key
                }
                if (nav.length !== 10 || branches < 30 || actions < 100 || seen.size < 300)
                    return 'incomplete ' + [nav.length, branches, actions, seen.size]
                return {menus: nav.length, branches, commands: seen.size, maxWidth: width, window: innerWidth}
            })()");
            Require(inventory.StartsWith("{"), "WebView menu check failed " + inventory);
            await ClickMenu("nav [data-menu=图层]");
            await WaitForPage("document.querySelector('#menuPane-0')?.getAttribute('aria-label') === '图层'");
            await ClickMenu("nav [data-menu=图层]");
            await WaitForPage("document.querySelector('#menu').hidden");
            await FitSmallWindow();
            Require(initial == Text, "Opening the menus changed the drawing");
            Console.WriteLine("PhotoSuper menu checks " + inventory);
        }
    }
}
