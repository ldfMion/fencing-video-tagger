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
# Positions in metres along the piste (piste.npz; positions at each touch in analysis.json)
uv run fencing-vision piste data/videos/BOUT.mp4 --template fencingtv-pan-am-2026 --out data/out/BOUT
# Weapon-arm extensions, guard and blade direction (blade.npz; extensions in analysis.json)
uv run fencing-vision blade --out data/out/BOUT --video data/videos/BOUT.mp4
# Footwork: advances, retreats, lunges, recoveries, fleches (into analysis.json)
uv run fencing-vision movements --out data/out/BOUT --video data/videos/BOUT.mp4
# Compare candidate zone rules with the app's zone tags
uv run fencing-vision zones --out data/out/BOUT --video data/videos/BOUT.mp4 --bout-id BOUT_ID
# Compare with the app's tags (reads the app's SQLite read-only)
uv run fencing-vision evaluate data/out/BOUT/analysis.json --bout-id BOUT_ID
uv run fencing-vision track-stats --out data/out/BOUT
# Annotated preview clip around touches
uv run fencing-vision render data/videos/BOUT.mp4 --out data/out/BOUT --bout-id BOUT_ID
```

## Labelling footwork

Definitions are in `docs/labelling-guide.md`. To label:

```bash
# 20 windows of 4 s sampled from fencing time (half end at a lamp), labelled blind
uv run fencing-vision label-task --out data/out/BOUT --video data/videos/BOUT.mp4 --name BOUT-reference --sample 20
# or every second of fencing, pre-filled with the detector's movements to correct
uv run fencing-vision label-task --out data/out/BOUT --video data/videos/BOUT.mp4 --name BOUT-review --tile --mode review
uv run fencing-vision label data/labels/tasks/BOUT-reference.json --labeller NAME   # then open http://127.0.0.1:8765/
```

Labels save to `data/labels/` as you go. `movement_eval.py` scores detections against them.
Matching is one to one: a detection matches a label of the same fencer and class when
they overlap by at least 30% of their union, or both ends are within 0.2 s. Its
`consensus` keeps a label when two labellers wrote it, pairing their segments one to one.

Templates (score-bar field boxes per broadcast) live in
`src/fencing_vision/templates.py`, piste colours per venue in
`src/fencing_vision/piste.py` (`STYLES`). A new broadcast or venue needs both.

Positions are metres from the centre line, negative towards the left of the
screen. Run order: overlay, track, piste, blade, movements (movements uses the arm extensions when present).
Footwork thresholds are in seconds and metres; `movements` converts them to the
track's sample rate (a 60 fps video tracked on every second frame has 30 samples a second).

A touch's `lamps.late` names a lamp that lit more than 0.4 s after the other one, past the
300 ms foil lockout, so it was not part of that touch.

OCR defaults to RapidOCR on the CPU. `--ocr vision` uses Apple Vision, which
fails whenever the Neural Engine is busy (for example during `track`).
