"""Fine-tune the two-class region detector (YOLO) on boxes drawn around the annotated landmarks.

A region's box is the envelope of its placed landmarks, which is how the
detector's training boxes were made. A film teaches the detector only when it
says, for both regions, either where the region is or that it is not on the
film: an unannotated region would otherwise be learned as absent.
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path

import cv2
import numpy as np

from .. import region_detector
from ..models import models as inference
from . import common

IMAGE_SIZE = 1024
CLASSES = region_detector.CLASSES     # ("cervical", "lumbar")
METADATA = Path(__file__).resolve().parent.parent / "onnx" / "crop_detector.json"


def usable(film) -> bool:
    states = [film.boxes[name][0] for name in CLASSES]
    return "unknown" not in states and "box" in states


def _write_film(film, images, folder: Path) -> Path:
    raw = images.image(film)
    image = raw if raw.dtype == np.uint8 else inference._robust_rescale(raw)
    height, width = image.shape
    scale = IMAGE_SIZE / max(height, width)
    if scale < 1:
        image = cv2.resize(image, (round(width * scale), round(height * scale)), interpolation=cv2.INTER_AREA)
    stem = f"{len(list((folder / 'images').glob('*.png'))):05d}"
    cv2.imwrite(str(folder / "images" / f"{stem}.png"), image)
    lines = []
    for index, name in enumerate(CLASSES):
        state, box = film.boxes[name]
        if state == "box":
            left, top, right, bottom = box
            lines.append(f"{index} {(left + right) / 2 / width:.6f} {(top + bottom) / 2 / height:.6f} "
                         f"{(right - left) / width:.6f} {(bottom - top) / height:.6f}")
    (folder / "labels" / f"{stem}.txt").write_text("\n".join(lines) + ("\n" if lines else ""))
    return folder / "images" / f"{stem}.png"


def train(config: dict, train_films, val_films, images, base: Path, output: Path, device, stop) -> dict:
    try:
        from ultralytics import YOLO
    except ImportError as error:
        raise RuntimeError("The region detector needs the Ultralytics package, which this training runtime "
                           "does not have. Reinstall the training add-on.") from error

    data = output / "region_data"
    shutil.rmtree(data, ignore_errors=True)
    listing = {}
    for split, films in (("train", train_films), ("val", val_films or train_films)):
        folder = data / split
        (folder / "images").mkdir(parents=True)
        (folder / "labels").mkdir(parents=True)
        listing[split] = [str(_write_film(film, images, folder)) for film in films]
    (data / "data.yaml").write_text(
        f"path: {data.as_posix()}\ntrain: train/images\nval: val/images\nnames:\n  0: neck\n  1: lumbar\n")

    target = "cpu" if device.type == "cpu" else "mps" if device.type == "mps" else (device.index or 0)
    held_out = bool(val_films)

    def score(metrics) -> dict | None:
        if not held_out:
            return None
        value = float(metrics.get("metrics/mAP50-95(B)", 0.))
        return {"films": len(val_films), "map50_95": value, "map50": float(metrics.get("metrics/mAP50(B)", 0.)),
                "score": 1 - value}

    common.emit("status", stage="baseline", message="Measuring the starting model on the held-out films")
    baseline = None
    if held_out:
        results = YOLO(str(base)).val(data=str(data / "data.yaml"), imgsz=IMAGE_SIZE, device=target, batch=4,
                                      workers=0, plots=False, verbose=False, project=str(output / "yolo"),
                                      name="baseline", exist_ok=True)
        baseline = score(results.results_dict)
    common.emit("baseline", metrics=baseline)

    epochs = int(config["epochs"])
    history = []
    model = YOLO(str(base))

    def on_batch(trainer):
        if stop():
            raise common.Cancelled()

    def on_epoch(trainer):
        loss = _total(trainer.tloss)
        row = {"epoch": int(trainer.epoch) + 1, "loss": loss, "validation": score(trainer.metrics or {}),
               "selected": False}
        # Ultralytics fires this once more after its closing validation of the best weights, as one epoch past
        # the last; that repeat replaces the row it re-scores instead of adding an epoch that never ran.
        row["epoch"] = min(row["epoch"], epochs)
        if history and history[-1]["epoch"] == row["epoch"]:
            history[-1] = row
            return
        history.append(row)
        common.emit("epoch", epochs=epochs, best_epoch=None, **row)

    model.add_callback("on_train_batch_end", on_batch)
    model.add_callback("on_fit_epoch_end", on_epoch)
    model.train(data=str(data / "data.yaml"), imgsz=IMAGE_SIZE, epochs=epochs, patience=max(8, epochs),
                batch=int(config["batch_size"]), device=target, workers=0, seed=int(config["seed"]),
                project=str(output / "yolo"), name="finetune", exist_ok=True, optimizer="AdamW",
                lr0=float(config["learning_rate"]), lrf=0.1, warmup_epochs=1, fliplr=0.5, flipud=0.0, degrees=10,
                scale=0.5, translate=0.1, mosaic=1.0, close_mosaic=min(5, max(1, epochs // 4)), hsv_h=0.0, hsv_s=0.0,
                hsv_v=0.3, plots=False, verbose=False, amp=device.type == "cuda")

    weights = output / "yolo" / "finetune" / "weights"
    chosen = weights / ("best.pt" if held_out and (weights / "best.pt").is_file() else "last.pt")
    checkpoint = output / "checkpoint.pt"
    shutil.copy2(chosen, checkpoint)
    final = None
    if held_out:
        results = YOLO(str(checkpoint)).val(data=str(data / "data.yaml"), imgsz=IMAGE_SIZE, device=target, batch=4,
                                            workers=0, plots=False, verbose=False, project=str(output / "yolo"),
                                            name="selected", exist_ok=True)
        final = score(results.results_dict)
    best_epoch = None
    if history:
        scored = [row for row in history if row["validation"]]
        best_epoch = min(scored, key=lambda row: row["validation"]["score"])["epoch"] if scored else history[-1]["epoch"]

    common.emit("status", stage="export", message="Exporting the fine-tuned model")
    exported = Path(YOLO(str(checkpoint)).export(format="onnx", imgsz=IMAGE_SIZE, opset=17, simplify=True, nms=False, max_det=300,
                                                 device="cpu"))
    destination = output / "model"
    destination.mkdir(parents=True, exist_ok=True)
    graph = destination / "crop_detector.onnx"
    shutil.move(str(exported), graph)
    shutil.copy2(METADATA, destination / "crop_detector.json")
    _check_contract(graph, destination / "crop_detector.json", listing["val"][0])
    shutil.rmtree(data, ignore_errors=True)
    return {"history": history, "best_epoch": best_epoch, "baseline": baseline, "selected": final,
            "graph": graph, "checkpoint": checkpoint}


def _total(value):
    """The epoch's training loss as one number; Ultralytics reports a tensor or, for end-to-end heads, a dict."""
    if value is None:
        return None
    if isinstance(value, dict):
        parts = [_total(item) for item in value.values()]
        return float(sum(part for part in parts if part is not None))
    return float(value.sum()) if hasattr(value, "sum") else float(value)


def _check_contract(graph: Path, metadata: Path, image_path: str) -> None:
    """The exported graph must read exactly as the bundled detector's sidecar says, or the app cannot load it."""
    import onnxruntime as ort
    contract = region_detector.DetectorContract.from_json(metadata)
    session = ort.InferenceSession(str(graph), providers=["CPUExecutionProvider"])
    if [item.name for item in session.get_inputs()] != [contract.input_name] \
            or [item.name for item in session.get_outputs()] != [contract.output_name]:
        raise RuntimeError("The exported region detector's inputs or outputs differ from the app's contract.")
    found = region_detector.detect(session, cv2.imread(image_path, cv2.IMREAD_GRAYSCALE), contract)
    if not isinstance(found, list):
        raise RuntimeError("The exported region detector did not return proposals.")
    json.dumps(found, default=float)
