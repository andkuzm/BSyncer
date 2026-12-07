# Generates the BSyncer icons: four looping arrows in a pinwheel (rotational symmetry),
# yellow-to-orange gradient, on a dark navy rounded square. Small sizes use a thicker
# stroke so the loops stay visible. Everything is drawn at 1024 px and scaled down.
#
# Output: extension/icons/icon{16,32,48,128}.png, store/icon-512.png, docs/icon-128.png
param([string]$OutDir = (Join-Path $PSScriptRoot '..\extension\icons'))

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
$root = Join-Path $PSScriptRoot '..'
New-Item -ItemType Directory -Force $OutDir, (Join-Path $root 'store') | Out-Null

# ---- shape parameters (1024 px canvas) ----
$S = 1024
$petalOffset = 165    # distance of each loop's centre from the icon centre
$petalW = 230         # loop width (across)
$petalH = 330         # loop length (along its direction)
$tilt = 22            # degrees each loop is turned, giving the swirl
$gapStart = 20        # arc starts here (degrees; 0 = the loop's side, 90 = towards the centre)
$sweep = 290          # arc length in degrees; the rest is the gap where the arrow head sits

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

function New-Master([float]$stroke, [float]$headSize) {
    $bmp = New-Object System.Drawing.Bitmap $S, $S
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.Clear([System.Drawing.Color]::Transparent)

    $bg = New-RoundedRect 32 32 ($S - 64) ($S - 64) 200
    $navy = New-Object System.Drawing.Drawing2D.LinearGradientBrush (
        (New-Object System.Drawing.Point 0, 0), (New-Object System.Drawing.Point $S, $S),
        [System.Drawing.Color]::FromArgb(28, 33, 82), [System.Drawing.Color]::FromArgb(15, 18, 52))
    $g.FillPath($navy, $bg)

    # One gradient across the whole icon: yellow (top-right) to deep orange (bottom-left).
    $orange = New-Object System.Drawing.Drawing2D.LinearGradientBrush (
        (New-Object System.Drawing.Point $S, 0), (New-Object System.Drawing.Point 0, $S),
        [System.Drawing.Color]::FromArgb(252, 200, 60), [System.Drawing.Color]::FromArgb(245, 110, 20))
    $pen = New-Object System.Drawing.Pen ($orange), $stroke
    $pen.StartCap = 'Round'; $pen.EndCap = 'Flat'; $pen.LineJoin = 'Round'

    $cx = $S / 2; $cy = $S / 2
    for ($k = 0; $k -lt 4; $k++) {
        # Loop in its own frame: centre at (0, -offset) so 90° on the arc points at the icon centre.
        $path = New-Object System.Drawing.Drawing2D.GraphicsPath
        $path.AddArc([float](-$petalW / 2), [float](-$petalOffset - $petalH / 2), [float]$petalW, [float]$petalH, $gapStart, $sweep)
        $m = New-Object System.Drawing.Drawing2D.Matrix
        $m.Translate($cx, $cy)
        $m.Rotate($k * 90)
        $m.RotateAt($tilt, (New-Object System.Drawing.PointF 0, ([float](-$petalOffset))))
        $path.Transform($m)
        $g.DrawPath($pen, $path)

        # Arrow head at the end of the arc, pointing along it.
        $pts = $path.PathPoints
        $end = $pts[$pts.Length - 1]; $prev = $pts[$pts.Length - 4]
        $dx = $end.X - $prev.X; $dy = $end.Y - $prev.Y
        $len = [Math]::Sqrt($dx * $dx + $dy * $dy); $dx /= $len; $dy /= $len
        $px = - $dy; $py = $dx
        $tip = New-Object System.Drawing.PointF ([float]($end.X + $dx * $headSize)), ([float]($end.Y + $dy * $headSize))
        $l = New-Object System.Drawing.PointF ([float]($end.X + $px * $headSize * 0.8)), ([float]($end.Y + $py * $headSize * 0.8))
        $r = New-Object System.Drawing.PointF ([float]($end.X - $px * $headSize * 0.8)), ([float]($end.Y - $py * $headSize * 0.8))
        $g.FillPolygon($orange, [System.Drawing.PointF[]]@($tip, $l, $r))
    }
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

$full = New-Master 54 78
$bold = New-Master 96 110
Save-Scaled $bold 16 (Join-Path $OutDir 'icon16.png')
Save-Scaled $bold 32 (Join-Path $OutDir 'icon32.png')
Save-Scaled $full 48 (Join-Path $OutDir 'icon48.png')
Save-Scaled $full 128 (Join-Path $OutDir 'icon128.png')
Save-Scaled $full 512 (Join-Path $root 'store\icon-512.png')
Save-Scaled $full 128 (Join-Path $root 'docs\icon-128.png')
$full.Dispose(); $bold.Dispose()
Write-Output 'Icons written.'
