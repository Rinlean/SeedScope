param([Parameter(Mandatory)][string]$WasiSdk)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$sdk = (Resolve-Path $WasiSdk).Path
$dist = Join-Path $root 'target/wasm-double-hut-site'
$build = Join-Path $root 'target/wasm-double-hut-objects'
$cubiomes = Join-Path $root 'oracle/cubiomes'
$clang = Join-Path $sdk 'bin/clang.exe'
$ar = Join-Path $sdk 'bin/llvm-ar.exe'
New-Item -ItemType Directory -Path $dist, $build -Force | Out-Null

& cargo build --release --manifest-path (Join-Path $root 'Cargo.toml')
if ($LASTEXITCODE -ne 0) { throw 'Native release compilation failed' }
$nativeOracle = Get-ChildItem (Join-Path $root 'target/release/build') -Recurse -Filter 'cubiomes_shim.lib' |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $nativeOracle) { throw 'Native Cubiomes library not found' }
& rustc --edition=2021 -A dead_code -O -L $nativeOracle.DirectoryName -l static=cubiomes_shim `
    (Join-Path $PSScriptRoot 'search.rs') -o (Join-Path $root 'target/wasm-spike-native.exe')
if ($LASTEXITCODE -ne 0) { throw 'Native benchmark compilation failed' }

# The native CLI's unrelated pthread-based quad scan is outside this spike.
$sources = 'noise', 'biomes', 'layers', 'biomenoise', 'generator', 'finders', 'util', 'shim'
$objects = foreach ($source in $sources) {
    $object = Join-Path $build "$source.o"
    & $clang --target=wasm32-wasip1 -O3 -ffp-contract=off -c (Join-Path $cubiomes "$source.c") -o $object
    if ($LASTEXITCODE -ne 0) { throw "Cubiomes compilation failed for $source" }
    $object
}
$archive = Join-Path $build 'liboracle.a'
& $ar rcs $archive @objects
if ($LASTEXITCODE -ne 0) { throw 'Cubiomes archiving failed' }
& rustc --edition=2021 --target=wasm32-wasip1 --crate-type=cdylib -A dead_code -O -C panic=abort `
    -L $build -l static=oracle (Join-Path $PSScriptRoot 'search.rs') -o (Join-Path $dist 'search.wasm')
if ($LASTEXITCODE -ne 0) { throw 'Rust WebAssembly compilation failed' }
Copy-Item -LiteralPath @("$PSScriptRoot/index.html", "$PSScriptRoot/worker.js", "$PSScriptRoot/_headers") -Destination $dist
