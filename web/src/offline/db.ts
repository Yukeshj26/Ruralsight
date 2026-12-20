// Versioned IndexedDB (v2) preserving v1/v2 records cleanly:
// Stores: inspection_queue (outbox), drafts, attachments (photo Blobs), journey_samples, sync_meta.
// Durable writes throw explicit errors when IndexedDB fails/quota is exceeded — never silently claim disk persistence.

export type QueueItemStatus = 'pending' | 'syncing' | 'synced' | 'needs_review' | 'failed';
export type QueueEntityType = 'site' | 'audit' | 'media';

export interface QueuedInspection {
  requestId: string;
  projectId: string;
  projectMode?: 'DEMO' | 'FIELD';
  siteId: string;
  siteCode: string;
  entityType?: QueueEntityType;
  parentRequestId?: string;
  attachmentId?: string;
  baseRevision?: number;
  operatorKey?: string;
  payload: Record<string, unknown>;
  createdAt: string;
  status: QueueItemStatus;
  attempts?: number;
  nextRetryAt?: number;
  lastError?: string;
}

export interface StoredDraft {
  key: string;
  projectId: string;
  operatorKey?: string;
  data: Record<string, unknown>;
  updatedAt: string;
}

export interface StoredAttachment {
  id: string;
  projectId: string;
  parentRequestId: string;
  operatorKey?: string;
  fileName: string;
  mimeType: string;
  byteSize?: number;
  blob: Blob;
  createdAt: string;
}

export interface StoredJourneyRecord {
  id: string;
  projectId: string;
  operatorKey: string;
  tripToken: string;
  consentAccepted: boolean;
  consentPurpose: string;
  consentVersion: string;
  consentedAt: string;
  sendRawCoordinates: boolean;
  state: 'recording' | 'paused' | 'review';
  segmentIndex: number;
  samples: {
    time_utc: string;
    lat: number | null;
    lon: number | null;
    accuracy_m: number | null;
    speed_ms: number | null;
    segment_index: number;
    paused: boolean;
    gap_before: boolean;
  }[];
  updatedAt: string;
}

export interface QueueScope {
  projectId?: string;
  projectMode?: 'DEMO' | 'FIELD';
  operatorKey?: string;
}

const DB_NAME = 'rural_sight_offline_v1';
const DB_VERSION = 2;
const STORE_QUEUE = 'inspection_queue';
const STORE_DRAFTS = 'drafts';
const STORE_ATTACHMENTS = 'attachments';
const STORE_JOURNEYS = 'journey_samples';
const STORE_META = 'sync_meta';

// Memory-only fallback strictly for test environments without IndexedDB (jsdom).
const memQueue = new Map<string, QueuedInspection>();
const memDrafts = new Map<string, StoredDraft>();
const memAttachments = new Map<string, StoredAttachment>();
const memJourneys = new Map<string, StoredJourneyRecord>();
const memMeta = new Map<string, unknown>();

export function hasIndexedDb(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
  } catch {
    return false;
  }
}

export function isDurableStorageAvailable(): boolean {
  return hasIndexedDb();
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_QUEUE)) {
        db.createObjectStore(STORE_QUEUE, { keyPath: 'requestId' });
      }
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        db.createObjectStore(STORE_DRAFTS, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_ATTACHMENTS)) {
        db.createObjectStore(STORE_ATTACHMENTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_JOURNEYS)) {
        db.createObjectStore(STORE_JOURNEYS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

function friendlyDbError(err: unknown): Error {
  if (err instanceof DOMException && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')) {
    return new Error('Device storage is full (IndexedDB quota exceeded). Free space or export pending items before retrying.');
  }
  return err instanceof Error ? err : new Error('Durable local storage write failed.');
}

export function generateRequestId(prefix = 'sync'): string {
  const rand =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  return `${prefix}_${rand.slice(0, 24)}`;
}

function matchesScope(item: QueuedInspection, scope?: QueueScope): boolean {
  if (!scope) return true;
  if (scope.projectId && item.projectId !== scope.projectId) return false;
  if (scope.projectMode && item.projectMode && item.projectMode !== scope.projectMode) return false;
  if (scope.operatorKey && item.operatorKey && item.operatorKey !== scope.operatorKey) return false;
  return true;
}

export async function enqueueInspection(item: QueuedInspection): Promise<void> {
  const normalized: QueuedInspection = {
    ...item,
    entityType: item.entityType ?? 'audit',
    attempts: item.attempts ?? 0,
  };
  if (!hasIndexedDb()) {
    memQueue.set(normalized.requestId, normalized);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).put(normalized);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
      tx.onabort = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

/** Atomically write outbox entries (e.g. audit + media) and an optional photo Blob in ONE IndexedDB transaction. */
export async function enqueueAtomicBundle(
  items: QueuedInspection[],
  attachment?: StoredAttachment | null,
): Promise<void> {
  const normalized = items.map((item) => ({
    ...item,
    entityType: item.entityType ?? 'audit',
    attempts: item.attempts ?? 0,
  }));
  if (!hasIndexedDb()) {
    for (const it of normalized) memQueue.set(it.requestId, it);
    if (attachment) memAttachments.set(attachment.id, attachment);
    return;
  }
  const db = await openDb();
  try {
    const stores = attachment ? [STORE_QUEUE, STORE_ATTACHMENTS] : [STORE_QUEUE];
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      const qStore = tx.objectStore(STORE_QUEUE);
      for (const it of normalized) qStore.put(it);
      if (attachment) tx.objectStore(STORE_ATTACHMENTS).put(attachment);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
      tx.onabort = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

export async function listQueuedInspections(projectOrScope?: string | QueueScope): Promise<QueuedInspection[]> {
  const scope: QueueScope | undefined =
    typeof projectOrScope === 'string' ? { projectId: projectOrScope } : projectOrScope;
  let rows: QueuedInspection[];
  if (!hasIndexedDb()) {
    rows = Array.from(memQueue.values());
  } else {
    const db = await openDb();
    try {
      rows = await new Promise<QueuedInspection[]>((resolve, reject) => {
        const tx = db.transaction(STORE_QUEUE, 'readonly');
        const req = tx.objectStore(STORE_QUEUE).getAll();
        req.onsuccess = () => resolve((req.result as QueuedInspection[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
      });
    } finally {
      db.close();
    }
  }
  const order: Record<string, number> = { site: 0, audit: 1, media: 2 };
  rows.sort((a, b) => {
    const oa = order[a.entityType ?? 'audit'] ?? 1;
    const ob = order[b.entityType ?? 'audit'] ?? 1;
    return oa - ob || a.createdAt.localeCompare(b.createdAt);
  });
  return rows.filter((r) => matchesScope(r, scope));
}

export async function removeQueuedInspection(requestId: string): Promise<void> {
  if (!hasIndexedDb()) {
    memQueue.delete(requestId);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_QUEUE, 'readwrite');
      tx.objectStore(STORE_QUEUE).delete(requestId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

export async function updateQueueItem(
  requestId: string,
  patch: Partial<QueuedInspection>,
): Promise<void> {
  const all = await listQueuedInspections();
  const target = all.find((r) => r.requestId === requestId);
  if (!target) return;
  await enqueueInspection({ ...target, ...patch });
}

export async function markQueuedFailure(requestId: string, errorMsg: string): Promise<void> {
  const all = await listQueuedInspections();
  const target = all.find((r) => r.requestId === requestId);
  if (!target) return;
  const attempts = (target.attempts ?? 0) + 1;
  const jitterMs = Math.floor(Math.random() * 500);
  const backoffMs = Math.min(60_000, 1000 * 2 ** Math.min(attempts, 6)) + jitterMs;
  await enqueueInspection({
    ...target,
    status: 'failed',
    attempts,
    nextRetryAt: Date.now() + backoffMs,
    lastError: errorMsg,
  });
}

export async function getAttachment(id: string): Promise<StoredAttachment | null> {
  if (!hasIndexedDb()) return memAttachments.get(id) ?? null;
  const db = await openDb();
  try {
    return await new Promise<StoredAttachment | null>((resolve, reject) => {
      const tx = db.transaction(STORE_ATTACHMENTS, 'readonly');
      const req = tx.objectStore(STORE_ATTACHMENTS).get(id);
      req.onsuccess = () => resolve((req.result as StoredAttachment | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error('Attachment read failed'));
    });
  } finally {
    db.close();
  }
}

export async function listAttachments(projectId?: string): Promise<StoredAttachment[]> {
  let rows: StoredAttachment[];
  if (!hasIndexedDb()) {
    rows = Array.from(memAttachments.values());
  } else {
    const db = await openDb();
    try {
      rows = await new Promise<StoredAttachment[]>((resolve, reject) => {
        const tx = db.transaction(STORE_ATTACHMENTS, 'readonly');
        const req = tx.objectStore(STORE_ATTACHMENTS).getAll();
        req.onsuccess = () => resolve((req.result as StoredAttachment[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error('Attachment list failed'));
      });
    } finally {
      db.close();
    }
  }
  return projectId ? rows.filter((a) => a.projectId === projectId) : rows;
}

export async function deleteAttachment(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    memAttachments.delete(id);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ATTACHMENTS, 'readwrite');
      tx.objectStore(STORE_ATTACHMENTS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

export async function saveDraft(draft: StoredDraft): Promise<void> {
  if (!hasIndexedDb()) {
    memDrafts.set(draft.key, draft);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_DRAFTS, 'readwrite');
      tx.objectStore(STORE_DRAFTS).put(draft);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

export async function saveJourneyRecord(rec: StoredJourneyRecord): Promise<void> {
  if (!hasIndexedDb()) {
    memJourneys.set(rec.id, rec);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_JOURNEYS, 'readwrite');
      tx.objectStore(STORE_JOURNEYS).put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

export async function listJourneyRecords(projectId: string, operatorKey?: string): Promise<StoredJourneyRecord[]> {
  let rows: StoredJourneyRecord[];
  if (!hasIndexedDb()) {
    rows = Array.from(memJourneys.values());
  } else {
    const db = await openDb();
    try {
      rows = await new Promise<StoredJourneyRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_JOURNEYS, 'readonly');
        const req = tx.objectStore(STORE_JOURNEYS).getAll();
        req.onsuccess = () => resolve((req.result as StoredJourneyRecord[]) ?? []);
        req.onerror = () => reject(req.error ?? new Error('Journey store read failed'));
      });
    } finally {
      db.close();
    }
  }
  return rows.filter(
    (r) => r.projectId === projectId && (!operatorKey || r.operatorKey === operatorKey),
  );
}

export async function deleteJourneyRecord(id: string): Promise<void> {
  if (!hasIndexedDb()) {
    memJourneys.delete(id);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_JOURNEYS, 'readwrite');
      tx.objectStore(STORE_JOURNEYS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

export async function getMeta<T = unknown>(key: string): Promise<T | null> {
  if (!hasIndexedDb()) return (memMeta.get(key) as T | undefined) ?? null;
  const db = await openDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).get(key);
      req.onsuccess = () => {
        const row = req.result as { key: string; value: T } | undefined;
        resolve(row ? row.value : null);
      };
      req.onerror = () => reject(req.error ?? new Error('Metadata read failed'));
    });
  } finally {
    db.close();
  }
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  if (!hasIndexedDb()) {
    memMeta.set(key, value);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

export async function deleteMeta(key: string): Promise<void> {
  if (!hasIndexedDb()) {
    memMeta.delete(key);
    return;
  }
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(friendlyDbError(tx.error));
    });
  } finally {
    db.close();
  }
}

/** Persistent clientRequestId -> server entity ID map so child audits/media resolve parents safely across reloads. */
export async function getServerIdMapping(projectId: string, clientRequestId: string): Promise<string | null> {
  const map = (await getMeta<Record<string, string>>(`idmap:${projectId}`)) ?? {};
  return map[clientRequestId] ?? null;
}

export async function setServerIdMapping(projectId: string, clientRequestId: string, serverId: string): Promise<void> {
  const map = (await getMeta<Record<string, string>>(`idmap:${projectId}`)) ?? {};
  map[clientRequestId] = serverId;
  await setMeta(`idmap:${projectId}`, map);
}

/** Scoped clear helper so one operator/project never deletes another operator's pending queue. */
export async function clearProjectQueue(scope: QueueScope): Promise<void> {
  const items = await listQueuedInspections(scope);
  for (const item of items) {
    await removeQueuedInspection(item.requestId);
    if (item.attachmentId) await deleteAttachment(item.attachmentId);
  }
}

export async function clearAllLocalOfflineData(): Promise<void> {
  memQueue.clear();
  memDrafts.clear();
  memAttachments.clear();
  memJourneys.clear();
  memMeta.clear();
  if (!hasIndexedDb()) return;
  const db = await openDb();
  try {
    for (const store of [STORE_QUEUE, STORE_DRAFTS, STORE_ATTACHMENTS, STORE_JOURNEYS, STORE_META]) {
      await new Promise<void>((resolve) => {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    }
  } finally {
    db.close();
  }
}
