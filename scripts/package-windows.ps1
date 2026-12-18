$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$target = 'x86_64-pc-windows-msvc'
$originalFlags = [Environment]::GetEnvironmentVariable('CARGO_ENCODED_RUSTFLAGS')

Push-Location -LiteralPath $repo
try {
    # Cargo reads encoded flags before RUSTFLAGS and target configuration.
    $env:CARGO_ENCODED_RUSTFLAGS = '-C' + [char]31 + 'target-feature=+crt-static'
    cargo build --release --locked --target $target
    if ($LASTEXITCODE -ne 0) { throw "Cargo build failed (exit $LASTEXITCODE)." }

    $metadata = cargo metadata --format-version 1 --filter-platform $target --locked
    if ($LASTEXITCODE -ne 0) { throw "Cargo metadata failed (exit $LASTEXITCODE)." }
    $manifest = $metadata | ConvertFrom-Json
    $buildDir = $manifest.target_directory
} finally {
    [Environment]::SetEnvironmentVariable('CARGO_ENCODED_RUSTFLAGS', $originalFlags, 'Process')
    Pop-Location
}

$executable = Join-Path $buildDir "$target/release/mc-seed-finder.exe"
$license = Join-Path $repo 'oracle/cubiomes/LICENSE'
$outputDir = Join-Path $repo 'target'
$archivePath = Join-Path $outputDir 'SeedScope-windows-x64.zip'
$tempPath = Join-Path $outputDir ([guid]::NewGuid().ToString() + '.zip')
$revision = git -C $repo rev-parse HEAD
if ($LASTEXITCODE -ne 0) { throw 'Cannot determine the source revision.' }
$readme = @'
SeedScope for Windows x64

Extract the ZIP and open PowerShell in the extracted folder. Run:

    .\SeedScope.exe serve

Keep PowerShell open and visit http://127.0.0.1:7878/app/ in your browser.
Press Ctrl+C in PowerShell to stop the server.

Quick check: Select Witch Hut x2 and Origin (0, 0). Use start seed 0,
count 10000, target radius 512, and flat radius 128. Start the search.
Seed 2120 should appear with AFK X/Z (-96, -360).

SeedScope software is licensed under MPL-2.0. See LICENSE.txt.
Source code: https://github.com/Rinlean/SeedScope/tree/{0}
Cubiomes by Cubitect and Pixelarticons by Gerrit Halfmann are MIT licensed.
See Cubiomes-LICENSE.txt, Pixelarticons-LICENSE.txt and the licenses folder
for third-party notices.
'@

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
[void][System.IO.Directory]::CreateDirectory($outputDir)

try {
    $zip = [System.IO.Compression.ZipFile]::Open($tempPath, 'Create')
    try {
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $executable, 'SeedScope.exe')
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $license, 'Cubiomes-LICENSE.txt')
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $repo 'LICENSE'), 'LICENSE.txt')
        $icons = Join-Path $repo 'docs/design-references/pixelarticons/LICENSE'
        [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $icons, 'Pixelarticons-LICENSE.txt')
        foreach ($package in $manifest.packages) {
            if (-not $package.source) { continue }
            $dir = Split-Path -Parent $package.manifest_path
            $notices = Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name -match '^(LICENSE|NOTICE)([.-]|$)' }
            if (-not $notices) { throw "Missing license for $($package.name)" }
            foreach ($file in $notices) {
                $entry = "licenses/$($package.name)-$($package.version)/$($file.Name)"
                [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $file.FullName, $entry)
            }
        }
        $writer = [System.IO.StreamWriter]::new($zip.CreateEntry('README.txt').Open())
        try {
            $writer.WriteLine(($readme -f $revision))
        } finally {
            $writer.Dispose()
        }
    } finally {
        $zip.Dispose()
    }

    if ([System.IO.File]::Exists($archivePath)) {
        [System.IO.File]::Replace($tempPath, $archivePath, [NullString]::Value)
    } else {
        [System.IO.File]::Move($tempPath, $archivePath)
    }
} finally {
    [System.IO.File]::Delete($tempPath)
}

Write-Output $archivePath
