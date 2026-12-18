# SeedScope workshop film

Open [the player](composition/index.html) to review the [MP4](brag.mp4). The film uses the browser build in this branch. The two search shots come from separate runs. Four seconds per shot is an editing choice and conveys no benchmark.

## Render

Use Windows with Georgia Bold, Calibri and Consolas Bold installed, Python 3.10 or newer, Pillow 12 and FFmpeg with libx264 and AAC. Run from the repository root.

```powershell
python brag-output/composition/render.py
```

This renders from the checked-in PNGs in [captures](composition/assets/captures). To replace them with a new run, first build the current browser WASM module per [static hosting](../docs/static-hosting.md), then run the following commands with Chrome installed.

```powershell
node scripts/capture-workshop.mjs
python brag-output/composition/render.py target/captures
```

The second command copies the new stills and three original canvas exports into the capture folder before rebuilding all four README PNGs, the looping GIF, the poster and the video. Inspect both search ranges and the sample seed before publishing a fresh cut. Actual search progress varies across machines.

## Credits

The sprites, wordmark and workshop scene come from SeedScope. UI captures include [Pixelarticons by Gerrit Halfmann](../docs/design-references/pixelarticons/LICENSE). The renderer synthesizes an original 20-second bell and bass score from the notes in `score()`. The new cut uses no recorded samples or voiceover. The legacy draft references an older track whose distribution rights have not been verified.

The original HyperFrames [draft](composition/draft.html), scene fragments, background and unused sound effects remain available for reference. The current cut uses [render.py](composition/render.py) and FFmpeg instead of rendering that older timeline.
