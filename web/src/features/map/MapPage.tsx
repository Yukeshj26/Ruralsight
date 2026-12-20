import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ApiError, apiGet, apiPost } from '../../api/client';
import type { Corridor, ResultEnvelope, Site } from '../../api/types';
import { useShell } from '../../app/Shell';
import { EmptyState } from '../../components/EmptyState';
import { PinIcon } from '../../components/Icons';
import { enqueueInspection, generateRequestId } from '../../offline/db';
import { googleMapsPinUrl, googleMapsSatelliteUrl, isValidWgs84 } from '../overview/geoLinks';
import { acquireBestGpsFix, classifyGpsAccuracy } from '../overview/gps';

interface FindingSummary {
  id: string;
  site_id: string;
  subject: string;
  state: string;
}

interface ImportPreviewResult {
  preview_id: string;
  format: string;
  valid_count: number;
  error_count: number;
  error_rows: { row: number; errors: string[] }[];
}

export function MapPage() {
  const { activeProject, corridors: shellCorridors, sites, activeSite, selectSite, reloadSites, refreshSyncQueue, auth } = useShell();
  const [corridors, setCorridors] = useState<Corridor[]>([]);
  const [findings, setFindings] = useState<FindingSummary[]>([]);
  const [search, setSearch] = useState('');
  const [issueFilter, setIssueFilter] = useState<'all' | 'with_findings' | 'gps_only'>('all');
  const [showOsmTiles, setShowOsmTiles] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [showAddSite, setShowAddSite] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // GPS state
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsMsg, setGpsMsg] = useState<string | null>(null);
  const [gpsErr, setGpsErr] = useState<string | null>(null);
  const gpsCancelRef = useRef<(() => void) | null>(null);
  const [phoneFix, setPhoneFix] = useState<{ lat: number; lon: number; acc: number; at: string } | null>(null);

  // Add corridor / site form
  const [newCorName, setNewCorName] = useState('');
  const [newCorLen, setNewCorLen] = useState('5000');
  const [newSiteCode, setNewSiteCode] = useState('S01');
  const [newSiteName, setNewSiteName] = useState('');
  const [newSiteType, setNewSiteType] = useState('T-junction');
  const [newSiteChainage, setNewSiteChainage] = useState('0');
  const [pickedLat, setPickedLat] = useState('');
  const [pickedLon, setPickedLon] = useState('');
  const [pickedAcc, setPickedAcc] = useState('');
  const [newVillage, setNewVillage] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Optional import
  const [importFmt, setImportFmt] = useState<'csv' | 'geojson'>('csv');
  const [importText, setImportText] = useState('');
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => () => { gpsCancelRef.current?.(); }, []);

  const loadMeta = useCallback(async () => {
    if (!activeProject) return;
    try {
      const [corRes, fRes] = await Promise.all([
        apiGet<ResultEnvelope<Corridor[]>>(`/projects/${activeProject.id}/corridors`),
        apiGet<ResultEnvelope<FindingSummary[]>>(`/projects/${activeProject.id}/findings`).catch(() => ({ data: [] as FindingSummary[] })),
      ]);
      setCorridors(corRes.data);
      setFindings(fRes.data);
    } catch {
      /* keep offline state */
    }
  }, [activeProject]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta, sites.length]);

  const findingsBySite = useMemo(() => {
    const map = new Map<string, FindingSummary[]>();
    for (const f of findings) {
      const list = map.get(f.site_id) ?? [];
      list.push(f);
      map.set(f.site_id, list);
    }
    return map;
  }, [findings]);

  const filteredSites = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sites.filter((s) => {
      if (issueFilter === 'with_findings' && !findingsBySite.has(s.id)) return false;
      if (issueFilter === 'gps_only' && (s.lat === null || s.lon === null)) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.code.toLowerCase().includes(q) ||
        (s.feature_type ?? '').toLowerCase().includes(q)
      );
    });
  }, [sites, search, issueFilter, findingsBySite]);

  const gpsSites = useMemo(() => filteredSites.filter((s) => s.lat !== null && s.lon !== null), [filteredSites]);

  const selectedSite = useMemo(() => {
    const id = selectedId ?? activeSite?.id ?? null;
    if (!id) return null;
    return sites.find((s) => s.id === id) ?? null;
  }, [selectedId, activeSite?.id, sites]);

  const pickedCoords =
    pickedLat.trim() !== '' && pickedLon.trim() !== '' && Number.isFinite(Number(pickedLat)) && Number.isFinite(Number(pickedLon))
      ? { lat: Number(pickedLat), lon: Number(pickedLon) }
      : null;

  useEffect(() => {
    if (!mapContainerRef.current || !activeProject) return;
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
    }
    try {
      const defaultCenter: [number, number] = pickedCoords
        ? [pickedCoords.lat, pickedCoords.lon]
        : gpsSites[0] && gpsSites[0].lat !== null && gpsSites[0].lon !== null
          ? [gpsSites[0].lat, gpsSites[0].lon]
          : [11.1271, 78.6569];

      const map = L.map(mapContainerRef.current, {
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

      const bounds: [number, number][] = [];
      for (const s of gpsSites) {
        if (s.lat === null || s.lon === null) continue;
        const pt: [number, number] = [s.lat, s.lon];
        bounds.push(pt);
        const isSel = selectedSite?.id === s.id;
        const hasIssue = findingsBySite.has(s.id);
        const marker = L.circleMarker(pt, {
          radius: isSel ? 11 : 8,
          color: '#fff',
          weight: 2,
          fillColor: isSel ? '#4e7a54' : hasIssue ? '#ac5832' : '#2c2c2c',
          fillOpacity: 1,
        }).addTo(map);
        marker.bindTooltip(s.name, { direction: 'top', offset: [0, -8] });
        marker.on('click', () => {
          setSelectedId(s.id);
          selectSite(s.id);
        });
      }

      if (pickedCoords) {
        if (phoneFix && Math.abs(pickedCoords.lat - phoneFix.lat) <= 1e-6 && Math.abs(pickedCoords.lon - phoneFix.lon) <= 1e-6 && phoneFix.acc > 0) {
          L.circle([pickedCoords.lat, pickedCoords.lon], {
            radius: phoneFix.acc,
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
          fillOpacity: 0.85,
        }).addTo(map).bindTooltip('Selected point');
        bounds.push([pickedCoords.lat, pickedCoords.lon]);
      }

      if (bounds.length > 1) {
        map.fitBounds(L.latLngBounds(bounds).pad(0.25));
      }

      if (showAddSite) {
        map.on('click', (e: L.LeafletMouseEvent) => {
          setPickedLat(e.latlng.lat.toFixed(6));
          setPickedLon(e.latlng.lng.toFixed(6));
          setPickedAcc('');
          setGpsMsg('Pin placed manually on map.');
        });
      }
    } catch {
      /* offline list fallback shown below */
    }
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [activeProject, gpsSites, pickedCoords, phoneFix, showOsmTiles, selectedSite?.id, findingsBySite, selectSite, showAddSite]);

  const captureGps = () => {
    setGpsErr(null);
    gpsCancelRef.current?.();
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsErr('GPS requires HTTPS or http://127.0.0.1.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsErr('Location is unavailable on this device.');
      return;
    }
    setGpsBusy(true);
    setGpsMsg('Finding your location…');
    const { promise, cancel } = acquireBestGpsFix({
      targetAccuracyM: 10,
      maxWaitMs: 12_000,
      maxSamples: 8,
      onProgress: (best) => {
        const cls = classifyGpsAccuracy(best.accuracy_m);
        setGpsMsg(`GPS ±${best.accuracy_m.toFixed(0)} m (${cls.label})…`);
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
        setGpsMsg(
          best.accuracy_m > 20
            ? `Location accuracy is low (±${best.accuracy_m.toFixed(0)} m). Adjust pin manually if needed.`
            : `Location captured (±${best.accuracy_m.toFixed(0)} m · ${cls.label}).`,
        );
        mapRef.current?.setView([best.lat, best.lon], 16);
      })
      .catch((err) => {
        setGpsMsg(null);
        const code = (err as GeolocationPositionError | undefined)?.code;
        setGpsErr(
          code === 1
            ? 'Location permission denied.'
            : code === 2
              ? 'Position unavailable. Move outdoors and retry.'
              : 'Location request timed out. Retry.',
        );
      })
      .finally(() => {
        gpsCancelRef.current = null;
        setGpsBusy(false);
      });
  };

  const handleCreateCorridorAndSite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    setMsg(null);
    setErrMsg(null);

    const hasLat = pickedLat.trim() !== '';
    const hasLon = pickedLon.trim() !== '';
    if (hasLat !== hasLon) {
      setErrMsg('Enter both latitude and longitude, or leave both blank.');
      return;
    }
    const latNum = hasLat ? Number(pickedLat) : null;
    const lonNum = hasLon ? Number(pickedLon) : null;
    if (latNum !== null && lonNum !== null && !isValidWgs84(latNum, lonNum)) {
      setErrMsg('Enter valid WGS84 coordinates.');
      return;
    }

    let targetCorridor = corridors[0] ?? shellCorridors[0];
    if (!targetCorridor) {
      try {
        targetCorridor = await apiPost<Corridor>(`/projects/${activeProject.id}/corridors`, {
          code: 'C01',
          name: newCorName.trim() || 'Primary Corridor',
          length_m: Math.max(100, Number(newCorLen) || 5000),
          origin: 'measured',
          source: 'field setup',
        });
      } catch (err) {
        setErrMsg(err instanceof Error ? err.message : 'Could not create corridor.');
        return;
      }
    }

    const movedFromFix =
      phoneFix && latNum !== null && lonNum !== null
        ? Math.abs(latNum - phoneFix.lat) > 1e-6 || Math.abs(lonNum - phoneFix.lon) > 1e-6
        : false;
    const requestId = generateRequestId('site_off');
    const sitePayload: Record<string, unknown> = {
      corridor_id: targetCorridor.id,
      code: newSiteCode.trim() || `S${sites.length + 1}`,
      name: newSiteName.trim() || 'Road location',
      centre_m: Number(newSiteChainage) || 0,
      feature_type: newSiteType,
      users: ['pedestrians', 'two-wheeler riders'],
      lat: latNum,
      lon: lonNum,
      accuracy_m: movedFromFix ? null : (pickedAcc.trim() !== '' ? Number(pickedAcc) : null),
      crs: hasLat ? 'EPSG:4326' : 'LOCAL_CHAINAGE_M',
      village: newVillage.trim() || null,
      location_status: hasLat ? 'confirmed' : 'awaiting_confirmation',
      location_source: !hasLat ? 'unlocated' : (movedFromFix ? 'manual_adjusted_pin' : (phoneFix ? 'device_gps' : 'manual')),
      phone_fix_lat: phoneFix?.lat ?? null,
      phone_fix_lon: phoneFix?.lon ?? null,
      phone_fix_accuracy_m: phoneFix?.acc ?? null,
      phone_fix_at: phoneFix?.at ?? null,
      origin: 'measured',
      source: hasLat ? 'browser GPS / manual map selection' : 'manual entry',
    };

    try {
      const created = await apiPost<Site>(`/projects/${activeProject.id}/sites`, sitePayload, { requestId });
      setMsg('Location saved.');
      setSelectedId(created.id);
      selectSite(created.id);
      setNewSiteName('');
      setPhoneFix(null);
      setShowAddSite(false);
      reloadSites();
      void loadMeta();
    } catch (err) {
      if (err instanceof ApiError && err.kind === 'unreachable') {
        try {
          await enqueueInspection({
            requestId,
            projectId: activeProject.id,
            projectMode: activeProject.mode,
            siteId: requestId,
            siteCode: String(sitePayload.code),
            entityType: 'site',
            operatorKey: auth.operatorKey,
            payload: sitePayload,
            createdAt: new Date().toISOString(),
            status: 'pending',
          });
          await refreshSyncQueue();
          selectSite(requestId);
          setMsg('Saved offline. Will sync when connected.');
          setNewSiteName('');
          setPhoneFix(null);
          setShowAddSite(false);
        } catch (dbErr) {
          setErrMsg(dbErr instanceof Error ? dbErr.message : 'Could not save offline.');
        }
      } else {
        setErrMsg(err instanceof Error ? err.message : 'Could not save location.');
      }
    }
  };

  const handlePreviewImport = async () => {
    const cor = corridors[0] ?? shellCorridors[0];
    if (!activeProject || !cor || !importText.trim()) return;
    setErrMsg(null);
    try {
      const res = await apiPost<ResultEnvelope<ImportPreviewResult>>(
        `/projects/${activeProject.id}/imports/preview`,
        { corridor_id: cor.id, format: importFmt, content: importText },
      );
      setPreview(res.data);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Preview failed.');
    }
  };

  const handleCommitImport = async () => {
    if (!activeProject || !preview) return;
    try {
      const res = await apiPost<ResultEnvelope<{ inserted_count: number }>>(
        `/projects/${activeProject.id}/imports/commit`,
        { preview_id: preview.preview_id, actor_role: 'field_officer', allow_partial: true },
      );
      setMsg(`Imported ${res.data.inserted_count} location(s).`);
      setPreview(null);
      setImportText('');
      void loadMeta();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Import failed.');
    }
  };

  if (!activeProject) {
    return (
      <div className="page page--narrow">
        <h1 className="page__title">Map</h1>
        <EmptyState
          title="No projects available"
          body="Create a project to view and add road locations."
          action={<Link className="button button--primary" to="/settings">Create a project</Link>}
        />
      </div>
    );
  }

  const cor = corridors[0] ?? shellCorridors[0];
  const selectedFindings = selectedSite ? (findingsBySite.get(selectedSite.id) ?? []) : [];

  return (
    <div className="page page--map">
      <div className="map-toolbar">
        <input
          type="search"
          className="input map-search"
          aria-label="Search locations"
          placeholder="Search locations…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <button type="button" className="button button--secondary button--small" disabled={gpsBusy} onClick={captureGps}>
          {gpsBusy ? 'Locating…' : 'My location'}
        </button>
        <button
          type="button"
          className="button button--primary button--small"
          onClick={() => {
            setShowAddSite((v) => !v);
            setShowFilters(false);
          }}
        >
          {showAddSite ? 'Close' : 'Add site'}
        </button>
        <button
          type="button"
          className="button button--ghost button--small"
          aria-expanded={showFilters}
          onClick={() => {
            setShowFilters((v) => !v);
            setShowAddSite(false);
          }}
        >
          Filters
        </button>
      </div>

      {msg && <div className="notice notice--success" style={{ marginBottom: '0.5rem' }}>{msg}</div>}
      {errMsg && <div className="notice notice--error" style={{ marginBottom: '0.5rem' }}>{errMsg}</div>}
      {gpsMsg && <div className="notice notice--info" style={{ marginBottom: '0.5rem' }}>{gpsMsg}</div>}
      {gpsErr && <div className="notice notice--error" style={{ marginBottom: '0.5rem' }}>{gpsErr}</div>}

      {showFilters && (
        <section className="card card--sand" style={{ marginBottom: '0.75rem', padding: '1rem' }}>
          <div className="row-wrap" style={{ justifyContent: 'space-between', marginBottom: '0.75rem' }}>
            <div className="row-wrap">
              <select
                className="select"
                aria-label="Filter locations"
                style={{ width: 'auto', minHeight: '2.25rem' }}
                value={issueFilter}
                onChange={(e) => setIssueFilter(e.target.value as 'all' | 'with_findings' | 'gps_only')}
              >
                <option value="all">All locations ({sites.length})</option>
                <option value="with_findings">With findings</option>
                <option value="gps_only">With GPS only</option>
              </select>
              <label className="row-wrap" style={{ fontSize: '0.86rem', cursor: 'pointer' }}>
                <input type="checkbox" checked={showOsmTiles} onChange={(e) => setShowOsmTiles(e.target.checked)} />
                <span>Map tiles (online)</span>
              </label>
            </div>
          </div>

          {filteredSites.length > 0 && (
            <div className="table-wrap" style={{ maxHeight: '10rem', overflowY: 'auto', marginBottom: '0.75rem' }}>
              <table className="table">
                <tbody>
                  {filteredSites.map((s) => (
                    <tr
                      key={s.id}
                      className={selectedSite?.id === s.id ? 'is-selected' : undefined}
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        setSelectedId(s.id);
                        selectSite(s.id);
                        if (s.lat !== null && s.lon !== null) mapRef.current?.setView([s.lat, s.lon], 16);
                        setShowFilters(false);
                      }}
                    >
                      <td><strong>{s.name}</strong></td>
                      <td className="muted">{s.feature_type}</td>
                      <td className="muted">{s.lat !== null ? `${s.lat.toFixed(4)}, ${s.lon?.toFixed(4)}` : 'No GPS'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {cor && (
            <details className="disclosure">
              <summary className="disclosure__summary">Import CSV or GeoJSON</summary>
              <div className="disclosure__body stack" style={{ gap: '0.5rem' }}>
                <div className="row-wrap">
                  <select className="select" style={{ width: 'auto', minHeight: '2.2rem' }} value={importFmt} onChange={(e) => { setImportFmt(e.target.value as 'csv' | 'geojson'); setPreview(null); }}>
                    <option value="csv">CSV</option>
                    <option value="geojson">GeoJSON</option>
                  </select>
                  <a className="button button--secondary button--small" href={`/api/v1/projects/${activeProject.id}/imports/template`}>Template</a>
                </div>
                <textarea className="textarea mono" value={importText} onChange={(e) => { setImportText(e.target.value); setPreview(null); }} placeholder="Paste CSV or GeoJSON" />
                <div className="row-wrap">
                  <button type="button" className="button button--secondary button--small" disabled={!importText.trim()} onClick={() => void handlePreviewImport()}>Validate</button>
                  {preview && preview.valid_count > 0 && (
                    <button type="button" className="button button--primary button--small" onClick={() => void handleCommitImport()}>
                      Import {preview.valid_count}
                    </button>
                  )}
                </div>
              </div>
            </details>
          )}
        </section>
      )}

      {showAddSite && (
        <section className="card" style={{ marginBottom: '0.75rem', padding: '1rem' }}>
          <form className="form" style={{ gap: '0.75rem' }} onSubmit={handleCreateCorridorAndSite}>
            {!cor && (
              <div className="form__row">
                <div className="form__field">
                  <label className="form__label" htmlFor="map-cor-name">Road / corridor name</label>
                  <input id="map-cor-name" className="input" value={newCorName} onChange={(e) => setNewCorName(e.target.value)} placeholder="e.g. Panchayat Link Road" required />
                </div>
                <div className="form__field">
                  <label className="form__label" htmlFor="map-cor-len">Length (m)</label>
                  <input id="map-cor-len" type="number" min="100" className="input" value={newCorLen} onChange={(e) => setNewCorLen(e.target.value)} required />
                </div>
              </div>
            )}
            <div className="form__row">
              <div className="form__field">
                <label className="form__label" htmlFor="map-site-name">Location name</label>
                <input id="map-site-name" className="input" value={newSiteName} onChange={(e) => setNewSiteName(e.target.value)} placeholder="e.g. School Junction" required />
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="map-site-type">Type</label>
                <select id="map-site-type" className="select" value={newSiteType} onChange={(e) => setNewSiteType(e.target.value)}>
                  <option value="T-junction">Junction</option>
                  <option value="school">School zone</option>
                  <option value="market">Market entry</option>
                  <option value="bus_stop">Bus stop</option>
                  <option value="rural_approach">Road section</option>
                </select>
              </div>
              <div className="form__field">
                <label className="form__label" htmlFor="map-site-code">Code</label>
                <input id="map-site-code" className="input" value={newSiteCode} onChange={(e) => setNewSiteCode(e.target.value)} required />
              </div>
            </div>
            <details className="disclosure">
              <summary className="disclosure__summary">Coordinates &amp; details (tap map or use GPS)</summary>
              <div className="disclosure__body">
                <div className="form__row">
                  <div className="form__field">
                    <label className="form__label" htmlFor="map-lat">Latitude</label>
                    <input id="map-lat" type="number" step="any" className="input" value={pickedLat} onChange={(e) => setPickedLat(e.target.value)} placeholder="optional" />
                  </div>
                  <div className="form__field">
                    <label className="form__label" htmlFor="map-lon">Longitude</label>
                    <input id="map-lon" type="number" step="any" className="input" value={pickedLon} onChange={(e) => setPickedLon(e.target.value)} placeholder="optional" />
                  </div>
                  <div className="form__field">
                    <label className="form__label" htmlFor="map-village">Village</label>
                    <input id="map-village" className="input" value={newVillage} onChange={(e) => setNewVillage(e.target.value)} placeholder="optional" />
                  </div>
                  <div className="form__field">
                    <label className="form__label" htmlFor="map-ch">Distance (m)</label>
                    <input id="map-ch" type="number" min="0" className="input" value={newSiteChainage} onChange={(e) => setNewSiteChainage(e.target.value)} />
                  </div>
                </div>
              </div>
            </details>
            <div className="row-wrap">
              <button type="submit" className="button button--primary button--small">Save location</button>
              <button type="button" className="button button--secondary button--small" disabled={gpsBusy} onClick={captureGps}>Use GPS</button>
              <button type="button" className="button button--ghost button--small" onClick={() => setShowAddSite(false)}>Cancel</button>
            </div>
          </form>
        </section>
      )}

      <div className="map-shell">
        <div ref={mapContainerRef} className="map-canvas" aria-label="Interactive road map" />

        {selectedSite && !showAddSite && (
          <aside className="map-sheet" aria-label="Selected location">
            <div className="row-wrap" style={{ justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.35rem' }}>
              <div style={{ minWidth: 0 }}>
                <strong style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                  <PinIcon size={16} />
                  <span>{selectedSite.name}</span>
                </strong>
                <div className="muted" style={{ fontSize: '0.82rem' }}>
                  {selectedSite.feature_type}
                  {selectedSite.lat !== null && selectedSite.lon !== null
                    ? ` · ${selectedSite.lat.toFixed(5)}, ${selectedSite.lon.toFixed(5)}`
                    : ' · No GPS coordinates'}
                </div>
              </div>
              <button
                type="button"
                className="button button--ghost button--small"
                aria-label="Close details"
                onClick={() => setSelectedId(null)}
              >
                ×
              </button>
            </div>

            {selectedFindings.length > 0 ? (
              <p style={{ fontSize: '0.88rem', margin: '0.35rem 0 0.75rem' }}>
                Latest issue: <strong>{selectedFindings[0]!.subject}</strong> ({selectedFindings[0]!.state})
              </p>
            ) : (
              <p className="muted" style={{ fontSize: '0.84rem', margin: '0.35rem 0 0.75rem' }}>
                No inspections yet for this location.
              </p>
            )}

            <div className="row-wrap">
              <Link className="button button--primary button--small" to="/inspect" onClick={() => selectSite(selectedSite.id)}>
                Start inspection
              </Link>
              <Link className="button button--secondary button--small" to="/analysis?tab=visibility" onClick={() => selectSite(selectedSite.id)}>
                View details
              </Link>
              {selectedSite.lat !== null && selectedSite.lon !== null && (
                <a
                  className="button button--ghost button--small"
                  href={googleMapsPinUrl(selectedSite.lat, selectedSite.lon)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open in Maps
                </a>
              )}
              {selectedSite.lat !== null && selectedSite.lon !== null && (
                <a
                  className="button button--ghost button--small"
                  href={googleMapsSatelliteUrl(selectedSite.lat, selectedSite.lon)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Satellite
                </a>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
