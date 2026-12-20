import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ApiError, apiGet, apiPost } from '../../api/client';
import { useShell } from '../../app/Shell';
import type { Corridor, ResultEnvelope, Site } from '../../api/types';
import { EmptyState } from '../../components/EmptyState';
import { StatusBadge } from '../../components/StatusBadge';
import { useI18n } from '../../i18n';
import { enqueueInspection, generateRequestId } from '../../offline/db';
import { googleMapsPinUrl, googleMapsSatelliteUrl, isValidWgs84 } from './geoLinks';
import { acquireBestGpsFix, classifyGpsAccuracy } from './gps';

interface SpeedDist {
  count: number;
  min_kmh: number | null;
  median_kmh: number | null;
  p85_kmh: number | null;
  max_kmh: number | null;
}

interface DashboardStats {
  mode: string;
  revision: number;
  total_corridors: number;
  total_sites: number;
  sites_with_gps: number;
  total_surveyed_locations: number;
  total_audits: number;
  verified_hazards: number;
  findings_awaiting_review?: number;
  pending_inspections: number;
  sites_without_audit: number;
  visibility_issues: number;
  visibility_layouts_saved: number;
  valid_vehicle_observations: number;
  timed_vehicle_passages?: { count: number; source: string; units: string; distribution: SpeedDist };
  tracked_video_passages?: { count: number; source: string; units: string; distribution: SpeedDist };
  unverified_legacy_video_passages?: { count: number; source: string };
  consented_journey_summaries?: { journey_count: number; speed_known_sample_count: number; source: string; units: string };
  fleet_gps_pings?: { good_ping_count: number; unique_trip_count: number; source: string; units: string; distribution: SpeedDist };
  speed_distributions: {
    video_timing_only: SpeedDist;
    tracked_video_ai?: SpeedDist;
    bus_gps_only: SpeedDist;
  };
  proposed_interventions: number;
  saved_plans: number;
  work_orders_total: number;
  work_orders_implemented: number;
  available_budget_inr: number | null;
  allocated_budget_inr: number | null;
  completed_follow_ups: number;
  reopened_follow_ups: number;
}

interface WorklistItem {
  concern_id: string;
  site_id: string;
  site_code: string;
  site_name: string;
  subject: string;
  state: string;
  origin: string;
  night_status: string;
  vulnerable_users: boolean;
  users: string[];
  tier: number;
  reason: string;
  has_gps: boolean;
  has_visibility_layout: boolean;
}

interface GapItem {
  site_id: string | null;
  site_code: string;
  site_name: string;
  gap_type: string;
  reason: string;
  recommended_action: string;
}

interface ZoneEntry {
  site_id: string;
  site_code: string;
  site_name: string;
  centre_m: number;
  zones: Record<string, { start_m: number | null; end_m: number | null; clipped: boolean; empty: boolean; interval_type: string }>;
}

interface ZonesResponse {
  direction: string;
  corridor_length_m: number;
  site_zones: ZoneEntry[];
  overlaps: { site_a: string; site_b: string; zone_a: string; zone_b: string; overlap_length_m: number }[];
  candidate_settlements?: { cluster_index: number; start_m: number; end_m: number; feature_count: number; uncertainty: string }[];
}

interface ImportPreviewResult {
  preview_id: string;
  format: string;
  valid_count: number;
  error_count: number;
  error_rows: { row: number; errors: string[] }[];
}

function formatINR(val: number | null | undefined): string {
  if (val === null || val === undefined) return 'Not set';
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(val);
}

function LeafletMapView({
  mode,
  sites,
  zones,
  lengthM,
  activeSiteId,
  pickedCoords,
  phoneFixAccuracyM,
  showZones = true,
  onSelectSite,
  onPickCoords,
  showOsmTiles,
}: {
  mode: 'DEMO' | 'FIELD';
  sites: Site[];
  zones: ZoneEntry[];
  lengthM: number;
  activeSiteId: string | null;
  pickedCoords: { lat: number; lon: number } | null;
  phoneFixAccuracyM?: number | null;
  showZones?: boolean;
  onSelectSite: (id: string) => void;
  onPickCoords?: (lat: number, lon: number) => void;
  showOsmTiles: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);

  const gpsSites = sites.filter((s) => s.lat !== null && s.lon !== null);
  const useGeographic = mode === 'FIELD' && (gpsSites.length > 0 || pickedCoords !== null || showOsmTiles);

  useEffect(() => {
    if (!containerRef.current) return;
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }
    try {
      if (useGeographic) {
        const defaultCenter: [number, number] = pickedCoords
          ? [pickedCoords.lat, pickedCoords.lon]
          : gpsSites[0] && gpsSites[0].lat !== null && gpsSites[0].lon !== null
            ? [gpsSites[0].lat, gpsSites[0].lon]
            : [11.1271, 78.6569]; // Tamil Nadu center view only (never saved as a site!)

        const map = L.map(containerRef.current, {
          center: defaultCenter,
          zoom: gpsSites.length > 0 || pickedCoords ? 14 : 7,
          zoomControl: true,
        });
        mapRef.current = map;

        if (showOsmTiles) {
          L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
          }).addTo(map);
        }

        const latLngs: [number, number][] = [];
        for (const s of gpsSites) {
          if (s.lat === null || s.lon === null) continue;
          const pt: [number, number] = [s.lat, s.lon];
          latLngs.push(pt);
          const selected = s.id === activeSiteId;
          const marker = L.circleMarker(pt, {
            radius: selected ? 10 : 8,
            color: '#fff',
            weight: 2,
            fillColor: selected ? '#4e7a54' : '#ac5832',
            fillOpacity: 1,
          }).addTo(map);
          marker.bindTooltip(`${s.code} · ${s.name}`, { permanent: true, direction: 'top', offset: [0, -8] });
          marker.on('click', () => onSelectSite(s.id));
        }

        if (pickedCoords) {
          if (phoneFixAccuracyM && phoneFixAccuracyM > 0) {
            L.circle([pickedCoords.lat, pickedCoords.lon], {
              radius: phoneFixAccuracyM,
              color: '#4e7a54',
              weight: 1.5,
              fillColor: '#4e7a54',
              fillOpacity: 0.12,
            }).addTo(map);
          }
          L.circleMarker([pickedCoords.lat, pickedCoords.lon], {
            radius: 9,
            color: '#2c2c2c',
            weight: 2,
            fillColor: '#4e7a54',
            fillOpacity: 0.75,
          }).addTo(map).bindTooltip('Selected GPS point');
          latLngs.push([pickedCoords.lat, pickedCoords.lon]);
        }

        if (latLngs.length > 1) {
          map.fitBounds(L.latLngBounds(latLngs).pad(0.25));
        }

        if (onPickCoords) {
          map.on('click', (e: L.LeafletMouseEvent) => {
            onPickCoords(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
          });
        }
      } else {
        const map = L.map(containerRef.current, {
          crs: L.CRS.Simple,
          minZoom: -4,
          maxZoom: 3,
          attributionControl: false,
          zoomControl: true,
        });
        mapRef.current = map;

        const scale = 0.1;
        const w = Math.max(lengthM, 1000) * scale;
        L.polyline([[0, 0], [0, w]], { color: '#2c2c2c', weight: 6, opacity: 0.85 }).addTo(map);
        L.polyline([[0, 0], [0, w]], { color: '#faf7f2', weight: 1.5, dashArray: '8 8' }).addTo(map);

        const colors: Record<string, string> = { approach: '#d7c8ae', transition: '#e4b363', core: '#c4714a' };
        if (showZones) {
          for (const sz of zones) {
            for (const [zName, zb] of Object.entries(sz.zones)) {
              if (zb.empty || zb.start_m === null || zb.end_m === null) continue;
              L.rectangle(
                [[-18, zb.start_m * scale], [18, zb.end_m * scale]],
                { color: colors[zName] ?? '#999', weight: 1, fillOpacity: 0.35 },
              ).addTo(map).bindTooltip(`${sz.site_code} ${zName}: ${zb.start_m.toFixed(0)}–${zb.end_m.toFixed(0)} m`);
            }
          }
        }

        for (const s of sites) {
          const x = s.centre_m * scale;
          const selected = s.id === activeSiteId;
          const marker = L.circleMarker([0, x], {
            radius: selected ? 11 : 8,
            color: selected ? '#2c2c2c' : '#ffffff',
            weight: selected ? 3 : 2,
            fillColor: selected ? '#4e7a54' : '#ac5832',
            fillOpacity: 1,
          }).addTo(map);
          marker.bindTooltip(`${s.code} · ${s.name} (${s.centre_m} m)`, { permanent: true, direction: 'top', offset: [0, -10] });
          marker.on('click', () => onSelectSite(s.id));
        }

        map.fitBounds([[-90, -40], [110, w + 40]]);
      }
    } catch {
      /* table fallback rendered below */
    }
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [useGeographic, gpsSites.length, zones, lengthM, activeSiteId, pickedCoords, phoneFixAccuracyM, showZones, showOsmTiles, onSelectSite, onPickCoords, sites]);

  return (
    <div
      ref={containerRef}
      style={{ height: '16rem', width: '100%', border: '1px solid var(--color-border)', borderRadius: '14px' }}
      aria-label={useGeographic ? 'Geographic Leaflet map with OpenStreetMap attribution' : 'Local schematic corridor map (no external tiles)'}
    />
  );
}

export function OverviewPage() {
  const { t } = useI18n();
  const { activeProject, corridors: shellCorridors, sites, activeSite, selectSite, reloadSites, pendingSyncCount, refreshSyncQueue, auth } = useShell();
  const [dashboard, setDashboard] = useState<DashboardStats | null>(null);
  const [corridors, setCorridors] = useState<Corridor[]>([]);
  const [zones, setZones] = useState<ZonesResponse | null>(null);
  const [direction, setDirection] = useState<'inbound' | 'outbound'>('inbound');
  const [worklist, setWorklist] = useState<WorklistItem[]>([]);
  const [gaps, setGaps] = useState<GapItem[]>([]);
  const [orderingRule, setOrderingRule] = useState('');
  const [sortBy, setSortBy] = useState<'tier' | 'site_code'>('tier');
  const [loading, setLoading] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string | null>(null);
  const [backendReachable, setBackendReachable] = useState(true);

  // Real GPS / OSM state (FIELD mode)
  const [showOsmTiles, setShowOsmTiles] = useState(false);
  const [showZones, setShowZones] = useState(true);
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const gpsCancelRef = useRef<(() => void) | null>(null);
  const [pickedLat, setPickedLat] = useState<string>('');
  const [pickedLon, setPickedLon] = useState<string>('');
  const [pickedAcc, setPickedAcc] = useState<string>('');
  const [phoneFix, setPhoneFix] = useState<{ lat: number; lon: number; acc: number; at: string } | null>(null);
  const [newVillage, setNewVillage] = useState('');
  const [newDistrict, setNewDistrict] = useState('');
  const [newRoadName, setNewRoadName] = useState('');

  useEffect(() => () => { gpsCancelRef.current?.(); }, []);

  // Corridor & site creation for empty FIELD projects
  const [newCorCode, setNewCorCode] = useState('C01');
  const [newCorName, setNewCorName] = useState('');
  const [newCorLen, setNewCorLen] = useState('5000');
  const [newSiteCode, setNewSiteCode] = useState('S01');
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteChainage, setNewSiteChainage] = useState('0');
  const [newSiteType, setNewSiteType] = useState('T-junction');
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Import preview state
  const [importFmt, setImportFmt] = useState<'csv' | 'geojson'>('csv');
  const [importText, setImportText] = useState('');
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);

  const loadAll = useCallback(async () => {
    if (!activeProject) return;
    setLoading(true);
    try {
      const [dashRes, corRes, scrRes] = await Promise.all([
        apiGet<ResultEnvelope<DashboardStats>>(`/projects/${activeProject.id}/dashboard`).catch(() => null),
        apiGet<ResultEnvelope<Corridor[]>>(`/projects/${activeProject.id}/corridors`),
        apiGet<ResultEnvelope<{ worklist: WorklistItem[]; needs_evidence: GapItem[]; ordering_rule: string }>>(
          `/projects/${activeProject.id}/screening`,
        ),
      ]);
      if (dashRes) setDashboard(dashRes.data);
      setCorridors(corRes.data);
      setWorklist(scrRes.data.worklist);
      setGaps(scrRes.data.needs_evidence);
      setOrderingRule(scrRes.data.ordering_rule);
      setLastRefreshedAt(new Date().toISOString());
      setBackendReachable(true);
      if (corRes.data[0]) {
        const zRes = await apiGet<ResultEnvelope<ZonesResponse>>(
          `/projects/${activeProject.id}/corridors/${corRes.data[0].id}/zones?direction=${direction}`,
        );
        setZones(zRes.data);
      } else {
        setZones(null);
      }
    } catch {
      setBackendReachable(false);
    } finally {
      setLoading(false);
    }
  }, [activeProject, direction]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, sites.length]);

  // Live SSE updates whenever backend revision changes (safe when EventSource missing in jsdom).
  useEffect(() => {
    if (!activeProject || typeof EventSource === 'undefined') return;
    const es = new EventSource(`/api/v1/projects/${activeProject.id}/stream`);
    es.addEventListener('revision', () => {
      void loadAll();
    });
    return () => {
      es.close();
    };
  }, [activeProject, loadAll]);

  const sortedWorklist = useMemo(
    () =>
      [...worklist].sort((a, b) =>
        sortBy === 'tier'
          ? a.tier - b.tier || a.site_code.localeCompare(b.site_code)
          : a.site_code.localeCompare(b.site_code) || a.tier - b.tier,
      ),
    [worklist, sortBy],
  );

  const captureBrowserGps = () => {
    setGpsError(null);
    gpsCancelRef.current?.();
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsError('Insecure context: browser GPS requires HTTPS or http://127.0.0.1. Enter coordinates manually or save without location.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus(null);
      setGpsError('Browser Geolocation API is not supported on this device. Enter coordinates manually or click the map.');
      return;
    }
    setGpsBusy(true);
    setGpsStatus('Sampling device GPS (collecting best recent fix)…');
    const { promise, cancel } = acquireBestGpsFix({
      targetAccuracyM: 10,
      maxWaitMs: 12_000,
      maxSamples: 8,
      onProgress: (best, count) => {
        const cls = classifyGpsAccuracy(best.accuracy_m);
        setGpsStatus(`Sampling GPS (${count} fix${count === 1 ? '' : 'es'}) — best ±${best.accuracy_m.toFixed(1)} m [${cls.label}]…`);
      },
    });
    gpsCancelRef.current = cancel;
    promise
      .then((best) => {
        const cls = classifyGpsAccuracy(best.accuracy_m);
        setPhoneFix({ lat: best.lat, lon: best.lon, acc: best.accuracy_m, at: best.iso });
        setPickedLat(best.lat.toFixed(6));
        setPickedLon(best.lon.toFixed(6));
        setPickedAcc(best.accuracy_m.toFixed(1));
        setGpsStatus(
          `Phone GPS fix acquired: ±${best.accuracy_m.toFixed(1)} m [${cls.label}]${best.stale ? ` (stale ${best.age_s}s)` : ''}. ` +
          'Moving the site pin marks it manual_adjusted_pin without transferring GPS accuracy.',
        );
      })
      .catch((err) => {
        setGpsStatus(null);
        const code = (err as GeolocationPositionError | undefined)?.code;
        if (code === 1) {
          setGpsError('Location permission denied. Allow location access or click the map / enter coordinates manually.');
        } else if (code === 2) {
          setGpsError('Position unavailable (no GPS signal). Move to open sky or enter coordinates manually.');
        } else if (code === 3) {
          setGpsError('Location request timed out. Retry or enter coordinates manually.');
        } else {
          setGpsError(err instanceof Error ? err.message : 'GPS capture failed.');
        }
      })
      .finally(() => {
        gpsCancelRef.current = null;
        setGpsBusy(false);
      });
  };

  async function handleCreateCorridor(e: React.FormEvent) {
    e.preventDefault();
    if (!activeProject) return;
    setMsg(null); setErrMsg(null);
    try {
      await apiPost(`/projects/${activeProject.id}/corridors`, {
        code: newCorCode,
        name: newCorName || 'Field Corridor',
        length_m: Number(newCorLen),
        origin: 'measured',
        source: 'field setup',
      });
      setMsg('Corridor added. Now capture or enter your first village/junction site.');
      reloadSites();
      void loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to create corridor.');
    }
  }

  async function handleCreateSite(e: React.FormEvent) {
    e.preventDefault();
    const targetCorridor = corridors[0] ?? shellCorridors[0];
    if (!activeProject || !targetCorridor) return;
    setMsg(null); setErrMsg(null);
    const hasLat = pickedLat.trim() !== '';
    const hasLon = pickedLon.trim() !== '';
    if (hasLat !== hasLon) {
      setErrMsg('Provide both latitude and longitude together (or leave both empty for chainage only).');
      return;
    }
    const latNum = hasLat ? Number(pickedLat) : null;
    const lonNum = hasLon ? Number(pickedLon) : null;
    if (latNum !== null && lonNum !== null && !isValidWgs84(latNum, lonNum)) {
      setErrMsg('Invalid WGS84 coordinates. Latitude must be [-90, 90] and longitude [-180, 180].');
      return;
    }
    const movedFromFix =
      phoneFix && latNum !== null && lonNum !== null
        ? Math.abs(latNum - phoneFix.lat) > 1e-6 || Math.abs(lonNum - phoneFix.lon) > 1e-6
        : false;
    const requestId = generateRequestId('site_off');
    const sitePayload: Record<string, unknown> = {
      corridor_id: targetCorridor.id,
      code: newSiteCode.trim(),
      name: newSiteName.trim() || 'Village Junction',
      centre_m: Number(newSiteChainage),
      feature_type: newSiteType,
      users: ['pedestrians', 'two-wheeler riders'],
      lat: latNum,
      lon: lonNum,
      accuracy_m: movedFromFix ? null : (pickedAcc.trim() !== '' ? Number(pickedAcc) : null),
      crs: hasLat ? 'EPSG:4326' : 'LOCAL_CHAINAGE_M',
      village: newVillage.trim() || null,
      district: newDistrict.trim() || null,
      road_name: newRoadName.trim() || null,
      location_status: hasLat ? 'confirmed' : 'awaiting_confirmation',
      location_source: !hasLat ? 'unlocated' : (movedFromFix ? 'manual_adjusted_pin' : (phoneFix ? 'device_gps' : 'manual')),
      phone_fix_lat: phoneFix?.lat ?? null,
      phone_fix_lon: phoneFix?.lon ?? null,
      phone_fix_accuracy_m: phoneFix?.acc ?? null,
      phone_fix_at: phoneFix?.at ?? null,
      origin: 'measured',
      source: hasLat ? 'browser GPS / manual map selection' : 'manual chainage entry',
    };
    try {
      const created = await apiPost<Site>(`/projects/${activeProject.id}/sites`, sitePayload, { requestId });
      setMsg(`Site ${created.code} saved to database.`);
      selectSite(created.id);
      setNewSiteName('');
      setPhoneFix(null);
      reloadSites();
      void loadAll();
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'unreachable') {
        try {
          await enqueueInspection({
            requestId,
            projectId: activeProject.id,
            projectMode: activeProject.mode,
            siteId: requestId,
            siteCode: newSiteCode.trim(),
            entityType: 'site',
            operatorKey: auth.operatorKey,
            payload: sitePayload,
            createdAt: new Date().toISOString(),
            status: 'pending',
          });
          await refreshSyncQueue();
          selectSite(requestId);
          setMsg(`Server unreachable — site ${newSiteCode.trim()} saved offline in IndexedDB (pending sync).`);
          setNewSiteName('');
          setPhoneFix(null);
        } catch (dbErr) {
          setErrMsg(dbErr instanceof Error ? dbErr.message : 'Offline storage write failed.');
        }
      } else {
        setErrMsg(err instanceof Error ? err.message : 'Failed to create site.');
      }
    }
  }

  async function handlePreviewImport() {
    if (!activeProject || !corridors[0] || !importText.trim()) return;
    setMsg(null); setErrMsg(null);
    try {
      const res = await apiPost<ResultEnvelope<ImportPreviewResult>>(
        `/projects/${activeProject.id}/imports/preview`,
        { corridor_id: corridors[0].id, format: importFmt, content: importText },
      );
      setPreview(res.data);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Preview failed.');
    }
  }

  async function handleCommitImport(allowPartial: boolean) {
    if (!activeProject || !preview) return;
    setMsg(null); setErrMsg(null);
    try {
      const res = await apiPost<ResultEnvelope<{ inserted_count: number; already_committed: boolean }>>(
        `/projects/${activeProject.id}/imports/commit`,
        { preview_id: preview.preview_id, actor_role: 'field_officer', allow_partial: allowPartial },
      );
      setMsg(
        res.data.already_committed
          ? 'Preview was already committed (no duplicates added).'
          : `Committed ${res.data.inserted_count} feature(s) as unverified local records.`,
      );
      setPreview(null);
      setImportText('');
      void loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Commit failed.');
    }
  }

  if (!activeProject) {
    return (
      <div className="page">
        <h1 className="page__title">
          Corridor <span className="title-accent">worklist</span>
        </h1>
        <EmptyState
          title={t('overview.noProjectTitle')}
          body={t('overview.noProjectBody')}
          action={<Link className="button button--primary" to="/projects">{t('overview.goToProjects')}</Link>}
        />
      </div>
    );
  }

  const cor = corridors[0] ?? shellCorridors[0];
  const pickedCoords =
    pickedLat.trim() !== '' && pickedLon.trim() !== '' && !Number.isNaN(Number(pickedLat)) && !Number.isNaN(Number(pickedLon))
      ? { lat: Number(pickedLat), lon: Number(pickedLon) }
      : null;

  return (
    <div className="page">
      <h1 className="page__title">
        Rural corridor &amp; <span className="title-accent">dashboard</span>
      </h1>
      <p className="page__lead">{t('overview.intro')}</p>

      <div className="row-wrap no-print" style={{ marginBottom: '0.85rem', fontSize: '0.82rem' }}>
        <StatusBadge tone={backendReachable ? 'success' : 'danger'}>
          {backendReachable ? 'API reachable' : 'API unreachable'}
        </StatusBadge>
        <StatusBadge tone={typeof navigator !== 'undefined' && navigator.onLine ? 'info' : 'warning'}>
          {typeof navigator !== 'undefined' && navigator.onLine ? 'Browser online' : 'Browser offline'}
        </StatusBadge>
        <StatusBadge tone={pendingSyncCount > 0 ? 'warning' : 'success'}>
          {pendingSyncCount} pending sync
        </StatusBadge>
        <span className="muted">
          Last refresh: {lastRefreshedAt ? new Date(lastRefreshedAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' }) + ' IST' : '—'}
        </span>
      </div>

      {msg && <div className="notice notice--success">{msg}</div>}
      {errMsg && <div className="notice notice--error">{errMsg}</div>}

      {/* Database-driven live KPIs — strictly separated by provenance and observation type */}
      <div className="metrics-row">
        <div className="metric-tile">
          <div className="metric-tile__label">Surveyed locations</div>
          <div className="metric-tile__value">{dashboard ? `${dashboard.total_surveyed_locations} / ${dashboard.total_sites}` : 'Unavailable'}</div>
          <div className="metric-tile__sub">{dashboard ? `${dashboard.sites_with_gps} with GPS · ${dashboard.sites_without_audit} without audit` : 'Waiting for API'}</div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Confirmed hazards</div>
          <div className="metric-tile__value">{dashboard ? dashboard.verified_hazards : 'Unavailable'}</div>
          <div className="metric-tile__sub">{dashboard ? `${dashboard.visibility_issues} visibility finding(s)` : '—'}</div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Findings awaiting review</div>
          <div className="metric-tile__value">{dashboard ? (dashboard.findings_awaiting_review ?? dashboard.pending_inspections) : 'Unavailable'}</div>
          <div className="metric-tile__sub">Reported or reopened (not site count)</div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Timed passages (manual)</div>
          <div className="metric-tile__value">{dashboard ? (dashboard.timed_vehicle_passages?.count ?? dashboard.speed_distributions.video_timing_only.count) : 'Unavailable'}</div>
          <div className="metric-tile__sub">
            Median: {dashboard?.speed_distributions.video_timing_only.median_kmh !== null && dashboard?.speed_distributions.video_timing_only.median_kmh !== undefined ? `${dashboard.speed_distributions.video_timing_only.median_kmh} km/h` : 'Unavailable'}
          </div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Tracked video passages (AI)</div>
          <div className="metric-tile__value">{dashboard ? (dashboard.tracked_video_passages?.count ?? 0) : 'Unavailable'}</div>
          <div className="metric-tile__sub">
            {dashboard?.unverified_legacy_video_passages && dashboard.unverified_legacy_video_passages.count > 0
              ? `${dashboard.unverified_legacy_video_passages.count} legacy unverified`
              : 'Local YOLO+ByteTrack only'}
          </div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Bus GPS pings (not passages)</div>
          <div className="metric-tile__value">{dashboard ? (dashboard.fleet_gps_pings?.good_ping_count ?? dashboard.speed_distributions.bus_gps_only.count) : 'Unavailable'}</div>
          <div className="metric-tile__sub">
            {dashboard?.fleet_gps_pings ? `${dashboard.fleet_gps_pings.unique_trip_count} trip(s)` : '—'} · Med: {dashboard?.speed_distributions.bus_gps_only.median_kmh !== null && dashboard?.speed_distributions.bus_gps_only.median_kmh !== undefined ? `${dashboard.speed_distributions.bus_gps_only.median_kmh} km/h` : 'Unavailable'}
          </div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Consented journeys</div>
          <div className="metric-tile__value">{dashboard ? (dashboard.consented_journey_summaries?.journey_count ?? 0) : 'Unavailable'}</div>
          <div className="metric-tile__sub">{dashboard?.consented_journey_summaries ? `${dashboard.consented_journey_summaries.speed_known_sample_count} speed-known sample(s)` : 'Foreground only'}</div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Interventions / Budget</div>
          <div className="metric-tile__value">{dashboard ? dashboard.proposed_interventions : 'Unavailable'}</div>
          <div className="metric-tile__sub">Avail: {formatINR(dashboard?.available_budget_inr)}</div>
        </div>
        <div className="metric-tile">
          <div className="metric-tile__label">Completed follow-ups</div>
          <div className="metric-tile__value">{dashboard ? dashboard.completed_follow_ups : 'Unavailable'}</div>
          <div className="metric-tile__sub">{dashboard ? `${dashboard.work_orders_implemented}/${dashboard.work_orders_total} work orders done` : '—'}</div>
        </div>
      </div>

      {cor ? (
        <section className="card" style={{ marginBottom: '1rem' }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
            <div>
              <h2 className="card__title" style={{ marginBottom: 0 }}>{cor.name}</h2>
              <p className="muted" style={{ margin: 0, fontSize: '0.84rem' }}>
                {activeProject.mode === 'FIELD'
                  ? 'Real WGS84 Leaflet map (click map to pick coordinates when OSM mode enabled; © OpenStreetMap contributors).'
                  : 'Local chainage vector schematic (synthetic demo — no external tiles, no real crash points).'}
              </p>
            </div>
            <div className="row-wrap">
              <label className="row-wrap" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={showZones} onChange={(e) => setShowZones(e.target.checked)} />
                <span>Zones</span>
              </label>
              {activeProject.mode === 'FIELD' && (
                <label className="row-wrap" style={{ fontSize: '0.82rem', cursor: 'pointer' }}>
                  <input type="checkbox" checked={showOsmTiles} onChange={(e) => setShowOsmTiles(e.target.checked)} />
                  <span>Online OSM basemap</span>
                </label>
              )}
              <div className="tabs" role="tablist" aria-label="Travel direction" style={{ marginBottom: 0 }}>
                <button type="button" role="tab" aria-selected={direction === 'inbound'} className="tab" onClick={() => setDirection('inbound')}>Inbound</button>
                <button type="button" role="tab" aria-selected={direction === 'outbound'} className="tab" onClick={() => setDirection('outbound')}>Outbound</button>
              </div>
            </div>
          </div>

          <LeafletMapView
            mode={activeProject.mode}
            sites={sites}
            zones={zones?.site_zones ?? []}
            lengthM={cor.length_m}
            activeSiteId={activeSite?.id ?? null}
            pickedCoords={pickedCoords}
            phoneFixAccuracyM={phoneFix && pickedCoords && Math.abs(pickedCoords.lat - phoneFix.lat) <= 1e-6 && Math.abs(pickedCoords.lon - phoneFix.lon) <= 1e-6 ? phoneFix.acc : null}
            showZones={showZones}
            showOsmTiles={activeProject.mode === 'FIELD' && showOsmTiles}
            onSelectSite={selectSite}
            onPickCoords={
              activeProject.mode === 'FIELD'
                ? (lat, lon) => {
                    setPickedLat(String(lat));
                    setPickedLon(String(lon));
                    setPickedAcc('');
                    setGpsStatus('Coordinates picked manually on map.');
                  }
                : undefined
            }
          />

          {zones && zones.overlaps.length > 0 && (
            <div className="notice notice--warning" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
              Overlapping candidate zones flagged for officer review: {zones.overlaps.map((o) => `${o.site_a}/${o.site_b} (${o.overlap_length_m} m)`).join(', ')}.
            </div>
          )}

          {activeSite && (
            <div className="row-wrap" style={{ marginTop: '0.9rem', justifyContent: 'space-between' }}>
              <div>
                <strong>{activeSite.code} — {activeSite.name}</strong>{' '}
                <span className="muted">
                  ({activeSite.centre_m} m · {activeSite.feature_type}
                  {activeSite.lat !== null && activeSite.lon !== null ? ` · GPS ${activeSite.lat.toFixed(5)}, ${activeSite.lon.toFixed(5)}` : ''})
                </span>
              </div>
              <div className="row-wrap">
                <Link className="button button--primary button--small" to="/junction-visibility">Junction view</Link>
                <Link className="button button--secondary button--small" to="/infrastructure-audit">Inspections</Link>
                <Link className="button button--secondary button--small" to="/speed">Speed</Link>
                <Link className="button button--secondary button--small" to="/budget-planner">Budget</Link>
                <Link className="button button--secondary button--small" to="/follow-up">Outcomes</Link>
                {activeProject.mode === 'FIELD' && activeSite.lat !== null && activeSite.lon !== null && (
                  <>
                    <a className="button button--secondary button--small" href={googleMapsPinUrl(activeSite.lat, activeSite.lon)} target="_blank" rel="noopener noreferrer" title="Shares site coordinates only with Google">
                      Google Maps pin
                    </a>
                    <a className="button button--secondary button--small" href={googleMapsSatelliteUrl(activeSite.lat, activeSite.lon)} target="_blank" rel="noopener noreferrer" title="Shares site coordinates only with Google satellite view">
                      Satellite view
                    </a>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => void navigator.clipboard?.writeText(`${activeSite.lat}, ${activeSite.lon}`)}
                    >
                      Copy coords
                    </button>
                  </>
                )}
              </div>
              {activeProject.mode === 'FIELD' && activeSite.lat !== null && activeSite.lon !== null && (
                <p className="muted" style={{ fontSize: '0.76rem', width: '100%', margin: '0.2rem 0 0' }}>
                  Opening external Google Maps shares only the decimal latitude/longitude with Google (no notes, names, or IDs). Satellite imagery is for orientation only — never infer dimensions or ClearCorner distances from it.
                </p>
              )}
            </div>
          )}
        </section>
      ) : (
        <section className="card" style={{ marginBottom: '1rem' }}>
          <h2 className="card__title">Set up your FIELD corridor</h2>
          <p className="card__subtitle">New FIELD projects start completely empty — no example data is substituted.</p>
          <form className="form" onSubmit={handleCreateCorridor}>
            <div className="form__row">
              <div className="form__field"><label className="form__label" htmlFor="cor-code">Corridor code</label><input id="cor-code" className="input" value={newCorCode} onChange={(e) => setNewCorCode(e.target.value)} required /></div>
              <div className="form__field"><label className="form__label" htmlFor="cor-name">Name</label><input id="cor-name" className="input" value={newCorName} onChange={(e) => setNewCorName(e.target.value)} required placeholder="e.g. Panchayat Link Road" /></div>
              <div className="form__field"><label className="form__label" htmlFor="cor-len">Length (m)</label><input id="cor-len" type="number" min="100" className="input" value={newCorLen} onChange={(e) => setNewCorLen(e.target.value)} required /></div>
            </div>
            <div><button type="submit" className="button button--primary">Create corridor</button></div>
          </form>
        </section>
      )}

      {cor && (activeProject.mode === 'FIELD' || sites.length === 0) && (
        <section className="card card--sand no-print" style={{ marginBottom: '1rem' }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <div>
              <h2 className="card__title" style={{ marginBottom: 0 }}>Add real village / junction site (GPS)</h2>
              <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>Capture real device GPS or enter coordinates manually. Never uses random coordinates.</p>
            </div>
            <div className="row-wrap">
              <button type="button" className="button button--sage button--small" disabled={gpsBusy} onClick={captureBrowserGps}>
                {gpsBusy ? 'Sampling GPS…' : 'Use my location'}
              </button>
              {gpsBusy && (
                <button type="button" className="button button--ghost button--small" onClick={() => gpsCancelRef.current?.()}>
                  Cancel GPS
                </button>
              )}
              <button type="button" className="button button--secondary button--small" onClick={() => setShowOsmTiles(true)}>Choose on map</button>
              <button type="button" className="button button--secondary button--small" onClick={() => { setPickedLat(''); setPickedLon(''); setPickedAcc(''); setPhoneFix(null); setGpsStatus('Will save without coordinates (awaiting location confirmation).'); }}>Save without location</button>
            </div>
          </div>
          {gpsStatus && <div className="notice notice--success">{gpsStatus}</div>}
          {gpsError && <div className="notice notice--error">{gpsError}</div>}
          <form className="form" onSubmit={handleCreateSite}>
            <div className="form__row">
              <div className="form__field"><label className="form__label" htmlFor="site-village">Village</label><input id="site-village" className="input" value={newVillage} onChange={(e) => setNewVillage(e.target.value)} placeholder="optional" /></div>
              <div className="form__field"><label className="form__label" htmlFor="site-dist">District</label><input id="site-dist" className="input" value={newDistrict} onChange={(e) => setNewDistrict(e.target.value)} placeholder="optional" /></div>
              <div className="form__field"><label className="form__label" htmlFor="site-road">Road name</label><input id="site-road" className="input" value={newRoadName} onChange={(e) => setNewRoadName(e.target.value)} placeholder="optional" /></div>
            </div>
            <div className="form__row">
              <div className="form__field"><label className="form__label" htmlFor="site-code">Site code</label><input id="site-code" className="input" value={newSiteCode} onChange={(e) => setNewSiteCode(e.target.value)} required /></div>
              <div className="form__field"><label className="form__label" htmlFor="site-name">Site name</label><input id="site-name" className="input" value={newSiteName} onChange={(e) => setNewSiteName(e.target.value)} required placeholder="e.g. Panchayat School Junction" /></div>
              <div className="form__field"><label className="form__label" htmlFor="site-type">Feature type</label><select id="site-type" className="select" value={newSiteType} onChange={(e) => setNewSiteType(e.target.value)}><option value="T-junction">T-junction</option><option value="school">School crossing</option><option value="market">Market entry</option><option value="bus_stop">Bus stop</option><option value="rural_approach">Rural approach</option></select></div>
              <div className="form__field"><label className="form__label" htmlFor="site-ch">Chainage (m)</label><input id="site-ch" type="number" min="0" max={cor.length_m} className="input" value={newSiteChainage} onChange={(e) => setNewSiteChainage(e.target.value)} required /></div>
            </div>
            <div className="form__row">
              <div className="form__field"><label className="form__label" htmlFor="site-lat">Latitude (WGS84)</label><input id="site-lat" type="number" step="any" className="input" value={pickedLat} onChange={(e) => setPickedLat(e.target.value)} placeholder="e.g. 11.127100" /></div>
              <div className="form__field"><label className="form__label" htmlFor="site-lon">Longitude (WGS84)</label><input id="site-lon" type="number" step="any" className="input" value={pickedLon} onChange={(e) => setPickedLon(e.target.value)} placeholder="e.g. 78.656900" /></div>
              <div className="form__field"><label className="form__label" htmlFor="site-acc">Accuracy (±m)</label><input id="site-acc" type="number" step="0.1" min="0" className="input" value={pickedAcc} onChange={(e) => setPickedAcc(e.target.value)} placeholder="auto from GPS" /></div>
            </div>
            <div><button type="submit" className="button button--primary">Save site to database</button></div>
          </form>
        </section>
      )}

      <div className="page__grid--wide">
        <section className="card">
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <h2 className="card__title" style={{ marginBottom: 0 }}>Inspection worklist (map-free table)</h2>
            <select aria-label="Sort worklist" className="select" style={{ width: 'auto', minHeight: '2.1rem', fontSize: '0.84rem' }} value={sortBy} onChange={(e) => setSortBy(e.target.value as 'tier' | 'site_code')}>
              <option value="tier">Sort by priority tier</option>
              <option value="site_code">Sort by site code</option>
            </select>
          </div>
          {orderingRule && <p className="muted" style={{ fontSize: '0.82rem' }}>{orderingRule}</p>}
          {loading ? (
            <p className="muted">{t('common.loading')}</p>
          ) : sortedWorklist.length === 0 ? (
            <EmptyState title="No issues queued" body="Record a real inspection or import field reports to populate the worklist." />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Site</th><th>Concern</th><th>Status</th><th>Origin / Night</th><th>Reason</th></tr></thead>
                <tbody>
                  {sortedWorklist.map((w) => (
                    <tr key={w.concern_id} className={activeSite?.id === w.site_id ? 'is-selected' : undefined} onClick={() => selectSite(w.site_id)} style={{ cursor: 'pointer' }}>
                      <td><strong>{w.site_code}</strong><div className="muted">{w.site_name}</div></td>
                      <td>{w.subject}</td>
                      <td><StatusBadge tone={w.state === 'confirmed' ? 'warning' : 'neutral'}>{w.state}</StatusBadge></td>
                      <td><StatusBadge tone={w.origin === 'simulated' ? 'demo' : 'info'}>{w.origin}</StatusBadge>{' '}<span className="muted" style={{ fontSize: '0.8rem' }}>night: {w.night_status}</span></td>
                      <td>{w.reason}{!w.has_gps && <div className="muted" style={{ fontSize: '0.78rem' }}>No GPS (optional)</div>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card card--sand">
          <h2 className="card__title">Needs evidence</h2>
          <p className="card__subtitle">Unobserved conditions are tracked separately — never treated as low risk.</p>
          {gaps.length === 0 ? (
            <p className="muted">No missing-evidence flags right now.</p>
          ) : (
            <ul className="plain-list stack" style={{ gap: '0.55rem' }}>
              {gaps.slice(0, 10).map((g, i) => (
                <li key={`${g.site_code}-${g.gap_type}-${i}`} style={{ background: '#fff', padding: '0.65rem 0.85rem', borderRadius: '14px', border: '1px solid var(--color-border)' }}>
                  <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                    <strong>{g.site_code}</strong>
                    <StatusBadge tone="warning">{g.gap_type.replaceAll('_', ' ')}</StatusBadge>
                  </div>
                  <div style={{ fontSize: '0.85rem', marginTop: '0.2rem' }}>{g.reason}</div>
                  <div className="muted" style={{ fontSize: '0.8rem' }}>Next: {g.recommended_action}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {cor && zones && zones.site_zones.length > 0 && (
        <section className="card" style={{ marginTop: '1rem' }}>
          <h2 className="card__title">Direction-aware zone bounds ({direction})</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Site</th><th>Centre (m)</th><th>Approach</th><th>Transition</th><th>Core</th></tr></thead>
              <tbody>
                {zones.site_zones.map((sz) => (
                  <tr key={sz.site_id}>
                    <td><strong>{sz.site_code}</strong> — {sz.site_name}</td>
                    <td>{sz.centre_m}</td>
                    {(['approach', 'transition', 'core'] as const).map((k) => {
                      const z = sz.zones[k];
                      return (
                        <td key={k}>
                          {z && !z.empty && z.start_m !== null && z.end_m !== null
                            ? `${z.start_m.toFixed(0)}–${z.end_m.toFixed(0)} m ${z.clipped ? '(clipped)' : ''}`
                            : 'clipped empty'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {zones.candidate_settlements && zones.candidate_settlements.length > 0 && (
            <p className="muted" style={{ fontSize: '0.82rem', marginTop: '0.6rem', marginBottom: 0 }}>
              Candidate settlement clusters (unverified fallback): {zones.candidate_settlements.map((c) => `#${c.cluster_index}: ${c.start_m}–${c.end_m} m (${c.feature_count} features)`).join(' · ')}
            </p>
          )}
        </section>
      )}

      {cor && (
        <section className="card card--sand no-print" style={{ marginTop: '1rem' }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <div>
              <h2 className="card__title" style={{ marginBottom: 0 }}>Import corridor features (CSV / GeoJSON)</h2>
              <p className="muted" style={{ margin: 0, fontSize: '0.82rem' }}>Validated preview before commit. Data only — local reports remain unverified until reviewed.</p>
            </div>
            <div className="row-wrap">
              <a className="button button--secondary button--small" href={`/api/v1/projects/${activeProject.id}/imports/template`}>Download CSV template</a>
              <select className="select" style={{ width: 'auto', minHeight: '2.1rem', fontSize: '0.84rem' }} value={importFmt} onChange={(e) => { setImportFmt(e.target.value as 'csv' | 'geojson'); setPreview(null); }}>
                <option value="csv">CSV</option>
                <option value="geojson">GeoJSON</option>
              </select>
            </div>
          </div>
          <div className="form">
            <textarea className="textarea mono" aria-label="Corridor feature import text" placeholder={importFmt === 'csv' ? 'feature_type,label,chainage_m,lat,lon,crs,origin,source\nschool,Panchayat School,2480,,,LOCAL_CHAINAGE_M,measured,field log' : '{"type":"FeatureCollection","features":[]}'} value={importText} onChange={(e) => { setImportText(e.target.value); setPreview(null); }} />
            <div className="row-wrap">
              <button type="button" className="button button--secondary button--small" onClick={() => void handlePreviewImport()} disabled={!importText.trim()}>Preview &amp; validate</button>
              {preview && preview.error_count === 0 && preview.valid_count > 0 && <button type="button" className="button button--primary button--small" onClick={() => void handleCommitImport(false)}>Commit {preview.valid_count} valid row(s)</button>}
              {preview && preview.error_count > 0 && preview.valid_count > 0 && <button type="button" className="button button--sage button--small" onClick={() => void handleCommitImport(true)}>Commit valid only ({preview.valid_count})</button>}
              {preview && preview.error_count > 0 && <a className="button button--danger button--small" href={`/api/v1/projects/${activeProject.id}/imports/${preview.preview_id}/errors`}>Download error CSV ({preview.error_count})</a>}
            </div>
            {preview && (
              <div className="notice notice--info" style={{ marginBottom: 0 }}>
                Preview <strong>{preview.preview_id}</strong>: {preview.valid_count} valid, {preview.error_count} invalid.
                {preview.error_rows.length > 0 && (
                  <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.2rem' }}>
                    {preview.error_rows.slice(0, 5).map((er, i) => <li key={i}>Row {er.row}: {er.errors.join(' ')}</li>)}
                  </ul>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
