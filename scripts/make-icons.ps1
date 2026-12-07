# Generates the BSyncer icons: a white bookmark ribbon inside two circular sync arrows,
# on a rounded square with a blue gradient. Small sizes (16, 32) drop the arrows so the
# ribbon stays readable. Everything is drawn at 1024 px and scaled down for smooth edges.
#
# Output: extension/icons/icon{16,32,48,128}.png and store/icon-512.png
param([string]$OutDir = (Join-Path $PSScriptRoot '..\extension\icons'))

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $OutDir | Out-Null
$storeDir = Join-Path $PSScriptRoot '..\store'
New-Item -ItemType Directory -Force $storeDir | Out-Null

function New-RoundedRect([float]$x, [float]$y, [float]$w, [float]$h, [float]$r) {
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $r * 2
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

# Bookmark ribbon: rectangle with a V notch at the bottom, slightly rounded top.
function New-Ribbon([float]$cx, [float]$cy, [float]$w, [float]$h) {
    $x = $cx - $w / 2; $y = $cy - $h / 2
    $r = $w * 0.12
    $notch = $h * 0.24
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $p.AddArc($x, $y, $r * 2, $r * 2, 180, 90)
    $p.AddArc($x + $w - $r * 2, $y, $r * 2, $r * 2, 270, 90)
    $p.AddLine($x + $w, $y + $r, $x + $w, $y + $h)
    $p.AddLine($x + $w, $y + $h, $cx, $y + $h - $notch)
    $p.AddLine($cx, $y + $h - $notch, $x, $y + $h)
    $p.CloseFigure()
    return $p
}

# Arrow head (filled triangle) at angle $deg on a circle, pointing along the clockwise direction.
function Add-ArrowHead($g, $brush, [float]$cx, [float]$cy, [float]$radius, [float]$deg, [float]$size) {
    $a = $deg * [Math]::PI / 180
    $px = $cx + $radius * [Math]::Cos($a); $py = $cy + $radius * [Math]::Sin($a)
    # Tangent (clockwise) and outward normal.
    $tx = - [Math]::Sin($a); $ty = [Math]::Cos($a)
    $nx = [Math]::Cos($a); $ny = [Math]::Sin($a)
    $tip = New-Object System.Drawing.PointF ([float]($px + $tx * $size)), ([float]($py + $ty * $size))
    $l = New-Object System.Drawing.PointF ([float]($px + $nx * $size * 0.85)), ([float]($py + $ny * $size * 0.85))
    $r = New-Object System.Drawing.PointF ([float]($px - $nx * $size * 0.85)), ([float]($py - $ny * $size * 0.85))
    $g.FillPolygon($brush, [System.Drawing.PointF[]]@($tip, $l, $r))
}

function New-Master([bool]$withArrows) {
    $S = 1024
    $bmp = New-Object System.Drawing.Bitmap $S, $S
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)

    # Background: rounded square, diagonal blue gradient.
    $bg = New-RoundedRect 32 32 ($S - 64) ($S - 64) 200
    $grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush (
        (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point $S, $S),
        [System.Drawing.Color]::FromArgb(37, 99, 235), [System.Drawing.Color]::FromArgb(14, 165, 233))
    $g.FillPath($grad, $bg)

    $white = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
    $cx = $S / 2; $cy = $S / 2

    if ($withArrows) {
        # Two arcs leaving gaps at top-right and bottom-left, each ending in an arrow head.
        $radius = 330
        $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 62
        $pen.StartCap = 'Round'; $pen.EndCap = 'Flat'
        $rect = New-Object System.Drawing.RectangleF ([float]($cx - $radius)), ([float]($cy - $radius)), ([float]($radius * 2)), ([float]($radius * 2))
        $g.DrawArc($pen, $rect, -20, 140)   # right side, going down
        $g.DrawArc($pen, $rect, 160, 140)   # left side, going up
        Add-ArrowHead $g $white $cx $cy $radius 120 78
        Add-ArrowHead $g $white $cx $cy $radius 300 78
        $ribbon = New-Ribbon $cx ($cy + 6) 250 340
    } else {
        $ribbon = New-Ribbon $cx ($cy + 10) 420 580
    }
    $g.FillPath($white, $ribbon)
    $g.Dispose()
    return $bmp
}

function Save-Scaled($src, [int]$size, [string]$path) {
    $dst = New-Object System.Drawing.Bitmap $size, $size
    $g = [System.Drawing.Graphics]::FromImage($dst)
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.PixelOffsetMode = 'HighQuality'
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)
    $g.DrawImage($src, 0, 0, $size, $size)
    $g.Dispose()
    $dst.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $dst.Dispose()
}

$full = New-Master $true
$simple = New-Master $false
Save-Scaled $simple 16 (Join-Path $OutDir 'icon16.png')
Save-Scaled $simple 32 (Join-Path $OutDir 'icon32.png')
Save-Scaled $full 48 (Join-Path $OutDir 'icon48.png')
Save-Scaled $full 128 (Join-Path $OutDir 'icon128.png')
Save-Scaled $full 512 (Join-Path $storeDir 'icon-512.png')
$full.Dispose(); $simple.Dispose()
Write-Output "Icons written to $OutDir and $storeDir"
