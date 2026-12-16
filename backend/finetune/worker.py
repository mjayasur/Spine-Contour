"""The training process the desktop app starts: `python -m backend.finetune.worker`.

  --devices                    list the processors this runtime can train on, as one JSON line
  --config FILE --output DIR   fine-tune one model; progress is NDJSON on stdout (see common.emit)

The config names the model (`target`), the films with their label records, the
checkpoint to start from, the processor and the learning rate. DIR receives
`model/<graph>.onnx` with its sidecar, `checkpoint.pt` (a later run can start
from it) and `result.json`. Creating DIR/cancel stops the run.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import traceback
from pathlib import Path

# Operations Metal lacks (some detection ops) run on the CPU instead of failing.
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

import torch  # noqa: E402

from . import TARGETS, common, data  # noqa: E402

# Learning rates per model: light, balanced (the default) and aggressive.
LEARNING_RATES = {
    "lumbar_landmarks": (3e-6, 1e-5, 3e-5),
    "cervical_landmarks": (5e-6, 1.5e-5, 4e-5),
    "s1": (1e-6, 3e-6, 1e-5),
    "femoral": (1e-5, 3e-5, 1e-4),
    "region": (5e-5, 2e-4, 5e-4),
}
MINIMUM_FILMS = 3


def _normalise(config: dict, device: torch.device) -> dict:
    target = config.get("target")
    if target not in TARGETS:
        raise ValueError(f"Unknown model '{target}'.")
    rate = float(config.get("learning_rate") or LEARNING_RATES[target][1])
    if not 1e-8 <= rate <= 1e-2:
        raise ValueError("The learning rate must be between 1e-8 and 1e-2.")
    epochs = int(config.get("epochs") or 16)
    if not 1 <= epochs <= 200:
        raise ValueError("Epochs must be between 1 and 200.")
    batches = {"lumbar_landmarks": (8, 4, 2), "cervical_landmarks": (24, 8, 4), "s1": (4, 2, 2),
               "femoral": (8, 4, 2), "region": (16, 4, 2)}[target]
    batch = int(config.get("batch_size") or common.default_batch(device, *batches))
    fraction = float(config.get("validation_fraction", .2))
    if not 0 <= fraction <= .5:
        raise ValueError("The validation share must be between 0 and 50%.")
    return {**config, "learning_rate": rate, "epochs": epochs, "batch_size": max(1, batch),
            "validation_fraction": fraction, "seed": int(config.get("seed") or 20261214)}


def _load_checkpoint(path: Path) -> dict:
    checkpoint = torch.load(path, map_location="cpu", weights_only=True)
    if not isinstance(checkpoint, dict) or "model" not in checkpoint:
        raise ValueError(f"{path.name} is not a model checkpoint this app can continue from.")
    return checkpoint


def run(config: dict, output: Path) -> dict:
    device = common.resolve_device(config.get("device"))
    config = _normalise(config, device)
    target = config["target"]
    common.seed_everything(config["seed"])
    stop = (output / "cancel").exists
    base = Path(config["base_checkpoint"])
    if not base.is_file():
        raise FileNotFoundError(f"The starting weights are missing: {base}")

    common.emit("status", stage="loading", message="Reading the annotated films")
    films, skipped = data.load(config["films"])
    from . import detectors, landmarks, region
    usable = {"lumbar_landmarks": landmarks.lumbar_usable, "cervical_landmarks": landmarks.cervical_usable,
              "s1": detectors.s1_usable, "femoral": detectors.femoral_usable, "region": region.usable}[target]
    for film in films:
        if not usable(film):
            skipped.append({"id": film.id, "name": film.name, "reason": "its annotation has nothing this model learns from"})
    films = [film for film in films if usable(film)]
    if len(films) < MINIMUM_FILMS:
        raise ValueError(f"Only {len(films)} of the chosen films have annotations this model can learn from; "
                         f"at least {MINIMUM_FILMS} are needed.")
    train_films, val_films = data.split(films, config["validation_fraction"], config["seed"])
    images = data.Films()
    common.emit("films", train=len(train_films), validation=len(val_films), skipped=skipped,
                device=str(device), batch_size=config["batch_size"], learning_rate=config["learning_rate"])
    provenance = {"target": target, "learning_rate": config["learning_rate"], "epochs": config["epochs"],
                  "batch_size": config["batch_size"], "seed": config["seed"], "device": str(device),
                  "train_films": len(train_films), "validation_films": len(val_films),
                  "base_checkpoint_sha256": common.sha256(base), "started_from": config.get("started_from") or "bundled"}
    destination = output / "model"
    destination.mkdir(parents=True, exist_ok=True)
    started = time.time()

    if target == "region":
        outcome = region.train(config, train_films, val_films, images, base, output, device, stop)
        history, best_epoch = outcome["history"], outcome["best_epoch"]
        baseline, selected, graph = outcome["baseline"], outcome["selected"], outcome["graph"]
        sidecar = json.loads((destination / "crop_detector.json").read_text())
        (destination / "crop_detector.provenance.json").write_text(json.dumps(
            {"onnx_sha256": common.sha256(graph), "checkpoint_sha256": common.sha256(outcome["checkpoint"]),
             "finetune": provenance, "contract": sidecar}, indent=2) + "\n")
    else:
        checkpoint = _load_checkpoint(base)
        build, sample, loss, evaluator = {
            "lumbar_landmarks": (landmarks.lumbar_build, landmarks.lumbar_sample, landmarks.lumbar_loss,
                                 lambda: landmarks.evaluator("lumbar", val_films, images)),
            "cervical_landmarks": (landmarks.cervical_build, landmarks.cervical_sample, landmarks.cervical_loss,
                                   lambda: landmarks.evaluator("cervical", val_films, images)),
            "s1": (detectors.s1_build, detectors.s1_sample, detectors.s1_loss,
                   lambda: detectors.s1_evaluator(val_films, images)),
            "femoral": (detectors.femoral_build, detectors.femoral_sample, detectors.femoral_loss,
                        lambda: detectors.femoral_evaluator(val_films, images)),
        }[target]
        common.emit("status", stage="loading", message="Loading the starting model")
        model = build(checkpoint).to(device)
        history, best_epoch, state, baseline, selected = common.run_epochs(
            config=config, model=model, device=device, sample=lambda film: sample(film, images, True),
            loss_fn=loss, evaluate=evaluator(), train_films=train_films, stop=stop)
        model.load_state_dict(state)
        common.emit("status", stage="export", message="Exporting the fine-tuned model")
        # Only what rebuilds the model goes into the new checkpoint; the base's training notes stay behind.
        kept = {key: checkpoint[key] for key in ("backbone", "size", "stride", "sigma", "landmarks", "encoder",
                                                 "keypoints") if key in checkpoint}
        if target == "cervical_landmarks":
            kept["config"] = {"model_name": (checkpoint.get("config") or {}).get("model_name", "hrnet_w32.ms_in1k"),
                              "input_width": 384, "input_height": 512, "heatmap_stride": 4}
        saved = output / "checkpoint.pt"
        torch.save({**kept, "model": {k: v.cpu() for k, v in state.items()}, "epoch": best_epoch,
                    "finetune": provenance}, saved)
        digest = common.sha256(saved)
        from . import export as exporter
        samples = [sample(film, images, False)["image"] for film in (val_films or train_films)[:2]]
        if target == "lumbar_landmarks":
            graph = exporter.lumbar(model, destination, samples, digest, provenance)
        elif target == "cervical_landmarks":
            graph = exporter.cervical(model, destination, samples, digest, best_epoch, provenance)
        elif target == "s1":
            graph = exporter.s1(model, destination, samples, digest, provenance)
        else:
            graph = exporter.femoral(model, destination, samples, digest, provenance)

    improved = None if baseline is None or selected is None else bool(selected["score"] < baseline["score"])
    result = {"target": target, "graph": TARGETS[target], "model_file": graph.name,
              "onnx_sha256": common.sha256(graph), "best_epoch": best_epoch, "epochs": config["epochs"],
              "baseline": baseline, "selected": selected, "improved": improved, "history": history,
              "train_films": len(train_films), "validation_films": len(val_films), "skipped": skipped,
              "learning_rate": config["learning_rate"], "batch_size": config["batch_size"], "device": str(device),
              "seconds": round(time.time() - started, 1), "torch": torch.__version__}
    (output / "result.json").write_text(json.dumps(result, indent=2, default=float) + "\n")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--devices", action="store_true")
    parser.add_argument("--config", type=Path)
    parser.add_argument("--output", type=Path)
    arguments = parser.parse_args()
    if arguments.devices:
        try:
            import ultralytics
            region = ultralytics.__version__
        except Exception:  # noqa: BLE001 - optional
            region = None
        common.emit("devices", devices=common.devices(), torch=torch.__version__,
                    python=sys.version.split()[0], ultralytics=region, learning_rates=LEARNING_RATES)
        return 0
    if not arguments.config or not arguments.output:
        parser.error("--config and --output are required")
    arguments.output.mkdir(parents=True, exist_ok=True)
    try:
        result = run(json.loads(arguments.config.read_text(encoding="utf-8")), arguments.output)
    except common.Cancelled:
        common.emit("cancelled")
        return 2
    except Exception as error:  # noqa: BLE001 - every failure is reported to the app
        (arguments.output / "error.txt").write_text(traceback.format_exc())
        message = str(error) or type(error).__name__
        if "out of memory" in message.lower():
            message = "The processor ran out of memory. Choose a smaller batch size or another processor."
        common.emit("error", message=message)
        return 1
    common.emit("result", **{key: value for key, value in result.items() if key != "history"})
    return 0


if __name__ == "__main__":
    sys.exit(main())
