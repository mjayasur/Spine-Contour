"""The Model training tab's Python half: labels, the split, the loop's choice of epoch, and one real run."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys

import numpy as np
from PIL import Image
import pytest
import torch

from backend import model_overrides
from backend.finetune import TARGETS, common, data, worker

ROOT = Path(__file__).resolve().parents[3]


def lumbar_record(width=300, height=400):
    levels = {}
    for index, level in enumerate(("L1", "L2", "L3", "L4", "L5")):
        top = 40 + index * 45
        levels[level] = {"state": "segmented", "corners": {"sa": [100, top], "sp": [160, top],
                                                           "ia": [100, top + 30], "ip": [160, top + 30]}}
    levels["S1"] = {"state": "edited", "corners": {"sa": [105, 270], "sp": [160, 285]}}
    levels.update({f"C{n}": {"state": "not_visible"} for n in range(2, 8)})
    heads = [{"state": "manual", "center": [120, 340], "radius": 25}, {"state": "not_visible"}]
    return {"image": {"width_px": width, "height_px": height}, "film": {"region": "lumbar"},
            "levels": levels, "femoral_heads": heads}


def write_film(folder, name, record=None, size=(300, 400)):
    image, label = folder / f"{name}.png", folder / f"{name}.label.json"
    pixels = np.random.default_rng(len(name)).integers(0, 255, (size[1], size[0]), dtype=np.uint8)
    Image.fromarray(pixels).save(image)
    label.write_text(json.dumps(record or lumbar_record(), ensure_ascii=False), encoding="utf-8")
    return {"id": name, "name": name, "image": str(image), "label": str(label), "region": ""}


def test_load_reads_points_heads_and_regions(tmp_path):
    (film,), skipped = data.load([write_film(tmp_path, "film-é")])
    assert skipped == []
    assert film.region == "lumbar"
    assert film.lumbar_valid.all() and not film.cervical_valid.any()
    assert film.lumbar[0].tolist() == [100, 40] and film.lumbar[-1].tolist() == [160, 285]
    assert film.heads == [(120.0, 340.0, 25.0)] and film.heads_known
    assert film.boxes["lumbar"] == ("box", (100.0, 40.0, 160.0, 285.0))
    assert film.boxes["cervical"] == ("absent", None)


def test_levels_that_are_not_placed_supervise_nothing():
    record = lumbar_record()
    record["levels"]["L1"]["state"] = "not_visible"
    record["levels"]["L2"]["corners"]["sa"] = [float("nan"), 3]
    _, valid = data.slots(record, data.LUMBAR_SLOTS)
    assert not valid[:5].any() and valid[5:].all()
    record["femoral_heads"][1]["state"] = "not_placed"
    assert data.femoral_heads(record)[1] is False


def test_load_skips_unusable_films_with_a_reason(tmp_path):
    missing = {**write_film(tmp_path, "a"), "image": str(tmp_path / "gone.png")}
    broken = write_film(tmp_path, "b")
    Path(broken["label"]).write_text("{")
    resized = write_film(tmp_path, "c", lumbar_record(width=999))
    films, skipped = data.load([missing, broken, resized, write_film(tmp_path, "d")])
    assert [film.id for film in films] == ["d"]
    reasons = [item["reason"] for item in skipped]
    assert "missing" in reasons[0] and "could not be read" in reasons[1] and "999x400" in reasons[2]


def test_split_is_repeatable_and_never_shares_a_film():
    films = list(range(20))
    train, held = data.split(films, .2, 7)
    assert len(held) == 4 and sorted(train + held) == films
    assert data.split(films, .2, 7) == (train, held)
    assert data.split(films[:4], .2, 7) == (films[:4], [])
    assert len(data.split(films[:5], .5, 7)[0]) >= 2


def test_settings_default_to_the_balanced_rate_and_reject_bad_values():
    cpu = torch.device("cpu")
    assert set(worker.LEARNING_RATES) == set(TARGETS)
    for target, rates in worker.LEARNING_RATES.items():
        assert rates[0] < rates[1] < rates[2]
        assert worker._normalise({"target": target}, cpu)["learning_rate"] == rates[1]
    for bad in ({"target": "nope"}, {"target": "s1", "learning_rate": 1}, {"target": "s1", "epochs": 500},
                {"target": "s1", "validation_fraction": .9}):
        with pytest.raises(ValueError):
            worker._normalise(bad, cpu)


def test_the_tab_offers_the_same_learning_rates():
    source = (ROOT / "renderer" / "data" / "training.js").read_text(encoding="utf-8")
    shown = {name: tuple(float(value) for value in rates.split(","))
             for name, rates in re.findall(r"id: '(\w+)', label.*?rates: \[([^\]]+)\]", source, re.S)}
    assert shown == worker.LEARNING_RATES


@pytest.mark.parametrize("scores, selection, expected", [
    ([5, 4, 3, 6], "best", 2), ([5, 6, 7, 5], "best", 0), ([5, 6, 7, 8], "last", 3), (None, "best", 3)])
def test_the_best_epoch_is_kept_or_the_starting_model(scores, selection, expected, capsys):
    model = torch.nn.Linear(2, 1)
    start = model.weight.detach().clone()
    queue = iter(scores or [])
    _, best, state, _, _ = common.run_epochs(
        config={"epochs": 3, "batch_size": 1, "steps_per_epoch": 1, "learning_rate": 1e-2, "selection": selection},
        model=model, device=torch.device("cpu"), sample=lambda film: film,
        loss_fn=lambda network, items: network(torch.ones(1, 2)).square().sum(),
        evaluate=lambda network: {"score": next(queue)} if scores else None, train_films=[1], stop=lambda: False)
    assert best == expected
    assert torch.equal(state["weight"], start) is (expected == 0)


@pytest.fixture
def overrides(tmp_path, monkeypatch):
    def use(mapping):
        listing = tmp_path / "active.json"
        listing.write_text(json.dumps(mapping, ensure_ascii=False), encoding="utf-8")
        monkeypatch.setenv("SPINE_CONTOUR_MODEL_OVERRIDES", str(listing))
        model_overrides._active.cache_clear()
    yield use
    model_overrides._active.cache_clear()


def test_an_active_model_is_used_only_while_both_its_files_exist(tmp_path, overrides):
    bundled, tuned = tmp_path / "bundled", tmp_path / "José" / "model"
    tuned.mkdir(parents=True)
    overrides({"femoral": str(tuned)})
    (tuned / "femoral.onnx").write_bytes(b"x")
    assert model_overrides.directory("femoral", bundled) == bundled
    (tuned / "femoral.json").write_text("{}")
    assert model_overrides.directory("femoral", bundled) == tuned
    assert model_overrides.directory("hrnet", bundled) == bundled


def test_the_worker_trains_and_exports_on_the_cpu(tmp_path):
    """The command the app runs, on the smallest job: three films, one step, a checked ONNX export."""
    weights = ROOT / "backend" / "weights" / "femoral_unet.pt"
    if not weights.is_file() or weights.stat().st_size < 1_000_000:
        pytest.skip("the femoral weights are not checked out (Git LFS)")
    output = tmp_path / "run"
    config = tmp_path / "config.json"
    config.write_text(json.dumps({
        "target": "femoral", "device": "cpu", "epochs": 1, "steps_per_epoch": 1, "batch_size": 1,
        "base_checkpoint": str(weights), "films": [write_film(tmp_path, f"film-é-{n}") for n in range(3)],
    }, ensure_ascii=False), encoding="utf-8")
    done = subprocess.run([sys.executable, "-m", "backend.finetune.worker", "--config", str(config), "--output", str(output)],
                          cwd=ROOT, env={**os.environ, "PYTHONIOENCODING": "utf-8"}, capture_output=True,
                          encoding="utf-8", timeout=600)
    assert done.returncode == 0, done.stdout[-2000:] + done.stderr[-2000:]
    events = [json.loads(line)["event"] for line in done.stdout.splitlines() if line.startswith("{")]
    assert "step" in events and events[-1] == "result"
    result = json.loads((output / "result.json").read_text())
    assert (result["best_epoch"], result["train_films"], result["validation_films"]) == (1, 3, 0)
    sidecar = json.loads((output / "model" / "femoral.json").read_text())
    assert sidecar["onnx_sha256"] == common.sha256(output / "model" / "femoral.onnx") == result["onnx_sha256"]
    assert (output / "checkpoint.pt").is_file()
