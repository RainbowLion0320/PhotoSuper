using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace PhotoSuper
{
    // A read handle is obtained only from Explorer or the native picker.
    // Large documents keep the same read-only handle until their last tab closes.
    internal sealed class Source : IDisposable
    {
        public const int Chunk = 768 * 1024;
        public const int MaxCopy = 4 * 1024 * 1024;
        private const long MaxFile = 512L * 1024 * 1024;
        public const string Extensions =
            "psd psb psdt pdd png jpg jpeg webp gif apng tif tiff pdf ai exr hdr pic pfm eps epsf epsi zip dcs2 " +
            "dng cr2 cr3 crw nef nrw arw sr2 srf arq raf rw2 rwl orf ori pef srw mrw iiq mos 3fr fff kdc dcr dcs erf mef x3f ari gpr raw";
        private readonly FileStream handle;
        private readonly DateTime modified;
        public readonly string Token = Guid.NewGuid().ToString("N");
        public readonly string Name;
        public readonly string Mime;
        internal string Location => handle.Name;
        public readonly bool Large;
        public readonly long Length;
        private long cursor;
        private SHA256 archiveHash;
        private uint archiveCrc;
        private long hashAt;
        private byte[] hashBuffer;

        private static readonly uint[] crcTable = CrcTable();
        private static uint[] CrcTable()
        {
            var table = new uint[256];
            for (uint i = 0; i < 256; i++)
            {
                uint v = i;
                for (int bit = 0; bit < 8; bit++) v = (v >> 1) ^ ((v & 1) == 0 ? 0u : 0xedb88320u);
                table[i] = v;
            }
            return table;
        }

        public Source(string path, bool regional)
        {
            Name = Path.GetFileName(path);
            string ext = Path.GetExtension(Name).TrimStart('.').ToLowerInvariant();
            bool psd = ext == "psd" || ext == "psb" || ext == "psdt" || ext == "pdd";
            if (Array.IndexOf(Extensions.Split(' '), ext) < 0 || Name.Contains(":"))
                throw new IOException("不支持这个文件格式。");
            if (regional && !psd) throw new IOException("分区打开需要 PSD 或 PSB 文件。");
            Mime = psd ? "image/vnd.adobe.photoshop" : ext == "pdf" ? "application/pdf" :
                "image/" + (ext == "jpg" ? "jpeg" : ext == "tif" ? "tiff" : ext);
            handle = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            try
            {
                Length = handle.Length;
                modified = File.GetLastWriteTimeUtc(handle.Name);
                if (Length == 0) throw new IOException("文件为空。");
                if (!psd && ext != "zip" && Length > MaxFile) throw new IOException("文件超过 512 MiB。");
                Large = Length > MaxFile || (psd && (regional || NeedsRegion()));
            }
            catch { handle.Dispose(); throw; }
        }

        // Match core/psd-header.js before moving even a small compressed file into the web view.
        private bool NeedsRegion()
        {
            if (Length < 26) return false;
            var b = Range(0, 26);
            if (b[0] != '8' || b[1] != 'B' || b[2] != 'P' || b[3] != 'S') return false;
            long U16(int i) => (b[i] << 8) + b[i + 1];
            long U32(int i) => (U16(i) << 16) + U16(i + 2);
            var w = U32(18);
            var h = U32(14);
            return w > 16384 || h > 16384 || w * h > 40000000 ||
                   w * h * Math.Max(4, U16(12)) * Math.Max(1, U16(22) / 8) > 500L * 1024 * 1024;
        }

        public void Verify()
        {
            if (handle.Length != Length || File.GetLastWriteTimeUtc(handle.Name) != modified)
                throw new IOException("原稿已更改，请重新打开。");
        }

        private void ReadBlock(long start, int count, byte[] result, int at = 0)
        {
            if (start < 0 || count <= 0 || count > MaxCopy || start > Length - count)
                throw new IOException("文件读取范围无效。");
            Verify();
            handle.Position = start;
            for (int p = 0; p < count;)
            {
                int n = handle.Read(result, at + p, count - p);
                if (n <= 0) throw new EndOfStreamException("文件区段读取不完整。");
                p += n;
            }
        }

        public byte[] Range(long start, int count)
        {
            if (count <= 0 || count > MaxCopy) throw new IOException("文件读取范围无效。");
            byte[] result = new byte[count];
            ReadBlock(start, count, result);
            return result;
        }

        // Read from this pinned source only. All offsets are Int64, including
        // those of individual PSB layers inside ZIP64 projects.
        public byte[] RegionBatch(System.Collections.IList ops, byte[] literals)
        {
            if (ops == null || ops.Count < 2 || ops.Count > 2048 || ops.Count % 2 != 0 || literals.Length > Chunk)
                throw new IOException("区域分片无效。");
            long Number(int i) => ops[i] is long n ? n : ops[i] is int v ? v : throw new IOException("区域偏移无效。");
            int total = 0, used = 0;
            for (int i = 0; i < ops.Count; i += 2)
            {
                long offset = Number(i), count = Number(i + 1);
                if (count <= 0 || count > MaxCopy - total || offset < -1 || offset > Length - count && offset != -1)
                    throw new IOException("区域区段越界。");
                if (offset == -1) used += (int)count;
                total += (int)count;
            }
            if (used != literals.Length) throw new IOException("区域分片长度不一致。");
            byte[] output = new byte[total];
            int pos = 0, data = 0;
            Verify();
            for (int i = 0; i < ops.Count; i += 2)
            {
                long offset = Number(i);
                int count = (int)Number(i + 1);
                if (offset == -1)
                {
                    Buffer.BlockCopy(literals, data, output, pos, count);
                    data += count;
                }
                else ReadBlock(offset, count, output, pos);
                pos += count;
            }
            Verify();
            return output;
        }

        public void ClearDigest()
        {
            archiveHash?.Dispose();
            archiveHash = null;
            hashBuffer = null;
        }

        // A large bundle already has a pinned OS handle. Keep 4 MiB
        // blocks on this side of IPC, and yield to the UI after each.
        public object ArchiveDigest(long offset, int count, bool begin, bool end)
        {
            if (begin)
            {
                ClearDigest();
                archiveHash = new SHA256Cng();
                hashBuffer = new byte[MaxCopy];
                archiveCrc = uint.MaxValue;
                hashAt = offset;
            }
            try
            {
                if (archiveHash == null || offset != hashAt) throw new IOException("迁移包校验顺序无效。");
                ReadBlock(offset, count, hashBuffer);
                archiveHash.TransformBlock(hashBuffer, 0, count, hashBuffer, 0);
                uint crc = archiveCrc;
                for (int i = 0; i < count; i++)
                    crc = crcTable[(crc ^ hashBuffer[i]) & 255] ^ (crc >> 8);
                archiveCrc = crc;
                hashAt += count;
                if (!end) return true;
                Verify();
                archiveHash.TransformFinalBlock(Array.Empty<byte>(), 0, 0);
                string sha256 = BitConverter.ToString(archiveHash.Hash).Replace("-", "").ToLowerInvariant();
                ClearDigest();
                return new { crc32 = (long)(crc ^ uint.MaxValue), sha256 };
            }
            catch
            {
                ClearDigest();
                throw;
            }
        }

        public byte[] Next()
        {
            var bytes = Range(cursor, (int)Math.Min(Chunk, Length - cursor));
            cursor += bytes.Length;
            return bytes;
        }

        public void Dispose()
        {
            ClearDigest();
            handle.Dispose();
        }
    }

    // An open tab only sees an opaque ticket for a *saved* PSD/PSB. Opening
    // a file never grants a writable target, and no path comes from the page.
    internal sealed class ProjectFile
    {
        public readonly string Token = Guid.NewGuid().ToString("N");
        public readonly string Destination;
        public readonly int Version;
        private readonly long length;
        private readonly DateTime modified;
        private readonly byte[] digest;
        private const string Conflict = "工作副本已被其他程序更改或移动。当前编辑仍在，请用 Ctrl+Shift+S 另存为新文件。";

        internal ProjectFile(string path, int version, long size, byte[] hash)
        {
            Destination = path;
            Version = version;
            length = size;
            digest = hash;
            modified = File.GetLastWriteTimeUtc(path);
        }

        internal bool Matches(string hash) =>
            String.Equals(BitConverter.ToString(digest).Replace("-", ""), hash, StringComparison.OrdinalIgnoreCase);

        public void Check(int version)
        {
            var file = new FileInfo(Destination);
            if (version != Version || !file.Exists || file.Length != length ||
                file.LastWriteTimeUtc != modified || (file.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException(Conflict);
        }

        // Keep other writers out across the final fingerprint check and
        // atomic replace. Cloud tools can preserve timestamps on replacement.
        public FileStream Guard()
        {
            Check(Version);
            var file = new FileStream(Destination, FileMode.Open, FileAccess.Read,
                FileShare.Read | FileShare.Delete, 131072, FileOptions.SequentialScan);
            try
            {
                using (var sha = SHA256.Create())
                {
                    byte[] actual = sha.ComputeHash(file);
                    for (int i = 0; i < digest.Length; i++)
                        if (actual[i] != digest[i]) throw new IOException(Conflict);
                }
                return file;
            }
            catch { file.Dispose(); throw; }
        }
    }

    // Only a complete, flushed sibling of the chosen file can become the destination.
    internal sealed class Output : IDisposable
    {
        private readonly string target, stage;
        internal string Destination => target;
        private readonly FileStream stream;
        private readonly DateTime? prior;
        private readonly ProjectFile previous;
        private readonly SHA256 digest;
        private readonly long length;
        private readonly int version;
        private readonly byte[] header = new byte[6];
        public ProjectFile Saved { get; private set; }
        private long remaining;
        private readonly bool archive;
        private bool committed;

        public static string SuggestedName(string name)
        {
            string safe = Regex.Replace(name ?? "", @"[<>:""/\\|?*\x00-\x1F]", "_").Trim().TrimEnd('.', ' ');
            if (safe.Length == 0) return "PhotoSuper.psd";
            if (Regex.IsMatch(safe, @"^(CON|PRN|NUL|AUX|COM\d|LPT\d)(\.|$)", RegexOptions.IgnoreCase))
                safe = "_" + safe;
            if (safe.Length > 180)
            {
                string ext = Path.GetExtension(safe);
                safe = safe.Substring(0, 165) + (ext.Length <= 15 ? ext : "");
            }
            return safe;
        }

        // ZIP64 migration streams do not know their final length until the
        // central directory is written. Always require a fresh destination.
        internal static Output Archive(string path) => new Output(path, long.MaxValue, archive: true);

        public Output(string path, long length, int version = 0, ProjectFile previous = null, bool archive = false)
        {
            if (length <= 0) throw new IOException("不能保存空文件。");
            this.length = length;
            this.version = version;
            this.previous = previous;
            this.archive = archive;
            if (archive && (version != 0 || previous != null || length != long.MaxValue ||
                !string.Equals(Path.GetExtension(path), ".zip", StringComparison.OrdinalIgnoreCase) || File.Exists(path)))
                throw new IOException("请选择新的 ZIP 文件名。");
            remaining = length;
            target = Path.GetFullPath(path);
            if (new[] { ".psdt", ".pdd" }.Contains(Path.GetExtension(target).ToLowerInvariant()))
                throw new IOException("不能覆盖模板或旧版文稿，请另存为 PSD 或 PSB。");
            if (previous != null)
            {
                if (target != previous.Destination) throw new IOException("保存位置不匹配。");
                previous.Check(version);
            }
            if (version != 0)
            {
                if (version != 1 && version != 2 || length < 26 ||
                    !string.Equals(Path.GetExtension(target), version == 1 ? ".psd" : ".psb", StringComparison.OrdinalIgnoreCase))
                    throw new IOException("文件名后缀与 PSD / PSB 格式不一致。");
            }
            if (!archive && File.Exists(target)) prior = File.GetLastWriteTimeUtc(target);
            stage = Path.Combine(Path.GetDirectoryName(target), ".photosuper-" + Guid.NewGuid().ToString("N") + ".tmp");
            stream = new FileStream(stage, FileMode.CreateNew, archive ? FileAccess.ReadWrite : FileAccess.Write, FileShare.None);
            if (version != 0) digest = SHA256.Create();
        }

        public void Append(byte[] bytes)
        {
            if (bytes.Length == 0 || bytes.Length > remaining || bytes.Length > Source.MaxCopy)
                throw new IOException("分片长度与保存计划不符。");
            if (digest != null)
            {
                long offset = length - remaining;
                if (offset < header.Length) Buffer.BlockCopy(bytes, 0, header, (int)offset, Math.Min(bytes.Length, header.Length - (int)offset));
                digest.TransformBlock(bytes, 0, bytes.Length, bytes, 0);
            }
            stream.Write(bytes, 0, bytes.Length);
            remaining -= bytes.Length;
        }

        public void Commit() => CommitFile(null);
        public void CommitArchive(long size) => CommitFile(size);

        private void CommitFile(long? size)
        {
            if (archive != size.HasValue) throw new IOException("保存会话不匹配。");
            if (archive)
            {
                if (size < 52 || size != length - remaining || stream.Length != size)
                    throw new IOException("迁移包长度不符。");
                bool Signature(long position, int a, int b)
                {
                    stream.Position = position;
                    return stream.ReadByte() == 'P' && stream.ReadByte() == 'K' &&
                           stream.ReadByte() == a && stream.ReadByte() == b;
                }
                if (!Signature(0, 3, 4) || !Signature(size.Value - 22, 5, 6))
                    throw new IOException("迁移包不完整。");
                remaining = 0;
            }
            if (remaining != 0) throw new IOException("文件传输不完整，已停止保存。");
            if (digest != null)
            {
                if (header[0] != '8' || header[1] != 'B' || header[2] != 'P' || header[3] != 'S' ||
                    header[4] != 0 || header[5] != version)
                    throw new IOException("保存数据与 PSD / PSB 文件头不一致。");
                digest.TransformFinalBlock(Array.Empty<byte>(), 0, 0);
            }
            stream.Flush(true);
            stream.Dispose();
            using (previous?.Guard())
            {
                if (prior.HasValue)
                {
                    if (File.GetLastWriteTimeUtc(target) != prior.Value)
                        throw new IOException("目标文件已更改，请重新另存。");
                    File.Replace(stage, target, null);
                }
                else File.Move(stage, target);
            }
            committed = true;
            if (digest != null) Saved = new ProjectFile(target, version, length, digest.Hash);
        }

        public void Dispose()
        {
            stream.Dispose();
            digest?.Dispose();
            if (!committed)
                try { File.Delete(stage); } catch (IOException) { } catch (UnauthorizedAccessException) { }
        }
    }
}
