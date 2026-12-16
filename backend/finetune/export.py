"""Export a fine-tuned model as the ONNX graph and sidecar the inference backend loads.

Each export is checked against PyTorch on a real crop before it is accepted, as
tools/export_onnx.py and tools/export_cervical_anatomical_onnx.py check the
bundled graphs.
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch

from ..model_export_checks import check_landmark_coordinates
from ..models import cervical_anatomical as anatomy
from ..models import models as inference
from ..models.hrnet import decode_heatmaps
from . import common

OPSET = 17


def _session(path):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    return ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])


def _versions():
    return {"torch": torch.__version__, "onnx": onnx.__version__, "onnxruntime": ort.__version__}


def _write(path: Path, metadata: dict, provenance: dict) -> None:
    metadata = {**metadata, "onnx_sha256": common.sha256(path), **_versions(), "finetune": provenance}
    path.with_suffix(".json").write_text(json.dumps(metadata, indent=2) + "\n")


def lumbar(model, destination: Path, samples: list[np.ndarray], checkpoint_sha: str, provenance: dict) -> Path:
    model = model.cpu().eval()

    class Landmarks(torch.nn.Module):
        def __init__(self, network):
            super().__init__()
            self.network = network

        def forward(self, image):
            return decode_heatmaps(self.network(image), 4)

    network = Landmarks(model).eval()    # the exporter restores the wrapper's own mode afterwards
    path = destination / "hrnet.onnx"
    tensors = [torch.from_numpy(sample)[None] for sample in samples[:2]]
    with torch.inference_mode():
        torch.onnx.export(network, (tensors[0],), str(path), dynamo=False, opset_version=OPSET,
                          input_names=["image"], output_names=["output"])
    onnx.checker.check_model(str(path))
    session = _session(path)
    for tensor in tensors + [torch.zeros_like(tensors[0])]:
        with torch.inference_mode():
            expected, heat = network(tensor).numpy(), model(tensor).numpy()
        actual = session.run(None, {"image": tensor.numpy()})[0]
        check_landmark_coordinates(actual, expected, heat, empty_input=not bool(tensor.any()))
    _write(path, {"kind": "hrnet", "opset": OPSET, "size": inference.MODEL_IMAGE_SIZE, "precision": "float32",
                  "s1_top_detection_only": False, "checkpoint_sha256": checkpoint_sha}, provenance)
    return path


def cervical(model, destination: Path, samples: list[np.ndarray], checkpoint_sha: str, epoch: int,
             provenance: dict) -> Path:
    model = model.cpu().eval()
    path = destination / "cervical_anatomical_hrnet.onnx"
    tensors = [torch.from_numpy(sample)[None] for sample in samples[:2]]
    with torch.inference_mode():
        torch.onnx.export(model, tensors[0], str(path), opset_version=OPSET, input_names=["image"],
                          output_names=["heatmaps"], dynamo=False)
    onnx.checker.check_model(str(path))
    session = _session(path)
    checks = []
    for tensor in tensors:
        for flip in (False, True):
            value = tensor.flip(-1).contiguous() if flip else tensor
            with torch.inference_mode():
                expected = model(value).numpy()
            actual = session.run(None, {"image": value.numpy()})[0]
            np.testing.assert_allclose(actual, expected, rtol=.002, atol=.002)
            a, _ = anatomy.decode_heatmaps(expected)
            b, _ = anatomy.decode_heatmaps(actual)
            np.testing.assert_array_equal(a, b)
            checks.append({"mirrored": flip, "max_absolute_heatmap_error": float(np.abs(actual - expected).max()),
                           "decoded_points_equal": True})
    _write(path, {"kind": "cervical_anatomical_hrnet", "precision": "float32", "model": "cervical_anatomical_hrnet",
                  "checkpoint_sha256": checkpoint_sha, "checkpoint_epoch": epoch,
                  "keypoints": list(anatomy.KEYPOINT_NAMES), "input_shape": [1, 3, 512, 384],
                  "output_shape": [1, 23, 128, 96],
                  "preprocessing": "grayscale uint8; OpenCV aspect-preserving letterbox; ImageNet normalization",
                  "coordinate_transform": "heatmap * 4, subtract padding, divide scale",
                  "orientation_semantics": "anatomical channel identity, preserved under mirroring",
                  "checks": checks}, provenance)
    return path


def s1(model, destination: Path, samples: list[np.ndarray], checkpoint_sha: str, provenance: dict) -> Path:
    model = model.cpu().eval()
    # The app reads only the top detection; prune before the keypoint head (tools/export_onnx.py).
    model.roi_heads.detections_per_img = 1

    class Detector(torch.nn.Module):
        def __init__(self, network):
            super().__init__()
            self.network = network

        def forward(self, image):
            output = self.network([image[0]])[0]
            return output["scores"], output["keypoints"]

    network = Detector(model).eval()
    path = destination / "s1.onnx"
    tensors = [torch.from_numpy(sample)[None, None].repeat(1, 3, 1, 1) for sample in samples[:2]]
    names = ["scores", "keypoints"]
    with torch.inference_mode():
        torch.onnx.export(network, (tensors[0],), str(path), dynamo=False, opset_version=OPSET,
                          input_names=["image"], output_names=names,
                          dynamic_axes={name: {0: "detections"} for name in names})
    onnx.checker.check_model(str(path))
    session = _session(path)
    for tensor in tensors + [torch.zeros_like(tensors[0])]:
        with torch.inference_mode():
            expected = network(tensor)
        actual = session.run(None, {"image": tensor.numpy()})
        for left, right in zip(expected, actual):
            np.testing.assert_allclose(left.numpy(), right, rtol=2e-3, atol=2e-3)
    _write(path, {"kind": "s1", "opset": OPSET, "size": inference.MODEL_IMAGE_SIZE, "precision": "float32",
                  "s1_top_detection_only": True, "checkpoint_sha256": checkpoint_sha}, provenance)
    return path


def femoral(model, destination: Path, samples: list[np.ndarray], checkpoint_sha: str, provenance: dict) -> Path:
    model = model.cpu().eval()
    path = destination / "femoral.onnx"
    tensors = [torch.from_numpy(sample)[None] for sample in samples[:2]]
    with torch.inference_mode():
        torch.onnx.export(model, (tensors[0],), str(path), dynamo=False, opset_version=OPSET,
                          input_names=["image"], output_names=["output"])
    onnx.checker.check_model(str(path))
    session = _session(path)
    for tensor in tensors + [torch.zeros_like(tensors[0])]:
        with torch.inference_mode():
            expected = model(tensor).numpy()
        np.testing.assert_allclose(session.run(None, {"image": tensor.numpy()})[0], expected, rtol=2e-3, atol=2e-3)
    _write(path, {"kind": "femoral", "opset": OPSET, "size": inference.FEMORAL_IMAGE_SIZE, "precision": "float32",
                  "s1_top_detection_only": False, "checkpoint_sha256": checkpoint_sha,
                  "inference": {"revision": inference.FEMORAL_MODEL_REVISION, "threshold": inference.FEMORAL_THRESHOLD,
                                "clahe": {"clip_limit": 2., "tile_grid": [8, 8]}, "horizontal_flip_average": True,
                                "reference_canvas": inference.MODEL_IMAGE_SIZE}}, provenance)
    return path
