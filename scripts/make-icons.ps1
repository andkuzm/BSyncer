# Generates placeholder PNG icons (16/48/128) into extension/icons.
Add-Type -AssemblyName System.Drawing
$iconDir = Join-Path $PSScriptRoot '..\extension\icons'
New-Item -ItemType Directory -Force $iconDir | Out-Null

foreach ($size in 16, 48, 128) {
    $bmp = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)
    $brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(251, 84, 43))
    $g.FillEllipse($brush, 0, 0, $size - 1, $size - 1)
    $fontSize = [Math]::Max(6, [int]($size * 0.5))
    $font = New-Object System.Drawing.Font 'Segoe UI', $fontSize, ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
    $fmt = New-Object System.Drawing.StringFormat
    $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
    $rect = New-Object System.Drawing.RectangleF 0, 0, $size, $size
    $g.DrawString('S', $font, [System.Drawing.Brushes]::White, $rect, $fmt)
    $bmp.Save((Join-Path $iconDir "icon$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
}
Write-Output "Icons written to $iconDir"
