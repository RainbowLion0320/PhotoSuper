using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace PhotoSuper
{
    // In-memory formats only. This process must not touch the user's clipboard.
    internal sealed class ProbeBoard : IImageBoard
    {
        public uint Sequence { get; private set; }
        internal byte[] Image;
        internal int Writes, Inspects;
        internal ProbeBoard() { Sequence = 1; }
        public uint Publish(byte[] png, uint expected)
        {
            if (Sequence != expected) throw new IOException("Clipboard replaced");
            Writes++;
            External(png);
            return Sequence;
        }
        internal void External(byte[] png)
        {
            Sequence++;
            Image = png;
        }
        public byte[] Read(uint own, out bool local)
        {
            Inspects++;
            local = own != 0 && Sequence == own;
            return local ? null : Image;
        }

        private static void Check(bool ok, string label)
        {
            if (!ok) throw new Exception("Image clipboard: " + label);
        }
        private static void Reject(Action action)
        {
            try { action(); }
            catch (IOException) { return; }
            throw new Exception("Invalid clipboard accepted");
        }

        internal static byte[] Tiles()
        {
            using (var image = new Bitmap(3, 2, PixelFormat.Format32bppArgb))
            using (var stream = new MemoryStream())
            {
                image.SetPixel(0, 0, Color.Red);
                image.SetPixel(1, 0, Color.FromArgb(128, 8, 40, 166));
                image.SetPixel(2, 0, Color.FromArgb(0, 0, 0, 0));
                image.SetPixel(0, 1, Color.Lime);
                image.SetPixel(1, 1, Color.Blue);
                image.SetPixel(2, 1, Color.Black);
                image.Save(stream, ImageFormat.Png);
                return stream.ToArray();
            }
        }
        private static int Pixel(byte[] png, int x, int y)
        {
            using (var stream = new MemoryStream(png))
            using (var image = new Bitmap(stream)) return image.GetPixel(x, y).ToArgb();
        }
        internal static void Verify()
        {
            var png = Tiles();
            var bits = ClipboardPixels.Dib(png, true);
            var flat = ClipboardPixels.Dib(png, false);
            Check(flat.Length == 64 && bits.Length == 148, "row padding");
            var rgba = ClipboardPixels.FromDib(bits);
            for (int i = 0; i < 6; i++)
                Check(Pixel(png, i % 3, i / 3) == Pixel(rgba, i % 3, i / 3), "DIBV5 RGBA");
            var legacy = ClipboardPixels.FromDib(flat);
            Check(Pixel(legacy, 2, 0) == Color.White.ToArgb() &&
                Pixel(legacy, 1, 0) == Color.FromArgb(131, 147, 210).ToArgb(), "legacy white matte");
            BitConverter.GetBytes(-2).CopyTo(flat, 8);
            Check(Pixel(ClipboardPixels.FromDib(flat), 0, 0) == Color.Lime.ToArgb(), "top-down layout");
            var palette = new byte[52];
            palette[0] = 40; palette[4] = 2; palette[8] = 1; palette[12] = 1; palette[14] = 1;
            palette[42] = 255; palette[44] = 255; palette[48] = 0x40;
            var two = ClipboardPixels.FromDib(palette);
            Check(Pixel(two, 0, 0) == Color.Red.ToArgb() && Pixel(two, 1, 0) == Color.Blue.ToArgb(), "indexed");
            var green = new byte[56];
            green[0] = 40; green[4] = green[8] = green[12] = 1; green[14] = 16; green[16] = 3;
            green[41] = 248; green[44] = green[52] = 224; green[45] = green[53] = 7; green[48] = 31;
            Check(Pixel(ClipboardPixels.FromDib(green), 0, 0) == Color.Lime.ToArgb(), "RGB565");
            Reject(() => ClipboardPixels.FromDib(bits.Take(147).ToArray()));
            bits[40] = 0xff; // overlapping masks
            Reject(() => ClipboardPixels.FromDib(bits));
            BitConverter.GetBytes(int.MinValue).CopyTo(flat, 8);
            Reject(() => ClipboardPixels.FromDib(flat));
            Reject(() => ClipboardPixels.Png(flat));
            var huge = (byte[])png.Clone();
            huge[16] = 127;
            Reject(() => ClipboardPixels.Png(huge));

            var board = new ProbeBoard();
            using (var transfer = new ClipboardTransfer(board))
            {
                Func<string, object> action = step => transfer.Handle(new Dictionary<string, object> {
                    {"step",step}, {"size",png.Length}, {"chunk",Convert.ToBase64String(png)} });
                action("start");
                Reject(() => action("commit"));
                action("start");
                action("chunk");
                Reject(() => action("chunk"));
                board.External(legacy);
                Reject(() => action("commit"));
                Check(board.Image == legacy && board.Writes == 0, "a later external copy won");
                action("start");
                action("chunk");
                action("commit");
                action("inspect");
                Reject(() => action("read"));
                var big = new byte[Source.Chunk + 100];
                new Random(77).NextBytes(big);
                board.External(big);
                action("inspect");
                board.External(null);
                var head = Convert.FromBase64String((string)action("read"));
                var tail = Convert.FromBase64String((string)action("read"));
                Check(head.Length == Source.Chunk && head.Concat(tail).SequenceEqual(big), "snapshot");
                Reject(() => action("read"));
            }
            Console.WriteLine("Isolated PNG/DIB/DIBV5, alpha, indexed pixels, validation and clipboard ownership passed");
        }
    }
}
