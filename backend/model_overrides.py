"""Fine-tuned graphs the person activated on the Model training tab.

The desktop app names a JSON file in SPINE_CONTOUR_MODEL_OVERRIDES: a map from a
graph's name ("hrnet", "s1", "femoral", "cervical_anatomical_hrnet",
"crop_detector") to the folder holding its `.onnx` and `.json`. A graph that is
not listed, or whose files are gone, falls back to the bundled one, so removing
a fine-tuned model can never leave the app without a model.
"""
from __future__ import annotations

from functools import lru_cache
import json
import os
from pathlib import Path


@lru_cache(maxsize=1)
def _active() -> dict[str, str]:
    listing = os.environ.get("SPINE_CONTOUR_MODEL_OVERRIDES")
    if not listing:
        return {}
    try:
        data = json.loads(Path(listing).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {str(k): str(v) for k, v in data.items() if isinstance(v, str)} if isinstance(data, dict) else {}


def directory(kind: str, bundled: Path) -> Path:
    """The folder to read `kind`'s graph and sidecar from."""
    folder = _active().get(kind)
    if folder:
        candidate = Path(folder)
        if (candidate / f"{kind}.onnx").is_file() and (candidate / f"{kind}.json").is_file():
            return candidate
    return bundled


def active() -> dict[str, str]:
    """The overrides in force: graph name -> folder."""
    return {kind: folder for kind, folder in _active().items()
            if (Path(folder) / f"{kind}.onnx").is_file() and (Path(folder) / f"{kind}.json").is_file()}
