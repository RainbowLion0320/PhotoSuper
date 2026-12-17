using System;
using System.IO;
using System.Threading.Tasks;

namespace PhotoSuper
{
    internal partial class Smoke
    {
        // Input is dispatched only to the isolated WebView test surface.
        // Browser pointer capture is required for the drag to be meaningful.
        private async Task CanvasPointer(string phase, string coords)
        {
            string args = await Web.ExecuteScriptAsync(@"(() => {
                const c=document.querySelector('#picture'), b=c.getBoundingClientRect()
                const [x,y]=" + coords + @"
                return {type:'" + phase + @"',button:'left',buttons:" + (phase=="mouseReleased"?"0":"1") + @",
                    clickCount:1,x:b.left+b.width*x/c.width,y:b.top+b.height*y/c.height}
            })()");
            await Web.CoreWebView2.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent",args);
        }

        private async Task CanvasType()
        {
            const string text = "document.querySelector('.inlineText textarea')";
            await Open(Here("output/playwright/inline.psd"));
            await Command("tool-text");
            var target = await Web.ExecuteScriptAsync(@"(() => {
                const c=document.querySelector('#picture'),g=c.getContext('2d')
                const a=g.getImageData(0,0,c.width,c.height).data
                for(let j=0;j<a.length;j+=4)if(a[j]>145)
                    return [j/4%c.width+.15, Math.floor(j/4/c.width)+.15]
            })()");
            Require(target.StartsWith("["),"Missing masked label");
            await CanvasPointer("mousePressed",target);
            await CanvasPointer("mouseReleased",target);
            await WaitForPage(text + "?.value==='春日 19.90' && document.querySelector('.inlineText.detached')");
            await Web.ExecuteScriptAsync(@"(() => {
                const f=document.querySelector('.inlineText textarea')
                f.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}))
                f.value='春日 29.80 extra'
                f.dispatchEvent(new InputEvent('input',{bubbles:true}))
                f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true}))
            })()");
            await WaitForPage("document.querySelector('.inlineText[open] textarea')?.value==='春日 29.80 extra'");
            await Web.ExecuteScriptAsync(@"(() => {
                const f=document.querySelector('.inlineText textarea')
                f.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}))
                f.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true}))
            })()");
            await Until(() => Text.StartsWith("●"),"masked type change");
            await Save("画布改字.psd");
            await Command("closeTab");
            await Until(() => !Text.Contains("画布改字.psd"),"close point text");
            await Open(Here("output/playwright/paragraph.psd"));
            await Command("tool-text");
            await CanvasPointer("mousePressed","[470,205]");
            await CanvasPointer("mouseMoved","[255,155]");
            await CanvasPointer("mouseMoved","[65,105]");
            await CanvasPointer("mouseReleased","[65,105]");
            await WaitForPage("document.querySelector('.typeFrame') && document.querySelector('.inlineText select')?.value==='MicrosoftYaHei'");
            await Web.ExecuteScriptAsync(@"(() => {
                const f=document.querySelector('.inlineText textarea')
                f.value='春日客房\nBreakfast included\nCheck out at noon'
                f.dispatchEvent(new InputEvent('input',{bubbles:true}))
            })()");
            await WaitForPage("document.querySelector('.typeFrame.overset')");
            await Web.ExecuteScriptAsync(@"(() => {
                const f=document.querySelector('.inlineText [data-fit]')
                f.value='height'
                f.dispatchEvent(new Event('input',{bubbles:true}))
            })()");
            await WaitForPage("!document.querySelector('.typeFrame.overset') && document.querySelector('.frameBar [data-dim=height]').valueAsNumber>100");
            await WaitForPage("document.querySelector('.inlineText [role=status]').textContent.includes('超出画布')");
            await Web.ExecuteScriptAsync(@"(() => {
                const n=document.querySelector('.inlineBar input[type=number]')
                n.value='48'
                n.dispatchEvent(new Event('input',{bubbles:true}))
            })()");
            await WaitForPage("document.querySelector('.frameBar [data-dim=height]').valueAsNumber<=375 && document.querySelector('.inlineText [role=status]').hidden");
            await Web.ExecuteScriptAsync("document.querySelector('.inlineText [data-ok]').click()");
            await Until(() => Text.StartsWith("●"), "paragraph edit");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "paragraph undo");
            await Command("redo");
            await Until(() => Text.StartsWith("●"), "paragraph redo");
            await Save("段落文字.psd");
            await Command("closeTab");
            await Until(() => !Text.Contains("段落文字.psd"),"close paragraph");
            await Open(Here("段落文字.psd"));
            await Command("tool-text");
            await CanvasPointer("mousePressed","[75,120]");
            await CanvasPointer("mouseReleased","[75,120]");
            await WaitForPage(text + "?.value.includes('Check out at noon') && document.querySelector('.typeFrame')");
            await Web.ExecuteScriptAsync("document.querySelector('.inlineText [data-x]').click()");
            await WaitForPage("!document.querySelector('.inlineText')");
            Require(!Text.StartsWith("●"), "Opening area type dirtied the document");
            await CanvasPointer("mousePressed","[75,120]");
            await CanvasPointer("mouseReleased","[75,120]");
            await WaitForPage("document.querySelector('.inlineText [data-advanced]')");
            await Web.ExecuteScriptAsync("document.querySelector('.inlineText [data-advanced]').click()");
            await WaitForPage("document.querySelector('.typePanel [name=text]')?.value.startsWith('春日客房')");
            var pair = await Web.ExecuteScriptAsync(@"(() => {
                const field=k=>document.querySelector('.typePanel [name='+k+']')
                const t=field('text'), pos=t.value.indexOf('Breakfast')+1
                const select=(a,b=a)=>{t.focus();t.setSelectionRange(a,b);t.dispatchEvent(new Event('select'))}
                select(pos)
                for(const ctrlKey of [false,true]) t.dispatchEvent(new KeyboardEvent('keydown',{
                    key:'ArrowRight',altKey:true,ctrlKey,bubbles:true,cancelable:true
                }))
                if(field('kerning').valueAsNumber!==120||field('kernMode').value!=='manual')return false
                select(0,4)
                field('kernMode').value='optical'
                field('kernMode').dispatchEvent(new Event('input',{bubbles:true}))
                select(pos)
                if(field('kerning').valueAsNumber!==120)return false
                document.querySelector('.typePanel [data-commit]').click()
                return true
            })()");
            Require(pair=="true","Character panel lost manual kerning");
            await Until(() => Text.StartsWith("●"), "pair edit");
            await Save("字偶距.psd");
            await Command("tool-move");
            await Command("closeTab");
            await Until(() => !Text.Contains("段落文字.psd") && !Text.Contains("字偶距.psd"),"close paragraph copy");
            Console.WriteLine("Inline composition, mask, paragraph drag, overflow warning, resize, undo, save, reopen and kerning passed");
        }
    }
}
