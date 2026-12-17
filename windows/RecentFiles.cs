using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace PhotoSuper
{
    // Only native picker, shell and completed save paths enter this list.
    // Merely listing entries never opens a document or probes a volume.
    internal sealed class RecentFiles
    {
        private const int Limit = 24, PinnedLimit = 8;
        private static readonly byte[] Salt = Encoding.UTF8.GetBytes("PhotoSuper/Recent/v1");
        private static readonly StringComparer Same = StringComparer.OrdinalIgnoreCase;
        private readonly Dictionary<string, string> tickets = new Dictionary<string, string>();
        private readonly string store;
        private readonly string gate;

        private sealed class Item
        {
            internal string Path;
            internal bool Pinned;
        }
        private sealed class State
        {
            internal bool Paused;
            internal List<Item> Items = new List<Item>();
        }

        internal RecentFiles(string root)
        {
            store = Path.Combine(Path.GetFullPath(root), "Recent.bin");
            using (var sha = SHA256.Create())
                gate = @"Local\PhotoSuper.Recent." + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(store.ToUpperInvariant())));
        }

        private static bool Accepts(string path)
        {
            if (string.IsNullOrEmpty(path) || path.Length < 4 || path.Length > 32767 ||
                path[1] != ':' || path[2] != '\\' || path.IndexOf(':', 2) >= 0 ||
                !Same.Equals(Path.GetFullPath(path), path)) return false;
            var ext = Path.GetExtension(path).TrimStart('.').ToLowerInvariant();
            return Source.Extensions.Split(' ').Contains(ext);
        }

        private State Load()
        {
            var state = new State();
            if (!File.Exists(store)) return state;
            if (new FileInfo(store).Length > 4 * 1024 * 1024) throw new InvalidDataException();
            var plain = ProtectedData.Unprotect(File.ReadAllBytes(store), Salt, DataProtectionScope.CurrentUser);
            using (var data = new BinaryReader(new MemoryStream(plain)))
            {
                if (data.ReadByte() != 1) throw new InvalidDataException();
                state.Paused = data.ReadBoolean();
                int count = data.ReadByte();
                if (count > Limit) throw new InvalidDataException();
                for (int i = 0; i < count; i++)
                {
                    var item = new Item { Path = data.ReadString(), Pinned = data.ReadBoolean() };
                    if (!Accepts(item.Path)) throw new InvalidDataException();
                    state.Items.Add(item);
                }
            }
            return state;
        }

        private void Store(State state)
        {
            byte[] encrypted;
            using (var bytes = new MemoryStream())
            using (var data = new BinaryWriter(bytes))
            {
                data.Write((byte)1);
                data.Write(state.Paused);
                data.Write((byte)state.Items.Count);
                foreach (var item in state.Items)
                {
                    data.Write(item.Path);
                    data.Write(item.Pinned);
                }
                data.Flush();
                encrypted = ProtectedData.Protect(bytes.ToArray(), Salt, DataProtectionScope.CurrentUser);
            }
            Directory.CreateDirectory(Path.GetDirectoryName(store));
            var temp = store + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.WriteAllBytes(temp, encrypted);
                if (File.Exists(store)) File.Replace(temp, store, null);
                else File.Move(temp, store);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
        }

        private T Locked<T>(Func<T> operation)
        {
            using (var mutex = new Mutex(false, gate))
            {
                try { if (!mutex.WaitOne(400)) throw new IOException("最近文件正在更新，请稍后重试。"); }
                catch (AbandonedMutexException) { }
                try { return operation(); }
                finally { mutex.ReleaseMutex(); }
            }
        }

        internal void Remember(string path, bool exported = false)
        {
            // A failed history update must never turn a completed save into a failure.
            try
            {
                if (!Accepts(path) || (exported && Same.Equals(Path.GetExtension(path), ".zip"))) return;
                Locked(() =>
                {
                    var state = Load();
                    if (state.Paused) return false;
                    var entries = state.Items;
                    var item = entries.Find(x => Same.Equals(x.Path, path)) ?? new Item();
                    entries.Remove(item);
                    item.Path = path;
                    entries.Insert(0, item);
                    if (entries.Count > Limit) entries.RemoveAt(entries.FindLastIndex(x => !x.Pinned));
                    Store(state);
                    return true;
                });
            }
            catch (Exception) { }
        }

        private Item Entry(State state, string token)
        {
            if (token != null && tickets.TryGetValue(token, out var path))
            {
                var item = state.Items.Find(x => Same.Equals(x.Path, path));
                if (item != null) return item;
            }
            throw new IOException("最近文件已变更，请重新打开列表。");
        }

        internal string Resolve(string token) => Locked(() => Entry(Load(), token).Path);

        internal object Handle(string step, string token)
        {
            if (step == "status") return Locked(() => new { paused = Load().Paused });
            return Locked(() =>
            {
                bool damaged = false;
                State state;
                try { state = Load(); }
                catch (Exception) when (step == "list" || step == "clear")
                {
                    state = new State { Paused = true };
                    damaged = step == "list";
                }
                switch (step)
                {
                    case "list": break;
                    case "pause": state.Paused = true; break;
                    case "resume": state.Paused = false; break;
                    case "clear": state.Items.Clear(); break;
                    case "remove": state.Items.Remove(Entry(state, token)); break;
                    case "pin":
                        var selected = Entry(state, token);
                        if (!selected.Pinned && state.Items.Count(x => x.Pinned) >= PinnedLimit)
                            throw new IOException("最多固定 8 份文稿，请先取消一份。");
                        selected.Pinned = !selected.Pinned;
                        break;
                    default: throw new IOException("未知的最近文件操作。");
                }
                if (step != "list") Store(state);
                tickets.Clear();
                var items = state.Items.OrderByDescending(x => x.Pinned).Select(item => {
                    var id = Guid.NewGuid().ToString("N");
                    tickets.Add(id, item.Path);
                    return new { token = id, name = Path.GetFileName(item.Path),
                        folder = Path.GetFileName(Path.GetDirectoryName(item.Path)), pinned = item.Pinned };
                }).ToArray();
                return new { items, paused = state.Paused, damaged };
            });
        }
    }
}
