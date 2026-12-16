"""Fine-tune the S1 endplate detector (Keypoint R-CNN) and the femoral-head segmenter (U-Net)."""
from __future__ import annotations

import random

import cv2
import numpy as np
import torch
from torch.nn import functional as F

from .. import framing
from ..models import models as inference
from ..models.training import build_s1_model, build_unet
from . import common

SIZE = inference.MODEL_IMAGE_SIZE
FEMORAL = inference.FEMORAL_IMAGE_SIZE


# ---------- S1 ----------

def s1_build(checkpoint):
    model = build_s1_model(int(checkpoint.get("size", SIZE)))
    model.load_state_dict(checkpoint["model"], strict=True)
    return model


def s1_usable(film):
    return bool(film.lumbar_valid[20:22].all())


def box_from_keypoints(points: np.ndarray, size: int) -> np.ndarray:
    """A detection box around the endplate; a bare segment can be degenerate."""
    margin = max(12.0, 0.25 * float(np.linalg.norm(points[0] - points[1])))
    x1, y1 = np.maximum(points.min(axis=0) - margin, 0)
    x2, y2 = np.minimum(points.max(axis=0) + margin, size - 1.0)
    return np.array([x1, y1, max(x2, x1 + 4), max(y2, y1 + 4)], dtype=np.float32)


def s1_sample(film, images, training):
    raw = images.image(film)
    window = (common.lumbar_training_window(film, raw.shape, need_s1=True) if training
              else common.lumbar_inference_window(film, raw.shape))
    canvas, transform = framing.prepare_crop(raw, window)
    points = (film.lumbar[20:22] - window[:2]) * transform.scale + [transform.inner.left, transform.inner.top]
    valid = np.ones(2, bool)
    pixels = canvas.astype(np.float32) / 255
    if training:
        if random.random() < .5:
            pixels = pixels[:, ::-1].copy()
            points[:, 0] = SIZE - 1 - points[:, 0]
        matrix, points = common.affine((SIZE, SIZE), points, valid)
        if matrix is not None:
            pixels = cv2.warpAffine(pixels, matrix, (SIZE, SIZE))
        pixels = common.intensity(pixels)
    return {"image": pixels.astype(np.float32), "points": points.astype(np.float32), "transform": transform,
            "film": film}


def s1_loss(model, items):
    device = next(model.parameters()).device
    images = [torch.from_numpy(item["image"]).to(device)[None].repeat(3, 1, 1) for item in items]
    targets = []
    for item in items:
        points = torch.from_numpy(item["points"]).to(device)
        targets.append({"boxes": torch.from_numpy(box_from_keypoints(item["points"], SIZE))[None].to(device),
                        "labels": torch.ones(1, dtype=torch.int64, device=device),
                        "keypoints": torch.cat([points, torch.ones(2, 1, device=device)], 1)[None]})
    return sum(model(images, targets).values())


def s1_evaluator(films, images):
    if not films:
        return lambda model: None

    @torch.inference_mode()
    def evaluate(model):
        model.eval()
        device = next(model.parameters()).device
        percent, pixels, slopes, misses = [], [], [], 0
        for film in films:
            item = s1_sample(film, images, False)
            output = model([torch.from_numpy(item["image"]).to(device)[None].repeat(3, 1, 1)])[0]
            truth = film.lumbar[20:22]
            length = max(1., float(np.linalg.norm(truth[0] - truth[1])))
            if not len(output["scores"]):
                misses += 1
                percent.append(100.)
                slopes.append(90.)
                continue
            best = int(output["scores"].argmax())
            predicted = item["transform"].restore_points(output["keypoints"][best, :, :2].float().cpu().numpy())
            distance = float(np.linalg.norm(predicted - truth, axis=1).mean())
            pixels.append(distance)
            percent.append(distance / length * 100)
            slopes.append(common.line_angle_error(predicted, truth))
        point, slope = float(np.mean(percent)), float(np.mean(slopes))
        return {"films": len(films), "point_percent": point, "point_px": float(np.mean(pixels)) if pixels else None,
                "slope_deg": slope, "misses": misses, "score": point + .5 * slope}
    return evaluate


# ---------- femoral heads ----------

def femoral_build(checkpoint):
    model = build_unet(checkpoint, 1)
    model.load_state_dict(checkpoint["model"], strict=True)
    return model


def femoral_usable(film):
    return film.heads_known and len(film.heads) >= 1


def femoral_sample(film, images, training):
    raw = images.image(film)
    shape = raw.shape
    if training:
        window = common.lumbar_training_window(film, shape) if film.lumbar_valid.any() else (0, 0, shape[1], shape[0])
        if random.random() < .35:       # a pelvis-centred crop, as the full-spine pipeline frames the hips
            cx = float(np.mean([h[0] for h in film.heads]))
            cy = float(np.mean([h[1] for h in film.heads]))
            radius = float(np.mean([h[2] for h in film.heads]))
            half_w, half_h = radius * random.uniform(4, 9), radius * random.uniform(5, 12)
            window = common.clip_box((cx - half_w, cy - half_h * 1.3, cx + half_w, cy + half_h * .7), shape)
    else:
        window = common.lumbar_inference_window(film, shape)
    left, top, right, bottom = window
    crop = raw[top:bottom, left:right]
    # CLAHE on native pixels before padding and resizing, as inference does (models._femoral_input).
    image = cv2.createCLAHE(clipLimit=2., tileGridSize=(8, 8)).apply(inference._robust_rescale(crop))
    mask = np.zeros(crop.shape, np.uint8)
    for cx, cy, radius in film.heads:
        cv2.circle(mask, (int(round(cx - left)), int(round(cy - top))), max(1, int(round(radius))), 1, -1)
    canvas, _ = inference._letterbox(image)
    target, _ = inference._letterbox(mask * 255)
    pixels = cv2.resize(canvas, (FEMORAL, FEMORAL), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    target = (cv2.resize(target, (FEMORAL, FEMORAL), interpolation=cv2.INTER_AREA) >= 128).astype(np.float32)
    if training:
        if random.random() < .5:
            pixels, target = pixels[:, ::-1].copy(), target[:, ::-1].copy()
        matrix = cv2.getRotationMatrix2D((FEMORAL / 2, FEMORAL / 2), random.uniform(-10, 10), random.uniform(.9, 1.1))
        matrix[:, 2] += np.random.uniform(-.03, .03, 2) * FEMORAL
        pixels = cv2.warpAffine(pixels, matrix, (FEMORAL, FEMORAL))
        target = cv2.warpAffine(target, matrix, (FEMORAL, FEMORAL), flags=cv2.INTER_NEAREST)
        pixels = common.intensity(pixels)
    return {"image": ((pixels - .449) / .226).astype(np.float32)[None], "mask": target[None], "film": film}


def femoral_loss(model, items):
    device = next(model.parameters()).device
    logits = model(torch.from_numpy(np.stack([item["image"] for item in items])).to(device)).float()
    target = torch.from_numpy(np.stack([item["mask"] for item in items])).to(device)
    probability = logits.sigmoid()
    overlap = (probability * target).sum((1, 2, 3))
    dice = 1 - (2 * overlap + 1) / (probability.sum((1, 2, 3)) + target.sum((1, 2, 3)) + 1)
    return F.binary_cross_entropy_with_logits(logits, target) + dice.mean()


def femoral_evaluator(films, images):
    if not films:
        return lambda model: None

    @torch.inference_mode()
    def evaluate(model):
        model.eval()
        device = next(model.parameters()).device
        scores = []
        for film in films:
            item = femoral_sample(film, images, False)
            value = torch.from_numpy(item["image"])[None].to(device)
            # The flip average inference uses (models._femoral_probabilities).
            probability = (model(value).sigmoid() + model(value.flip(-1)).sigmoid().flip(-1)) / 2
            predicted = (probability[0, 0] > inference.FEMORAL_THRESHOLD).float().cpu().numpy()
            truth = item["mask"][0]
            total = predicted.sum() + truth.sum()
            scores.append(float(2 * (predicted * truth).sum() / total) if total else 1.)
        dice = float(np.mean(scores))
        return {"films": len(films), "dice": dice, "score": 1 - dice}
    return evaluate
