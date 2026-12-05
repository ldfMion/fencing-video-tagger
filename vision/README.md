# fencing-vision

Computer-vision analysis of FencingTV foil broadcasts. Python, managed with uv.
It reads videos from `data/videos/` and writes to `data/out/`. Both folders are
git-ignored; never commit video.

```bash
uv sync
# Score bar: lamps, scores, clock, period -> touches and halts (analysis.json)
uv run fencing-vision overlay data/videos/BOUT.mp4 --template fencingtv-pan-am-2026 --out data/out/BOUT
# Both fencers with 26-keypoint pose on every frame (track.npz)
uv run fencing-vision track data/videos/BOUT.mp4 --template fencingtv-pan-am-2026 --out data/out/BOUT
# Compare with the app's tags (reads the app's SQLite read-only)
uv run fencing-vision evaluate data/out/BOUT/analysis.json --bout-id BOUT_ID
uv run fencing-vision track-stats --out data/out/BOUT
# Annotated preview clip around touches
uv run fencing-vision render data/videos/BOUT.mp4 --out data/out/BOUT --bout-id BOUT_ID
```

Templates (score-bar field boxes per broadcast) live in
`src/fencing_vision/templates.py`. A new broadcast style needs a new template.

OCR defaults to RapidOCR on the CPU. `--ocr vision` uses Apple Vision, which
fails whenever the Neural Engine is busy (for example during `track`).
