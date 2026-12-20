# Hackathon Demonstration Script — RURAL-SIGHT 2.0

## Two-Minute Demo (Working Features Only)
1. **Start (10 s):** Run `.\scripts\start.ps1`, open `http://127.0.0.1:8010`, point out `Ready offline`, live dashboard separation (`Findings awaiting review`, `Timed passages`, `Tracked video passages (AI)`, `Bus GPS pings`, `Consented journeys`).
2. **Diagnostics & Honest AI (20 s):** Open **Diagnostics** (`/diagnostics`), show core Python `3.14.3` separated from isolated vision Python `3.12.10`, verified `yolo11n.pt` SHA-256, and real CPU `bus.jpg` smoke test (`bus 94.0%`, `534.5 ms`).
3. **DEMO vs FIELD + ClearCorner (25 s):** Show `Rural India Demo` ClearCorner (`Bus moved 22 m` → `25 m` with hedge, `34.22 m` open). Switch to an empty `FIELD` project — blank inputs, zero fake defaults.
4. **Offline Site → Audit → Photo Sync (40 s):** At `360 px` mobile view, disconnect, save blocked-view inspection + photo Blob offline, reload `/infrastructure-audit` offline, reconnect → syncs once (zero duplicates) via `X-Request-Id`.
5. **Budget + Outcomes + Export (25 s):** Show ₹50,000 (`C+D`), ₹40,000 (`C+E`), ₹14,999 infeasible by ₹1, print/PDF/CSV/JSON redacted brief.

## Five-Minute Technical Deep Dive
Add:
- Interactive two-line **CalibrationEditor** on an uploaded clip (Line A/B pixel mapping, fixed-camera confirmation, distance/time uncertainty bounds).
- Real moving-bus MP4 decode via PyAV + ByteTrack temporary IDs (`T1..T4`, plate OCR disabled).
- Authenticated Caddy HTTPS proxy pairing flow (`field_officer` blocked `403` from self-confirming findings; `reviewer` confirms).
- Consented `summary_only=true` phone journey recorder restoring interrupted trips in `review` mode.

## Backup Recording Checklist
- Pre-run `.\scripts\doctor.ps1` and verify `yolo11n.pt` SHA-256 `MATCH`.
- Record 1080p laptop screen + 360px phone capture showing: `Ready offline` → Airplane mode → saved audit + PNG → reconnect → dashboard update.
- Disclose honestly: synthetic DEMO data vs FIELD records, smoke-test latency vs unverified rural traffic accuracy, no automated fines or plate OCR.

## Judge Q&A (Evidence-Based Answers)
- **Does it work without internet/AI/speed?** Yes — ClearCorner, infrastructure audits, prioritization, INR planning, and reports all work 100% offline with zero speed data or AI weights.
- **Why no ANPR or automatic fines?** Rural road safety planning prioritizes fixing infrastructure defects and blind junctions without surveillance risks; sensitivity bounds do not claim enforcement-grade accuracy.
- **How accurate is YOLO11n on rural Tamil Nadu roads?** Unverified on real rural clips yet — validated on reference image (`bus 94.0%`, `534.5 ms` CPU) and synthetic 30-frame MP4 (`14.53 fps` CPU). Auto-rickshaws, tractors, rain, and night require a supervised field validation set.
