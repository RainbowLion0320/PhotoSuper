// Exercise the embedded editor, both directions of conversion and the
// lifetime of the desktop save target. The source is always a test copy.
using System;
using System.IO;
using System.Threading.Tasks;

namespace PhotoSuper
{
    internal partial class Smoke
    {
        private async Task SelectTypeTarget()
        {
            await WaitForPage("[...document.querySelectorAll('#stack .layer .name')].some(n=>n.textContent==='TypeTarget')");
            await Web.ExecuteScriptAsync("[...document.querySelectorAll('#stack .layer .name')].find(n=>n.textContent==='TypeTarget').click()");
            await WaitForPage("document.querySelector('#stack .layer.active .name')?.textContent==='TypeTarget'");
        }

        private async Task ProtectedRoundTrip()
        {
            const string master = "调整原稿.psd";
            const string copy = "分层交付.psb";
            const string edited = "调整重开.psb";
            await Open(Here(master));
            await Web.ExecuteScriptAsync("document.querySelector('#rows [data-id=\"2\"] .name').click()");
            await Command("newLayer");
            await Until(() => Text.StartsWith("●"), "layer above adjustment");
            await Command("save");
            await WaitForPage("document.querySelector('#modal[open] [data-protection]')");
            await Web.ExecuteScriptAsync("document.querySelector('#modal [data-protection]').click()");
            await WaitForPage("document.querySelector('.guardLayout [data-guard-size]')?.textContent");
            await Web.ExecuteScriptAsync(@"(() => {
                const form=document.querySelector('#modal form')
                form.elements.format.value='psb'
                form.elements.photoshop16.checked=true
                form.elements.format.dispatchEvent(new Event('change',{bubbles:true}))
            })()");
            await WaitForPage("document.querySelector('#modal .primary:enabled') && document.querySelectorAll('.guardStack li').length===3");
            int count = saves;
            destination = null;
            await Web.ExecuteScriptAsync("document.querySelector('#modal .primary').click()");
            await Until(() => saves > count, "cancel protected export");
            await WaitForPage("document.querySelector('#modal[open] .primary:enabled')");
            Require(Text.Contains(master) && Text.StartsWith("●"), "Canceled export changed project");
            destination = Here(copy);
            await Web.ExecuteScriptAsync("document.querySelector('#modal .primary').click()");
            await Until(() => File.Exists(destination), "protected export");
            await WaitForPage("!document.querySelector('#modal[open]')");
            Require(Text.Contains(master) && Text.StartsWith("●"), "Protected export changed the master");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "return to master");
            await Command("closeTab");
            await Until(() => !Text.Contains(master), "release original adjustment");
            await Open(Here(copy));
            const string select = "[...document.querySelectorAll('#rows .layer .name')].find(n=>n.textContent.includes('PhotoSuper'))";
            await WaitForPage(select);
            await Web.ExecuteScriptAsync(select+".click()");
            await Command("smart-edit");
            await Until(() => Text.Contains("调整层 ·") && Text.Contains(".psd"), "open editable adjustment source");
            await WaitForPage("document.querySelectorAll('#rows .layer').length===2");
            await Web.ExecuteScriptAsync(@"(() => {
              document.querySelector('#rows [data-id=""2""] .name').click()
              const opacity=document.querySelector('#opacity')
              opacity.value='49'
              opacity.dispatchEvent(new Event('change',{bubbles:true}))
            })()");
            await Until(() => Text.StartsWith("●"), "edit nested opacity");
            count = saves;
            await Command("save");
            await Until(() => Text.Contains(copy) && Text.StartsWith("●"), "propagate protected content");
            Require(saves == count, "Saving embedded adjustments opened a file picker");
            await Save(edited);
            await Web.ExecuteScriptAsync("[...document.querySelectorAll('#tabs .tab')].find(t=>t.textContent.includes('调整层 ·')).click()");
            await Until(() => Text.Contains("调整层 ·"), "return to nested adjustments");
            await Command("closeTab");
            await Until(() => Text.Contains(edited), "return to edited delivery");
            await Command("closeTab");
            await Until(() => !Text.Contains(edited), "release edited delivery");
            await Open(Here(edited));
            await WaitForPage(select);
            await Web.ExecuteScriptAsync(select+".click()");
            destination = Here("提取调整源稿.psd");
            await Command("smart-adjustmentSource");
            await Until(() => File.Exists(destination), "extract reopened source");
            await Command("closeTab");
            await Until(() => !Text.Contains(edited), "close reopened delivery");
            Console.WriteLine("Protected copy, cancellation, nested edit, reopen and extraction passed");
        }

        private async Task SmartRoundTrip()
        {
            const string child = "TypeTarget.psb";
            const string packed = "内嵌标题.psd";
            const string unpacked = "还原标题.psd";
            File.Copy(Path.Combine(root, "type.psd"), "智能原稿.psd");
            await Open(Here("智能原稿.psd"));
            await SelectTypeTarget();
            await Command("smart-convert");
            await WaitForPage("document.querySelector('.smartTitle')");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "undo conversion");
            await Command("redo");
            await Until(() => Text.StartsWith("●"), "redo conversion");
            await SelectTypeTarget();
            await Command("smart-edit");
            await Until(() => Text.Contains(child), "open embedded PSB");
            await EditText("EDIT ME", "TYPE");
            int count = saves;
            await Command("save");
            await Until(() => Text.Contains("智能原稿.psd") && Text.StartsWith("●"), "child save updates parent");
            Require(saves == count, "A nested save must not open a file picker");
            await Save(packed);
            // Close the clean nested tab first. Reopening the PSD must
            // reload the saved bytes instead of using a previous child tab.
            await Web.ExecuteScriptAsync("[...document.querySelectorAll('#tabs .tab')].find(t=>t.textContent.includes('TypeTarget.psb')).click()");
            await Until(() => Text.Contains(child) && !Text.StartsWith("●"), "child clean");
            await Command("closeTab");
            await Until(() => Text.Contains(packed), "return to smart parent");
            await Command("closeTab");
            await Until(() => !Text.Contains(packed), "close smart document");
            await Open(Here(packed));
            await SelectTypeTarget();
            await Command("smart-layers");
            await WaitForPage("document.querySelector('#modal[open] .splitObject') && document.querySelector('#modal .primary:enabled')");
            await Web.ExecuteScriptAsync("document.querySelector('#modal .primary').click()");
            await WaitForPage("!document.querySelector('#modal[open]')");
            await Until(() => Text.StartsWith("●"), "unpack layers");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "undo unpack");
            await Command("redo");
            // A glyph overhang beyond the PSB can also require a clipped group.
            await WaitForPage("[...document.querySelectorAll('#stack .layer .name')].filter(n=>n.textContent==='TypeTarget').length===2");
            await EditText("TYPE", "LIVE");
            await Save(unpacked);
            await Command("closeTab");
            await Until(() => !Text.Contains(unpacked), "close unpacked document");
            await Open(Here(unpacked));
            await EditText("LIVE", "COPY");
            await Command("undo");
            await Until(() => !Text.StartsWith("●"), "undo edit in reopened text");
            await Command("closeTab");
            await Until(() => !Text.Contains(unpacked), "release unpacked document");
            Console.WriteLine("Smart conversion, nested save, reopen, restore editable layers, undo and redo passed");
        }
    }
}
