# RURAL-SIGHT 2.0 — Concept Note

- **Theme:** IIT Madras CoERS Road Safety Hackathon 2027 — Theme 01: Safer Speeds on Rural Roads and Highways.
- **Problem:** Where rural village roads meet faster corridors, schoolchildren, pedestrians and two-wheeler riders often face **blocked sight lines** (parked buses, overgrown hedges, temporary stalls) alongside unmeasured approach speeds. District officers rarely have expensive sensors, continuous internet or clean crash maps.
- **Primary users:** District road engineers, field inspection officers and panchayat reviewers in rural India (English & Tamil).
- **What makes it practical:**
  1. **Zero-speed starting point:** Officers find visibility hazards (ClearCorner), record manual audits via a standalone offline HTML form, and prioritize a hard-cap INR budget with *zero* GPS or video data required.
  2. **Strict evidence discipline:** Every number carries origin (`measured`, `simulated`, `assumed`, `cited`), method, units, limitations and revision history. DEMO and FIELD projects never mix.
  3. **Optional modular speed evidence:** Separate calibrated timing calculation (+ optional local CPU detector adapter) and optional bus GPS CSV with dwell filtering, never confused with a traffic census.
  4. **Transparent governance:** Hard-cap INR budget solver + human-reviewed finding state machine + separate before/after evaluation preventing misleading combined claims.
- **Cost & deployment:** Runs offline on one standard Windows laptop with zero mandatory paid APIs, GPUs, Docker or external tile servers. Core runtime requires Python + SQLite + compiled static React assets.
- **Honest limits:** See [LIMITATIONS.md](LIMITATIONS.md). No crash probabilities, no “safe to cross” verdicts, no plate OCR, no lives-saved claims.
