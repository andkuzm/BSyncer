# Packs extension/ into dist/BraveSyncer-<version>.zip for Chrome Web Store upload.
# Strips the "key" field from manifest.json (the store manages the key itself).
# Uses forward-slash entry names (PS 5.1 Compress-Archive writes backslashes, which CWS rejects).
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

$root    = Resolve-Path (Join-Path $PSScriptRoot '..')
$extDir  = Join-Path $root 'extension'
$distDir = Join-Path $root 'dist'
New-Item -ItemType Directory -Force $distDir | Out-Null

$manifest = Get-Content (Join-Path $extDir 'manifest.json') -Raw | ConvertFrom-Json
$zipPath  = Join-Path $distDir "BraveSyncer-$($manifest.version).zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

if ($manifest.PSObject.Properties.Name -contains 'key') { $manifest.PSObject.Properties.Remove('key') }
$manifestJson = $manifest | ConvertTo-Json -Depth 20

$zip = [System.IO.Compression.ZipFile]::Open($zipPath, 'Create')
try {
    Get-ChildItem $extDir -Recurse -File | Where-Object { $_.Extension -ne '.pem' } | ForEach-Object {
        $rel = $_.FullName.Substring($extDir.Length + 1).Replace('\', '/')
        if ($rel -eq 'manifest.json') {
            $entry = $zip.CreateEntry($rel)
            $w = New-Object System.IO.StreamWriter ($entry.Open(), (New-Object System.Text.UTF8Encoding $false))
            $w.Write($manifestJson); $w.Dispose()
        } else {
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel) | Out-Null
        }
    }
} finally { $zip.Dispose() }

Write-Output "Packed: $zipPath"
