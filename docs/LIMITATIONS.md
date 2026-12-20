# Known Limitations & Honest Gaps

1. **No crash probability or “safe to cross” verdicts:** RURAL-SIGHT 2.0 is a planning and evaluation aid only. It never outputs crash probabilities, legal determinations, or enforcement instructions.
2. **ClearCorner is a 2D flat-plan geometric model:** Slopes, obstacle heights, road curvature, rain, glare, night lighting and moving vehicles are outside this model. A clear 40 m window means *no block modelled within this window*, never *safe to cross*.
3. **No bundled vehicle detector weights / real pixel inference untested:** The core app boots and runs offline without OpenCV, PyTorch or YOLO weights. AI detection from real pixels was **not executed** in this environment; only timing arithmetic (`timing calculation only`), calibration validation, and detector guard logic were verified.
4. **No real field trials or independent speed references:** All seeded demo records (`V01`–`V03`, `F01`–`F03`, `fleet.csv`, `ABCDE`) are synthetic teaching inputs. Real-world geometry accuracy, detector MAE/bias, rain/night/glare performance and effectiveness are **untested**.
5. **No verified legal speed limit assumed:** A legal limit requires authority source, direction, applicable vehicle class and effective date. Planning targets (e.g. 40 km/h) are separate assumptions.
6. **Bus GPS is diagnostic only and non-representative:** Fleet traces cover instrumented buses only — never a census of two-wheelers, pedestrians or farm vehicles. Dwell filtering (`speed < 5 km/h AND stop_distance <= 30 m`) is an editable assumption.
7. **Budget priority points are committee preferences:** Hypothetical INR prices and points prioritize site reviews only — they are unrelated to prevented crashes or financial ROI.
8. **Single-operator localhost security model:** Designed for one trusted workstation on `127.0.0.1` without authentication. Networked multi-user deployment requires real auth, authorization, TLS and operational review.
9. **Tamil translation review pending:** English and Tamil catalogs cover navigation, shell, evidence labels and the standalone offline field form, and must be reviewed by a fluent speaker before field deployment.
