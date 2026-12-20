// Versioned offline operator/project/corridor/sites snapshot & shell readiness verification (Stage B).
import type { Corridor, Project, Site } from '../api/types';
import { getMeta, isDurableStorageAvailable, setMeta } from './db';

export interface OfflineSnapshot {
  schema_version: 'rs2-offline-snapshot-1';
  operator_key: string;
  project: Project;
  corridors: Corridor[];
  sites: Site[];
  active_site_id: string | null;
  saved_at: string;
  expires_at: string;
}

export interface OfflineReadiness {
  ready: boolean;
  shellVerified: boolean;
  dbAvailable: boolean;
  snapshotPrepared: boolean;
  reason: string;
  snapshotSavedAt?: string;
}

const DEFAULT_SNAPSHOT_TTL_MS = 24 * 3600 * 1000;

function snapshotKey(operatorKey: string, projectId: string): string {
  return `snapshot:${operatorKey}:${projectId}`;
}

export function activeSnapshotPointerKey(operatorKey: string): string {
  return `snapshot_active:${operatorKey}`;
}

export async function saveOfflineSnapshot(
  operatorKey: string,
  project: Project,
  corridors: Corridor[],
  sites: Site[],
  activeSiteId: string | null,
  expiresAtIso?: string,
): Promise<OfflineSnapshot> {
  const savedAt = new Date().toISOString();
  const expiresAt = expiresAtIso ?? new Date(Date.now() + DEFAULT_SNAPSHOT_TTL_MS).toISOString();
  const snap: OfflineSnapshot = {
    schema_version: 'rs2-offline-snapshot-1',
    operator_key: operatorKey,
    project,
    corridors,
    sites,
    active_site_id: activeSiteId,
    saved_at: savedAt,
    expires_at: expiresAt,
  };
  await setMeta(snapshotKey(operatorKey, project.id), snap);
  await setMeta(activeSnapshotPointerKey(operatorKey), project.id);
  return snap;
}

/** Restore an operator's snapshot ONLY if operator_key matches and local authorization has not expired. */
export async function loadOfflineSnapshot(
  operatorKey: string,
  preferredProjectId?: string | null,
): Promise<OfflineSnapshot | null> {
  const pid = preferredProjectId ?? (await getMeta<string>(activeSnapshotPointerKey(operatorKey)));
  if (!pid) return null;
  const snap = await getMeta<OfflineSnapshot>(snapshotKey(operatorKey, pid));
  if (!snap || snap.schema_version !== 'rs2-offline-snapshot-1') return null;
  if (snap.operator_key !== operatorKey) return null;
  if (Date.parse(snap.expires_at) < Date.now()) return null;
  return snap;
}

export async function verifyServiceWorkerShell(): Promise<{ ok: boolean; detail: string }> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return { ok: false, detail: 'Service worker unsupported in this browser.' };
  }
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sw = reg?.active;
    if (!sw) return { ok: false, detail: 'Service worker is not active yet.' };
    const result = await new Promise<{ ok: boolean; cachedCount?: number; missing?: string[]; error?: string }>(
      (resolve, reject) => {
        const ch = new MessageChannel();
        const timer = window.setTimeout(() => reject(new Error('SW verification timed out')), 4000);
        ch.port1.onmessage = (ev) => {
          window.clearTimeout(timer);
          resolve(ev.data as { ok: boolean; cachedCount?: number; missing?: string[]; error?: string });
        };
        sw.postMessage({ type: 'RS2_VERIFY_SHELL' }, [ch.port2]);
      },
    );
    if (!result.ok) {
      return {
        ok: false,
        detail: result.error || `Missing cached shell assets: ${(result.missing ?? []).join(', ') || 'index.html'}`,
      };
    }
    return { ok: true, detail: `Cached ${result.cachedCount ?? 0} shell assets.` };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : 'Shell verification failed.' };
  }
}

/** Mark "Ready offline" ONLY after verifying shell cache, IndexedDB, AND prepared project snapshot. */
export async function checkOfflineReadiness(
  operatorKey: string,
  projectId: string | null,
): Promise<OfflineReadiness> {
  const dbAvailable = isDurableStorageAvailable();
  if (!dbAvailable) {
    return {
      ready: false,
      shellVerified: false,
      dbAvailable: false,
      snapshotPrepared: false,
      reason: 'IndexedDB storage unavailable in this browser.',
    };
  }
  const snap = projectId ? await loadOfflineSnapshot(operatorKey, projectId) : null;
  const sw = await verifyServiceWorkerShell();
  const ready = sw.ok && dbAvailable && snap !== null;
  return {
    ready,
    shellVerified: sw.ok,
    dbAvailable,
    snapshotPrepared: snap !== null,
    reason: ready
      ? `Ready offline (${sw.detail})`
      : !sw.ok
        ? sw.detail
        : 'Select a project online to save its offline snapshot.',
    snapshotSavedAt: snap?.saved_at,
  };
}
