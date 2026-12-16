"""Fine-tune the bundled models on films annotated in the app.

This package needs PyTorch and is never imported by the inference backend. The
desktop app runs `python -m backend.finetune.worker` in the optional training
runtime; the result is an ONNX graph with the same sidecar the bundled graph
has, loaded through `backend.model_overrides`.
"""

# The app's name for each trainable model -> the ONNX graph it replaces.
TARGETS = {
    "lumbar_landmarks": "hrnet",
    "cervical_landmarks": "cervical_anatomical_hrnet",
    "s1": "s1",
    "femoral": "femoral",
    "region": "crop_detector",
}
