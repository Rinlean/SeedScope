# Double witch-hut WebAssembly spike

This throwaway benchmark compiles the existing Rust double-hut evaluator and the vendored Cubiomes biome check for Windows and WebAssembly. The browser divides a seed interval among independent Web Workers. Each worker owns a Cubiomes generator and a WASM instance. This also works without shared linear memory. The static headers enable cross-origin isolation for a future shared-memory experiment.

## Run on Windows

With the project's native build prerequisites, Node 22+, Chrome, and the Windows WASI SDK 34 installed, run these from the repository root.

```powershell
rustup target add wasm32-wasip1
./spikes/wasm-double-hut/build.ps1 -WasiSdk C:/path/to/wasi-sdk-34.0-x86_64-windows
node spikes/wasm-double-hut/verify.mjs
```

The verification script uses a temporary Chrome profile and a loopback server. Supply the Chrome executable path as an argument if it is installed elsewhere. It compares ordered rows containing the seed, AFK point, and both hut coordinates for three seed intervals, including negative seeds and seeds beyond JavaScript's safe integer range.

The build writes the static files to `target/wasm-double-hut-site`. For manual testing, serve that directory over HTTP and click **Search one million seeds**. The server must serve `search.wasm` as `application/wasm`. A static host that understands `_headers` can apply the bundled headers directly.

The benchmark reports end-to-end browser search time after module download and compilation, native timing, and the sum of the workers' WASM linear memory at completion. Browser process overhead and JS allocations are outside that memory figure. The one-worker browser run is compared with one native search loop. The four-worker run is compared with four native copies of the same search loop, with native process startup included in wall time.

## Measured result

The Windows Chrome test matched all 672 native results for seeds 0 through 999,999, including the hut and AFK coordinates. It also matched 83 results in a range starting at −50,000 and 81 in a range starting above JavaScript's safe integer limit.

| Workers | Native median | Chrome WASM median | WASM linear memory |
| --- | ---: | ---: | ---: |
| 1 | 4.64 s | 4.86 s | 1.44 MiB |
| 4 | 1.21 s | 1.32 s | 5.75 MiB |

Medians use three runs of the million-seed workload. The WASM module was 2.56 MiB before transport compression. A separate one-worker native run peaked at 4.05 MiB of Windows process working set. That figure includes native process overhead, while the browser figures measure WASM linear memory only. These results cover the existing double-hut condition and Cubiomes biome check in desktop Chrome.
