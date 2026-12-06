"""Local labelling page for footwork: a small HTTP server that serves the
page, the video (with range requests so the browser can seek), skeletons
from track.npz, and saves labels as JSON under data/labels/.

A task file names the video, the track, the windows to label and, for
review tasks, the segments to pre-fill:

  {"name": "toldo-reference", "video": "data/videos/....mp4",
   "track": "data/out/toldo/track.npz", "fps": 60, "mode": "blind",
   "windows": [{"start": 12.3, "end": 16.3}, ...],
   "prefill": [{"fencer": "L", "kind": "advance", "start": 12.5, "end": 12.9}, ...]}

Blind tasks never send the pre-fill to the page.
"""

from __future__ import annotations

import json
import re
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import numpy as np

from .pose import SKELETON

PAGE = Path(__file__).parent / "static" / "labeller.html"
LABEL_DIR = Path("data/labels")
CHUNK = 1 << 20


def tile_windows(intervals: list[tuple[float, float]], seconds: float) -> list[dict]:
    """Consecutive windows covering all fencing time."""
    windows = []
    for a, b in intervals:
        count = max(1, round((b - a) / seconds))
        step = (b - a) / count
        windows += [{"start": round(a + k * step, 2), "end": round(a + (k + 1) * step, 2)} for k in range(count)]
    return windows


def sample_windows(intervals: list[tuple[float, float]], lamps: list[float], count: int, seconds: float,
                   seed: int) -> list[dict]:
    """Half the windows end at a lamp (where most action is), half fall at
    random inside fencing time. No two overlap."""
    rng = np.random.default_rng(seed)
    chosen: list[tuple[float, float]] = []

    def free(a, b):
        return all(b <= c or d <= a for c, d in chosen)

    ends = [lamp + 0.3 for lamp in lamps if any(a <= lamp - seconds and lamp <= b for a, b in intervals)]
    for end in rng.permutation(ends)[: count // 2]:
        if free(end - seconds, end):
            chosen.append((end - seconds, end))
    long_enough = [(a, b) for a, b in intervals if b - a >= seconds]
    tries = 0
    while len(chosen) < count and tries < 10000 and long_enough:
        tries += 1
        a, b = long_enough[rng.integers(len(long_enough))]
        start = rng.uniform(a, b - seconds)
        if free(start, start + seconds):
            chosen.append((start, start + seconds))
    return [{"start": round(a, 2), "end": round(b, 2)} for a, b in sorted(chosen)]


def labels_path(task: dict, labeller: str) -> Path:
    safe = re.sub(r"[^A-Za-z0-9_.-]", "_", f"{task['name']}-{labeller}")
    return LABEL_DIR / f"{safe}.json"


def serve(task_path: str, labeller: str, port: int = 8765) -> None:
    task = json.loads(Path(task_path).read_text())
    video = Path(task["video"])
    track = dict(np.load(task["track"])) if task.get("track") else None
    out = labels_path(task, labeller)
    out.parent.mkdir(parents=True, exist_ok=True)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):  # quiet
            pass

        def _json(self, payload, status=200):
            body = json.dumps(payload).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            url = urlparse(self.path)
            if url.path in ("/", "/index.html"):
                body = PAGE.read_bytes()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif url.path == "/task":
                public = {k: v for k, v in task.items() if k not in ("prefill", "track", "video")}
                public["labeller"] = labeller
                public["prefill"] = [] if task.get("mode") == "blind" else task.get("prefill", [])
                public["skeleton"] = [list(e) for e in SKELETON]
                public["hasTrack"] = track is not None
                self._json(public)
            elif url.path == "/labels":
                self._json(json.loads(out.read_text()) if out.exists() else None)
            elif url.path == "/skeleton":
                self._skeleton(parse_qs(url.query))
            elif url.path == "/video":
                self._video()
            else:
                self.send_error(404)

        def do_POST(self):
            if urlparse(self.path).path != "/labels":
                self.send_error(404)
                return
            length = int(self.headers.get("Content-Length", 0))
            payload = json.loads(self.rfile.read(length))
            payload["task"] = task["name"]
            payload["labeller"] = labeller
            payload["savedAt"] = time.strftime("%Y-%m-%dT%H:%M:%S")
            tmp = out.with_suffix(".tmp")
            tmp.write_text(json.dumps(payload, indent=1))
            tmp.replace(out)
            self._json({"ok": True})

        def _skeleton(self, query):
            if track is None:
                self._json({"frames": []})
                return
            start, end = float(query["start"][0]), float(query["end"][0])
            fps = float(task["fps"])
            frames = track["frames"]
            lo, hi = np.searchsorted(frames, start * fps), np.searchsorted(frames, end * fps)
            kp = track["keypoints_smoothed"][lo:hi]
            sc = track["keypoint_scores"][lo:hi]
            present = track["present"][lo:hi]
            rows = []
            for i in range(hi - lo):
                people = []
                for side in range(2):
                    if not present[i, side]:
                        people.append(None)
                        continue
                    pts = np.round(kp[i, side], 1)
                    people.append([[float(x), float(y), round(float(s), 2)] for (x, y), s in zip(pts, sc[i, side])])
                rows.append({"t": float(frames[lo + i] / fps), "people": people})
            self._json({"frames": rows})

        def _video(self):
            size = video.stat().st_size
            match = re.match(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
            if match:
                first = int(match.group(1) or 0)
                last = int(match.group(2)) if match.group(2) else min(size - 1, first + 8 * CHUNK)
                last = min(last, size - 1)
                self.send_response(206)
                self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
            else:
                first, last = 0, size - 1
                self.send_response(200)
            self.send_header("Content-Type", "video/mp4")
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Length", str(last - first + 1))
            self.end_headers()
            with video.open("rb") as f:
                f.seek(first)
                remaining = last - first + 1
                try:
                    while remaining > 0:
                        chunk = f.read(min(CHUNK, remaining))
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        remaining -= len(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    pass

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"labelling {task['name']} as {labeller}: open http://127.0.0.1:{port}/  (labels -> {out})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
