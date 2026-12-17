using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;

namespace PhotoSuper
{
    internal static class VaultTests
    {
        private static void Check(bool value, string error)
        {
            if (!value) throw new Exception("Recovery test: " + error);
        }
        private static void Reject(Action action)
        {
            try { action(); }
            catch (IOException) { return; }
            throw new Exception("Bad local recovery file unexpectedly accepted");
        }
        private static object Call(RecoveryVault vault, string step, string key, object value)
        {
            var msg = new Dictionary<string, object> { {"step", step}, {"id", 17} };
            if (key != null) msg.Add(key, value);
            return vault.Handle(msg);
        }
        public static void Verify(string cases)
        {
            var path = Path.GetFullPath("test-vault");
            var bytes = File.ReadAllBytes(Path.Combine(cases, "profile.psb"));
            string id = Guid.NewGuid().ToString("D");
            var entry = new Dictionary<string, object> {
                {"id", id}, {"family", Guid.NewGuid().ToString("D")}, {"version", 1},
                {"automatic", false}, {"name", "../test.psb"}, {"label","PSB"}, {"mode","RGB"},
                {"width", 2}, {"height", 1}, {"depth", 8}, {"size", bytes.Length}, {"thumb",""},
                {"layer",0}, {"psb", true}, {"created", 1623713450000L}, {"hash", new String('0',64)}
            };
            var block = Convert.ToBase64String(bytes);
            using (var vault = new RecoveryVault(path))
            {
                Check(Call(vault, "enabled", null, null) == null, "unconfigured");
                Call(vault, "configure", "enabled", false);
                Reject(() => Call(vault, "load", "entryId", "../test.psb"));
                Reject(() => Call(vault, "remove", "ids", new[] { "..", "test" }));
                Call(vault, "begin", "entry", entry);
                Call(vault, "write", "chunk", block.Substring(0, 8));
                Reject(() => Call(vault, "finish", null, null));
                Check(!Directory.Exists(Path.Combine(path, id)), "truncated draft");
                Call(vault, "begin", "entry", entry);
                Call(vault, "write", "chunk", block);
                Reject(() => Call(vault, "finish", null, null));
                Check(!Directory.Exists(Path.Combine(path, id)), "wrong hash");
                Call(vault, "begin", "entry", entry);
            }
            using (var vault = new RecoveryVault(path))
            {
                Check(!(bool)Call(vault, "enabled", null, null), "preference after restart");
                Check(Directory.GetDirectories(path).Length == 0, "interrupted draft");
                using (var sha = SHA256.Create())
                    entry["hash"] = BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant();
                Call(vault, "begin", "entry", entry);
                Call(vault, "write", "chunk", block);
                Call(vault, "finish", null, null);
                Reject(() => Call(vault, "begin", "entry", entry));
                string image = Path.Combine(path, id, "document.psb");
                Check(File.ReadAllBytes(image).SequenceEqual(bytes), "exact PSB bytes");
                Check((long)Call(vault, "load", "entryId", id) == bytes.Length, "reopen size");
                Check((string)Call(vault, "read", null, null) == block, "read back");
                Call(vault, "end", null, null);
                string unknown = Path.Combine(path, id, "user-data.txt");
                File.WriteAllText(unknown, "keep");
                Reject(() => Call(vault, "remove", "ids", new[] {id}));
                Check(File.Exists(unknown) && File.Exists(image), "refuse unexpected files");
                File.Delete(unknown);
                Call(vault, "remove", "ids", new[] {id});
                Check(!File.Exists(image), "remove specific version only");
            }
            Console.WriteLine("Native recovery interruption, hash, validation, PSB and deletion checks passed");
        }
    }
}
