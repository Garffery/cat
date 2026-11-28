param(
  [Parameter(Mandatory = $true)][string]$GifPath,
  [string]$OutputPath = 'src/assets/beagle-left-panting/wer-loop.png'
)

Add-Type -AssemblyName System.Drawing
$drawingDir = [IO.Path]::GetDirectoryName([System.Drawing.Bitmap].Assembly.Location)
$references = @([object].Assembly.Location) +
  @([AppDomain]::CurrentDomain.GetAssemblies() | Where-Object Location | ForEach-Object Location) +
  @(Get-ChildItem -LiteralPath $drawingDir -Filter 'System.Private.Windows*.dll' | ForEach-Object FullName)
Add-Type -ReferencedAssemblies ($references | Select-Object -Unique) @'
using System;
using System.Drawing;
using System.Drawing.Imaging;

public static class WerLoopBuilder {
  const int FirstFrame = 5;
  const int LastFrame = 21;
  const int Columns = 6;

  public static void Build(string gifPath, string outputPath) {
    using (var gif = Image.FromFile(gifPath)) {
      var dimension = FrameDimension.Time;
      int count = LastFrame - FirstFrame + 1;
      if (gif.GetFrameCount(dimension) <= LastFrame) throw new Exception("GIF has too few frames");
      int width = gif.Width, height = gif.Height;
      int rows = (count + Columns - 1) / Columns;
      using (var atlas = new Bitmap(width * Columns, height * rows, PixelFormat.Format32bppArgb)) {
        using (var graphics = Graphics.FromImage(atlas)) {
          graphics.Clear(Color.Transparent);
          for (int frame = FirstFrame; frame <= LastFrame; frame++) {
            gif.SelectActiveFrame(dimension, frame);
            using (var source = new Bitmap(gif))
            using (var cutout = CutOut(source)) {
              int slot = frame - FirstFrame;
              graphics.DrawImageUnscaled(cutout, slot % Columns * width, slot / Columns * height);
            }
          }
        }
        atlas.Save(outputPath, ImageFormat.Png);
      }
    }
  }

  static Bitmap CutOut(Bitmap source) {
    int width = source.Width, height = source.Height, length = width * height;
    var seed = new bool[length];
    var mask = new bool[length];
    var exterior = new bool[length];
    var colors = new Color[length];
    for (int y = 0; y < height; y++) {
      for (int x = 0; x < width; x++) {
        int index = y * width + x;
        Color color = source.GetPixel(x, y);
        colors[index] = color;
        seed[index] = color.R > 95 || color.G > 95 || color.B > 125;
      }
    }
    // Grow the colored regions through their black outlines. The halftone
    // background has no bright pixels, so it cannot seed the character mask.
    for (int y = 0; y < height; y++) {
      for (int x = 0; x < width; x++) {
        if (!seed[y * width + x]) continue;
        for (int dy = -4; dy <= 4; dy++) {
          int yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (int dx = -4; dx <= 4; dx++) {
            int xx = x + dx;
            if (xx < 0 || xx >= width || dx * dx + dy * dy > 16) continue;
            mask[yy * width + xx] = true;
          }
        }
      }
    }
    // Fill enclosed dark features such as the eyes and open mouth.
    var queue = new int[length];
    int head = 0, tail = 0;
    Action<int> addExterior = index => {
      if (!mask[index] && !exterior[index]) { exterior[index] = true; queue[tail++] = index; }
    };
    for (int x = 0; x < width; x++) { addExterior(x); addExterior((height - 1) * width + x); }
    for (int y = 0; y < height; y++) { addExterior(y * width); addExterior(y * width + width - 1); }
    while (head < tail) {
      int index = queue[head++], x = index % width, y = index / width;
      if (x > 0) addExterior(index - 1);
      if (x + 1 < width) addExterior(index + 1);
      if (y > 0) addExterior(index - width);
      if (y + 1 < height) addExterior(index + width);
    }
    var output = new Bitmap(width, height, PixelFormat.Format32bppArgb);
    for (int y = 0; y < height; y++) {
      for (int x = 0; x < width; x++) {
        int index = y * width + x;
        if (!mask[index] && exterior[index]) continue;
        Color color = colors[index];
        // Replace the dark dither caught at an edge with a clean outline.
        if (color.R <= 72 && color.G <= 72 && color.B <= 85)
          color = Color.FromArgb(255, 17, 12, 12);
        output.SetPixel(x, y, color);
      }
    }
    return output;
  }
}
'@

[WerLoopBuilder]::Build((Resolve-Path -LiteralPath $GifPath).Path, [IO.Path]::GetFullPath($OutputPath))
