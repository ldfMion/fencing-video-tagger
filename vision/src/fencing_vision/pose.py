"""Person detection and 26-keypoint pose (RTMPose Halpe-26) on CoreML.

The detector is rtmlib's YOLOX-m HumanArt model with its built-in NMS cut
off: CoreML cannot run that part (it produces empty tensors when nobody is
detected), so boxes are decoded and suppressed here instead. On an M1 this
brings the detector from ~10 s to ~0.14 s per frame.
"""

from __future__ import annotations

import os
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort

CACHE = Path(os.path.expanduser("~/.cache/fencing-vision"))
RTMLIB_CACHE = Path(os.path.expanduser("~/.cache/rtmlib/hub/checkpoints"))
DETECTOR_NAME = "yolox_m_8xb8-300e_humanart-c2c7a14a.onnx"
POSE_NAME = "rtmpose-m_simcc-body7_pt-body7-halpe26_700e-256x192-4d3e73dd_20230605.onnx"
DETECTOR_INPUT = 640

# Halpe-26 keypoint indices.
KEYPOINTS = [
    "nose", "left_eye", "right_eye", "left_ear", "right_ear",
    "left_shoulder", "right_shoulder", "left_elbow", "right_elbow",
    "left_wrist", "right_wrist", "left_hip", "right_hip",
    "left_knee", "right_knee", "left_ankle", "right_ankle",
    "head", "neck", "hip",
    "left_big_toe", "right_big_toe", "left_small_toe", "right_small_toe",
    "left_heel", "right_heel",
]
SKELETON = [
    (15, 13), (13, 11), (16, 14), (14, 12), (11, 12), (5, 11), (6, 12),
    (5, 6), (5, 7), (6, 8), (7, 9), (8, 10), (17, 18), (18, 19),
    (15, 24), (15, 20), (15, 22), (16, 25), (16, 21), (16, 23), (0, 17),
]
FOOT_POINTS = [15, 16, 20, 21, 22, 23, 24, 25]


def _coreml_session(path: Path) -> ort.InferenceSession:
    options = ort.SessionOptions()
    options.log_severity_level = 3
    return ort.InferenceSession(
        str(path),
        sess_options=options,
        providers=[
            ("CoreMLExecutionProvider", {"ModelFormat": "MLProgram", "MLComputeUnits": "ALL"}),
            "CPUExecutionProvider",
        ],
    )


def _ensure_models() -> tuple[Path, Path]:
    detector = RTMLIB_CACHE / DETECTOR_NAME
    pose = RTMLIB_CACHE / POSE_NAME
    if not detector.exists() or not pose.exists():
        # Let rtmlib download both (it falls back to a Hugging Face mirror).
        from rtmlib import BodyWithFeet

        BodyWithFeet(mode="balanced", backend="onnxruntime", device="cpu")
    raw = CACHE / "yolox_m_humanart_raw.onnx"
    if not raw.exists():
        from onnx.utils import extract_model

        CACHE.mkdir(parents=True, exist_ok=True)
        # Tensor 1436 = decoded xyxy boxes, 1438 = class scores x objectness.
        extract_model(str(detector), str(raw), ["input"], ["1436", "1438"])
    return raw, pose


class PoseModels:
    def __init__(self, score_threshold: float = 0.35, nms_threshold: float = 0.45) -> None:
        from rtmlib import RTMPose

        detector_path, pose_path = _ensure_models()
        self.detector = _coreml_session(detector_path)
        self.pose = RTMPose(str(pose_path), model_input_size=(192, 256), backend="onnxruntime", device="cpu")
        self.pose.session = _coreml_session(pose_path)
        self.score_threshold = score_threshold
        self.nms_threshold = nms_threshold

    def detect(self, frame: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Person boxes (N, 4) xyxy in frame pixels and their scores (N,)."""
        ratio = min(DETECTOR_INPUT / frame.shape[0], DETECTOR_INPUT / frame.shape[1])
        resized = cv2.resize(frame, (int(frame.shape[1] * ratio), int(frame.shape[0] * ratio)))
        padded = np.full((DETECTOR_INPUT, DETECTOR_INPUT, 3), 114, np.uint8)
        padded[: resized.shape[0], : resized.shape[1]] = resized
        tensor = np.ascontiguousarray(padded.transpose(2, 0, 1), dtype=np.float32)[None]
        boxes, scores = self.detector.run(None, {"input": tensor})
        boxes, scores = boxes[0], scores[0][:, 0]  # class 0 = person
        keep = scores > self.score_threshold
        boxes, scores = boxes[keep], scores[keep]
        if len(boxes) == 0:
            return np.zeros((0, 4), np.float32), np.zeros((0,), np.float32)
        xywh = [[float(b[0]), float(b[1]), float(b[2] - b[0]), float(b[3] - b[1])] for b in boxes]
        index = np.array(cv2.dnn.NMSBoxes(xywh, scores.tolist(), self.score_threshold, self.nms_threshold)).flatten()
        return boxes[index] / ratio, scores[index]

    def keypoints(self, frame: np.ndarray, boxes: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """(N, 26, 2) keypoints and (N, 26) scores for the given boxes."""
        if len(boxes) == 0:
            return np.zeros((0, 26, 2), np.float32), np.zeros((0, 26), np.float32)
        points, scores = self.pose(frame, bboxes=[list(map(float, b)) for b in boxes])
        return points.astype(np.float32), scores.astype(np.float32)
