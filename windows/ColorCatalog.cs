using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;

namespace PhotoSuper
{
    // Only the packaged editor can request these entries. No paths cross
    // the bridge and catalog tokens cannot be used to save, relink or open.
    internal sealed class ColorCatalog
    {
        private sealed class Entry
        {
            public string Path, Mode;
            public DateTime Modified;
            public int Length;
            public long FileLength;
        }

        private readonly object gate = new object();
        private Dictionary<string, Entry> known = new Dictionary<string, Entry>();

        private static bool Regular(DirectoryInfo folder)
        {
            for (var d = folder; d != null; d = d.Parent)
                if (!d.Exists || (d.Attributes & FileAttributes.ReparsePoint) != 0) return false;
            return true;
        }

        private static FileStream Open(FileInfo f)
        {
            if (!f.Exists || (f.Attributes & (FileAttributes.ReparsePoint | FileAttributes.Offline | FileAttributes.Directory)) != 0 ||
                f.Length < 132 || f.Length > 68 * 1024 * 1024) return null;
            return new FileStream(f.FullName, FileMode.Open, FileAccess.Read, FileShare.Read);
        }

        private static Entry Inspect(FileInfo file, FileStream stream)
        {
            if (stream == null || stream.Length != file.Length) return null;
            var head = new byte[40];
            if (stream.Read(head, 0, head.Length) != head.Length) return null;
            var size = (head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3];
            if (size < 132 || size > stream.Length) return null;
            var csf = file.Extension.Equals(".csf", StringComparison.OrdinalIgnoreCase);
            string Sig(int i) => Encoding.ASCII.GetString(head, i, 4);
            if (Sig(36) != (csf ? "AsCs" : "acsp") || (csf && size != stream.Length)) return null;
            var mode = "CSF";
            if (!csf)
            {
                if (size > 16 * 1024 * 1024 || (head[8] != 2 && head[8] != 4) ||
                    !new [] { "mntr", "scnr", "prtr", "spac" }.Contains(Sig(12))) return null;
                switch (Sig(16))
                {
                    case "RGB ": mode = "RGB"; break;
                    case "CMYK": mode = "CMYK"; break;
                    case "GRAY": mode = "Grayscale"; break;
                    default: return null;
                }
            }
            return new Entry { Path = file.FullName, Length = size, Mode = mode,
                FileLength = file.Length, Modified = file.LastWriteTimeUtc };
        }

        public Task<object> List() => Task.Run<object>(() => {
            var entries = new Dictionary<string, Entry>();
            var items = new List<object>();
            var folders = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            void Add(string folder, string group)
            {
                if (entries.Count >= 768 || !folders.Add(folder)) return;
                try
                {
                    var dir = new DirectoryInfo(folder);
                    if (!Regular(dir)) return;
                    foreach (var f in dir.EnumerateFiles().Take(4096))
                    {
                        if (entries.Count >= 768) break;
                        if (f.Name.Length > 160 || !new [] { ".icc", ".icm", ".csf" }.Contains(f.Extension.ToLowerInvariant())) continue;
                        try
                        {
                            Entry e;
                            using (var input = Open(f)) e = Inspect(f, input);
                            if (e == null) continue;
                            var token = Guid.NewGuid().ToString("N");
                            entries.Add(token, e);
                            items.Add(new { token, name = f.Name, group, mode = e.Mode, size = e.Length });
                        }
                        catch (IOException) {}
                        catch (UnauthorizedAccessException) {}
                    }
                }
                catch (IOException) {}
                catch (UnauthorizedAccessException) {}
            }

            Add(Path.Combine(Environment.SystemDirectory, "spool", "drivers", "color"), "Windows");
            foreach (var id in new [] { Environment.SpecialFolder.CommonProgramFiles, Environment.SpecialFolder.CommonProgramFilesX86 })
            {
                var common = Environment.GetFolderPath(id);
                if (String.IsNullOrEmpty(common)) continue;
                var root = Path.Combine(common, "Adobe", "Color");
                foreach (var sub in new [] { "Settings", @"Settings\Recommended", @"Settings\ExtraSettings",
                                              "Profiles", @"Profiles\Recommended" })
                    Add(Path.Combine(root, sub), "Adobe");
            }
            lock (gate) known = entries;
            return items;
        });

        public Task<object> Read(string token, long offset, int count) => Task.Run<object>(() => {
            Entry e;
            lock (gate) known.TryGetValue(token, out e);
            if (e == null || count < 1 || count > Source.Chunk || offset < 0 || offset > e.Length - count)
                throw new IOException("本机颜色配置请求无效，请重新选择。");
            try
            {
                var f = new FileInfo(e.Path);
                if (!Regular(f.Directory)) throw new IOException();
                using (var input = Open(f))
                {
                    var current = Inspect(f, input);
                    if (current == null || current.Mode != e.Mode || current.Length != e.Length ||
                        current.Modified != e.Modified || e.FileLength != current.FileLength) throw new IOException();
                    input.Position = offset;
                    var data = new byte[count];
                    int pos = 0;
                    while (pos < count)
                    {
                        int n = input.Read(data, pos, count - pos);
                        if (n == 0) throw new EndOfStreamException();
                        pos += n;
                    }
                    return Convert.ToBase64String(data);
                }
            }
            catch (Exception ex) when (ex is IOException || ex is UnauthorizedAccessException)
            {
                throw new IOException("本机颜色配置已改变或无法读取，请刷新列表。");
            }
        });
    }
}
