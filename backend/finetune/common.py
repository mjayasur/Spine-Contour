"""Shared pieces of the trainers: progress events, devices, crops, augmentation and the epoch loop."""
from __future__ import annotations

import hashlib
import json
import math
import random
import sys
import time
from pathlib import Path

import cv2
import numpy as np
import torch

from .. import framing
from ..models import full_spine as full_spine_module

_stream = sys.stdout


def emit(event: str, **fields) -> None:
    """One NDJSON progress line. The desktop app reads these; anything else on stdout is ignored."""
    _stream.write(json.dumps({"event": event, **fields}, allow_nan=False, default=float) + "\n")
    _stream.flush()


class Cancelled(RuntimeError):
    pass


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def devices() -> list[dict]:
    found = [{"id": "cpu", "kind": "cpu", "name": "CPU"}]
    if getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available():
        found.append({"id": "mps", "kind": "gpu", "name": "Apple GPU (Metal)"})
    if torch.cuda.is_available():
        for index in range(torch.cuda.device_count()):
            memory = torch.cuda.get_device_properties(index).total_memory
            found.append({"id": f"cuda:{index}", "kind": "gpu", "name": torch.cuda.get_device_name(index),
                          "memory_gb": round(memory / 2 ** 30, 1)})
    return found


def resolve_device(requested: str | None) -> torch.device:
    available = [d["id"] for d in devices()]
    if requested in (None, "", "auto"):
        requested = next((d for d in available if d.startswith("cuda")), None) or ("mps" if "mps" in available else "cpu")
    if requested not in available:
        raise ValueError(f"The processor '{requested}' is not available to the training runtime "
                         f"(available: {', '.join(available)}).")
    return torch.device(requested)


def seed_everything(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def freeze_batchnorm(model: torch.nn.Module) -> None:
    """Fine-tuning keeps the base model's normalisation statistics: a few films cannot re-estimate them."""
    for module in model.modules():
        if isinstance(module, torch.nn.modules.batchnorm._BatchNorm):
            module.eval()


# ---------- crops ----------

def envelope(points: np.ndarray) -> tuple[float, float, float, float]:
    lo, hi = points.min(0), points.max(0)
    return float(lo[0]), float(lo[1]), float(hi[0]), float(hi[1])


def clip_box(box, shape) -> tuple[int, int, int, int]:
    height, width = shape
    left, top = max(0, int(math.floor(box[0]))), max(0, int(math.floor(box[1])))
    right, bottom = min(width, int(math.ceil(box[2]))), min(height, int(math.ceil(box[3])))
    return left, top, max(right, left + 1), max(bottom, top + 1)


def lumbar_inference_window(film, shape) -> tuple[int, int, int, int]:
    """The crop the pipeline would hand the lumbar models for this film, from the annotation."""
    valid, points = film.lumbar_valid, film.lumbar
    if film.full_spine and valid.sum() >= 4:
        box = clip_box(envelope(points[valid]), shape)
        left, top, right, bottom = full_spine_module.lumbar_window(box, shape)
        return left, max(0, round(top - .15 * (bottom - top))), right, bottom
    if valid[20:22].all() and not film.region == "lumbar":
        window = framing.reframe(points[20:22], shape)
        if window is not None:
            return window
    return 0, 0, shape[1], shape[0]


def lumbar_training_window(film, shape, need_s1=False) -> tuple[int, int, int, int]:
    """Full film, the pipeline's crop, a padded crop or a partial crop, in the proportions the base model saw."""
    valid, points = film.lumbar_valid, film.lumbar
    whole = (0, 0, shape[1], shape[0])
    if not valid.any():
        return whole
    draw = random.random()
    if draw < (.1 if film.full_spine else .5):
        return whole
    if draw < (.5 if film.full_spine else .65):
        window = jitter(lumbar_inference_window(film, shape), shape)
    else:
        left, top, right, bottom = envelope(points[valid])
        span = np.maximum([right - left, bottom - top], 1)
        pad = random.uniform(.15, .5)
        window = [left - span[0] * pad, top - span[1] * pad * 1.3, right + span[0] * pad, bottom + span[1] * pad]
        if random.random() < .3:
            if random.random() < .5:
                window[1] = max(window[1], top + (bottom - top) * random.uniform(.1, .3))
            else:
                window[3] = min(window[3], bottom - (bottom - top) * random.uniform(.1, .3))
        window = clip_box(window, shape)
    left, top, right, bottom = window
    keep = valid & (points[:, 0] >= left) & (points[:, 0] < right) & (points[:, 1] >= top) & (points[:, 1] < bottom)
    if right - left < 32 or bottom - top < 32 or keep.sum() < 4 or (need_s1 and not keep[20:22].all()):
        return whole
    return window


def jitter(window, shape, shift=.06, scale=.1) -> tuple[int, int, int, int]:
    left, top, right, bottom = window
    width, height = right - left, bottom - top
    factor = 1 + random.uniform(-scale, scale)
    cx = (left + right) / 2 + random.uniform(-shift, shift) * width
    cy = (top + bottom) / 2 + random.uniform(-shift, shift) * height
    return framing.clip_window(cx, cy, width * factor, height * factor, shape[0], shape[1])


def affine(size_wh, points, valid, rotation=10., scale=.1, shift=.025):
    """A small rotation / scale / shift that keeps every supervised point on the canvas, or None."""
    width, height = size_wh
    for _ in range(5):
        matrix = cv2.getRotationMatrix2D((width / 2, height / 2), random.uniform(-rotation, rotation),
                                         random.uniform(1 - scale, 1 + scale))
        matrix[:, 2] += np.random.uniform(-shift, shift, 2) * [width, height]
        moved = np.c_[points, np.ones(len(points))] @ matrix.T
        kept = moved[valid]
        if len(kept) and ((kept[:, 0] > 1) & (kept[:, 0] < width - 2) & (kept[:, 1] > 1) & (kept[:, 1] < height - 2)).all():
            return matrix, moved.astype(np.float32)
    return None, points


def intensity(pixels: np.ndarray, gamma=(.85, 1.2), gain=(.9, 1.1), offset=.04) -> np.ndarray:
    """`pixels` in 0..1."""
    return np.clip(np.clip(pixels, 0, 1) ** random.uniform(*gamma) * random.uniform(*gain)
                   + random.uniform(-offset, offset), 0, 1)


# ---------- the loop ----------

def default_batch(device: torch.device, cuda: int, mps: int, cpu: int) -> int:
    return cuda if device.type == "cuda" else mps if device.type == "mps" else cpu


def steps_per_epoch(films: int, batch: int) -> int:
    """Each film is seen about four times an epoch (a different crop each time), within 8 to 128 steps."""
    return int(min(128, max(8, math.ceil(films * 4 / batch))))


def run_epochs(*, config, model, device, sample, loss_fn, evaluate, train_films, stop, grad_clip=5.,
               weight_decay=1e-4, after_step=None):
    """AdamW with a cosine schedule. Returns (history, best_epoch, best_state, baseline, best_metrics).

    `evaluate(model)` returns {'score': lower-is-better, ...} or None when no films are held out; the epoch
    with the best score is kept, and with nothing held out the last epoch is.
    """
    epochs, batch = int(config["epochs"]), int(config["batch_size"])
    steps = int(config.get("steps_per_epoch") or steps_per_epoch(len(train_films), batch))
    rate = float(config["learning_rate"])
    parameters = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(parameters, lr=rate, weight_decay=weight_decay)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, epochs, eta_min=rate / 10)
    amp = device.type == "cuda"
    scaler = torch.amp.GradScaler("cuda", enabled=amp)

    emit("status", stage="baseline", message="Measuring the starting model on the held-out films")
    baseline = evaluate(model)
    emit("baseline", metrics=baseline)
    best_epoch, best_metrics = 0, baseline
    best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
    history = []
    for epoch in range(1, epochs + 1):
        started = time.time()
        model.train()
        freeze_batchnorm(model)
        losses = []
        for step in range(1, steps + 1):
            if stop():
                raise Cancelled()
            items = [sample(random.choice(train_films)) for _ in range(batch)]
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast("cuda", enabled=amp):
                loss = loss_fn(model, items)
            if not torch.isfinite(loss):
                raise RuntimeError("The training loss stopped being a finite number. Try a lower learning rate.")
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(parameters, grad_clip)
            scaler.step(optimizer)
            scaler.update()
            losses.append(float(loss.detach()))
            if after_step:
                after_step()
            if step == steps or step % max(1, steps // 20) == 0:
                emit("step", epoch=epoch, epochs=epochs, step=step, steps=steps, loss=float(np.mean(losses[-20:])))
        schedule.step()
        metrics = evaluate(model)
        selected = (metrics is None or baseline is None or config.get("selection") == "last"
                    or metrics["score"] < best_metrics["score"])
        if selected:
            best_epoch, best_metrics = epoch, metrics
            best_state = {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}
        row = {"epoch": epoch, "loss": float(np.mean(losses)), "seconds": round(time.time() - started, 1),
               "validation": metrics, "selected": bool(selected)}
        history.append(row)
        emit("epoch", epochs=epochs, best_epoch=best_epoch, **row)
    return history, best_epoch, best_state, baseline, best_metrics


def line_angle_error(predicted: np.ndarray, truth: np.ndarray) -> float:
    """Degrees between two undirected lines given as (2, 2) endpoints."""
    a = np.degrees(np.arctan2(*(predicted[1] - predicted[0])[::-1]))
    b = np.degrees(np.arctan2(*(truth[1] - truth[0])[::-1]))
    return float(abs((a - b + 90) % 180 - 90))
