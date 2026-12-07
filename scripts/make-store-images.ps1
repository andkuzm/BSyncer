# Store images:
#   store/promo-small-440x280.png        small promo tile (icon, name, tagline)
#   store/screenshot-N-1280x800.png      for each store/raw/N-<caption>.png: the raw screenshot
#                                        centred on a 1280x800 canvas with the caption above it
# Raw screenshots: name them like "1-Back up and restore bookmarks.png" (number, dash, caption).
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$store = Join-Path $PSScriptRoot '..\store'
$icon = [System.Drawing.Image]::FromFile((Resolve-Path (Join-Path $store 'icon-512.png')))

function New-Canvas([int]$w, [int]$h) {
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush (
        (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point $w, $h),
        [System.Drawing.Color]::FromArgb(30, 64, 175), [System.Drawing.Color]::FromArgb(14, 116, 144))
    $g.FillRectangle($grad, 0, 0, $w, $h)
    return @($bmp, $g)
}

# ---- small promo tile ----
$bmp, $g = New-Canvas 440 280
$g.DrawImage($icon, 32, 80, 120, 120)
$white = [System.Drawing.Brushes]::White
$soft = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(219, 234, 254))
$g.DrawString('BSyncer', (New-Object System.Drawing.Font 'Segoe UI Semibold', 34), $white, 168, 86)
$tag = "Bookmarks backup and sync`nthrough your own Google Drive"
$g.DrawString($tag, (New-Object System.Drawing.Font 'Segoe UI', 12), $soft, 171, 144)
$bmp.Save((Join-Path $store 'promo-small-440x280.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output 'Wrote promo-small-440x280.png'

# ---- framed screenshots ----
$raw = Join-Path $store 'raw'
if (Test-Path $raw) {
    foreach ($file in Get-ChildItem $raw -Filter '*.png' | Sort-Object Name) {
        if ($file.BaseName -notmatch '^(\d+)-(.+)$') { Write-Warning "Skipping $($file.Name): name it 'N-Caption.png'"; continue }
        $n = $Matches[1]; $caption = $Matches[2]
        $bmp, $g = New-Canvas 1280 800
        $font = New-Object System.Drawing.Font 'Segoe UI Semibold', 30
        $size = $g.MeasureString($caption, $font)
        $g.DrawString($caption, $font, $white, (1280 - $size.Width) / 2, 36)

        $shot = [System.Drawing.Image]::FromFile($file.FullName)
        # Fit inside the area under the caption, never upscale beyond 1.5x.
        $maxW = 1180; $maxH = 640
        $scale = [Math]::Min([Math]::Min($maxW / $shot.Width, $maxH / $shot.Height), 1.5)
        $w = [int]($shot.Width * $scale); $h = [int]($shot.Height * $scale)
        $x = [int]((1280 - $w) / 2); $y = 120 + [int](($maxH - $h) / 2)
        $shadow = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(70, 0, 0, 0))
        $g.FillRectangle($shadow, $x + 6, $y + 8, $w, $h)
        $g.DrawImage($shot, $x, $y, $w, $h)
        $shot.Dispose()

        $out = Join-Path $store "screenshot-$n-1280x800.png"
        $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose(); $bmp.Dispose()
        Write-Output "Wrote $(Split-Path $out -Leaf)"
    }
} else {
    Write-Output "No store/raw folder yet; skipping screenshots."
}
$icon.Dispose()
