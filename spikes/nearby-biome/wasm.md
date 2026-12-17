# WASM full-grid measurements

On 2026-12-17, Node 25.2.0 ran the release WASI test on Windows using WASI SDK 34.
Each row is a single run in a fresh process. The oracle used Java 1.21.4, seed
257, target (4000, 3920) and Y=64. Every point contributes to a checksum, so
there is no early exit. The ignored test bypasses the radius limit and checks
that production validation still rejects 2,048.

The timer covers sampling and checksum collection. Stop delay measures the
overrun of a 1 ms deadline at the first possible stop after one uninterrupted
row. A browser worker may take longer to stop because it finishes its current
chunk before handling cancellation. Peak linear memory is the module's final
memory size, since WASM linear memory only grows. This excludes the Node heap
and browser overhead. Other builds ran on the machine during these measurements.

| Radius | Step | Shape | Samples | Sum | Elapsed ms | Stop delay ms | Peak linear bytes |
| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| 128 | 16 | circle | 197 | 1179 | 2.577 | 1.577 | 1572864 |
| 128 | 16 | square | 289 | 1682 | 2.839 | 1.839 | 1572864 |
| 128 | 4 | circle | 3209 | 19164 | 13.851 | 12.851 | 1572864 |
| 128 | 4 | square | 4225 | 24680 | 21.747 | 20.747 | 1572864 |
| 128 | 1 | circle | 51433 | 307248 | 42.586 | 41.586 | 1900544 |
| 128 | 1 | square | 66049 | 386634 | 37.432 | 36.432 | 1900544 |
| 2048 | 16 | circle | 51433 | 1885750 | 228.544 | 227.544 | 1572864 |
| 2048 | 16 | square | 66049 | 2397687 | 303.643 | 302.643 | 1572864 |
| 2048 | 4 | circle | 823473 | 30212483 | 3553.625 | 3552.625 | 1572864 |
| 2048 | 4 | square | 1050625 | 38219968 | 4380.089 | 4379.089 | 1572864 |
| 2048 | 1 | circle | 13176729 | 483475441 | 10122.060 | 10121.060 | 81395712 |
| 2048 | 1 | square | 16785409 | 610907236 | 10643.140 | 10642.140 | 81395712 |

A 2,048-block exact square took over ten seconds and grew the module to about
78 MiB. Keep the 128-block cap. Smaller steps can cost less when the bulk
generator handles contiguous samples.

## Reproduce

Set `WASI_SDK_PATH` to the SDK directory and install the `wasm32-wasip1` Rust
target. From the repository root in PowerShell, run the following commands.

```powershell
$env:CC_wasm32_wasip1 = "$env:WASI_SDK_PATH/bin/clang.exe"
$env:AR_wasm32_wasip1 = "$env:WASI_SDK_PATH/bin/llvm-ar.exe"
cargo test --lib --release --no-default-features --locked --target wasm32-wasip1 --no-run
$module = (Get-ChildItem target/wasm32-wasip1/release/deps/mc_seed_finder-*.wasm |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
Copy-Item scripts/run-wasi.mjs target/bench.mjs
Add-Content target/bench.mjs 'console.log("memory_bytes=" + instance.exports.memory.buffer.byteLength);'
foreach ($env:RADIUS in 128,2048) {
    foreach ($env:STEP in 16,4,1) {
        foreach ($env:SHAPE in 'circle','square') {
            node target/bench.mjs $module --ignored --exact biome::grid::tests::benchmark_full_scan --nocapture
        }
    }
}
```
