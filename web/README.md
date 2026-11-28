# Quad Finder web UI

The frontend is backed by the native Rust engine through a small local HTTP
API. From the repository root, start the API with:

```text
cargo run -- serve
```

Then serve this directory with any static web server:

```text
python -m http.server 4173 --directory web
```

Open `http://127.0.0.1:4173`. The search form calls
`http://127.0.0.1:7878/api/search`, and accepts an alternate API origin with
`?api=http://127.0.0.1:7878`.

The API validates the seed interval and radii, runs geometry filtering and
real Cubiomes biome confirmation, and returns the confirmed seed coordinates
as JSON. The CSV button exports the currently displayed results.

The UI now includes a Chunkbase-inspired condition builder. Conditions can be
added and removed to compose a future search recipe; at present, the
witch-hut cluster condition is the only one executed by the Rust engine.
Threads can be selected per search and are applied to the Rayon scan pool.
