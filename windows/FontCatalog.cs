using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

namespace PhotoSuper
{
    // Read font metadata only. No paths, font files or private font tables
    // are exposed to the editor. The collection is queried off the UI thread.
    internal sealed class FontCatalog
    {
        internal sealed class Face
        {
            public string name { get; set; }
            public string family { get; set; }
            public string display { get; set; }
            public string style { get; set; }
            public int weight { get; set; }
            public bool italic { get; set; }
            internal uint familyIndex, faceIndex;
        }

        private Task<Face[]> cached;
        internal async Task<object> Page(int offset, bool refresh)
        {
            if (offset < 0) throw new ArgumentOutOfRangeException(nameof(offset));
            if (cached == null || cached.IsFaulted || (refresh && offset == 0 && cached.IsCompleted))
                cached = Task.Run(Read);
            var faces = await cached;
            if (offset > faces.Length) throw new ArgumentOutOfRangeException(nameof(offset));
            var items = faces.Skip(offset).Take(256).ToArray();
            return new { items, total = faces.Length };
        }

        internal async Task<object> Missing(string name, string characters)
        {
            if (name.Length == 0 || name.Length > 127 || characters.Length > 8192)
                throw new ArgumentException("字体覆盖范围请求无效。");
            if (cached == null || cached.IsFaulted) cached = Task.Run(Read);
            var meta = (await cached).FirstOrDefault(f => f.name == name);
            if (meta == null) throw new ArgumentException("无法定位指定字体。");
            return await Task.Run(() => Uncovered(meta, characters));
        }

        // Reopen the exact face on this thread instead of sharing COM pointers.
        // Check the PostScript name again in case fonts changed since enumeration.
        private static string Uncovered(Face meta, string characters)
        {
            var iid = typeof(Factory).GUID;
            Factory factory = null;
            Collection list = null;
            Family family = null;
            Font font = null;
            try
            {
                Marshal.ThrowExceptionForHR(DWriteCreateFactory(0, ref iid, out factory));
                Marshal.ThrowExceptionForHR(factory.GetSystemFontCollection(out list, 0));
                Marshal.ThrowExceptionForHR(list.GetFontFamily(meta.familyIndex, out family));
                Marshal.ThrowExceptionForHR(family.GetFont(meta.faceIndex, out font));
                if (Info(font, 17, "en-us") != meta.name)
                    throw new InvalidOperationException("字体列表已变化，请刷新。");
                var missing = new StringBuilder();
                for (int pos = 0; pos < characters.Length; )
                {
                    int scalar = char.ConvertToUtf32(characters, pos);
                    int size = scalar >= 0x10000 ? 2 : 1;
                    Marshal.ThrowExceptionForHR(font.HasCharacter((uint)scalar, out int exists));
                    if (exists == 0) missing.Append(characters, pos, size);
                    pos += size;
                }
                return missing.ToString();
            }
            finally { Release(font); Release(family); Release(list); Release(factory); }
        }

        private static void Release(object instance)
        {
            if (instance != null) Marshal.ReleaseComObject(instance);
        }
        private static string Text(Names names, string locale)
        {
            if (names == null || names.GetCount() == 0) return "";
            uint index;
            if (names.FindLocaleName(locale, out index, out int found) < 0 || found == 0)
            {
                if (names.FindLocaleName("en-us", out index, out found) < 0 || found == 0) index = 0;
            }
            if (names.GetStringLength(index, out uint length) < 0 || length == 0 || length > 255) return "";
            var text = new StringBuilder((int)length + 1);
            return names.GetString(index, text, length + 1) >= 0 ? text.ToString() : "";
        }
        private static string Info(Font font, int kind, string locale)
        {
            Names names = null;
            try
            {
                return font.GetInformationalStrings(kind, out names, out int found) >= 0 && found != 0
                    ? Text(names, locale) : "";
            }
            finally { Release(names); }
        }
        internal static Face[] Read()
        {
            const int fullName = 16, postScriptName = 17;
            var result = new Dictionary<string, Face>(StringComparer.Ordinal);
            var locale = CultureInfo.CurrentUICulture.Name;
            var iid = typeof(Factory).GUID;
            Factory factory = null;
            Collection list = null;
            try
            {
                Marshal.ThrowExceptionForHR(DWriteCreateFactory(0, ref iid, out factory));
                Marshal.ThrowExceptionForHR(factory.GetSystemFontCollection(out list, 1));
                uint count = list.GetFontFamilyCount();
                for (uint i = 0; i < count; i++)
                {
                    Family family = null;
                    Names names = null;
                    try
                    {
                        if (list.GetFontFamily(i, out family) < 0 || family.GetFamilyNames(out names) < 0)
                            continue;
                        var label = Text(names, locale);
                        uint size = family.GetFontCount();
                        for (uint j = 0; j < size; j++)
                        {
                            Font font = null;
                            Names styles = null;
                            try
                            {
                                if (family.GetFont(j, out font) < 0 || font.GetSimulations() != 0) continue;
                                var ps = Info(font, postScriptName, "en-us");
                                if (ps.Length == 0 || ps.Length > 127 || ps.StartsWith(".") || result.ContainsKey(ps))
                                    continue;
                                var face = font.GetFaceNames(out styles) < 0 ? "" : Text(styles, locale);
                                result.Add(ps, new Face
                                {
                                    familyIndex = i, faceIndex = j,
                                    name = ps, family = label, display = Info(font, fullName, locale),
                                    style = face, weight = font.GetWeight(), italic = font.GetStyle() != 0
                                });
                            }
                            finally { Release(styles); Release(font); }
                        }
                    }
                    finally { Release(names); Release(family); }
                }
            }
            finally { Release(list); Release(factory); }
            return result.Values.OrderBy(f => f.name, StringComparer.OrdinalIgnoreCase).ToArray();
        }

        // Prefixes of the public DirectWrite interfaces in dwrite.h. Family
        // includes the three inherited IDWriteFontList slots in ABI order.
        [DllImport("dwrite.dll", ExactSpelling = true)]
        [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
        private static extern int DWriteCreateFactory(int type, ref Guid iid, out Factory factory);

        [ComImport, Guid("b859ee5a-d838-4b5b-a2e8-1adc7d93db48"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface Factory
        {
            [PreserveSig] int GetSystemFontCollection(out Collection list, int checkForUpdates);
        }
        [ComImport, Guid("a84cee02-3eea-4eee-a827-87c1a02a0fcc"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface Collection
        {
            [PreserveSig] uint GetFontFamilyCount();
            [PreserveSig] int GetFontFamily(uint index, out Family family);
        }
        [ComImport, Guid("da20d8ef-812a-4c43-9802-62ec4abd7add"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface Family
        {
            [PreserveSig] int GetFontCollection(out Collection collection);
            [PreserveSig] uint GetFontCount();
            [PreserveSig] int GetFont(uint index, out Font font);
            [PreserveSig] int GetFamilyNames(out Names names);
        }
        [ComImport, Guid("acd16696-8c14-4f5d-877e-fe3fc1d32737"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface Font
        {
            [PreserveSig] int GetFontFamily(out Family family);
            [PreserveSig] int GetWeight();
            [PreserveSig] int GetStretch();
            [PreserveSig] int GetStyle();
            [PreserveSig] int IsSymbolFont();
            [PreserveSig] int GetFaceNames(out Names names);
            [PreserveSig] int GetInformationalStrings(int kind, out Names names, out int found);
            [PreserveSig] int GetSimulations();
            [PreserveSig] void GetMetrics(IntPtr metrics);
            [PreserveSig] int HasCharacter(uint codepoint, out int exists);
        }
        [ComImport, Guid("08256209-099a-4b34-b86d-c22b110e7771"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface Names
        {
            [PreserveSig] uint GetCount();
            [PreserveSig] int FindLocaleName([MarshalAs(UnmanagedType.LPWStr)] string locale, out uint index, out int found);
            [PreserveSig] int GetLocaleNameLength(uint index, out uint length);
            [PreserveSig] int GetLocaleName(uint index, IntPtr buffer, uint size);
            [PreserveSig] int GetStringLength(uint index, out uint length);
            [PreserveSig] int GetString(uint index, [Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder output, uint size);
        }
    }
}
