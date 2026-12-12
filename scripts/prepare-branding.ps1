param()
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$source = [System.Drawing.Image]::FromFile((Join-Path $root 'logo.jpg'))
try {
    # Trim the outer grid without clipping the complete cube or its dashed edges.
    $crop = [System.Drawing.RectangleF]::new($source.Width / 8, $source.Height / 8, $source.Width * 3 / 4, $source.Height * 3 / 4)
    foreach ($item in @(@('public/logo.png', 128), @('public/logo-256.png', 256), @('public/favicon.png', 32), @('src-tauri/icons/icon.png', 512))) {
        $size = [int]$item[1]
        $bitmap = [System.Drawing.Bitmap]::new($size, $size)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $graphics.DrawImage($source, [System.Drawing.RectangleF]::new(0, 0, $size, $size), $crop, [System.Drawing.GraphicsUnit]::Pixel)
            $bitmap.Save((Join-Path $root $item[0]), [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $graphics.Dispose(); $bitmap.Dispose() }
    }
} finally { $source.Dispose() }
$png = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes((Join-Path $root 'public/logo-256.png')))
$svg = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><image width="512" height="512" href="data:image/png;base64,' + $png + '"/></svg>'
[System.IO.File]::WriteAllText((Join-Path $root 'src-tauri/icons/app.svg'), $svg, [System.Text.UTF8Encoding]::new($false))
& node (Join-Path $root 'node_modules/@tauri-apps/cli/tauri.js') icon (Join-Path $root 'src-tauri/icons/icon.png') --output (Join-Path $root 'src-tauri/icons')
if ($LASTEXITCODE -ne 0) { throw 'Desktop icon generation failed' }
