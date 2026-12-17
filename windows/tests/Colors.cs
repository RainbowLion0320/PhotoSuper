using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

namespace PhotoSuper
{
    internal partial class Smoke
    {
        private async Task InvalidColorRead(ColorCatalog catalog, string token, long offset, int length)
        {
            try { await catalog.Read(token, offset, length); }
            catch (IOException) { return; }
            throw new Exception("Unexpected local profile read");
        }

        private async Task ColorSettings()
        {
            var catalog = new ColorCatalog();
            var items = (List<object>)await catalog.List();
            Require(items.All(x => Path.GetFileName((string)Field(x,"name")) == (string)Field(x,"name")), "Path in color list");
            await InvalidColorRead(catalog, Here("原稿.psd"), 0, 32);
            if (items.Count != 0)
            {
                string token = (string)Field(items[0], "token");
                await InvalidColorRead(catalog, token, -1, 1);
                await InvalidColorRead(catalog, token, 0, Source.Chunk + 1);
                await InvalidColorRead(catalog, token, Int64.MaxValue, 1);
                await catalog.List();
                await InvalidColorRead(catalog, token, 0, 40);
            }
            var press = items.FirstOrDefault(x => (string)Field(x,"name") == "RSWOP.icm");
            if (press == null) return;
            var adobe = items.FirstOrDefault(x => (string)Field(x,"name") == "Japan General Purpose 3.csf");
            await Open(Here("印刷输入.psd"));
            await Command("profile:working");
            await WaitForPage("document.querySelector('#modal[open] [data-local-profiles]')");
            await Web.ExecuteScriptAsync("document.querySelector('#modal [data-local-profiles]').click()");
            await WaitForPage("document.querySelector('#modal [data-local-profile]:enabled')?.options.length>1");
            var choose = @"name=>{
                const s=document.querySelector('#modal [data-local-profile]')
                const choice=[...s.options].find(x=>x.textContent.startsWith(name+' · '))
                if(!choice)throw Error('Missing profile')
                s.value=choice.value
                s.dispatchEvent(new Event('input',{bubbles:true}))
                s.dispatchEvent(new Event('change',{bubbles:true}))
            }";
            if (adobe != null)
            {
                await Web.ExecuteScriptAsync("("+choose+")('Japan General Purpose 3.csf')");
                await WaitForPage("document.querySelector('#modal [name=target] option[value=CMYK]')?.textContent.includes('Japan Color 2011')");
            }
            await Web.ExecuteScriptAsync("("+choose+")('RSWOP.icm')");
            await WaitForPage("document.querySelector('#modal [name=target]')?.value==='custom' && !document.querySelector('#modal .primary').disabled");
            await Web.ExecuteScriptAsync(@"(()=>{
                const f=document.querySelector('#modal [name=scope]')
                f.value='remember'
                f.dispatchEvent(new Event('input',{bubbles:true}))
                document.querySelector('#modal .primary').click()
            })()");
            await WaitForPage("!document.querySelector('#modal[open]') && document.querySelector('#iccSpace').textContent.includes('临时')");
            Require(!Text.StartsWith("●"), "A session profile marked a document dirty");
            await Open(Here("印刷大稿.psb"));
            await WaitForPage("document.querySelector('#iccSpace').textContent.includes('临时')");
            await Save("印刷原样.psb");
            await Command("profile:working");
            await WaitForPage("document.querySelector('#modal[open] [name=scope] option[value=clear]')");
            await Web.ExecuteScriptAsync(@"(()=>{
                const f=document.querySelector('#modal form').elements
                f.scope.value='clear'
                f.target.value='none'
                f.target.dispatchEvent(new Event('input',{bubbles:true}))
                document.querySelector('#modal .primary').click()
            })()");
            await WaitForPage("!document.querySelector('#modal[open]') && !document.querySelector('#iccSpace').textContent.includes('临时')");
            await Command("closeTab");
            await Until(() => Text.Contains("印刷输入.psd"), "return to CMYK session");
            await Command("closeTab");
            await Until(() => !Text.Contains("印刷输入.psd"), "close CMYK session");
            Console.WriteLine("Local ICC and session PSB passed. Adobe CSF exercised: " + (adobe != null));
        }
    }
}
