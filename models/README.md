# Optional CPU Vision Environment (Stage 05)

RURAL-SIGHT 2.0 boots and passes all timing, visibility, audit, fleet, planning, evaluation and report workflows **without** OpenCV, PyTorch or YOLO weights installed.

To enable optional local pixel-level vehicle detection and ByteTrack tracking on CPU:

1. Create a separate virtual environment (recommended so core setup stays light):
   ```powershell
   py -3.12 -m venv .venv-vision
   .\.venv-vision\Scripts\python.exe -m pip install -r backend\requirements-vision.txt
   ```
2. Review licensing terms before placing weights in `models/`:
   - Ultralytics YOLO (`ultralytics`): AGPL-3.0 or commercial licence.
   - ByteTrack (`ifzhang/ByteTrack`): MIT licence.
3. Copy your verified local weights file (`.pt` or `.onnx`) into `models/`, record its SHA-256 checksum, version and licence in `models/manifest.json`.
4. Benchmark on CPU with cleared sample video from a fixed, protected camera position. Do **not** download weights automatically at startup or send footage to cloud inference APIs.
5. No licence plate OCR, driver identification or live tracking is permitted.
