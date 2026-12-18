"""Command line entry point.

    fencing-vision overlay  VIDEO --template NAME --out DIR
    fencing-vision track    VIDEO --template NAME --out DIR [--start S --end S --detect-every N]
    fencing-vision render   VIDEO --out DIR [--bout-id ID] [--times T ...] [--before S --after S]
    fencing-vision piste    VIDEO --template NAME --out DIR   (needs track.npz)
    fencing-vision zones    --out DIR --video VIDEO --bout-id ID
    fencing-vision movements --out DIR --video VIDEO       (needs piste.npz)
    fencing-vision evaluate ANALYSIS.json --bout-id ID [--db PATH]
    fencing-vision blade    --out DIR --video VIDEO          (arm extensions, guard and blade direction)
    fencing-vision label-task --out DIR --video VIDEO --name NAME [--sample N | --tile]
    fencing-vision label    TASK.json --labeller NAME   (labelling page on localhost)

`overlay --ocr vision` cannot run while `track` (or anything else using the
Neural Engine) is running: Vision fails, and `overlay` retries and then stops
with an error. The default RapidOCR backend runs on the CPU and has no such
conflict.
"""

from __future__ import annotations

import argparse
import json
import pickle
import sys
import time
from dataclasses import asdict
from pathlib import Path

from . import templates
from .evaluate import evaluate, load_reference, track_stats
from .overlay import read_overlay
from .touches import detect_touches

DEFAULT_DB = str(Path.home() / "Coding/video-tags-claude-code-test/.data/fencing-tags.sqlite")


def _progress(label: str):
    started = time.time()

    def report(done: int, total: int) -> None:
        elapsed = time.time() - started
        rate = done / elapsed if elapsed else 0
        print(f"\r{label}: {done}/{total} frames, {rate:.0f} fps", end="", file=sys.stderr, flush=True)

    return report


def cmd_overlay(args: argparse.Namespace) -> None:
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    template = templates.by_name(args.template)
    started = time.time()
    timeline = read_overlay(args.video, template, progress=_progress("overlay"), ocr=args.ocr)
    print(f"\noverlay read in {time.time() - started:.0f}s, {timeline.ocr_calls} OCR calls, "
          f"{timeline.ocr_retries} retries, {timeline.ocr_empty} still empty", file=sys.stderr)
    with open(out / "overlay.pkl", "wb") as handle:
        pickle.dump(timeline, handle)
    write_analysis(timeline, args.video, out)


def write_analysis(timeline, video: str, out: Path) -> Path:
    touches, lamp_events = detect_touches(timeline)
    analysis = {
        "schemaVersion": 1,
        "video": {
            "fileName": Path(video).name,
            "fps": timeline.fps,
            "frameCount": timeline.frame_count,
            "width": timeline.width,
            "height": timeline.height,
        },
        "overlay": {
            "template": timeline.template,
            "leftName": timeline.left_name,
            "rightName": timeline.right_name,
            "lampEvents": [
                {
                    "start": round(e.start_frame / timeline.fps, 3),
                    "end": round(e.end_frame / timeline.fps, 3),
                    "left": e.left,
                    "right": e.right,
                }
                for e in lamp_events
            ],
            "fields": {
                name: [
                    {"time": round(r.frame / timeline.fps, 2), "raw": r.raw, "value": r.value}
                    for r in readings
                ]
                for name, readings in timeline.readings.items()
            },
        },
        "events": [_event_json(t) for t in touches],
    }
    path = out / "analysis.json"
    path.write_text(json.dumps(analysis, indent=1))
    print(f"wrote {path}: {sum(t.kind == 'touch' for t in touches)} touches, "
          f"{sum(t.kind == 'halt-without-point' for t in touches)} halts, "
          f"{sum(t.kind == 'score-without-lamp' for t in touches)} score changes without lamp", file=sys.stderr)
    return path


def _event_json(event) -> dict:
    data = asdict(event)
    return {
        "kind": data["kind"],
        "time": round(data["time"], 3),
        "frame": data["frame"],
        "side": data["side"],
        "lamps": data["lamps"],
        "scoreBefore": data["score_before"],
        "scoreAfter": data["score_after"],
        "matchClock": data["match_clock"],
        "matchPeriod": data["match_period"],
        "confidence": data["confidence"],
        "notes": data["notes"],
    }


def cmd_touches(args: argparse.Namespace) -> None:
    """Re-run touch detection from a saved overlay timeline (no video decode)."""
    out = Path(args.out)
    with open(out / "overlay.pkl", "rb") as handle:
        timeline = pickle.load(handle)
    write_analysis(timeline, args.video or timeline.template, out)


def cmd_track(args: argparse.Namespace) -> None:
    import numpy as np

    from .tracking import classify_shots, smooth_keypoints, track_video

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    template = templates.by_name(args.template)
    overlay_top = min(template.left_score[1], template.clock[1]) / template.height
    started = time.time()
    result = track_video(
        args.video,
        overlay_top,
        start_seconds=args.start,
        end_seconds=args.end,
        detect_every=args.detect_every,
        progress=_progress("track"),
    )
    elapsed = time.time() - started
    main_shot = classify_shots(result)
    smoothed = smooth_keypoints(result)
    path = out / (args.name or "track.npz")
    np.savez_compressed(
        path,
        frames=result.frames,
        fps=result.fps,
        keypoints=result.keypoints,
        keypoints_smoothed=smoothed,
        keypoint_scores=result.keypoint_scores,
        boxes=result.boxes,
        present=result.present,
        shot=result.shot,
        main_shot=main_shot,
        candidates=result.candidates,
        detections=result.detections,
    )
    n = len(result.frames)
    both = result.present.all(axis=1)
    print(
        f"\nwrote {path}: {n} frames in {elapsed:.0f}s ({n / max(elapsed, 1e-9):.1f} fps), "
        f"{result.shot.max() + 1} shots, main camera {main_shot.mean():.0%} of frames, "
        f"both fencers on {both[main_shot].mean() if main_shot.any() else 0:.0%} of main-camera frames",
        file=sys.stderr,
    )


def cmd_render(args: argparse.Namespace) -> None:
    """Preview clip around touches (or given times) with pose and overlay reads."""
    import numpy as np

    from .render import render_clip

    out = Path(args.out)
    analysis = json.loads((out / "analysis.json").read_text())
    track_path = out / "track.npz"
    track = dict(np.load(track_path)) if track_path.exists() else None
    reference = load_reference(args.db, args.bout_id)[1] if args.bout_id else None
    if args.times:
        centres = args.times
    else:
        centres = [e["time"] for e in analysis["events"] if e["kind"] == "touch"][: args.max]
    windows = []
    for centre in sorted(centres):
        start, end = max(0.0, centre - args.before), centre + args.after
        if windows and start <= windows[-1][1]:
            windows[-1] = (windows[-1][0], end)
        else:
            windows.append((start, end))
    piste_path = out / "piste.npz"
    positions = None
    if piste_path.exists():
        stored = np.load(piste_path)
        positions = {k[4:]: stored[k] for k in stored.files if k.startswith("pos_")}
    blade_path = out / "blade.npz"
    blades = dict(np.load(blade_path)) if blade_path.exists() else None
    path = render_clip(args.video, analysis, track, windows, out / (args.name or "preview.mp4"), reference,
                       positions=positions, blades=blades)
    print(f"wrote {path} ({len(windows)} windows)", file=sys.stderr)


def cmd_track_stats(args: argparse.Namespace) -> None:
    import numpy as np

    out = Path(args.out)
    track = dict(np.load(out / "track.npz"))
    analysis = json.loads((out / "analysis.json").read_text())
    print(json.dumps(track_stats(track, analysis["events"]), indent=1))


def cmd_piste(args: argparse.Namespace) -> None:
    """Positions in metres: register frames to the piste, track the camera,
    carry trusted readings to every frame, then check and summarise."""
    import cv2
    import numpy as np

    from .motion import estimate_motion
    from .piste import register_video, smooth_registration
    from .positions import (
        centre_restarts,
        compute_positions_propagated,
        on_guard_check,
        positions_at_events,
        restarts,
    )

    out = Path(args.out)
    template = templates.by_name(args.template)
    track = dict(np.load(out / "track.npz"))
    cap = cv2.VideoCapture(args.video)
    width, height = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    fps = cap.get(cv2.CAP_PROP_FPS)
    cap.release()
    scaled = template.scaled(width, height)
    bar_top = min(scaled.left_score[1], scaled.clock[1])

    started = time.time()
    registration = register_video(args.video, args.template, track, bar_top, step_seconds=args.step,
                                  workers=args.workers, progress=_progress("piste chunks"))
    registration = smooth_registration(registration, track)
    registered = time.time()
    motion = estimate_motion(args.video, track, bar_top, workers=args.workers, progress=_progress("camera motion"))
    tracked = time.time()
    positions = compute_positions_propagated(track, registration, motion)
    np.savez_compressed(out / "motion.npz", **motion)
    np.savez_compressed(out / "piste.npz", **{f"reg_{k}": v for k, v in registration.items()},
                        **{f"pos_{k}": v for k, v in positions.items()})
    ok = registration["ok"]
    print(f"\nregistered {ok.mean():.0%} of {len(ok)} sampled frames in {registered - started:.0f}s, "
          f"camera motion in {tracked - registered:.0f}s; "
          f"both fencers positioned on {(~np.isnan(positions['front']).any(axis=1)).mean():.0%} of frames",
          file=sys.stderr)

    analysis = json.loads((out / "analysis.json").read_text())
    for event, summary in zip(analysis["events"], positions_at_events(positions, fps, analysis["events"])):
        event["positions"] = summary
    analysis["positionsNote"] = (
        "metres from the centre line, negative towards the left of the screen; "
        "front/back foot of each fencer, median over 0.3 s before the lamp to 0.1 s after"
    )
    (out / "analysis.json").write_text(json.dumps(analysis, indent=1))
    check = on_guard_check(positions, fps, centre_restarts(restarts(analysis["overlay"]["fields"]["clock"]), analysis["events"]))
    print(json.dumps({k: v for k, v in check.items() if k != "rows"}, indent=1))


def cmd_movements(args: argparse.Namespace) -> None:
    """Footwork per fencer during fencing time, and each touch's lead-up."""
    from collections import Counter

    import cv2
    import numpy as np

    from .movement import detect_movements, during, fencing_intervals, movements_json

    out = Path(args.out)
    fps = cv2.VideoCapture(args.video).get(cv2.CAP_PROP_FPS)
    stored = np.load(out / "piste.npz")
    positions = {k[4:]: stored[k] for k in stored.files if k.startswith("pos_")}
    analysis = json.loads((out / "analysis.json").read_text())
    intervals = fencing_intervals(analysis["overlay"]["fields"]["clock"], analysis["events"])
    # Arm extensions (from `blade`) help tell lunges from long advances.
    movements = during(detect_movements(positions, fps, analysis.get("armExtensions")), intervals)
    analysis["movements"] = movements_json(movements)
    for event in analysis["events"]:
        before = [m for m in movements if event["time"] - LEAD_UP_SECONDS <= m.end and m.start <= event["time"] + 0.3]
        event["leadUp"] = {
            side: [m.kind for m in before if m.fencer == side] for side in ("L", "R")
        }
    (out / "analysis.json").write_text(json.dumps(analysis, indent=1))
    counts = Counter((m.fencer, m.kind) for m in movements)
    print(f"{len(movements)} movements in {sum(b - a for a, b in intervals):.0f}s of fencing:", file=sys.stderr)
    for (side, kind), n in sorted(counts.items()):
        print(f"  {side} {kind}: {n}", file=sys.stderr)


LEAD_UP_SECONDS = 3.0


def cmd_blade(args: argparse.Namespace) -> None:
    """Weapon-arm extensions and blade direction during fencing time."""
    import cv2
    import numpy as np

    from .arm import arm_series, detect_extensions, extensions_json
    from .blade import detect_video
    from .movement import fencing_intervals

    out = Path(args.out)
    fps = cv2.VideoCapture(args.video).get(cv2.CAP_PROP_FPS)
    track = dict(np.load(out / "track.npz"))
    analysis = json.loads((out / "analysis.json").read_text())
    intervals = fencing_intervals(analysis["overlay"]["fields"]["clock"], analysis["events"])
    series = arm_series(track, fps)
    extensions = [e for e in detect_extensions(series, fps) if any(a <= e.start <= b for a, b in intervals)]
    analysis["armExtensions"] = extensions_json(extensions)
    started = time.time()
    blades = detect_video(args.video, track, fps, intervals, series, progress=_progress("blade"))
    np.savez_compressed(out / "blade.npz", **{f"arm_{k}": v for k, v in series.items()},
                        **{f"blade_{k}": v for k, v in blades.items()})
    (out / "analysis.json").write_text(json.dumps(analysis, indent=1))
    times = track["frames"] / fps
    inside = np.zeros(len(times), bool)
    for a, b in intervals:
        inside |= (times >= a) & (times <= b)
    found = blades["found"][inside]
    print(f"\n{len(extensions)} arm extensions; blade found on {found.mean():.0%} of fencer-frames "
          f"(tip on {(~np.isnan(blades['tip'][inside][..., 0])).mean():.0%}) in {time.time() - started:.0f}s",
          file=sys.stderr)


def cmd_label_task(args: argparse.Namespace) -> None:
    """Write a labelling task: windows of fencing time, optionally pre-filled
    with detected movements (review mode)."""
    import cv2
    import numpy as np

    from .labelling import sample_windows, tile_windows
    from .movement import detect_movements, during, fencing_intervals

    out = Path(args.out)
    fps = cv2.VideoCapture(args.video).get(cv2.CAP_PROP_FPS)
    analysis = json.loads((out / "analysis.json").read_text())
    intervals = fencing_intervals(analysis["overlay"]["fields"]["clock"], analysis["events"])
    lamps = sorted(e["time"] for e in analysis["events"] if e.get("lamps"))
    if args.tile:
        windows = tile_windows(intervals, args.seconds)
    else:
        windows = sample_windows(intervals, lamps, args.sample, args.seconds, args.seed)
    task = {"name": args.name, "video": args.video, "track": str(out / "track.npz"), "fps": fps,
            "mode": args.mode, "windows": windows}
    if args.mode == "review":
        stored = np.load(out / "piste.npz")
        positions = {k[4:]: stored[k] for k in stored.files if k.startswith("pos_")}
        movements = during(detect_movements(positions, fps, analysis.get("armExtensions")), intervals)
        task["prefill"] = [
            {"fencer": m.fencer, "kind": m.kind, "start": m.start, "end": m.end}
            for m in movements if any(w["start"] - 1 <= m.start <= w["end"] + 1 for w in windows)
        ]
    path = Path(args.task_file or f"data/labels/tasks/{args.name}.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(task, indent=1))
    total = sum(w["end"] - w["start"] for w in windows)
    print(f"wrote {path}: {len(windows)} windows, {total:.0f}s of fencing", file=sys.stderr)


def cmd_label(args: argparse.Namespace) -> None:
    from .labelling import serve

    serve(args.task, args.labeller, args.port)


def cmd_zones(args: argparse.Namespace) -> None:
    import cv2

    from .positions import compare_zone_rules

    out = Path(args.out)
    analysis = json.loads((out / "analysis.json").read_text())
    _, reference = load_reference(args.db, args.bout_id)
    fps = cv2.VideoCapture(args.video).get(cv2.CAP_PROP_FPS)
    print(json.dumps(compare_zone_rules(analysis["events"], reference), indent=1))


def cmd_evaluate(args: argparse.Namespace) -> None:
    analysis = json.loads(Path(args.analysis).read_text())
    meta, reference = load_reference(args.db, args.bout_id)
    result = {"bout": meta, **evaluate(analysis["events"], reference)}
    print(json.dumps(result, indent=1))


def main() -> None:
    parser = argparse.ArgumentParser(prog="fencing-vision")
    sub = parser.add_subparsers(required=True)

    overlay = sub.add_parser("overlay", help="read the score bar and detect touches")
    overlay.add_argument("video")
    overlay.add_argument("--template", required=True, choices=[t.name for t in templates.TEMPLATES])
    overlay.add_argument("--out", required=True)
    overlay.add_argument("--ocr", choices=["rapid", "vision"], default="rapid",
                         help="rapid (CPU, default) or Apple Vision (faster, needs the Neural Engine free)")
    overlay.set_defaults(func=cmd_overlay)

    touches = sub.add_parser("touches", help="re-run touch detection from a saved overlay read")
    touches.add_argument("--out", required=True)
    touches.add_argument("--video")
    touches.set_defaults(func=cmd_touches)

    track = sub.add_parser("track", help="track both fencers and run pose")
    track.add_argument("video")
    track.add_argument("--template", required=True, choices=[t.name for t in templates.TEMPLATES])
    track.add_argument("--out", required=True)
    track.add_argument("--start", type=float, default=0.0)
    track.add_argument("--end", type=float)
    track.add_argument("--detect-every", type=int, default=3)
    track.add_argument("--name", help="output file name (default track.npz)")
    track.set_defaults(func=cmd_track)

    render = sub.add_parser("render", help="annotated preview clip")
    render.add_argument("video")
    render.add_argument("--out", required=True)
    render.add_argument("--times", type=float, nargs="*")
    render.add_argument("--before", type=float, default=5.0)
    render.add_argument("--after", type=float, default=2.5)
    render.add_argument("--max", type=int, default=8)
    render.add_argument("--bout-id")
    render.add_argument("--db", default=DEFAULT_DB)
    render.add_argument("--name")
    render.set_defaults(func=cmd_render)

    stats = sub.add_parser("track-stats", help="tracking coverage and consistency")
    stats.add_argument("--out", required=True)
    stats.set_defaults(func=cmd_track_stats)

    piste = sub.add_parser("piste", help="positions in metres along the piste")
    piste.add_argument("video")
    piste.add_argument("--template", required=True, choices=[t.name for t in templates.TEMPLATES])
    piste.add_argument("--out", required=True)
    piste.add_argument("--step", type=float, default=0.1, help="seconds between registered frames")
    piste.add_argument("--workers", type=int, default=6)
    piste.set_defaults(func=cmd_piste)

    moves = sub.add_parser("movements", help="footwork: advances, retreats, lunges, recoveries, fleches")
    moves.add_argument("--out", required=True)
    moves.add_argument("--video", required=True)
    moves.set_defaults(func=cmd_movements)

    zones = sub.add_parser("zones", help="compare zone rules on positions with the app's zone tags")
    zones.add_argument("--out", required=True)
    zones.add_argument("--video", required=True)
    zones.add_argument("--bout-id", required=True)
    zones.add_argument("--db", default=DEFAULT_DB)
    zones.set_defaults(func=cmd_zones)

    blade = sub.add_parser("blade", help="arm extensions, guard and blade direction")
    blade.add_argument("--out", required=True)
    blade.add_argument("--video", required=True)
    blade.set_defaults(func=cmd_blade)

    task = sub.add_parser("label-task", help="windows of fencing time to label")
    task.add_argument("--out", required=True)
    task.add_argument("--video", required=True)
    task.add_argument("--name", required=True)
    task.add_argument("--mode", choices=["blind", "review"], default="blind")
    task.add_argument("--sample", type=int, default=20, help="number of sampled windows")
    task.add_argument("--tile", action="store_true", help="cover all fencing time instead of sampling")
    task.add_argument("--seconds", type=float, default=4.0)
    task.add_argument("--seed", type=int, default=1)
    task.add_argument("--task-file")
    task.set_defaults(func=cmd_label_task)

    label = sub.add_parser("label", help="labelling page on localhost")
    label.add_argument("task")
    label.add_argument("--labeller", required=True)
    label.add_argument("--port", type=int, default=8765)
    label.set_defaults(func=cmd_label)

    evaluate_parser = sub.add_parser("evaluate", help="compare an analysis with the app's tags")
    evaluate_parser.add_argument("analysis")
    evaluate_parser.add_argument("--bout-id", required=True)
    evaluate_parser.add_argument("--db", default=DEFAULT_DB)
    evaluate_parser.set_defaults(func=cmd_evaluate)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
