using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

namespace PhotoSuper
{
    // Only packed image bytes are exchanged. Never deserialize an IDataObject
    // or follow a file/profile reference supplied by another application.
    internal static class ClipboardPixels
    {
        internal const int Limit = 192 * 1024 * 1024;
        private static void Require(bool ok)
        {
            if (!ok) throw new IOException("剪贴板位图损坏或格式不受支持。");
        }
        private static void Dimensions(int w, int h)
        {
            if (w < 1 || h < 1 || w > 16384 || h > 16384 || (long)w * h > 40000000)
                throw new IOException("剪贴板图像超出画布范围。");
        }
        private static int Big(byte[] b, int i) =>
            b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3];

        internal static byte[] Png(byte[] b)
        {
            Require(b.Length >= 33 && b.Length <= Limit && Big(b, 0) == unchecked((int)0x89504e47) &&
                    Big(b, 4) == 0x0d0a1a0a && Big(b, 8) == 13 && Big(b, 12) == 0x49484452);
            Dimensions(Big(b, 16), Big(b, 20));
            return b;
        }

        // A PNG is the lossless first choice. Also publish explicit straight
        // BGRA with channel masks, plus a white-matted 24-bit fallback.
        internal static byte[] Dib(byte[] png, bool alpha)
        {
            using (var source = new MemoryStream(Png(png), false))
            using (var image = new Bitmap(source))
            {
                int w = image.Width, h = image.Height, start = alpha ? 124 : 40;
                Dimensions(w, h);
                int stride = alpha ? w * 4 : (w * 3 + 3) & ~3;
                var b = new byte[start + h * stride];
                using (var r = new BinaryWriter(new MemoryStream(b)))
                {
                    r.Write(start); r.Write(w); r.Write(h);
                    r.Write((short)1); r.Write((short)(alpha ? 32 : 24));
                    r.Write(alpha ? 3 : 0); r.Write(h * stride);
                    if (alpha)
                    {
                        r.Seek(40, SeekOrigin.Begin);
                        r.Write(0x00ff0000); r.Write(0x0000ff00); r.Write(0x000000ff); r.Write(0xff000000u);
                        r.Write(0x73524742); // LCS_sRGB
                        r.Seek(108, SeekOrigin.Begin);
                        r.Write(4); // LCS_GM_IMAGES
                    }
                }
                var bits = image.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                try
                {
                    var row = alpha ? null : new byte[w * 4];
                    for (int y = 0; y < h; y++)
                    {
                        int dst = start + stride * (h - 1 - y);
                        var addr = IntPtr.Add(bits.Scan0, y * bits.Stride);
                        if (alpha) Marshal.Copy(addr, b, dst, w * 4);
                        else
                        {
                            Marshal.Copy(addr, row, 0, w * 4);
                            for (int i = 0; i < row.Length; i += 4)
                            {
                                int a = row[i + 3];
                                for (int j = i; j < i + 3; j++)
                                    b[dst++] = (byte)(255 - ((255 - row[j]) * a + 127) / 255);
                            }
                        }
                    }
                }
                finally { image.UnlockBits(bits); }
                return b;
            }
        }

        private readonly struct Component
        {
            private readonly int shift;
            private readonly uint max;
            public Component(uint mask)
            {
                int n = 0;
                if (mask != 0) while ((mask & 1) == 0) { mask >>= 1; n++; }
                Require((mask & (mask + 1)) == 0);
                max = mask;
                shift = n;
            }
            public byte Get(uint v)
            {
                if (max == 0) return 255;
                return (byte)((((v >> shift) & max) * 255ul + max / 2) / max);
            }
        }

        internal static byte[] FromDib(byte[] bytes)
        {
            Require(bytes.Length >= 40 && bytes.Length <= Limit);
            int Int(int at) => BitConverter.ToInt32(bytes, at);
            uint Mask(int at) => BitConverter.ToUInt32(bytes, at);
            int header = Int(0), w = Int(4), height = Int(8);
            Require((header == 40 || header == 52 || header == 56 || header == 108 || header == 124) &&
                    header <= bytes.Length && height != int.MinValue && BitConverter.ToUInt16(bytes, 12) == 1);
            int h = Math.Abs(height), depth = BitConverter.ToUInt16(bytes, 14), compression = Int(16);
            Dimensions(w, h);
            bool masked = compression == 3 || compression == 6;
            Require((compression == 0 && (depth == 1 || depth == 4 || depth == 8 || depth == 24)) ||
                    ((compression == 0 || masked) && (depth == 16 || depth == 32)));
            int palette = Int(32), offset = header;
            if (depth <= 8 && palette == 0) palette = 1 << depth;
            Require(palette >= 0 && palette <= (depth <= 8 ? 1 << depth : 256));
            uint red = depth == 16 ? 0x7c00u : 0xff0000u;
            uint green = depth == 16 ? 0x3e0u : 0xff00u;
            uint blue = depth == 16 ? 0x1fu : 0xffu;
            uint alpha = 0;
            if (masked)
            {
                int length = compression == 6 ? 56 : 52;
                Require(bytes.Length >= length && (header == 40 || header >= length));
                if (header == 40) offset = length;
                red = Mask(40); green = Mask(44); blue = Mask(48);
                if (header >= 56 || compression == 6) alpha = Mask(52);
            }
            else if (depth == 32 && header >= 56) alpha = Mask(52);
            Require(red != 0 && green != 0 && blue != 0 &&
                    ((red & green) | (red & blue) | (green & blue) | ((red | green | blue) & alpha)) == 0 &&
                    (depth != 16 || ((red | green | blue | alpha) >> 16) == 0));
            var r = new Component(red); var g = new Component(green);
            var b = new Component(blue); var a = new Component(alpha);
            int colors = offset;
            offset += palette * 4;
            int stride = ((w * depth + 31) / 32) * 4;
            if (header == 124 && (Int(56) == 0x4d424544 || Int(56) == 0x4c494e4b))
            {
                int profile = Int(112), length = Int(116);
                Require(profile >= offset && length >= 0 && profile <= bytes.Length - length);
                if (profile == offset) offset += length;
                else Require(profile >= offset + stride * h);
            }
            Require(offset <= bytes.Length - h * stride);
            using (var result = new Bitmap(w, h, PixelFormat.Format32bppArgb))
            using (var stream = new MemoryStream())
            {
                var bits = result.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                try
                {
                    var row = new byte[w * 4];
                    for (int y = 0; y < h; y++)
                    {
                        int src = offset + stride * (height < 0 ? y : h - y - 1);
                        for (int x = 0; x < w; x++)
                        {
                            int i = x * 4;
                            if (depth <= 8 || depth == 24)
                            {
                                int at = src + x * 3;
                                if (depth <= 8)
                                {
                                    int index = (bytes[src + (x * depth >> 3)] >> (8 - depth - (x * depth & 7))) & ((1 << depth) - 1);
                                    Require(index < palette);
                                    at = colors + index * 4;
                                }
                                row[i] = bytes[at]; row[i + 1] = bytes[at + 1]; row[i + 2] = bytes[at + 2];
                                row[i + 3] = 255;
                            }
                            else
                            {
                                uint value = depth == 32 ? Mask(src + i) : BitConverter.ToUInt16(bytes, src + x * 2);
                                row[i] = b.Get(value); row[i + 1] = g.Get(value);
                                row[i + 2] = r.Get(value); row[i + 3] = a.Get(value);
                            }
                        }
                        Marshal.Copy(row, 0, IntPtr.Add(bits.Scan0, y * bits.Stride), row.Length);
                    }
                }
                finally { result.UnlockBits(bits); }
                result.Save(stream, ImageFormat.Png);
                if (stream.Length > Limit) throw new IOException("剪贴板图像过大。");
                return stream.ToArray();
            }
        }
    }
}
