import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useOutletContext } from 'react-router-dom';
import {
  apiGet,
  checkHealth,
  fetchAuthMe,
  getCapabilities,
  logoutSession,
  onAuthExpired,
  pairDevice,
  setCsrfToken,
  type AuthMeResponse,
  type HealthState,
} from '../api/client';
import type { Corridor, Project, ResultEnvelope, Site } from '../api/types';
import { EvidenceDrawer } from '../components/EvidenceDrawer';
import { Header } from '../components/Header';
import { Sidebar, type CapabilitiesState } from '../components/Sidebar';
import { listProjects } from '../features/projects/api';
import { useI18n } from '../i18n';
import { listQueuedInspections, type QueuedInspection, type QueueScope } from '../offline/db';
import {
  checkOfflineReadiness,
  loadOfflineSnapshot,
  saveOfflineSnapshot,
  type OfflineReadiness,
} from '../offline/snapshot';
import { flushOfflineQueue, type SyncResult } from '../offline/sync';
import { ACTIVE_PROJECT_STORAGE_KEY, ACTIVE_SITE_STORAGE_KEY } from './navigation';

export type ProjectsState =
  | { status: 'loading' }
  | { status: 'ready'; items: Project[] }
  | { status: 'error' };

export interface AuthContextState {
  operatorKey: string;
  authenticated: boolean;
  requireAuth: boolean;
  isLoopback: boolean;
  expired: boolean;
  sessionId: string | null;
  projectId: string | null;
  role: string | null;
  expiresAt: string | null;
  logout: () => Promise<void>;
}

export interface ShellContext {
  projects: ProjectsState;
  reloadProjects: () => void;
  activeProject: Project | null;
  selectProject: (id: string) => void;
  addProject: (project: Project) => void;
  corridors: Corridor[];
  sites: Site[];
  activeSite: Site | null;
  selectSite: (id: string) => void;
  reloadSites: () => void;
  pendingSyncCount: number;
  refreshSyncQueue: () => Promise<void>;
  syncNow: () => Promise<SyncResult>;
  staleSelection: boolean;
  capabilities: CapabilitiesState;
  reloadCapabilities: () => void;
  auth: AuthContextState;
  offlineReadiness: OfflineReadiness;
  offlineRestored: { savedAt: string; expiresAt: string } | null;
}

export const useShell = (): ShellContext => useOutletContext<ShellContext>();

const HEALTH_POLL_MS = 30_000;

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    /* unavailable */
  }
}

function pendingSiteToSite(q: QueuedInspection): Site {
  const p = q.payload;
  return {
    id: q.siteId || q.requestId,
    project_id: q.projectId,
    corridor_id: String(p.corridor_id ?? ''),
    code: String(p.code ?? q.siteCode),
    name: String(p.name ?? 'Pending offline site'),
    centre_m: Number(p.centre_m ?? 0),
    feature_type: String(p.feature_type ?? 'T-junction'),
    users: Array.isArray(p.users) ? (p.users as string[]) : [],
    lat: typeof p.lat === 'number' ? p.lat : null,
    lon: typeof p.lon === 'number' ? p.lon : null,
    crs: String(p.crs ?? 'LOCAL_CHAINAGE_M'),
    origin: String(p.origin ?? 'measured'),
    source: `${String(p.source ?? 'offline')} (pending sync)`,
    notes: String(p.notes ?? ''),
    revision: 0,
  };
}

export function Shell() {
  const { t } = useI18n();
  const location = useLocation();
  const [health, setHealth] = useState<HealthState>('checking');
  const [capabilities, setCapabilities] = useState<CapabilitiesState>({ status: 'loading' });
  const [projects, setProjects] = useState<ProjectsState>({ status: 'loading' });
  const [activeId, setActiveId] = useState<string | null>(() => readStorage(ACTIVE_PROJECT_STORAGE_KEY));
  const [corridors, setCorridors] = useState<Corridor[]>([]);
  const [serverSites, setServerSites] = useState<Site[]>([]);
  const [pendingSites, setPendingSites] = useState<Site[]>([]);
  const [activeSiteId, setActiveSiteId] = useState<string | null>(() => readStorage(ACTIVE_SITE_STORAGE_KEY));
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [staleSelection, setStaleSelection] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [offlineRestored, setOfflineRestored] = useState<{ savedAt: string; expiresAt: string } | null>(null);
  const [noOfflineSnapshot, setNoOfflineSnapshot] = useState(false);
  const [swError, setSwError] = useState<string | null>(null);
  const [offlineReadiness, setOfflineReadiness] = useState<OfflineReadiness>({
    ready: false,
    shellVerified: false,
    dbAvailable: true,
    snapshotPrepared: false,
    reason: 'Checking offline readiness…',
  });

  // Auth / pairing state (Stage D).
  const [authState, setAuthState] = useState<AuthMeResponse>({
    authenticated: false,
    require_auth: false,
    is_loopback: true,
  });
  const [pairCodeInput, setPairCodeInput] = useState('');
  const [pairError, setPairError] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);

  const mainRef = useRef<HTMLElement>(null);
  const prevHealthRef = useRef<HealthState>('checking');
  const queueScopeRef = useRef<QueueScope | undefined>(undefined);
  const syncNowRef = useRef<(() => Promise<SyncResult>) | null>(null);
  const runHealthRef = useRef<(() => Promise<void>) | null>(null);

  const operatorKey = useMemo(() => {
    if (authState.authenticated && authState.project_id) {
      return `paired:${authState.project_id}:${authState.role ?? 'field_officer'}`;
    }
    return 'loopback';
  }, [authState.authenticated, authState.project_id, authState.role]);

  const activeProject = useMemo(() => {
    if (projects.status !== 'ready') return null;
    if (authState.authenticated && authState.project_id) {
      return projects.items.find((p) => p.id === authState.project_id) ?? null;
    }
    return projects.items.find((p) => p.id === activeId) ?? null;
  }, [projects, activeId, authState.authenticated, authState.project_id]);

  const queueScope: QueueScope | undefined = useMemo(() => {
    if (!activeProject) return undefined;
    return {
      projectId: activeProject.id,
      projectMode: activeProject.mode,
      operatorKey,
    };
  }, [activeProject, operatorKey]);

  queueScopeRef.current = queueScope;

  const refreshSyncQueue = useCallback(async (overrideScope?: QueueScope) => {
    const scope = overrideScope ?? queueScope;
    if (!scope?.projectId) {
      setPendingSyncCount(0);
      setPendingSites([]);
      return;
    }
    try {
      const items = await listQueuedInspections(scope);
      setPendingSyncCount(items.length);
      setPendingSites(items.filter((i) => i.entityType === 'site').map(pendingSiteToSite));
    } catch {
      setPendingSyncCount(0);
      setPendingSites([]);
    }
  }, [queueScope]);

  const sites = useMemo(() => {
    const knownIds = new Set(serverSites.map((s) => s.id));
    const knownCodes = new Set(serverSites.map((s) => s.code));
    const extra = pendingSites.filter((ps) => !knownIds.has(ps.id) && !knownCodes.has(ps.code));
    return [...serverSites, ...extra];
  }, [serverSites, pendingSites]);

  const activeSite = useMemo(
    () => sites.find((s) => s.id === activeSiteId) ?? sites[0] ?? null,
    [sites, activeSiteId],
  );

  const reloadAuth = useCallback(async (): Promise<AuthMeResponse> => {
    try {
      const me = await fetchAuthMe();
      setAuthState(me);
      setCsrfToken(me.authenticated && me.csrf_token ? me.csrf_token : null);
      if (me.authenticated && me.project_id) {
        setActiveId(me.project_id);
        writeStorage(ACTIVE_PROJECT_STORAGE_KEY, me.project_id);
      }
      return me;
    } catch {
      return { authenticated: false, require_auth: false, is_loopback: true };
    }
  }, []);

  const reloadCapabilities = useCallback(async () => {
    setCapabilities({ status: 'loading' });
    try {
      setCapabilities({ status: 'ready', data: await getCapabilities() });
    } catch {
      setCapabilities({ status: 'error' });
    }
  }, []);

  const reloadProjects = useCallback(async () => {
    setProjects({ status: 'loading' });
    try {
      const items = await listProjects();
      const visible =
        authState.authenticated && authState.project_id
          ? items.filter((p) => p.id === authState.project_id)
          : items;
      setProjects({ status: 'ready', items: visible });
      setOfflineRestored(null);
      setNoOfflineSnapshot(false);
      if (authState.authenticated && authState.project_id) {
        setActiveId(authState.project_id);
        writeStorage(ACTIVE_PROJECT_STORAGE_KEY, authState.project_id);
      } else if (!readStorage(ACTIVE_PROJECT_STORAGE_KEY) && visible.length > 0) {
        const first = visible.find((p) => p.mode === 'DEMO') ?? visible[0];
        if (first) {
          setActiveId(first.id);
          writeStorage(ACTIVE_PROJECT_STORAGE_KEY, first.id);
        }
      }
    } catch {
      // Restore compact snapshot ONLY for matching operator key & valid auth window.
      const snap = await loadOfflineSnapshot(operatorKey, readStorage(ACTIVE_PROJECT_STORAGE_KEY)).catch(() => null);
      if (snap) {
        setProjects({ status: 'ready', items: [snap.project] });
        setActiveId(snap.project.id);
        setCorridors(snap.corridors);
        setServerSites(snap.sites);
        setActiveSiteId(snap.active_site_id ?? snap.sites[0]?.id ?? null);
        setOfflineRestored({ savedAt: snap.saved_at, expiresAt: snap.expires_at });
        setNoOfflineSnapshot(false);
      } else {
        setProjects({ status: 'error' });
        setOfflineRestored(null);
        setNoOfflineSnapshot(true);
      }
    }
  }, [authState.authenticated, authState.project_id, operatorKey]);

  const reloadSites = useCallback(
    async (projId?: string | null) => {
      const pid = projId ?? activeProject?.id ?? activeId;
      if (!pid) {
        setServerSites([]);
        setCorridors([]);
        return;
      }
      try {
        const [siteRes, corRes] = await Promise.all([
          apiGet<ResultEnvelope<Site[]>>(`/projects/${pid}/sites`),
          apiGet<ResultEnvelope<Corridor[]>>(`/projects/${pid}/corridors`).catch(() => ({ data: [] as Corridor[] })),
        ]);
        setServerSites(siteRes.data);
        setCorridors(corRes.data);
        const storedSite = readStorage(ACTIVE_SITE_STORAGE_KEY);
        let chosen: string | null = null;
        if (storedSite && siteRes.data.some((s) => s.id === storedSite || s.code === storedSite)) {
          chosen = siteRes.data.find((s) => s.id === storedSite || s.code === storedSite)?.id ?? null;
        } else if (siteRes.data[0]) {
          chosen = siteRes.data[0].id;
          writeStorage(ACTIVE_SITE_STORAGE_KEY, chosen);
        }
        setActiveSiteId(chosen);
        const proj = projects.status === 'ready' ? projects.items.find((p) => p.id === pid) : null;
        if (proj) {
          await saveOfflineSnapshot(
            operatorKey,
            proj,
            corRes.data,
            siteRes.data,
            chosen,
            authState.expires_at,
          ).catch(() => {});
          const readiness = await checkOfflineReadiness(operatorKey, proj.id).catch(() => null);
          if (readiness) setOfflineReadiness(readiness);
        }
      } catch {
        const snap = await loadOfflineSnapshot(operatorKey, pid).catch(() => null);
        if (snap) {
          setServerSites(snap.sites);
          setCorridors(snap.corridors);
          setActiveSiteId(snap.active_site_id ?? snap.sites[0]?.id ?? null);
          setOfflineRestored({ savedAt: snap.saved_at, expiresAt: snap.expires_at });
        } else {
          setServerSites([]);
          setCorridors([]);
        }
      }
    },
    [activeProject?.id, activeId, projects, operatorKey, authState.expires_at],
  );

  const syncNow = useCallback(async (): Promise<SyncResult> => {
    if (!queueScope?.projectId) {
      return { synced: 0, failed: 0, conflicts: 0, authExpired: false, remaining: 0 };
    }
    setSyncing(true);
    try {
      const res = await flushOfflineQueue(queueScope);
      setPendingSyncCount(res.remaining);
      if (res.authExpired) {
        setAuthState((prev) => ({ ...prev, authenticated: false, expired: true }));
      }
      if (res.synced > 0) {
        void reloadSites(queueScope.projectId);
      }
      await refreshSyncQueue(queueScope);
      return res;
    } finally {
      setSyncing(false);
    }
  }, [queueScope, reloadSites, refreshSyncQueue]);

  const runHealthCheck = useCallback(async () => {
    setHealth((prev) => (prev === 'ok' ? prev : 'checking'));
    const next = await checkHealth();
    const recovered = prevHealthRef.current !== 'ok' && next === 'ok';
    prevHealthRef.current = next;
    setHealth(next);
    if (recovered && queueScopeRef.current?.projectId) {
      void syncNowRef.current?.();
    }
  }, []);

  syncNowRef.current = syncNow;
  runHealthRef.current = runHealthCheck;

  useEffect(() => {
    const offAuth = onAuthExpired(() => {
      setCsrfToken(null);
      setAuthState((prev) => ({ ...prev, authenticated: false, expired: true }));
    });
    const onSw = (ev: Event) => {
      const detail = (ev as CustomEvent<{ state: string; message?: string }>).detail;
      if (detail?.state === 'error') {
        setSwError(detail.message ?? 'Offline shell failed to install.');
      } else if (detail?.state === 'ready') {
        setSwError(null);
        void checkOfflineReadiness(operatorKey, activeProject?.id ?? null).then(setOfflineReadiness);
      }
    };
    window.addEventListener('rs2-sw-status', onSw);
    if (window.__rs2SwStatus?.state === 'error') {
      setSwError(window.__rs2SwStatus.message ?? 'Offline shell failed to install.');
    }
    return () => {
      offAuth();
      window.removeEventListener('rs2-sw-status', onSw);
    };
  }, [operatorKey, activeProject?.id]);

  useEffect(() => {
    void (async () => {
      await reloadAuth();
      void runHealthCheck();
      void reloadCapabilities();
      void reloadProjects();
    })();
    const timer = window.setInterval(() => void runHealthRef.current?.(), HEALTH_POLL_MS);
    const onOnline = () => {
      void runHealthRef.current?.();
      void syncNowRef.current?.();
    };
    const onFocus = () => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        void runHealthRef.current?.();
        void syncNowRef.current?.();
      }
    };
    const onVis = () => {
      if (!document.hidden && (typeof navigator === 'undefined' || navigator.onLine)) {
        void runHealthRef.current?.();
        void syncNowRef.current?.();
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatically attempt sync once when active project scope changes while server is reachable.
  const lastAutoSyncProjectRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activeProject?.id || health !== 'ok') return;
    const key = `${activeProject.id}:${operatorKey}`;
    if (lastAutoSyncProjectRef.current === key) return;
    lastAutoSyncProjectRef.current = key;
    void syncNowRef.current?.();
  }, [activeProject?.id, operatorKey, health]);

  useEffect(() => {
    void refreshSyncQueue();
  }, [refreshSyncQueue]);

  useEffect(() => {
    if (projects.status !== 'ready' || activeId === null) return;
    if (authState.authenticated && authState.project_id) return;
    if (!projects.items.some((p) => p.id === activeId)) {
      setActiveId(null);
      writeStorage(ACTIVE_PROJECT_STORAGE_KEY, null);
      setStaleSelection(true);
    }
  }, [projects, activeId, authState.authenticated, authState.project_id]);

  useEffect(() => {
    if (activeProject?.id) void reloadSites(activeProject.id);
    else {
      setServerSites([]);
      setCorridors([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, projects.status]);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen && !evidenceOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        setEvidenceOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, evidenceOpen]);

  const selectProject = useCallback(
    (id: string) => {
      if (authState.authenticated && authState.project_id && id !== authState.project_id) return;
      setActiveId(id);
      writeStorage(ACTIVE_PROJECT_STORAGE_KEY, id);
      writeStorage(ACTIVE_SITE_STORAGE_KEY, null);
      setActiveSiteId(null);
      setStaleSelection(false);
    },
    [authState.authenticated, authState.project_id],
  );

  const selectSite = useCallback((id: string) => {
    setActiveSiteId(id);
    writeStorage(ACTIVE_SITE_STORAGE_KEY, id);
  }, []);

  const addProject = useCallback(
    (project: Project) => {
      setProjects((prev) =>
        prev.status === 'ready'
          ? { status: 'ready', items: [...prev.items.filter((p) => p.id !== project.id), project] }
          : { status: 'ready', items: [project] },
      );
      selectProject(project.id);
    },
    [selectProject],
  );

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = pairCodeInput.trim();
    if (!code) return;
    setPairError(null);
    setPairingBusy(true);
    try {
      const res = await pairDevice(code);
      setPairCodeInput('');
      setCsrfToken(res.csrf_token);
      setAuthState({
        authenticated: true,
        require_auth: true,
        is_loopback: false,
        expired: false,
        session_id: res.session_id,
        project_id: res.project_id,
        role: res.role,
        csrf_token: res.csrf_token,
        expires_at: res.expires_at,
      });
      setActiveId(res.project_id);
      writeStorage(ACTIVE_PROJECT_STORAGE_KEY, res.project_id);
      await reloadProjects();
      void syncNow();
    } catch (err) {
      setPairError(err instanceof Error ? err.message : 'Pairing code rejected.');
    } finally {
      setPairingBusy(false);
    }
  };

  const handleLogout = useCallback(async () => {
    try {
      await logoutSession();
    } catch {
      /* ignore */
    }
    setCsrfToken(null);
    setAuthState((prev) => ({ ...prev, authenticated: false, expired: false, csrf_token: undefined, session_id: undefined }));
    setProjects({ status: 'loading' });
    setServerSites([]);
    setCorridors([]);
    void reloadAuth().then(() => reloadProjects());
  }, [reloadAuth, reloadProjects]);

  const authRequiredGate = Boolean(authState.require_auth && !authState.authenticated && !authState.is_loopback);

  const context: ShellContext = {
    projects,
    reloadProjects: () => void reloadProjects(),
    activeProject,
    selectProject,
    addProject,
    corridors,
    sites,
    activeSite,
    selectSite,
    reloadSites: () => void reloadSites(),
    pendingSyncCount,
    refreshSyncQueue: () => refreshSyncQueue(),
    syncNow,
    staleSelection,
    capabilities,
    reloadCapabilities: () => void reloadCapabilities(),
    auth: {
      operatorKey,
      authenticated: authState.authenticated,
      requireAuth: Boolean(authState.require_auth),
      isLoopback: Boolean(authState.is_loopback ?? true),
      expired: Boolean(authState.expired),
      sessionId: authState.session_id ?? null,
      projectId: authState.project_id ?? null,
      role: authState.role ?? null,
      expiresAt: authState.expires_at ?? null,
      logout: handleLogout,
    },
    offlineReadiness,
    offlineRestored,
  };

  return (
    <div className="app">
      <a className="skip-link" href="#main-content" onClick={() => mainRef.current?.focus()}>
        {t('skip')}
      </a>
      <Sidebar capabilities={capabilities} open={menuOpen} onNavigate={() => setMenuOpen(false)} />
      {menuOpen && (
        <div className="backdrop" aria-hidden="true" onClick={() => setMenuOpen(false)} />
      )}
      <div className="app__body">
        <Header
          activeProject={activeProject}
          sites={sites}
          activeSiteId={activeSite?.id ?? null}
          onSelectSite={selectSite}
          health={health}
          onRetryHealth={() => void runHealthCheck()}
          pendingSyncCount={pendingSyncCount}
          syncing={syncing}
          onSyncNow={() => void syncNow()}
          offlineReady={offlineReadiness.ready}
          offlineReason={offlineReadiness.reason}
          authRole={authState.authenticated ? (authState.role ?? 'field_officer') : null}
          onLogout={authState.authenticated ? () => void handleLogout() : undefined}
          menuOpen={menuOpen}
          onToggleMenu={() => setMenuOpen((o) => !o)}
          evidenceOpen={evidenceOpen}
          onToggleEvidence={() => setEvidenceOpen((o) => !o)}
        />
        {activeProject?.mode === 'DEMO' && (
          <div className="synthetic-banner" role="note">
            <span>●</span>
            <span>{t('demo.banner')}</span>
          </div>
        )}
        {swError && (
          <div className="notice notice--error" role="alert" style={{ margin: '0.5rem 1rem 0' }}>
            {swError}
          </div>
        )}
        {offlineRestored && (
          <div className="notice notice--warning" role="status" style={{ margin: '0.5rem 1rem 0' }}>
            Offline snapshot restored (saved {new Date(offlineRestored.savedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST). Pending items stay queued locally until reconnection.
          </div>
        )}
        {noOfflineSnapshot && !offlineRestored && (
          <div className="notice notice--warning" role="status" style={{ margin: '0.5rem 1rem 0' }}>
            No offline project snapshot prepared yet for this device. Connect once online to prepare your FIELD project before going offline.
          </div>
        )}
        {(authRequiredGate || authState.expired) && (
          <div className="card card--sand" style={{ margin: '0.75rem 1rem 0' }} role="region" aria-label="Device pairing">
            <h2 className="card__title" style={{ marginBottom: '0.25rem' }}>
              {authState.expired ? 'Session expired — re-pair to resume syncing' : 'Pair this device to access the field project'}
            </h2>
            <p className="muted" style={{ fontSize: '0.84rem', marginTop: 0 }}>
              Unsent offline records stay safely stored on this device. Enter the single-use pairing code issued from the laptop console.
            </p>
            {pairError && <div className="notice notice--error">{pairError}</div>}
            <form className="row-wrap" onSubmit={handlePairSubmit}>
              <input
                className="input mono"
                aria-label="Pairing code"
                style={{ width: '14rem' }}
                placeholder="XXXX-XXXX"
                autoComplete="one-time-code"
                value={pairCodeInput}
                onChange={(e) => setPairCodeInput(e.target.value)}
                required
              />
              <button type="submit" className="button button--primary button--small" disabled={pairingBusy}>
                {pairingBusy ? 'Pairing…' : 'Pair device'}
              </button>
            </form>
          </div>
        )}
        <div className="workspace-row">
          <main id="main-content" className="main" tabIndex={-1} ref={mainRef}>
            <Outlet context={context} />
          </main>
          <EvidenceDrawer
            projectId={activeProject?.id ?? null}
            sites={sites}
            activeSiteId={activeSite?.id ?? null}
            open={evidenceOpen}
            onClose={() => setEvidenceOpen(false)}
          />
        </div>
      </div>
    </div>
  );
}
