using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

namespace PhotoSuper
{
    internal interface IImageBoard
    {
        uint Sequence { get; }
        uint Publish(byte[] png, uint expected);
        byte[] Read(uint own, out bool local);
    }

    // Publish pre-allocated handles only after the primary PNG and both
    // fallbacks are ready. A later copy in another app always takes priority.
    internal sealed class ImageBoard : IImageBoard
    {
        [DllImport("user32.dll")] private static extern bool OpenClipboard(IntPtr hwnd);
        [DllImport("user32.dll")] private static extern bool CloseClipboard();
        [DllImport("user32.dll")] private static extern bool EmptyClipboard();
        [DllImport("user32.dll")] private static extern uint GetClipboardSequenceNumber();
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern uint RegisterClipboardFormat(string name);
        [DllImport("user32.dll")] private static extern IntPtr GetClipboardData(uint format);
        [DllImport("user32.dll")] private static extern IntPtr SetClipboardData(uint format, IntPtr h);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalAlloc(uint flags, UIntPtr bytes);
        [DllImport("kernel32.dll")] private static extern UIntPtr GlobalSize(IntPtr h);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalLock(IntPtr h);
        [DllImport("kernel32.dll")] private static extern bool GlobalUnlock(IntPtr h);
        [DllImport("kernel32.dll")] private static extern IntPtr GlobalFree(IntPtr h);

        private readonly Func<IntPtr> owner;
        private const uint Dib = 8, DibV5 = 17;
        private readonly uint pngFormat = RegisterClipboardFormat("PNG");
        private readonly uint mimeFormat = RegisterClipboardFormat("image/png");
        internal ImageBoard(Func<IntPtr> handle) { owner = handle; }
        public uint Sequence => GetClipboardSequenceNumber();

        private void Open()
        {
            for (int i = 0; i < 7; i++)
            {
                if (OpenClipboard(owner())) return;
                Thread.Sleep(12);
            }
            throw new IOException("系统剪贴板正忙，请稍后重试。");
        }

        private sealed class Block : IDisposable
        {
            private IntPtr handle;
            private readonly uint format;
            public Block(uint type, byte[] bytes)
            {
                format = type;
                handle = GlobalAlloc(0x42, (UIntPtr)bytes.Length);
                if (handle == IntPtr.Zero) throw new IOException("系统剪贴板内存不足。");
                try
                {
                    var dst = GlobalLock(handle);
                    if (dst == IntPtr.Zero) throw new IOException("无法写入剪贴板内存。");
                    try { Marshal.Copy(bytes, 0, dst, bytes.Length); }
                    finally { GlobalUnlock(handle); }
                }
                catch { Dispose(); throw; }
            }
            public bool Set()
            {
                if (SetClipboardData(format, handle) == IntPtr.Zero) return false;
                handle = IntPtr.Zero; // ownership transferred
                return true;
            }
            public void Dispose()
            {
                if (handle != IntPtr.Zero) GlobalFree(handle);
                handle = IntPtr.Zero;
            }
        }

        public uint Publish(byte[] png, uint expected)
        {
            if (pngFormat == 0) throw new IOException("系统不支持 PNG 剪贴板格式。");
            using (var main = new Block(pngFormat, png))
            using (var rgba = new Block(DibV5, ClipboardPixels.Dib(png, true)))
            using (var rgb = new Block(Dib, ClipboardPixels.Dib(png, false)))
            {
                Open();
                try
                {
                    if (expected != Sequence) throw new IOException("系统剪贴板已更新，本次拷贝仅保留在应用内。");
                    if (!EmptyClipboard() || !main.Set()) throw new IOException("无法写入系统剪贴板。");
                    rgba.Set();
                    rgb.Set();
                    return Sequence;
                }
                finally { CloseClipboard(); }
            }
        }

        private static byte[] Bytes(uint format)
        {
            if (format == 0) return null;
            var h = GetClipboardData(format);
            if (h == IntPtr.Zero) return null;
            ulong n = GlobalSize(h).ToUInt64();
            if (n == 0 || n > ClipboardPixels.Limit) throw new IOException("剪贴板图像大小无效。");
            var data = new byte[(int)n];
            var ptr = GlobalLock(h);
            if (ptr == IntPtr.Zero) throw new IOException("剪贴板图像不可用。");
            try { Marshal.Copy(ptr, data, 0, data.Length); }
            finally { GlobalUnlock(h); }
            return data;
        }

        public byte[] Read(uint own, out bool local)
        {
            Open();
            uint type = 0;
            byte[] raw = null;
            try
            {
                local = own != 0 && own == Sequence;
                if (local) return null;
                IOException problem = null;
                foreach (uint format in new[] { pngFormat, mimeFormat, DibV5, Dib })
                {
                    try
                    {
                        raw = Bytes(format);
                        if (raw == null) continue;
                        if (format == pngFormat || format == mimeFormat) ClipboardPixels.Png(raw);
                        type = format;
                        break;
                    }
                    catch (IOException e) { problem = e; raw = null; }
                }
                if (raw == null && problem != null) throw problem;
            }
            finally { CloseClipboard(); }
            return type == Dib || type == DibV5 ? ClipboardPixels.FromDib(raw) : raw;
        }
    }

    internal sealed class ClipboardTransfer : IDisposable
    {
        private readonly IImageBoard board;
        private uint own;
        private int expected;
        private MemoryStream pending;
        private byte[] reading;
        private int offset;
        internal ClipboardTransfer(IImageBoard store) { board = store; }
        private void Cancel()
        {
            pending?.Dispose();
            pending = null;
        }
        public void Dispose() { Cancel(); reading = null; own = 0; }
        internal object Handle(Dictionary<string, object> args)
        {
            switch (args["step"] as string)
            {
                case "revision": return board.Sequence;
                case "start":
                    if (pending != null) throw new IOException("正在拷贝另一张图像。");
                    var current = board.Sequence;
                    if (args.ContainsKey("revision") && Convert.ToUInt32(args["revision"]) != current &&
                        (own == 0 || own != current))
                        throw new IOException("系统剪贴板已更新，本次拷贝仅保留在应用内。");
                    own = current;
                    var size = Convert.ToInt64(args["size"]);
                    if (size <= 0 || size > ClipboardPixels.Limit) throw new IOException("剪贴板图像过大。");
                    expected = (int)size;
                    pending = new MemoryStream(expected);
                    return true;
                case "chunk":
                    var text = args["chunk"] as string;
                    if (pending == null || String.IsNullOrEmpty(text) || text.Length > 4 * Source.Chunk / 3)
                        throw new IOException("剪贴板分片无效。");
                    var bytes = Convert.FromBase64String(text);
                    if (bytes.Length == 0 || bytes.Length > expected - pending.Position)
                        throw new IOException("剪贴板图像大小已变化。");
                    pending.Write(bytes, 0, bytes.Length);
                    return true;
                case "commit":
                    try
                    {
                        if (pending == null || pending.Length != expected) throw new IOException("剪贴板图像不完整。");
                        own = board.Publish(ClipboardPixels.Png(pending.GetBuffer()), own);
                        return true;
                    }
                    finally { Cancel(); }
                case "cancel": Cancel(); return true;
                case "inspect":
                    reading = null;
                    offset = 0;
                    reading = board.Read(own, out bool local);
                    return new { kind = local ? "internal" : reading == null ? "empty" : "png", size = reading?.Length ?? 0 };
                case "read":
                    if (reading == null) throw new IOException("剪贴板读取已结束。");
                    int n = Math.Min(Source.Chunk, reading.Length - offset);
                    var data = Convert.ToBase64String(reading, offset, n);
                    offset += n;
                    if (offset == reading.Length) reading = null;
                    return data;
                case "end": reading = null; return true;
                default: throw new IOException("不支持的剪贴板操作。");
            }
        }
    }
}
