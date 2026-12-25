# Rebuilding the showcase

The [README](../README.md) uses the finished images and [walkthrough](assets/walkthrough.mp4) in [assets](assets/). The million-seed progress shot and the 10,000-seed result list come from separate runs. The video timing does not measure search speed.

Use Windows with Chrome, Node.js, Python 3.10 or newer, Pillow 12 and FFmpeg with libx264 and AAC. The renderer uses Georgia Bold, Calibri and Consolas Bold. Install the [browser build prerequisites](static-hosting.md) and run these commands at the repository root.

```powershell
./scripts/build-static-site.ps1 -Verify
node scripts/capture-workshop.mjs
python scripts/render-media.py
```

The capture script reads the built WASM bundle from `target/static-site/` and writes intermediate screenshots to `target/captures/`. The renderer replaces the README graphics, Living World Scope desktop and phone captures, comparison screenshot, GIF and video. Check the two search ranges and the comparison between seeds 2120 and 2142 before publishing. See [credits](../CREDITS.md) for artwork and icon attribution.
