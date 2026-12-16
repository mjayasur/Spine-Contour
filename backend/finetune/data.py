"""Films and label records as training targets.

A label record (docs/design/level-editor/label-record.schema.json) holds points
in pixels of the decoded film, origin top-left. A level that is placed
(segmented, edited or manual) supervises its points; a level marked not visible
or not placed supervises nothing.
"""
from __future__ import annotations

import io
import json
from collections import OrderedDict
from pathlib import Path

import numpy as np
import pydicom
from PIL import Image, UnidentifiedImageError

PLACED = ("segmented", "edited", "manual")
LUMBAR_LEVELS = ("L1", "L2", "L3", "L4", "L5")
CERVICAL_LEVELS = ("C2", "C3", "C4", "C5", "C6", "C7")
# Slot order of the lumbar HRNet (backend/models/hrnet.py LANDMARKS).
LUMBAR_SLOTS = tuple((level, corner) for level in LUMBAR_LEVELS for corner in ("sa", "sp", "ia", "ip")) \
    + (("S1", "sa"), ("S1", "sp"))
# Slot order of the anatomical cervical HRNet (backend/models/cervical_anatomical.py KEYPOINT_NAMES).
CERVICAL_SLOTS = (("C2", "centroid"), ("C2", "ia"), ("C2", "ip")) + tuple(
    (f"C{n}", corner) for n in range(3, 8) for corner in ("sa", "sp", "ia", "ip"))


def decode(path: str | Path) -> np.ndarray:
    """The film as the inference backend decodes it (server._decode_grayscale)."""
    payload = Path(path).read_bytes()
    try:
        with Image.open(io.BytesIO(payload)) as image:
            if image.mode in ("I", "F") or image.mode.startswith("I;16"):
                return np.array(image)
            return np.asarray(image.convert("L"))
    except (UnidentifiedImageError, OSError):
        dataset = pydicom.dcmread(io.BytesIO(payload))
        pixels = np.asarray(dataset.pixel_array, dtype=np.float32)
        if pixels.ndim != 2:
            raise ValueError("Only single-frame grayscale DICOM files are supported")
        pixels = pixels * float(getattr(dataset, "RescaleSlope", 1.0)) + float(getattr(dataset, "RescaleIntercept", 0.0))
        if str(getattr(dataset, "PhotometricInterpretation", "")).upper() == "MONOCHROME1":
            pixels = float(pixels.max() + pixels.min()) - pixels
        return pixels


def _point(value):
    if isinstance(value, (list, tuple)) and len(value) == 2 and all(isinstance(v, (int, float)) for v in value):
        point = np.asarray(value, np.float32)
        return point if np.isfinite(point).all() else None
    return None


def _level_point(record: dict, level: str, key: str):
    entry = record.get("levels", {}).get(level) or {}
    if entry.get("state") not in PLACED:
        return None
    if key == "centroid":
        return _point(entry.get("centroid"))
    return _point((entry.get("corners") or {}).get(key))


def slots(record: dict, layout) -> tuple[np.ndarray, np.ndarray]:
    points = np.zeros((len(layout), 2), np.float32)
    valid = np.zeros(len(layout), bool)
    for index, (level, key) in enumerate(layout):
        point = _level_point(record, level, key)
        if point is not None:
            points[index], valid[index] = point, True
    return points, valid


def femoral_heads(record: dict):
    """(circles, known). `known` is False when a head is neither placed nor marked not visible."""
    circles, known = [], True
    for head in record.get("femoral_heads") or []:
        state = head.get("state")
        centre, radius = _point(head.get("center")), head.get("radius")
        if state in PLACED and centre is not None and isinstance(radius, (int, float)) and radius > 0:
            circles.append((float(centre[0]), float(centre[1]), float(radius)))
        elif state != "not_visible":
            known = False
    return circles, known and len(record.get("femoral_heads") or []) == 2


def region_box(record: dict, region: str):
    """('box', xyxy) for a region with three or more placed levels, ('absent', None) when every level is
    marked not visible, else ('unknown', None): the film cannot say whether the region is there."""
    levels = CERVICAL_LEVELS if region == "cervical" else LUMBAR_LEVELS + ("S1",)
    entries = [record.get("levels", {}).get(level) or {} for level in levels]
    points, placed = [], 0
    for level, entry in zip(levels, entries):
        found = [p for p in (_level_point(record, level, key) for key in ("sa", "sp", "ia", "ip", "centroid")) if p is not None]
        if found:
            placed += 1
            points.extend(found)
    if placed >= 3:
        stacked = np.stack(points)
        return "box", (*stacked.min(0).tolist(), *stacked.max(0).tolist())
    if placed == 0 and all(entry.get("state") == "not_visible" for entry in entries):
        return "absent", None
    return "unknown", None


class Film:
    def __init__(self, item: dict, record: dict):
        self.id = str(item.get("id") or item["image"])
        self.name = str(item.get("name") or Path(item["image"]).stem)
        self.path = str(item["image"])
        self.record = record
        region = item.get("region")
        if region not in ("lumbar", "cervical", "full_spine"):      # the app's own choice first, then the record's
            region = (record.get("film") or {}).get("region")
        self.region = str(region or "")
        self.lumbar, self.lumbar_valid = slots(record, LUMBAR_SLOTS)
        self.cervical, self.cervical_valid = slots(record, CERVICAL_SLOTS)
        self.heads, self.heads_known = femoral_heads(record)
        self.boxes = {name: region_box(record, name) for name in ("cervical", "lumbar")}

    @property
    def full_spine(self) -> bool:
        return self.region == "full_spine"


class Films:
    """Decoded films, kept in memory up to a byte budget."""

    def __init__(self, budget: int = 1_500_000_000):
        self.budget, self.used, self.cache = budget, 0, OrderedDict()

    def image(self, film: Film) -> np.ndarray:
        if film.id in self.cache:
            self.cache.move_to_end(film.id)
            return self.cache[film.id]
        image = decode(film.path)
        if image.dtype != np.uint8:
            image = image.astype(np.float32)
        self.cache[film.id] = image
        self.used += image.nbytes
        while self.used > self.budget and len(self.cache) > 1:
            _, dropped = self.cache.popitem(last=False)
            self.used -= dropped.nbytes
        return image


def film_size(path: str | Path) -> tuple[int, int]:
    """(width, height) without decoding the pixels."""
    try:
        with Image.open(path) as probe:
            return probe.size
    except (UnidentifiedImageError, OSError):
        header = pydicom.dcmread(str(path), stop_before_pixels=True)
        return int(header.Columns), int(header.Rows)


def load(items: list[dict]) -> tuple[list[Film], list[dict]]:
    """Read each film's label record and check it against the film. Returns (films, skipped)."""
    films, skipped = [], []
    for item in items:
        def skip(reason):
            skipped.append({"id": item.get("id"), "name": item.get("name"), "reason": reason})
        if not Path(str(item.get("image"))).is_file():
            skip("the film file is missing")
            continue
        try:
            record = json.loads(Path(item["label"]).read_text(encoding="utf-8"))
        except (OSError, ValueError, KeyError, TypeError):
            skip("the label record could not be read")
            continue
        if not isinstance(record, dict) or not isinstance(record.get("levels"), dict):
            skip("the label record is not readable")
            continue
        try:
            actual = film_size(item["image"])
        except Exception as error:  # noqa: BLE001 - reported per film
            skip(f"the film could not be read ({type(error).__name__})")
            continue
        size = record.get("image") or {}
        expected = (size.get("width_px"), size.get("height_px"))
        if all(isinstance(v, int) for v in expected) and tuple(expected) != tuple(actual):
            skip(f"the label was drawn on a {expected[0]}x{expected[1]} image; the film is {actual[0]}x{actual[1]}")
            continue
        films.append(Film(item, record))
    return films, skipped


def split(films: list[Film], fraction: float, seed: int) -> tuple[list[Film], list[Film]]:
    """Hold out a share of the films for validation. Under five films nothing is held out."""
    if fraction <= 0 or len(films) < 5:
        return list(films), []
    order = np.random.default_rng(seed).permutation(len(films))
    count = min(max(1, round(len(films) * fraction)), len(films) - 2)
    held = set(order[:count].tolist())
    return [f for i, f in enumerate(films) if i not in held], [f for i, f in enumerate(films) if i in held]
