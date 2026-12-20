# Modules

**Foundation = implemented. Every later stage is SCAFFOLDED / NOT IMPLEMENTED.**
Scaffold files hold only a purpose docstring/comment and a `TODO(stage-N)`; they are not imported,
routed or tested, and `GET /api/v1/capabilities` reports each as `available: false`.

## Stage map

| Stage | Navigation label | Key | Backend | Frontend | Test plans |
|-------|------------------|-----|---------|----------|------------|
| 0 | (Foundation: projects, health, capabilities, shell) | `projects` | `backend/app/modules/projects/` | `web/src/features/{overview,projects}/` | `backend/tests/`, `web/tests/` — **IMPLEMENTED** |
| 1 | Village map | `geography` | `backend/app/modules/geography/` | `web/src/features/geography/` | `backend/tests/modules/geography/`, `web/tests/features/geography/` |
| 2 | Junction visibility | `visibility` | `backend/app/modules/visibility/` | `web/src/features/visibility/` | `backend/tests/modules/visibility/`, `web/tests/features/visibility/` |
| 3 | Infrastructure audit | `audits` | `backend/app/modules/audits/` | `web/src/features/audits/` | `backend/tests/modules/audits/`, `web/tests/features/audits/` |
| 4 | Video speed | `video` | `backend/app/modules/video/` | `web/src/features/video/` | `backend/tests/modules/video/`, `web/tests/features/video/` |
| 5 | Bus GPS | `fleet` | `backend/app/modules/fleet/` | `web/src/features/fleet/` | `backend/tests/modules/fleet/`, `web/tests/features/fleet/` |
| 6 | Budget planner | `planning` | `backend/app/modules/planning/` | `web/src/features/planning/` | `backend/tests/modules/planning/`, `web/tests/features/planning/` |
| 7 | Follow-up | `evaluation` | `backend/app/modules/evaluation/` | `web/src/features/evaluation/` | `backend/tests/modules/evaluation/`, `web/tests/features/evaluation/` |
| 8 | Reports | `reports` | `backend/app/modules/reports/` | `web/src/features/reports/` | `backend/tests/modules/reports/`, `web/tests/features/reports/` |

Status of stages 1–8: **SCAFFOLDED / NOT IMPLEMENTED**. None may be marked complete until that stage
is explicitly started, implemented and verified.

## Reserved paths

| Path | Future stage | Purpose |
|------|--------------|---------|
| `backend/app/modules/<key>/{__init__,models,schemas,repository,service,router,calculations}.py`, `README.md` | Stage of that module | Standard module layers (same pattern as `projects`) |
| `backend/app/modules/geography/importers.py` | Stage 1 (Village map) | offline GIS importers |
| `backend/app/modules/geography/zones.py` | Stage 1 (Village map) | sensitive zones |
| `backend/app/modules/visibility/projection.py` | Stage 2 (Junction visibility) | metric projection |
| `backend/app/modules/visibility/scenarios.py` | Stage 2 (Junction visibility) | what-if scenarios |
| `backend/app/modules/audits/media.py` | Stage 3 (Infrastructure audit) | local photo storage |
| `backend/app/modules/audits/review.py` | Stage 3 (Infrastructure audit) | reviewer workflow |
| `backend/app/modules/video/detector.py` | Stage 4 (Video speed) | local detector |
| `backend/app/modules/video/tracker.py` | Stage 4 (Video speed) | tracking |
| `backend/app/modules/video/calibration.py` | Stage 4 (Video speed) | pixel-to-metre |
| `backend/app/modules/video/speed.py` | Stage 4 (Video speed) | speed + uncertainty |
| `backend/app/modules/fleet/ingest.py` | Stage 5 (Bus GPS) | GPS parsers |
| `backend/app/modules/fleet/map_matching.py` | Stage 5 (Bus GPS) | snap to roads |
| `backend/app/modules/fleet/metrics.py` | Stage 5 (Bus GPS) | segment metrics |
| `backend/app/modules/planning/constraints.py` | Stage 6 (Budget planner) | budget/policy |
| `backend/app/modules/planning/optimizer.py` | Stage 6 (Budget planner) | selection |
| `backend/app/modules/evaluation/comparisons.py` | Stage 7 (Follow-up) | before/after |
| `backend/app/modules/evaluation/uncertainty.py` | Stage 7 (Follow-up) | intervals |
| `backend/app/modules/reports/redaction.py` | Stage 8 (Reports) | personal data |
| `backend/app/modules/reports/exporters.py` | Stage 8 (Reports) | PDF/CSV to runtime/exports |
| `web/src/features/<key>/{Page.tsx,api.ts,types.ts,index.ts,README.md,components/,hooks/}` | Stage of that module | Screen, API calls, types, exports |
| `backend/tests/modules/<key>/TEST_PLAN.md`, `web/tests/features/<key>/TEST_PLAN.md` | Stage of that module | 2 normal + 2 failure cases, UNIMPLEMENTED |
| `field-form/{index.html,app.js,styles.css,README.md}` | Stage 3 (Infrastructure audit) | Standalone offline field form |
| `fixtures/{maps,visibility,audits,video,fleet,planning,evaluation}/` | Stages 1–7 | Test fixtures per stage (empty) |
| `models/README.md` | Stage 4 (Video speed) | Local model files (none downloaded) |
| `docs/DATA_DICTIONARY.md` | All stages | Field-level data dictionary (outline) |
| `docs/PRIVACY.md` | Stages 3–5, 8 | Privacy and redaction rules (outline) |
| `docs/VALIDATION.md` | Stages 2–7 | Validation evidence (outline) |
| `docs/PILOT.md` | After Stage 8 | Pilot plan (outline) |
| `docs/DEMO.md` | Each stage | Demo script (outline) |
| `scripts/package.ps1` | After Stage 8 | Offline install bundle (non-executable outline) |

## Rules for starting a stage

1. Only when explicitly requested. Install that stage's optional dependencies then, not before.
2. Add an Alembic migration for new tables; register the router in `backend/app/api/router.py`.
3. Set the module's capability to available only when its checks pass; add its frontend route and
   path to `IMPLEMENTED_MODULE_PATHS` in `web/src/app/navigation.ts`.
4. Turn the TEST_PLAN cases into real tests and relax `test_future_module_files_are_inert_scaffolds` for that module only.

## Actual file tree

Excludes generated/local folders: `.venv/`, `web/node_modules/`, `web/dist/`, `runtime/`, caches.

```
rural-sight/
├── backend/
│   ├── app/
│   │   ├── api/
│   │   │   ├── __init__.py  [IMPLEMENTED]
│   │   │   ├── health.py  [IMPLEMENTED]
│   │   │   └── router.py  [IMPLEMENTED]
│   │   ├── domain/
│   │   │   ├── __init__.py  [IMPLEMENTED]
│   │   │   ├── errors.py  [IMPLEMENTED]
│   │   │   ├── provenance.py  [IMPLEMENTED]
│   │   │   ├── types.py  [IMPLEMENTED]
│   │   │   └── units.py  [IMPLEMENTED]
│   │   ├── modules/
│   │   │   ├── audits/
│   │   │   │   ├── __init__.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calculations.py  [SCAFFOLD ONLY]
│   │   │   │   ├── media.py  [SCAFFOLD ONLY]
│   │   │   │   ├── models.py  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   ├── repository.py  [SCAFFOLD ONLY]
│   │   │   │   ├── review.py  [SCAFFOLD ONLY]
│   │   │   │   ├── router.py  [SCAFFOLD ONLY]
│   │   │   │   ├── schemas.py  [SCAFFOLD ONLY]
│   │   │   │   └── service.py  [SCAFFOLD ONLY]
│   │   │   ├── evaluation/
│   │   │   │   ├── __init__.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calculations.py  [SCAFFOLD ONLY]
│   │   │   │   ├── comparisons.py  [SCAFFOLD ONLY]
│   │   │   │   ├── models.py  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   ├── repository.py  [SCAFFOLD ONLY]
│   │   │   │   ├── router.py  [SCAFFOLD ONLY]
│   │   │   │   ├── schemas.py  [SCAFFOLD ONLY]
│   │   │   │   ├── service.py  [SCAFFOLD ONLY]
│   │   │   │   └── uncertainty.py  [SCAFFOLD ONLY]
│   │   │   ├── fleet/
│   │   │   │   ├── __init__.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calculations.py  [SCAFFOLD ONLY]
│   │   │   │   ├── ingest.py  [SCAFFOLD ONLY]
│   │   │   │   ├── map_matching.py  [SCAFFOLD ONLY]
│   │   │   │   ├── metrics.py  [SCAFFOLD ONLY]
│   │   │   │   ├── models.py  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   ├── repository.py  [SCAFFOLD ONLY]
│   │   │   │   ├── router.py  [SCAFFOLD ONLY]
│   │   │   │   ├── schemas.py  [SCAFFOLD ONLY]
│   │   │   │   └── service.py  [SCAFFOLD ONLY]
│   │   │   ├── geography/
│   │   │   │   ├── __init__.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calculations.py  [SCAFFOLD ONLY]
│   │   │   │   ├── importers.py  [SCAFFOLD ONLY]
│   │   │   │   ├── models.py  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   ├── repository.py  [SCAFFOLD ONLY]
│   │   │   │   ├── router.py  [SCAFFOLD ONLY]
│   │   │   │   ├── schemas.py  [SCAFFOLD ONLY]
│   │   │   │   ├── service.py  [SCAFFOLD ONLY]
│   │   │   │   └── zones.py  [SCAFFOLD ONLY]
│   │   │   ├── planning/
│   │   │   │   ├── __init__.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calculations.py  [SCAFFOLD ONLY]
│   │   │   │   ├── constraints.py  [SCAFFOLD ONLY]
│   │   │   │   ├── models.py  [SCAFFOLD ONLY]
│   │   │   │   ├── optimizer.py  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   ├── repository.py  [SCAFFOLD ONLY]
│   │   │   │   ├── router.py  [SCAFFOLD ONLY]
│   │   │   │   ├── schemas.py  [SCAFFOLD ONLY]
│   │   │   │   └── service.py  [SCAFFOLD ONLY]
│   │   │   ├── projects/
│   │   │   │   ├── __init__.py  [IMPLEMENTED]
│   │   │   │   ├── models.py  [IMPLEMENTED]
│   │   │   │   ├── repository.py  [IMPLEMENTED]
│   │   │   │   ├── router.py  [IMPLEMENTED]
│   │   │   │   ├── schemas.py  [IMPLEMENTED]
│   │   │   │   └── service.py  [IMPLEMENTED]
│   │   │   ├── reports/
│   │   │   │   ├── __init__.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calculations.py  [SCAFFOLD ONLY]
│   │   │   │   ├── exporters.py  [SCAFFOLD ONLY]
│   │   │   │   ├── models.py  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   ├── redaction.py  [SCAFFOLD ONLY]
│   │   │   │   ├── repository.py  [SCAFFOLD ONLY]
│   │   │   │   ├── router.py  [SCAFFOLD ONLY]
│   │   │   │   ├── schemas.py  [SCAFFOLD ONLY]
│   │   │   │   └── service.py  [SCAFFOLD ONLY]
│   │   │   ├── video/
│   │   │   │   ├── __init__.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calculations.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calibration.py  [SCAFFOLD ONLY]
│   │   │   │   ├── detector.py  [SCAFFOLD ONLY]
│   │   │   │   ├── models.py  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   ├── repository.py  [SCAFFOLD ONLY]
│   │   │   │   ├── router.py  [SCAFFOLD ONLY]
│   │   │   │   ├── schemas.py  [SCAFFOLD ONLY]
│   │   │   │   ├── service.py  [SCAFFOLD ONLY]
│   │   │   │   ├── speed.py  [SCAFFOLD ONLY]
│   │   │   │   └── tracker.py  [SCAFFOLD ONLY]
│   │   │   ├── visibility/
│   │   │   │   ├── __init__.py  [SCAFFOLD ONLY]
│   │   │   │   ├── calculations.py  [SCAFFOLD ONLY]
│   │   │   │   ├── models.py  [SCAFFOLD ONLY]
│   │   │   │   ├── projection.py  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   ├── repository.py  [SCAFFOLD ONLY]
│   │   │   │   ├── router.py  [SCAFFOLD ONLY]
│   │   │   │   ├── scenarios.py  [SCAFFOLD ONLY]
│   │   │   │   ├── schemas.py  [SCAFFOLD ONLY]
│   │   │   │   └── service.py  [SCAFFOLD ONLY]
│   │   │   └── __init__.py  [IMPLEMENTED]
│   │   ├── __init__.py  [IMPLEMENTED]
│   │   ├── config.py  [IMPLEMENTED]
│   │   ├── db.py  [IMPLEMENTED]
│   │   └── main.py  [IMPLEMENTED]
│   ├── migrations/
│   │   ├── versions/
│   │   │   └── 0001_projects.py  [IMPLEMENTED]
│   │   ├── env.py  [IMPLEMENTED]
│   │   └── script.py.mako  [IMPLEMENTED]
│   ├── tests/
│   │   ├── modules/
│   │   │   ├── audits/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── evaluation/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── fleet/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── geography/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── planning/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── reports/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── video/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   └── visibility/
│   │   │       └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   ├── __init__.py  [IMPLEMENTED]
│   │   ├── conftest.py  [IMPLEMENTED]
│   │   ├── test_health.py  [IMPLEMENTED]
│   │   ├── test_projects.py  [IMPLEMENTED]
│   │   └── test_startup.py  [IMPLEMENTED]
│   ├── alembic.ini  [IMPLEMENTED]
│   ├── pytest.ini  [IMPLEMENTED]
│   ├── requirements.in  [IMPLEMENTED]
│   └── requirements.txt  [IMPLEMENTED]
├── docs/
│   ├── API.md  [IMPLEMENTED]
│   ├── ARCHITECTURE.md  [IMPLEMENTED]
│   ├── DATA_DICTIONARY.md  [SCAFFOLD ONLY]
│   ├── DEMO.md  [SCAFFOLD ONLY]
│   ├── MODULES.md  [IMPLEMENTED]
│   ├── PILOT.md  [SCAFFOLD ONLY]
│   ├── PRIVACY.md  [SCAFFOLD ONLY]
│   ├── PROGRESS.md  [IMPLEMENTED]
│   └── VALIDATION.md  [SCAFFOLD ONLY]
├── field-form/
│   ├── app.js  [SCAFFOLD ONLY]
│   ├── index.html  [SCAFFOLD ONLY]
│   ├── README.md  [SCAFFOLD ONLY]
│   └── styles.css  [SCAFFOLD ONLY]
├── fixtures/
│   ├── audits/
│   │   └── .gitkeep  [SCAFFOLD ONLY]
│   ├── evaluation/
│   │   └── .gitkeep  [SCAFFOLD ONLY]
│   ├── fleet/
│   │   └── .gitkeep  [SCAFFOLD ONLY]
│   ├── maps/
│   │   └── .gitkeep  [SCAFFOLD ONLY]
│   ├── planning/
│   │   └── .gitkeep  [SCAFFOLD ONLY]
│   ├── video/
│   │   └── .gitkeep  [SCAFFOLD ONLY]
│   └── visibility/
│       └── .gitkeep  [SCAFFOLD ONLY]
├── models/
│   └── README.md  [SCAFFOLD ONLY]
├── scripts/
│   ├── _common.ps1  [IMPLEMENTED]
│   ├── dev.ps1  [IMPLEMENTED]
│   ├── package.ps1  [SCAFFOLD ONLY]
│   ├── setup.ps1  [IMPLEMENTED]
│   ├── start.ps1  [IMPLEMENTED]
│   └── test.ps1  [IMPLEMENTED]
├── web/
│   ├── public/
│   │   └── favicon.svg  [IMPLEMENTED]
│   ├── src/
│   │   ├── api/
│   │   │   ├── client.ts  [IMPLEMENTED]
│   │   │   └── types.ts  [IMPLEMENTED]
│   │   ├── app/
│   │   │   ├── App.tsx  [IMPLEMENTED]
│   │   │   ├── navigation.ts  [IMPLEMENTED]
│   │   │   ├── router.tsx  [IMPLEMENTED]
│   │   │   └── Shell.tsx  [IMPLEMENTED]
│   │   ├── components/
│   │   │   ├── EmptyState.tsx  [IMPLEMENTED]
│   │   │   ├── ErrorState.tsx  [IMPLEMENTED]
│   │   │   ├── Header.tsx  [IMPLEMENTED]
│   │   │   ├── Sidebar.tsx  [IMPLEMENTED]
│   │   │   └── StatusBadge.tsx  [IMPLEMENTED]
│   │   ├── features/
│   │   │   ├── audits/
│   │   │   │   ├── components/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── hooks/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── api.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── index.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── Page.tsx  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   └── types.ts  [SCAFFOLD ONLY]
│   │   │   ├── evaluation/
│   │   │   │   ├── components/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── hooks/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── api.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── index.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── Page.tsx  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   └── types.ts  [SCAFFOLD ONLY]
│   │   │   ├── fleet/
│   │   │   │   ├── components/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── hooks/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── api.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── index.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── Page.tsx  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   └── types.ts  [SCAFFOLD ONLY]
│   │   │   ├── geography/
│   │   │   │   ├── components/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── hooks/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── api.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── index.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── Page.tsx  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   └── types.ts  [SCAFFOLD ONLY]
│   │   │   ├── overview/
│   │   │   │   └── OverviewPage.tsx  [IMPLEMENTED]
│   │   │   ├── planning/
│   │   │   │   ├── components/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── hooks/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── api.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── index.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── Page.tsx  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   └── types.ts  [SCAFFOLD ONLY]
│   │   │   ├── projects/
│   │   │   │   ├── api.ts  [IMPLEMENTED]
│   │   │   │   ├── CreateProjectForm.tsx  [IMPLEMENTED]
│   │   │   │   ├── ProjectPicker.tsx  [IMPLEMENTED]
│   │   │   │   └── types.ts  [IMPLEMENTED]
│   │   │   ├── reports/
│   │   │   │   ├── components/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── hooks/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── api.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── index.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── Page.tsx  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   └── types.ts  [SCAFFOLD ONLY]
│   │   │   ├── video/
│   │   │   │   ├── components/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── hooks/
│   │   │   │   │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │   │   ├── api.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── index.ts  [SCAFFOLD ONLY]
│   │   │   │   ├── Page.tsx  [SCAFFOLD ONLY]
│   │   │   │   ├── README.md  [SCAFFOLD ONLY]
│   │   │   │   └── types.ts  [SCAFFOLD ONLY]
│   │   │   └── visibility/
│   │   │       ├── components/
│   │   │       │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │       ├── hooks/
│   │   │       │   └── .gitkeep  [SCAFFOLD ONLY]
│   │   │       ├── api.ts  [SCAFFOLD ONLY]
│   │   │       ├── index.ts  [SCAFFOLD ONLY]
│   │   │       ├── Page.tsx  [SCAFFOLD ONLY]
│   │   │       ├── README.md  [SCAFFOLD ONLY]
│   │   │       └── types.ts  [SCAFFOLD ONLY]
│   │   ├── i18n/
│   │   │   ├── en.json  [IMPLEMENTED]
│   │   │   ├── index.ts  [IMPLEMENTED]
│   │   │   └── ta.json  [IMPLEMENTED]
│   │   ├── styles/
│   │   │   ├── global.css  [IMPLEMENTED]
│   │   │   ├── layout.css  [IMPLEMENTED]
│   │   │   └── tokens.css  [IMPLEMENTED]
│   │   ├── main.tsx  [IMPLEMENTED]
│   │   └── vite-env.d.ts  [IMPLEMENTED]
│   ├── tests/
│   │   ├── features/
│   │   │   ├── audits/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── evaluation/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── fleet/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── geography/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── planning/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── reports/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   ├── video/
│   │   │   │   └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   │   └── visibility/
│   │   │       └── TEST_PLAN.md  [SCAFFOLD ONLY]
│   │   ├── helpers.tsx  [IMPLEMENTED]
│   │   ├── Projects.test.tsx  [IMPLEMENTED]
│   │   ├── setup.ts  [IMPLEMENTED]
│   │   └── Shell.test.tsx  [IMPLEMENTED]
│   ├── index.html  [IMPLEMENTED]
│   ├── package-lock.json  [IMPLEMENTED]
│   ├── package.json  [IMPLEMENTED]
│   ├── tsconfig.json  [IMPLEMENTED]
│   └── vite.config.ts  [IMPLEMENTED]
├── .editorconfig  [IMPLEMENTED]
├── .env.example  [IMPLEMENTED]
├── .gitignore  [IMPLEMENTED]
├── CREDITS.md  [IMPLEMENTED]
└── README.md  [IMPLEMENTED]
```
