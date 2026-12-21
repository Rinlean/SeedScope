param(
    [string]$WasiSdk = $env:WASI_SDK_PATH,
    [switch]$Simd,
    [switch]$Test,
    [switch]$Parity,
    [switch]$Worker,
    [switch]$Ui
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$target = 'wasm32-wasip1'

if (-not $WasiSdk) {
    $detected = Get-ChildItem -LiteralPath (Join-Path $repo 'target') -Directory -Filter 'wasi-sdk-*' -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending |
        Select-Object -First 1
    if (-not $detected) {
        throw 'WASI SDK not found. Pass -WasiSdk <path> or set WASI_SDK_PATH.'
    }
    $WasiSdk = $detected.FullName
}

$sdk = (Resolve-Path -LiteralPath $WasiSdk).Path
$clang = Join-Path $sdk 'bin/clang.exe'
$ar = Join-Path $sdk 'bin/llvm-ar.exe'
if (-not (Test-Path -LiteralPath $clang)) { throw "WASI SDK clang not found at $clang" }
if (-not (Test-Path -LiteralPath $ar)) { throw "WASI SDK llvm-ar not found at $ar" }

$savedEnv = @{
    CC_wasm32_wasip1 = [Environment]::GetEnvironmentVariable('CC_wasm32_wasip1')
    AR_wasm32_wasip1 = [Environment]::GetEnvironmentVariable('AR_wasm32_wasip1')
    CFLAGS_wasm32_wasip1 = [Environment]::GetEnvironmentVariable('CFLAGS_wasm32_wasip1')
    RUSTFLAGS = [Environment]::GetEnvironmentVariable('RUSTFLAGS')
    CARGO_TARGET_WASM32_WASIP1_RUNNER = [Environment]::GetEnvironmentVariable('CARGO_TARGET_WASM32_WASIP1_RUNNER')
}

Push-Location -LiteralPath $repo
try {
    $env:CC_wasm32_wasip1 = $clang
    $env:AR_wasm32_wasip1 = $ar

    $metadata = cargo metadata --format-version 1 --no-deps --locked
    if ($LASTEXITCODE -ne 0) { throw "Cargo metadata failed (exit $LASTEXITCODE)." }
    $buildDir = ($metadata | ConvertFrom-Json).target_directory

    if ($Simd) {
        $env:CFLAGS_wasm32_wasip1 = '-msimd128'
        $simdTargetDir = Join-Path $buildDir 'wasm-simd'
        cargo rustc --target-dir $simdTargetDir --lib --target $target --no-default-features --release --locked --crate-type cdylib -- -C panic=abort -C target-feature=+simd128
        if ($LASTEXITCODE -ne 0) { throw "WASM SIMD cdylib build failed (exit $LASTEXITCODE)." }

        if ($Test) {
            $env:CARGO_TARGET_WASM32_WASIP1_RUNNER = 'node scripts/run-wasi.mjs'
            $existingRustflags = $savedEnv['RUSTFLAGS']
            $env:RUSTFLAGS = if ($existingRustflags) { "$existingRustflags -C target-feature=+simd128" } else { '-C target-feature=+simd128' }
            cargo test --target-dir $simdTargetDir --target $target --no-default-features --release --locked
            if ($LASTEXITCODE -ne 0) { throw "WASM SIMD test suite failed (exit $LASTEXITCODE)." }
        }

        $simdBuilt = Join-Path $simdTargetDir "$target/release/mc_seed_finder.wasm"
        $releaseDir = Join-Path $buildDir "$target/release"
        [void][System.IO.Directory]::CreateDirectory($releaseDir)
        $artifact = Join-Path $releaseDir 'mc_seed_finder.simd.wasm'
        Copy-Item -LiteralPath $simdBuilt -Destination $artifact -Force
    } else {
        Remove-Item Env:CFLAGS_wasm32_wasip1 -ErrorAction SilentlyContinue
        cargo rustc --lib --target $target --no-default-features --release --locked --crate-type cdylib -- -C panic=abort
        if ($LASTEXITCODE -ne 0) { throw "WASM cdylib build failed (exit $LASTEXITCODE)." }

        if ($Test) {
            $env:CARGO_TARGET_WASM32_WASIP1_RUNNER = 'node scripts/run-wasi.mjs'
            cargo test --target $target --no-default-features --release --locked
            if ($LASTEXITCODE -ne 0) { throw "WASM test suite failed (exit $LASTEXITCODE)." }
        }

        $artifact = Join-Path $buildDir "$target/release/mc_seed_finder.wasm"
    }
} finally {
    foreach ($entry in $savedEnv.GetEnumerator()) {
        if ($null -eq $entry.Value) {
            Remove-Item "Env:$($entry.Key)" -ErrorAction SilentlyContinue
        } else {
            [Environment]::SetEnvironmentVariable($entry.Key, $entry.Value, 'Process')
        }
    }
    Pop-Location
}

if (-not (Test-Path -LiteralPath $artifact)) {
    throw "Expected WASM artifact not found at $artifact"
}

if ($Parity) {
    Push-Location -LiteralPath $repo
    try {
        cargo build --release --locked
        if ($LASTEXITCODE -ne 0) { throw "Native release build failed (exit $LASTEXITCODE)." }
        node scripts/verify-wasm-parity.mjs $artifact
        if ($LASTEXITCODE -ne 0) { throw "WASM parity verification failed (exit $LASTEXITCODE)." }
    } finally {
        Pop-Location
    }
}

if ($Worker) {
    Push-Location -LiteralPath $repo
    try {
        node scripts/verify-wasm-worker.mjs $artifact
        if ($LASTEXITCODE -ne 0) { throw "WASM Web Worker verification failed (exit $LASTEXITCODE)." }
    } finally {
        Pop-Location
    }
}

if ($Ui) {
    Push-Location -LiteralPath $repo
    try {
        cargo build --release --locked
        if ($LASTEXITCODE -ne 0) { throw "Native release build failed (exit $LASTEXITCODE)." }
        node scripts/verify-web-ui.mjs $artifact
        if ($LASTEXITCODE -ne 0) { throw "Web UI verification failed (exit $LASTEXITCODE)." }
    } finally {
        Pop-Location
    }
}

Write-Output $artifact
