# Credits, Licences & Attribution

## Project origin
- Product requirements synthesized from the supplied `RURAL-SIGHT final idea (researched)(1).pdf` (credited to **Suganth**), earlier RURAL-SIGHT planning guide, and ClearCorner geometric specification.
- All fixture values (`fixtures/case.json`, `fixtures/fleet.csv`) are **synthetic**; no external crash records, government feeds, footage or model weights are redistributed here.

## Runtime dependencies & licences
| Component | Version / Spec | Licence | Redistribution notes |
|-----------|----------------|---------|----------------------|
| FastAPI | 0.168.3 | MIT | Installed via `pip` |
| SQLAlchemy | 2.1.10 | MIT | Installed via `pip` |
| Alembic | 1.20.1 | MIT | Installed via `pip` |
| Pydantic | 2.14.4 | MIT | Installed via `pip` |
| Uvicorn | 0.58.0 | BSD-3-Clause | Installed via `pip` |
| Pillow | 13.0.0 | HPND / MIT-CMU | Installed via `pip` (image validation & EXIF stripping) |
| python-multipart | 0.0.37 | Apache-2.0 | Installed via `pip` |
| React / React DOM | ^19.3.1 | MIT | Bundled in `web/dist` |
| React Router DOM | ^7.18.8 | MIT | Bundled in `web/dist` |
| Leaflet | installed via npm | BSD-2-Clause | Local vector schematic only (zero external tiles fetched) |
| System fonts | Georgia / Segoe UI / Nirmala UI / Noto Sans Tamil fallback | OS / local | Zero remote font requests |

## Optional vision environment (not bundled)
- OpenCV (`opencv-python-headless`): Apache-2.0
- Ultralytics YOLO (`ultralytics`): AGPL-3.0 or commercial — review terms before distributing weights
- ByteTrack (`ifzhang/ByteTrack`): MIT

## Reference reading (links only, no embedded content)
- IIT Madras CoERS Road Safety Hackathon 2027 — https://coers.iitm.ac.in/road-safety-hackathon-2027/
- IRC Road Safety Audit Manual (NHAI hosted)
- MoRTH Road Accidents in India 2024
- OpenStreetMap copyright & tile policy — https://www.openstreetmap.org/copyright
- Google Open Buildings — https://sites.research.google/gr/open-buildings/
- GTFS Realtime vehicle positions — https://gtfs.org/documentation/realtime/feed-entities/vehicle-positions/
- FHWA rural transition-zone speed guidance & PIARC intervention evaluation
