using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;

// Draws the installer icon and writes a multi-size 32bpp ICO (BMP entries, no
// PNG payloads) so the compiled exe shows the /commit artwork at every shell size.
internal static class IconBuilder
{
    private static readonly int[] Sizes = new int[] { 16, 24, 32, 48, 64 };

    private static void Main(string[] args)
    {
        if (args.Length < 1)
        {
            Console.Error.WriteLine("usage: iconbuilder <out.ico>");
            Environment.Exit(1);
        }

        byte[][] payloads = new byte[Sizes.Length][];
        for (int index = 0; index < Sizes.Length; index++)
        {
            using (Bitmap bitmap = Draw(Sizes[index]))
            {
                payloads[index] = BuildEntry(bitmap);
            }
        }

        using (FileStream stream = new FileStream(args[0], FileMode.Create, FileAccess.Write))
        using (BinaryWriter writer = new BinaryWriter(stream))
        {
            writer.Write((ushort)0);
            writer.Write((ushort)1);
            writer.Write((ushort)Sizes.Length);
            int offset = 6 + 16 * Sizes.Length;
            for (int index = 0; index < Sizes.Length; index++)
            {
                int size = Sizes[index];
                writer.Write((byte)(size >= 256 ? 0 : size));
                writer.Write((byte)(size >= 256 ? 0 : size));
                writer.Write((byte)0);
                writer.Write((byte)0);
                writer.Write((ushort)1);
                writer.Write((ushort)32);
                writer.Write((uint)payloads[index].Length);
                writer.Write((uint)offset);
                offset += payloads[index].Length;
            }
            foreach (byte[] payload in payloads) writer.Write(payload);
        }
    }

    private static byte[] BuildEntry(Bitmap bitmap)
    {
        int width = bitmap.Width;
        int height = bitmap.Height;
        byte[] xor = new byte[width * height * 4];
        BitmapData data = bitmap.LockBits(new Rectangle(0, 0, width, height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            for (int y = 0; y < height; y++)
            {
                int sourceRow = data.Stride * (height - 1 - y);
                int targetRow = y * width * 4;
                System.Runtime.InteropServices.Marshal.Copy(
                    new IntPtr(data.Scan0.ToInt64() + sourceRow),
                    xor,
                    targetRow,
                    width * 4);
            }
        }
        finally
        {
            bitmap.UnlockBits(data);
        }

        int maskRow = ((width + 31) / 32) * 4;
        byte[] and = new byte[maskRow * height];

        using (MemoryStream stream = new MemoryStream())
        using (BinaryWriter writer = new BinaryWriter(stream))
        {
            writer.Write((uint)40);
            writer.Write(width);
            writer.Write(height * 2);
            writer.Write((ushort)1);
            writer.Write((ushort)32);
            writer.Write((uint)0);
            writer.Write((uint)(xor.Length + and.Length));
            writer.Write(0);
            writer.Write(0);
            writer.Write((uint)0);
            writer.Write((uint)0);
            writer.Write(xor);
            writer.Write(and);
            writer.Flush();
            return stream.ToArray();
        }
    }

    private static Bitmap Draw(int size)
    {
        Bitmap bitmap = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using (Graphics graphics = Graphics.FromImage(bitmap))
        {
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            graphics.Clear(Color.Transparent);

            float unit = size / 36f;
            Color slate = Color.FromArgb(255, 138, 148, 168);
            Color blue = Color.FromArgb(255, 76, 125, 240);

            using (Pen branch = new Pen(slate, Math.Max(1f, 2.2f * unit)))
            {
                branch.StartCap = LineCap.Round;
                branch.EndCap = LineCap.Round;
                using (GraphicsPath path = new GraphicsPath())
                {
                    path.AddLine(8f * unit, 30f * unit, 8f * unit, 21f * unit);
                    path.AddBezier(
                        8f * unit, 21f * unit,
                        8f * unit, 17.8f * unit,
                        9.6f * unit, 16.2f * unit,
                        12.8f * unit, 16.2f * unit);
                    graphics.DrawPath(branch, path);
                }
            }

            using (SolidBrush node = new SolidBrush(slate))
            {
                float radius = 2.6f * unit;
                graphics.FillEllipse(node, 8f * unit - radius, 30f * unit - radius, radius * 2f, radius * 2f);
            }

            RectangleF card = new RectangleF(12.4f * unit, 6.4f * unit, 16.8f * unit, 13.6f * unit);
            using (GraphicsPath cardPath = RoundedRect(card, 4f * unit))
            using (SolidBrush fill = new SolidBrush(blue))
            {
                graphics.FillPath(fill, cardPath);
            }

            using (Pen bar = new Pen(Color.White, Math.Max(1f, 2f * unit)))
            {
                bar.StartCap = LineCap.Round;
                bar.EndCap = LineCap.Round;
                graphics.DrawLine(bar, 16.7f * unit, 11.2f * unit, 25.1f * unit, 11.2f * unit);
                graphics.DrawLine(bar, 16.7f * unit, 15.3f * unit, 21.7f * unit, 15.3f * unit);
            }
        }
        return bitmap;
    }

    private static GraphicsPath RoundedRect(RectangleF rect, float radius)
    {
        GraphicsPath path = new GraphicsPath();
        float diameter = radius * 2f;
        path.AddArc(rect.X, rect.Y, diameter, diameter, 180f, 90f);
        path.AddArc(rect.Right - diameter, rect.Y, diameter, diameter, 270f, 90f);
        path.AddArc(rect.Right - diameter, rect.Bottom - diameter, diameter, diameter, 0f, 90f);
        path.AddArc(rect.X, rect.Bottom - diameter, diameter, diameter, 90f, 90f);
        path.CloseFigure();
        return path;
    }
}
