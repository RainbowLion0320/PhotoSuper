using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace PhotoSuper
{
    // No path crosses the web bridge. Publish one UUID directory only after
    // both its metadata and the complete, hashed PSD/PSB are durable.
    internal sealed class RecoveryVault : IDisposable
    {
        private readonly string root;
        private readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 300000, RecursionLimit = 4 };
        private const int MaxEntry = 280000;
        private const int MaxImage = 512 * 1024 * 1024;
        private const string Meta = "entry.json";
        private string pending, target, image, hash;
        private Output writer;
        private Source reader;
        private Queue<string> listing;
        private static void Require(bool ok)
        {
            if (!ok) throw new IOException("恢复副本路径或版本信息无效。");
        }
        internal RecoveryVault(string path)
        {
            root = Path.GetFullPath(path).TrimEnd(Path.DirectorySeparatorChar);
            Require(Path.IsPathRooted(root) && !String.IsNullOrEmpty(Path.GetDirectoryName(root)));
        }
        private static bool Id(string value)
        {
            return Guid.TryParseExact(value, "D", out var id) && id.ToString("D") == value;
        }
        private static bool Folder(string path)
        {
            return Directory.Exists(path) && (File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0;
        }
        private static bool Regular(string path)
        {
            return File.Exists(path) && (File.GetAttributes(path) & (FileAttributes.ReparsePoint | FileAttributes.Directory)) == 0;
        }
        private string Child(string id)
        {
            Require(Id(id) || (id != null && id.StartsWith(".pending-") && Id(id.Substring(9))));
            string path = Path.GetFullPath(Path.Combine(root, id));
            Require(Path.GetDirectoryName(path) == root);
            return path;
        }
        private string Version(string id)
        {
            Require(Id(id));
            return Child(id);
        }
        private void Prepare()
        {
            Directory.CreateDirectory(root);
            Require(Folder(root));
        }
        private static string Image(bool psb) => psb ? "document.psb" : "document.psd";

        private static void CheckEntry(Dictionary<string, object> entry)
        {
            Require(entry != null && entry.Count <= 24);
            string Text(string key, int limit)
            {
                Require(entry.TryGetValue(key, out var value) && value is string s && s.Length <= limit);
                return (string)value;
            }
            long Integer(string key, long min, long max)
            {
                Require(entry.TryGetValue(key, out var value) && (value is long || value is int));
                long n = Convert.ToInt64(value);
                Require(n >= min && n <= max);
                return n;
            }
            Require(Integer("version", 1, 1) == 1 && Id(Text("id", 36)) && Id(Text("family", 36)));
            Integer("created", 1, 8640000000000000);
            Integer("size", 26, MaxImage);
            Integer("layer", -1, 1000000);
            Require(Integer("width", 1, 16384) * Integer("height", 1, 16384) <= 40000000);
            var depth = Integer("depth", 1, 32);
            Require(depth == 1 || depth == 8 || depth == 16 || depth == 32);
            Require(entry.TryGetValue("automatic", out var automatic) && automatic is bool);
            Require(entry.TryGetValue("psb", out var psb) && psb is bool);
            Require(Regex.IsMatch(Text("hash", 64), "^[0-9a-f]{64}$"));
            Text("name", 180);
            Text("mode", 60);
            Text("label", 180);
            Text("thumb", 260000);
        }
        private Dictionary<string, object> Entry(string id)
        {
            string dir = Version(id), path = Path.Combine(dir, Meta);
            Require(Folder(dir) && Regular(path) && new FileInfo(path).Length <= MaxEntry);
            var entry = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(path, Encoding.UTF8));
            CheckEntry(entry);
            Require((string)entry["id"] == id);
            string data = Path.Combine(dir, Image((bool)entry["psb"]));
            Require(Regular(data) && new FileInfo(data).Length == Convert.ToInt64(entry["size"]));
            return entry;
        }
        private static void Durable(string path, byte[] bytes)
        {
            using (var f = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                f.Write(bytes, 0, bytes.Length);
                f.Flush(true);
            }
        }
        private void Begin(Dictionary<string, object> entry)
        {
            if (writer != null) throw new IOException("正在保存另一份恢复副本。");
            CheckEntry(entry);
            var metadata = Encoding.UTF8.GetBytes(json.Serialize(entry));
            Require(metadata.Length <= MaxEntry);
            string dest = Version((string)entry["id"]);
            Require(!Directory.Exists(dest) && !File.Exists(dest));
            string stage = Child(".pending-" + Guid.NewGuid().ToString("D"));
            Require(!Directory.Exists(stage));
            Directory.CreateDirectory(stage);
            try
            {
                Require(Folder(stage));
                pending = stage;
                target = dest;
                hash = (string)entry["hash"];
                bool psb = (bool)entry["psb"];
                image = Path.Combine(stage, Image(psb));
                Durable(Path.Combine(stage, Meta), metadata);
                writer = new Output(image, Convert.ToInt64(entry["size"]), psb ? 2 : 1);
            }
            catch { Cancel(); throw; }
        }
        private void Finish()
        {
            if (writer == null) throw new IOException("没有待提交的恢复副本。");
            try
            {
                Require(Folder(pending) && Folder(root));
                writer.Commit();
                if (!writer.Saved.Matches(hash)) throw new IOException("恢复副本校验失败。");
                writer.Dispose();
                writer = null;
                Require(Path.GetDirectoryName(pending) == root && Path.GetDirectoryName(target) == root);
                Directory.Move(pending, target);
                pending = null;
            }
            finally { Cancel(); }
        }
        private void Cancel()
        {
            writer?.Dispose();
            writer = null;
            if (pending != null)
            {
                try
                {
                    if (Folder(root) && Folder(pending) && Path.GetDirectoryName(pending) == root)
                    {
                        if (image != null && Regular(image)) File.Delete(image);
                        var path = Path.Combine(pending, Meta);
                        if (Regular(path)) File.Delete(path);
                        Directory.Delete(pending, false);
                    }
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
            pending = target = image = hash = null;
        }
        private void Remove(string id)
        {
            string dir = Version(id);
            if (!Directory.Exists(dir)) return;
            var entry = Entry(id);
            // Never recurse, and never touch a second file in an unexpected directory.
            Require(Directory.GetFileSystemEntries(dir).Length == 2);
            File.Delete(Path.Combine(dir, Image((bool)entry["psb"])));
            File.Delete(Path.Combine(dir, Meta));
            Directory.Delete(dir, false);
        }
        private object Page(bool first)
        {
            if (first)
                listing = new Queue<string>(Directory.EnumerateDirectories(root).Select(Path.GetFileName).Where(Id));
            Require(listing != null);
            var entries = new List<Dictionary<string, object>>();
            int skipped = 0, length = 0;
            while (listing.Count > 0 && length < 680000 && entries.Count < 64)
            {
                var id = listing.Dequeue();
                try
                {
                    var m = Entry(id);
                    entries.Add(m);
                    length += json.Serialize(m).Length;
                }
                catch (Exception e) when (e is IOException || e is UnauthorizedAccessException ||
                    e is ArgumentException || e is InvalidOperationException || e is FormatException || e is OverflowException)
                { skipped++; }
            }
            bool more = listing.Count > 0;
            if (!more) listing = null;
            return new { entries, more, skipped };
        }
        public object Handle(Dictionary<string, object> msg)
        {
            Prepare();
            string prefs = Path.Combine(root, "automatic.txt");
            switch (msg["step"] as string)
            {
                case "enabled":
                    if (!File.Exists(prefs)) return null;
                    Require(Regular(prefs) && new FileInfo(prefs).Length == 1);
                    var setting = File.ReadAllText(prefs);
                    Require(setting == "1" || setting == "0");
                    return setting == "1";
                case "configure":
                    Require(msg["enabled"] is bool);
                    string stage = Path.Combine(root, ".prefs-" + Guid.NewGuid().ToString("N"));
                    try
                    {
                        Durable(stage, Encoding.ASCII.GetBytes((bool)msg["enabled"] ? "1" : "0"));
                        if (File.Exists(prefs))
                        {
                            Require(Regular(prefs));
                            File.Replace(stage, prefs, null);
                        }
                        else File.Move(stage, prefs);
                    }
                    finally { if (Regular(stage)) File.Delete(stage); }
                    return true;
                case "list": return Page(true);
                case "folder":
                    System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(root) {
                        UseShellExecute = true, Verb = "open"
                    })?.Dispose();
                    return true;
                case "more": return Page(false);
                case "begin":
                    Begin(msg["entry"] as Dictionary<string, object>);
                    return true;
                case "write":
                    var block = msg["chunk"] as string;
                    Require(writer != null && block != null && block.Length <= Source.Chunk * 4 / 3);
                    writer.Append(Convert.FromBase64String(block));
                    return true;
                case "finish": Finish(); return true;
                case "cancel": Cancel(); return true;
                case "load":
                    Require(reader == null);
                    var id = msg["entryId"] as string; // id is the WebView request number
                    var m = Entry(id);
                    reader = new Source(Path.Combine(Version(id), Image((bool)m["psb"])), false);
                    return reader.Length;
                case "read":
                    Require(reader != null);
                    return Convert.ToBase64String(reader.Next());
                case "end":
                    reader?.Dispose();
                    reader = null;
                    return true;
                case "remove":
                    var ids = (msg["ids"] as IEnumerable)?.Cast<object>().Select(i => i as string).ToArray();
                    Require(ids != null && ids.All(Id));
                    foreach (var key in ids.Distinct()) Remove(key);
                    return true;
                default: throw new IOException("不支持的恢复操作。");
            }
        }

        public void Dispose()
        {
            Cancel();
            reader?.Dispose();
            reader = null;
            listing = null;
        }
    }
}
