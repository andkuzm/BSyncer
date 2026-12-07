# Store images:
#   store/promo-small-440x280.png   small promo tile (icon, name, tagline)
#   store/screenshot-N-1280x800.png framed screenshots described in store/screenshots.json:
#     { out, source (file in store/raw/), crop [x,y,w,h], redact [{rect, fill, text, color, at, size}],
#       title, bullets[] or subtitle }
#   Tall crops are placed on the right with the text on the left; wide crops go under the title.
# store/raw/ is git-ignored: raw screenshots may contain personal data.
Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$store = Resolve-Path (Join-Path $PSScriptRoot '..\store')
$icon = [System.Drawing.Image]::FromFile((Join-Path $store 'icon-512.png'))
$white = [System.Drawing.Brushes]::White
$soft = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(253, 214, 160))
$accent = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(251, 146, 60))

function New-Canvas([int]$w, [int]$h) {
    $bmp = New-Object System.Drawing.Bitmap $w, $h
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.PixelOffsetMode = 'HighQuality'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush (
        (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point $w, $h),
        [System.Drawing.Color]::FromArgb(34, 40, 98), [System.Drawing.Color]::FromArgb(15, 18, 52))
    $g.FillRectangle($grad, 0, 0, $w, $h)
    return @($bmp, $g)
}

function ConvertFrom-Hex([string]$hex) {
    return [System.Drawing.ColorTranslator]::FromHtml($hex)
}

# Crop the source and apply redactions (coordinates are in source pixels).
function Get-Prepared($spec) {
    $src = [System.Drawing.Bitmap]::FromFile((Join-Path $store "raw\$($spec.source)"))
    $g = [System.Drawing.Graphics]::FromImage($src)
    $g.TextRenderingHint = 'ClearTypeGridFit'
    foreach ($r in @($spec.redact)) {
        if (-not $r) { continue }
        $g.FillRectangle((New-Object System.Drawing.SolidBrush (ConvertFrom-Hex $r.fill)), $r.rect[0], $r.rect[1], $r.rect[2], $r.rect[3])
        if ($r.text) {
            $font = New-Object System.Drawing.Font 'Segoe UI', ([float]$r.size), ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
            $brush = New-Object System.Drawing.SolidBrush (ConvertFrom-Hex $r.color)
            if ($r.center) {
                $fmt = New-Object System.Drawing.StringFormat
                $fmt.Alignment = 'Center'; $fmt.LineAlignment = 'Center'
                $box = New-Object System.Drawing.RectangleF $r.rect[0], $r.rect[1], $r.rect[2], $r.rect[3]
                $g.DrawString($r.text, $font, $brush, $box, $fmt)
            } else {
                $g.DrawString($r.text, $font, $brush, $r.at[0], $r.at[1])
            }
        }
    }
    $g.Dispose()
    $c = $spec.crop
    $rect = New-Object System.Drawing.Rectangle $c[0], $c[1], $c[2], $c[3]
    $cropped = $src.Clone($rect, $src.PixelFormat)
    $src.Dispose()
    return $cropped
}

function Draw-Shot($g, $img, [int]$x, [int]$y, [int]$w, [int]$h) {
    $shadow = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(90, 0, 0, 0))
    $g.FillRectangle($shadow, $x + 8, $y + 10, $w, $h)
    $g.DrawImage($img, $x, $y, $w, $h)
}

function Draw-Wrapped($g, [string]$text, $font, $brush, [float]$x, [float]$y, [float]$width) {
    $rect = New-Object System.Drawing.RectangleF $x, $y, $width, 400
    $size = $g.MeasureString($text, $font, [int]$width)
    $g.DrawString($text, $font, $brush, $rect)
    return $size.Height
}

# ---- small promo tile ----
$bmp, $g = New-Canvas 440 280
$g.DrawImage($icon, 32, 80, 120, 120)
$g.DrawString('BSyncer', (New-Object System.Drawing.Font 'Segoe UI Semibold', 34), $white, 168, 86)
$g.DrawString("Bookmarks backup and sync`nthrough your own Google Drive", (New-Object System.Drawing.Font 'Segoe UI', 12), $soft, 171, 144)
$bmp.Save((Join-Path $store 'promo-small-440x280.png'), [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output 'Wrote promo-small-440x280.png'

# ---- screenshots ----
$specFile = Join-Path $store 'screenshots.json'
if (-not (Test-Path (Join-Path $store 'raw'))) { Write-Output 'No store/raw folder; skipping screenshots.'; return }
$titleFont = New-Object System.Drawing.Font 'Segoe UI Semibold', 30
$bodyFont = New-Object System.Drawing.Font 'Segoe UI', 17

foreach ($spec in (Get-Content $specFile -Raw -Encoding UTF8 | ConvertFrom-Json)) {
    $shot = Get-Prepared $spec
    $bmp, $g = New-Canvas 1280 800

    if ($shot.Height -ge $shot.Width) {
        # Tall (popup): text column on the left, screenshot on the right.
        $scale = [Math]::Min(1.25, [Math]::Min(700 / $shot.Height, 560 / $shot.Width))
        $w = [int]($shot.Width * $scale); $h = [int]($shot.Height * $scale)
        $x = 1280 - 90 - $w; $y = [int]((800 - $h) / 2)
        Draw-Shot $g $shot $x $y $w $h

        $tx = 90; $tw = $x - 90 - 70
        $g.DrawImage($icon, $tx, 150, 64, 64)
        $ty = 240
        $ty += (Draw-Wrapped $g $spec.title $titleFont $white $tx $ty $tw) + 22
        foreach ($b in @($spec.bullets)) {
            $g.FillEllipse($accent, $tx, $ty + 11, 9, 9)
            $ty += (Draw-Wrapped $g $b $bodyFont $soft ($tx + 22) $ty ($tw - 22)) + 12
        }
        if ($spec.subtitle) { [void](Draw-Wrapped $g $spec.subtitle $bodyFont $soft $tx $ty $tw) }
    } else {
        # Wide (settings page): title and subtitle on top, screenshot below.
        $titleSize = $g.MeasureString($spec.title, $titleFont)
        $g.DrawString($spec.title, $titleFont, $white, (1280 - $titleSize.Width) / 2, 48)
        $top = 110
        if ($spec.subtitle) {
            $subSize = $g.MeasureString($spec.subtitle, $bodyFont, 1000)
            $rect = New-Object System.Drawing.RectangleF ([float]((1280 - [Math]::Min(1000, $subSize.Width)) / 2)), 104, 1000, 80
            $g.DrawString($spec.subtitle, $bodyFont, $soft, $rect)
            $top = 104 + $subSize.Height + 24
        }
        $maxW = 1160; $maxH = 800 - $top - 50
        $scale = [Math]::Min(1.25, [Math]::Min($maxW / $shot.Width, $maxH / $shot.Height))
        $w = [int]($shot.Width * $scale); $h = [int]($shot.Height * $scale)
        Draw-Shot $g $shot ([int]((1280 - $w) / 2)) ([int]($top + ($maxH - $h) / 2)) $w $h
    }

    $bmp.Save((Join-Path $store $spec.out), [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose(); $shot.Dispose()
    Write-Output "Wrote $($spec.out)"
}
$icon.Dispose()
