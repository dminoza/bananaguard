# BananaGuard

Drone-based Black Sigatoka detection and spot spraying for banana farms.

- `server/` — detection server that runs on the laptop during a flight: receives the drone camera from the Pi, finds banana leaves (tier 1, YOLOv8n segmentation), classifies each leaf (tier 2: black_sigatoka / healthy / other_disease), records geotagged scans, triggers the sprayer, and serves the web app. See `server/README.md`.
- `mobile/` — BananaGuard phone app (Expo / React Native). See `mobile/README.md`.

Trained models are in `server/models/` (`.pt` and `.onnx`).
