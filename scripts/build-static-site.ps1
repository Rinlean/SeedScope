<#
.SYNOPSIS
Builds a self-contained static SeedScope web bundle using relative asset paths.

.DESCRIPTION
Compiles mc_seed_finder.wasm (scalar fallback) and mc_seed_finder.simd.wasm (+simd128)
via scripts/build-wasm.ps1 (unless -WasmPath and -SimdWasmPath are provided)
and stages the runtime HTML, CSS, JavaScript, Web Worker modules, MPL and Cubiomes MIT licenses,
and .wasm binaries into a clean static output directory compatible with root domains
(Cloudflare Pages, Cloudflare Workers Static Assets) and subpath hosts (GitHub Pages).

.PARAMETER OutDir
Destination directory for the static bundle. Defaults to target/static-site.

.PARAMETER WasiSdk
Path to the WASI SDK directory. Defaults to $env:WASI_SDK_PATH or auto-detection
under target/wasi-sdk-*.

.PARAMETER WasmPath
Optional path to an already-built scalar mc_seed_finder.wasm binary. When supplied,
skips invoking scripts/build-wasm.ps1 for the scalar build.

.PARAMETER SimdWasmPath
Optional path to an already-built SIMD mc_seed_finder.simd.wasm binary. When supplied,
skips invoking scripts/build-wasm.ps1 -Simd for the SIMD build.

.PARAMETER Verify
Runs scripts/verify-static-site.mjs against the staged output before publishing.

.EXAMPLE
pwsh -NoProfile -File scripts/build-static-site.ps1 -Verify
#>
param(
    [string]$OutDir,
    [string]$WasiSdk = $env:WASI_SDK_PATH,
    [string]$WasmPath,
    [string]$SimdWasmPath,
    [switch]$Verify
)

$ErrorActionPreference = 'Stop'
$repo = [System.IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot)).TrimEnd('\', '/')
$webDir = Join-Path $repo 'web'
$cubiomesLicense = Join-Path $repo 'oracle\cubiomes\LICENSE'

function Resolve-FullPath([string]$PathValue) {
    $base = (Get-Location).ProviderPath
    if ([System.IO.Path]::IsPathFullyQualified($PathValue)) {
        return [System.IO.Path]::GetFullPath($PathValue)
    }
    return [System.IO.Path]::GetFullPath($PathValue, $base)
}

function Normalize-ComparePath([string]$PathValue) {
    $normalized = $PathValue.TrimEnd('\', '/')
    if ($normalized.StartsWith('\\?\UNC\', [System.StringComparison]::OrdinalIgnoreCase)) {
        $normalized = '\\' + $normalized.Substring(8)
    } elseif ($normalized.StartsWith('\\?\') -or $normalized.StartsWith('\\.\')) {
        $normalized = $normalized.Substring(4)
    }
    return $normalized.TrimEnd('\', '/')
}

if (-not $OutDir) {
    $resolvedOutDir = Join-Path $repo 'target\static-site'
} else {
    $resolvedOutDir = Resolve-FullPath $OutDir
}
$resolvedOutDir = $resolvedOutDir.TrimEnd('\', '/')
$compareOutDir = Normalize-ComparePath $resolvedOutDir
$compareRoot = Normalize-ComparePath ([System.IO.Path]::GetPathRoot($resolvedOutDir))
$sep = [System.IO.Path]::DirectorySeparatorChar

if (
    -not $compareOutDir -or
    $compareOutDir -ieq $compareRoot -or
    $compareOutDir -ieq $repo -or
    $compareOutDir -ieq $webDir -or
    $repo.StartsWith($compareOutDir + $sep, [System.StringComparison]::OrdinalIgnoreCase)
) {
    throw "Refusing unsafe -OutDir '$resolvedOutDir'. Choose a dedicated output subdirectory (for example target/static-site)."
}
if (Test-Path -LiteralPath $resolvedOutDir -PathType Leaf) {
    throw "Output path '$resolvedOutDir' already exists as a file."
}
if (Test-Path -LiteralPath $resolvedOutDir -PathType Container) {
    $existingItem = Get-Item -LiteralPath $resolvedOutDir -Force
    if ($existingItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
        throw "Refusing to replace symlink or junction at '$resolvedOutDir'."
    }
    $existingEntries = @(Get-ChildItem -LiteralPath $resolvedOutDir -Force)
    if ($existingEntries.Count -gt 0) {
        $hasSubdir = $existingEntries | Where-Object { $_.PSIsContainer } | Select-Object -First 1
        $hasIndex = Test-Path -LiteralPath (Join-Path $resolvedOutDir 'index.html') -PathType Leaf
        $hasWasm = Test-Path -LiteralPath (Join-Path $resolvedOutDir 'mc_seed_finder.wasm') -PathType Leaf
        if ($hasSubdir -or -not $hasIndex -or -not $hasWasm) {
            throw "Refusing to overwrite non-empty directory '$resolvedOutDir' that is not a recognized SeedScope static-site build."
        }
    }
}

if ($WasmPath) {
    $wasmSource = Resolve-FullPath $WasmPath
    if (-not (Test-Path -LiteralPath $wasmSource -PathType Leaf)) {
        throw "WASM binary not found at '$wasmSource'."
    }
} else {
    $wasmArgs = @{}
    if ($WasiSdk) { $wasmArgs['WasiSdk'] = $WasiSdk }
    $wasmOutput = & (Join-Path $PSScriptRoot 'build-wasm.ps1') @wasmArgs
    $wasmSource = ($wasmOutput | Select-Object -Last 1).Trim()
    if (-not $wasmSource -or -not (Test-Path -LiteralPath $wasmSource -PathType Leaf)) {
        throw "scripts/build-wasm.ps1 did not produce a valid WASM artifact."
    }
}

if ($SimdWasmPath) {
    $simdWasmSource = Resolve-FullPath $SimdWasmPath
    if (-not (Test-Path -LiteralPath $simdWasmSource -PathType Leaf)) {
        throw "SIMD WASM binary not found at '$simdWasmSource'."
    }
} else {
    $simdArgs = @{ Simd = $true }
    if ($WasiSdk) { $simdArgs['WasiSdk'] = $WasiSdk }
    $simdOutput = & (Join-Path $PSScriptRoot 'build-wasm.ps1') @simdArgs
    $simdWasmSource = ($simdOutput | Select-Object -Last 1).Trim()
    if (-not $simdWasmSource -or -not (Test-Path -LiteralPath $simdWasmSource -PathType Leaf)) {
        throw "scripts/build-wasm.ps1 -Simd did not produce a valid SIMD WASM artifact."
    }
}

function Assert-WasmMagic([string]$PathValue) {
    $wasmHeader = [byte[]]::new(4)
    $wasmStream = [System.IO.File]::OpenRead($PathValue)
    try {
        $bytesRead = $wasmStream.Read($wasmHeader, 0, 4)
    } finally {
        $wasmStream.Dispose()
    }
    if ($bytesRead -ne 4 -or $wasmHeader[0] -ne 0x00 -or $wasmHeader[1] -ne 0x61 -or $wasmHeader[2] -ne 0x73 -or $wasmHeader[3] -ne 0x6d) {
        throw "File '$PathValue' is not a valid WebAssembly binary (missing \0asm header)."
    }
}

# Validate WebAssembly binary magic header (\0asm) before staging or replacing any existing build.
Assert-WasmMagic $wasmSource
Assert-WasmMagic $simdWasmSource

$webAssets = @(
    'index.html',
    'styles.css',
    'workshop-art.js',
    'workshop.js',
    'app.js',
    'coordinate-plot.mjs',
    'search-runner.mjs',
    'search-worker.mjs',
    'wasm-abi.mjs'
)

foreach ($asset in $webAssets) {
    $src = Join-Path $webDir $asset
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) {
        throw "Required web asset not found at '$src'."
    }
}
if (-not (Test-Path -LiteralPath $cubiomesLicense -PathType Leaf)) {
    throw "Required Cubiomes license file not found at '$cubiomesLicense'."
}

$parentDir = Split-Path -Parent $resolvedOutDir
[void][System.IO.Directory]::CreateDirectory($parentDir)
$stagingDir = Join-Path $parentDir ('.static-site-staging-' + [guid]::NewGuid().ToString('N'))
$backupDir = Join-Path $parentDir ('.static-site-backup-' + [guid]::NewGuid().ToString('N'))
$movedBackup = $false

try {
    [void][System.IO.Directory]::CreateDirectory($stagingDir)
    foreach ($asset in $webAssets) {
        Copy-Item -LiteralPath (Join-Path $webDir $asset) -Destination (Join-Path $stagingDir $asset)
    }
    Copy-Item -LiteralPath (Join-Path $repo 'LICENSE') -Destination (Join-Path $stagingDir 'LICENSE.txt')
    $revision = git -C $repo rev-parse HEAD
    if ($LASTEXITCODE -ne 0) { throw 'Cannot determine the source revision.' }
    $index = Join-Path $stagingDir 'index.html'
    $html = [System.IO.File]::ReadAllText($index)
    $project = 'https://github.com/Rinlean/SeedScope'
    $html = $html.Replace("$project/blob/main/LICENSE", './LICENSE.txt')
    $html = $html.Replace("$project/blob/main/", "$project/blob/$revision/")
    $html = $html.Replace('href="' + $project + '"', 'href="' + $project + '/tree/' + $revision + '"')
    [System.IO.File]::WriteAllText($index, $html)
    Copy-Item -LiteralPath $cubiomesLicense -Destination (Join-Path $stagingDir 'Cubiomes-LICENSE.txt')
    Copy-Item -LiteralPath $wasmSource -Destination (Join-Path $stagingDir 'mc_seed_finder.wasm')
    Copy-Item -LiteralPath $simdWasmSource -Destination (Join-Path $stagingDir 'mc_seed_finder.simd.wasm')

    if ($Verify) {
        node (Join-Path $PSScriptRoot 'verify-static-site.mjs') $stagingDir
        if ($LASTEXITCODE -ne 0) {
            throw "Static site verification failed (exit $LASTEXITCODE); existing output at '$resolvedOutDir' was left unchanged."
        }
    }

    if (Test-Path -LiteralPath $resolvedOutDir -PathType Container) {
        [System.IO.Directory]::Move($resolvedOutDir, $backupDir)
        $movedBackup = $true
    }
    [System.IO.Directory]::Move($stagingDir, $resolvedOutDir)
    if ($movedBackup) {
        Remove-Item -LiteralPath $backupDir -Recurse -Force
        $movedBackup = $false
    }
} catch {
    if ($movedBackup -and -not (Test-Path -LiteralPath $resolvedOutDir) -and (Test-Path -LiteralPath $backupDir)) {
        [System.IO.Directory]::Move($backupDir, $resolvedOutDir)
    }
    throw
} finally {
    if (Test-Path -LiteralPath $stagingDir) {
        Remove-Item -LiteralPath $stagingDir -Recurse -Force
    }
}

Write-Output $resolvedOutDir
