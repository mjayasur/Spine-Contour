"""Fine-tune the two HRNet landmark models: lumbar (L1-S1 corners) and anatomical cervical (C2-C7)."""
from __future__ import annotations

import random

import cv2
import numpy as np
import torch
from torch.nn import functional as F

from .. import framing
from ..models import cervical_anatomical as anatomy
from ..models import full_spine as full_spine_module
from ..models import models as inference
from ..models.cervical import IMAGENET_MEAN, IMAGENET_STD
from ..models.cervical_anatomical_training import HRNetKeypointModel
from ..models.hrnet import HRNetLandmarks, decode_heatmaps
from . import common

SIZE = inference.MODEL_IMAGE_SIZE
CERVICAL_W, CERVICAL_H, STRIDE = 384, 512, 4


# ---------- shared loss terms ----------

def local_xy(heat, temperature=12., radius=4):
    """Differentiable sub-pixel peak: a softmax over the 9x9 window around each argmax."""
    _, _, height, width = heat.shape
    flat = heat.float().flatten(2)
    peak = flat.argmax(-1)
    offsets = torch.arange(-radius, radius + 1, device=heat.device)
    dy, dx = torch.meshgrid(offsets, offsets, indexing="ij")
    x = (peak[..., None] % width + dx.flatten()).clamp(0, width - 1)
    y = (peak[..., None] // width + dy.flatten()).clamp(0, height - 1)
    weights = (flat.gather(2, y * width + x) * temperature).softmax(-1)
    return torch.stack([(weights * x).sum(-1), (weights * y).sum(-1)], -1)


def line_loss(pred, truth, valid, pairs, minimum):
    v = torch.stack([pred[:, b] - pred[:, a] for a, b in pairs], 1)
    t = torch.stack([truth[:, b] - truth[:, a] for a, b in pairs], 1)
    ok = torch.stack([valid[:, a] & valid[:, b] for a, b in pairs], 1) & (t.norm(dim=-1) >= minimum)
    u, w = F.normalize(v, dim=-1, eps=1e-4), F.normalize(t, dim=-1, eps=1e-4)
    return ((1 - (u * w).sum(-1).clamp(-1, 1).square()) * ok).sum() / ok.sum().clamp_min(1)


def relative_loss(pred, truth, valid, first, second, minimum):
    def relation(p):
        v = [F.normalize(p[:, b] - p[:, a], dim=-1, eps=1e-4) for a, b in (first, second)]
        return torch.stack([(v[0] * v[1]).sum(-1), v[0][:, 0] * v[1][:, 1] - v[0][:, 1] * v[1][:, 0]], -1)
    a, b = relation(pred), relation(truth)
    ok = valid[:, list(first + second)].all(1)
    for x, y in (first, second):
        ok = ok & ((truth[:, y] - truth[:, x]).norm(dim=-1) >= minimum)
    return ((1 - (a * b).sum(-1).clamp(-1, 1).square()) * ok).sum() / ok.sum().clamp_min(1)


def heatmap_target(points, height, width, sigma_squared_2):
    """Gaussian targets peaking at `points` (heatmap pixels), shape (batch, slots, height, width)."""
    yy = torch.arange(height, device=points.device)[None, None, :, None]
    xx = torch.arange(width, device=points.device)[None, None, None, :]
    return torch.exp(-((xx - points[:, :, 0, None, None]).square() + (yy - points[:, :, 1, None, None]).square())
                     / sigma_squared_2)


def stack(items, key, device):
    return torch.from_numpy(np.stack([item[key] for item in items])).to(device)


# ---------- lumbar ----------

def lumbar_build(checkpoint):
    model = HRNetLandmarks(str(checkpoint.get("backbone", "hrnet_w32")), pretrained=False)
    model.load_state_dict(checkpoint["model"], strict=True)
    return model


def lumbar_usable(film):
    return int(film.lumbar_valid.sum()) >= 4


def lumbar_sample(film, images, training):
    raw = images.image(film)
    window = (common.lumbar_training_window(film, raw.shape) if training
              else common.lumbar_inference_window(film, raw.shape))
    canvas, transform = framing.prepare_crop(raw, window)
    left, top, right, bottom = window
    points = film.lumbar.copy()
    valid = film.lumbar_valid.copy()
    if training:
        valid &= (points[:, 0] >= left) & (points[:, 0] < right) & (points[:, 1] >= top) & (points[:, 1] < bottom)
    points = (points - [left, top]) * transform.scale + [transform.inner.left, transform.inner.top]
    pixels = canvas.astype(np.float32) / 255
    if training:
        if random.random() < .5:
            pixels = pixels[:, ::-1].copy()
            points[:, 0] = SIZE - 1 - points[:, 0]
        matrix, points = common.affine((SIZE, SIZE), points, valid)
        if matrix is not None:
            pixels = cv2.warpAffine(pixels, matrix, (SIZE, SIZE))
        pixels = common.intensity(pixels)
    return {"image": ((pixels - .449) / .226).astype(np.float32)[None], "points": points.astype(np.float32),
            "valid": valid, "transform": transform, "film": film}


def lumbar_loss(model, items):
    device = next(model.parameters()).device
    heat = model(stack(items, "image", device)).float()
    points, valid = stack(items, "points", device), stack(items, "valid", device)
    target = heatmap_target(points / STRIDE, *heat.shape[-2:], 8.)
    weight = torch.ones(22, device=device)
    weight[[0, 1, 20, 21]] = 3          # the L1 and S1 endplates carry lumbar lordosis
    weight = weight * valid
    total = weight.sum().clamp_min(1)
    heat_loss = ((heat - target).square().mean((2, 3)) * weight).sum() / total
    predicted = local_xy(heat) * STRIDE
    coordinate = (F.smooth_l1_loss(predicted / SIZE, points / SIZE, reduction="none").mean(-1) * weight).sum() / total
    endplates = [(i, i + 1) for i in range(0, 22, 2)]
    return (heat_loss + .15 * coordinate + .01 * line_loss(predicted, points, valid, endplates, 12)
            + .005 * relative_loss(predicted, points, valid, (0, 1), (20, 21), 12))


@torch.inference_mode()
def lumbar_predict(model, item):
    device = next(model.parameters()).device
    heat = model(torch.from_numpy(item["image"])[None].to(device)).float()
    points = decode_heatmaps(heat, STRIDE)[0].cpu().numpy()
    return item["transform"].restore_points(points)


LUMBAR_PAIRS = [(i, i + 1) for i in range(0, 22, 2)]


# ---------- cervical ----------

def cervical_build(checkpoint):
    config = checkpoint.get("config") or {}
    model = HRNetKeypointModel(config.get("model_name", "hrnet_w32.ms_in1k"), 23, False)
    model.load_state_dict(checkpoint["model"], strict=True)
    return model


def cervical_usable(film):
    return int(film.cervical_valid.sum()) >= 6


def neck_window(film, shape, jitter=False):
    """The square neck crop the full-spine pipeline reads (full_spine.cervical_windows), from the annotation."""
    box = common.clip_box(common.envelope(film.cervical[film.cervical_valid]), shape)
    windows = full_spine_module.cervical_windows(box, shape)
    return random.choice(windows) if jitter else windows[0]


def cervical_training_window(film, shape):
    height, width = shape
    points, valid = film.cervical, film.cervical_valid
    whole = (0, 0, width, height)
    draw = random.random()
    if draw < (.1 if film.full_spine else .6):
        return whole
    if film.full_spine and draw < .6:
        return neck_window(film, shape, jitter=True)
    left, top, right, bottom = common.envelope(points[valid])
    span = np.maximum([right - left, bottom - top], [width * .08, height * .06])
    pad = random.uniform(.2, .55)
    size = span * (1 + 2 * pad)
    size[0] = max(size[0], size[1] * .65)
    centre = np.array([(left + right) / 2, (top + bottom) / 2]) + np.random.uniform(-.05, .05, 2) * span
    box = list(common.clip_box((*(centre - size / 2), *(centre + size / 2)), shape))
    if draw >= .9:      # a partial neck: identities stay anatomical, lost targets are masked
        if random.random() < .5:
            box[1] = max(box[1], int(top + random.uniform(.1, .35) * (bottom - top)))
        else:
            box[3] = min(box[3], int(bottom - random.uniform(.1, .35) * (bottom - top)))
    x0, y0, x1, y1 = box
    keep = valid & (points[:, 0] >= x0) & (points[:, 0] < x1) & (points[:, 1] >= y0) & (points[:, 1] < y1)
    return tuple(box) if x1 - x0 >= 16 and y1 - y0 >= 16 and keep.sum() >= 6 else whole


def cervical_sample(film, images, training):
    raw = images.image(film)
    if training:
        window = cervical_training_window(film, raw.shape)
    else:
        window = neck_window(film, raw.shape) if film.full_spine else (0, 0, raw.shape[1], raw.shape[0])
    x0, y0, x1, y1 = window
    crop = raw[y0:y1, x0:x1]
    crop = crop if crop.dtype == np.uint8 else inference._robust_rescale(crop)
    height, width = crop.shape
    points = film.cervical - [x0, y0]
    valid = film.cervical_valid.copy()
    if training:
        valid &= (points[:, 0] >= 0) & (points[:, 0] < width) & (points[:, 1] >= 0) & (points[:, 1] < height)
        if random.random() < .5:
            crop = crop[:, ::-1].copy()
            points[:, 0] = width - 1 - points[:, 0]
    scale = min(CERVICAL_W / width, CERVICAL_H / height)
    new_w, new_h = max(1, round(width * scale)), max(1, round(height * scale))
    pad_x, pad_y = (CERVICAL_W - new_w) // 2, (CERVICAL_H - new_h) // 2
    canvas = np.zeros((CERVICAL_H, CERVICAL_W), np.uint8)
    canvas[pad_y:pad_y + new_h, pad_x:pad_x + new_w] = cv2.resize(
        crop, (new_w, new_h), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC)
    points = points * scale + [pad_x, pad_y]
    pixels = canvas.astype(np.float32) / 255
    if training:
        matrix, points = common.affine((CERVICAL_W, CERVICAL_H), points, valid, rotation=12.)
        if matrix is not None:
            pixels = cv2.warpAffine(pixels, matrix, (CERVICAL_W, CERVICAL_H))
        if random.random() < .8:
            pixels = common.intensity(pixels, gamma=(.75, 1.4), gain=(.85, 1.15), offset=.05)
        if random.random() < .25:
            pixels = cv2.GaussianBlur(pixels, (0, 0), random.uniform(.25, .8))
        if random.random() < .25:
            pixels = pixels + np.random.normal(0, .01, pixels.shape).astype(np.float32)
        pixels = np.round(np.clip(pixels, 0, 1) * 255) / 255
    rgb = np.repeat(pixels.astype(np.float32)[None], 3, 0)
    return {"image": ((rgb - IMAGENET_MEAN) / IMAGENET_STD).astype(np.float32),
            "points": (points / STRIDE).astype(np.float32), "valid": valid,
            "mapping": (scale, pad_x, pad_y, x0, y0), "film": film}


def cervical_loss(model, items):
    device = next(model.parameters()).device
    heat = model(stack(items, "image", device)).float()
    target, valid = stack(items, "points", device), stack(items, "valid", device)
    weight = torch.ones(23, device=device)
    weight[[1, 2, 21, 22]] = 3          # the C2 and C7 inferior endplates carry the C2-C7 Cobb angle
    weight = valid * weight
    total = weight.sum(1).clamp_min(1)
    heat_loss = ((heat - heatmap_target(target, *heat.shape[-2:], 2 * 2.25 ** 2) * valid[:, :, None, None])
                 .square().mean((2, 3)) * weight).sum(1) / total
    flat = (heat * 12).flatten(2).softmax(-1)
    yy, xx = torch.meshgrid(torch.arange(heat.shape[2], device=device), torch.arange(heat.shape[3], device=device),
                            indexing="ij")
    soft = torch.stack([(flat * xx.flatten()).sum(-1), (flat * yy.flatten()).sum(-1)], -1)
    size = torch.tensor([heat.shape[3] - 1, heat.shape[2] - 1], device=device)
    coordinate = F.smooth_l1_loss(soft / size, target / size, reduction="none").mean(-1)
    local = local_xy(heat)
    return ((heat_loss + .15 * (coordinate * weight).sum(1) / total).mean()
            + .01 * line_loss(local, target, valid, [(1, 2), (21, 22)], 3)
            + .005 * relative_loss(local, target, valid, (1, 2), (21, 22), 3))


@torch.inference_mode()
def cervical_predict(model, item):
    device = next(model.parameters()).device
    heat = model(torch.from_numpy(item["image"])[None].to(device)).float().cpu().numpy()
    decoded, _ = anatomy.decode_heatmaps(heat)
    scale, pad_x, pad_y, x0, y0 = item["mapping"]
    return (decoded.astype(np.float64) * STRIDE - [pad_x, pad_y]) / scale + [x0, y0]


CERVICAL_PAIRS = [(1, 2)] + [(i, i + 1) for i in range(3, 23, 2)]


# ---------- validation ----------

def evaluator(kind, films, images):
    """Mean landmark error (percent of the annotated span, and film pixels) and endplate-slope error."""
    if not films:
        return lambda model: None
    sample, predict, pairs, attribute = ((lumbar_sample, lumbar_predict, LUMBAR_PAIRS, "lumbar") if kind == "lumbar"
                                         else (cervical_sample, cervical_predict, CERVICAL_PAIRS, "cervical"))

    def evaluate(model):
        model.eval()
        percent, pixels, slopes = [], [], []
        for film in films:
            truth, valid = getattr(film, attribute), getattr(film, attribute + "_valid")
            predicted = predict(model, sample(film, images, False))
            distance = np.linalg.norm(predicted[valid] - truth[valid], axis=1)
            span = max(1., float(np.linalg.norm(np.ptp(truth[valid], axis=0))))
            pixels.append(float(distance.mean()))
            percent.append(float(distance.mean() / span * 100))
            angles = [common.line_angle_error(predicted[[a, b]], truth[[a, b]]) for a, b in pairs
                      if valid[a] and valid[b]]
            if angles:
                slopes.append(float(np.mean(angles)))
        slope = float(np.mean(slopes)) if slopes else None
        point = float(np.mean(percent))
        return {"films": len(films), "point_percent": point, "point_px": float(np.mean(pixels)), "slope_deg": slope,
                "score": point + .5 * (slope or 0.)}
    return evaluate
