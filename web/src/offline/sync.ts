// Single-flight cross-tab safe offline synchronization runner (Stage C).
// - Syncs strictly in parent order: site -> audit -> media.
// - Persists clientRequestId -> serverId mappings BEFORE removing parent items.
// - Uploads media Blobs via multipart /audits/{auditId}/media (never JSON audit endpoint).
// - Preserves exact X-Request-Id on retries so lost responses replay cleanly without duplicates.
// - Halts immediately on 401 expired session preserving all pending work for the original operator.
// - Marks 409 conflicts and 4xx validation errors as `needs_review` for explicit correction.

import { ApiError, apiPost, apiUpload } from '../api/client';
import {
  deleteAttachment,
  enqueueInspection,
  getAttachment,
  getServerIdMapping,
  listQueuedInspections,
  markQueuedFailure,
  removeQueuedInspection,
  setServerIdMapping,
  updateQueueItem,
  type QueuedInspection,
  type QueueScope,
} from './db';

export interface SyncResult {
  synced: number;
  failed: number;
  conflicts: number;
  authExpired: boolean;
  remaining: number;
}

export interface QueueImportPreview {
  schema_version: 'rs2-offline-queue-1';
  project_id: string | null;
  items: QueuedInspection[];
  valid_items: QueuedInspection[];
  skipped_duplicates: number;
  media_items_count: number;
  errors: string[];
}

let inFlightLocal = false;

async function runExclusive<T>(fn: () => Promise<T>): Promise<T | null> {
  if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks) {
    return navigator.locks.request('rs2_sync_lock', { ifAvailable: true }, async (lock) => {
      if (!lock) return null;
      return fn();
    });
  }
  if (inFlightLocal) return null;
  inFlightLocal = true;
  try {
    return await fn();
  } finally {
    inFlightLocal = false;
  }
}

export async function flushOfflineQueue(projectOrScope?: string | QueueScope): Promise<SyncResult> {
  const scope: QueueScope | undefined =
    typeof projectOrScope === 'string' ? { projectId: projectOrScope } : projectOrScope;

  const result = await runExclusive(async (): Promise<SyncResult> => {
    const items = await listQueuedInspections(scope);
    let synced = 0;
    let failed = 0;
    let conflicts = 0;
    let authExpired = false;

    for (const item of items) {
      if (item.status === 'needs_review') continue;
      if (item.nextRetryAt && item.nextRetryAt > Date.now() && item.status === 'failed') continue;

      const kind = item.entityType ?? 'audit';
      await updateQueueItem(item.requestId, { status: 'syncing' });

      try {
        if (kind === 'site') {
          const res = await apiPost<{ id: string }>(
            `/projects/${item.projectId}/sites`,
            item.payload,
            { requestId: item.requestId },
          );
          // Persist mapping BEFORE clearing the parent site row.
          await setServerIdMapping(item.projectId, item.requestId, res.id);
          await removeQueuedInspection(item.requestId);
          synced += 1;
        } else if (kind === 'audit') {
          let resolvedSiteId = item.siteId;
          if (item.parentRequestId) {
            const mapped = await getServerIdMapping(item.projectId, item.parentRequestId);
            if (!mapped) {
              // Parent site has not synced yet — keep waiting safely without corrupting IDs.
              await updateQueueItem(item.requestId, {
                status: 'pending',
                lastError: 'Waiting for parent offline site to sync first.',
              });
              continue;
            }
            resolvedSiteId = mapped;
          } else if (resolvedSiteId.startsWith('site_off_')) {
            const mapped = await getServerIdMapping(item.projectId, resolvedSiteId);
            if (!mapped) {
              await updateQueueItem(item.requestId, {
                status: 'pending',
                lastError: 'Waiting for parent offline site to sync first.',
              });
              continue;
            }
            resolvedSiteId = mapped;
          }

          const res = await apiPost<{ audit?: { id: string } }>(
            `/projects/${item.projectId}/sites/${resolvedSiteId}/audits`,
            item.payload,
            { requestId: item.requestId },
          );
          if (res.audit?.id) {
            await setServerIdMapping(item.projectId, item.requestId, res.audit.id);
          }
          await removeQueuedInspection(item.requestId);
          synced += 1;
        } else if (kind === 'media') {
          let resolvedAuditId = typeof item.payload.audit_id === 'string' ? item.payload.audit_id : null;
          if (!resolvedAuditId && item.parentRequestId) {
            resolvedAuditId = await getServerIdMapping(item.projectId, item.parentRequestId);
          }
          if (!resolvedAuditId) {
            await updateQueueItem(item.requestId, {
              status: 'pending',
              lastError: 'Waiting for parent inspection to sync before uploading photo.',
            });
            continue;
          }
          const attId = item.attachmentId ?? (typeof item.payload.attachment_id === 'string' ? item.payload.attachment_id : null);
          const attachment = attId ? await getAttachment(attId) : null;
          if (!attachment) {
            conflicts += 1;
            await updateQueueItem(item.requestId, {
              status: 'needs_review',
              lastError: 'Photo Blob is missing from local storage. Re-attach the image manually to the synced inspection.',
            });
            continue;
          }
          const fd = new FormData();
          fd.append('file', attachment.blob, attachment.fileName || 'field-photo.png');
          fd.append('retention_days', String(item.payload.retention_days ?? 30));
          await apiUpload(
            `/projects/${item.projectId}/audits/${resolvedAuditId}/media`,
            fd,
            { requestId: item.requestId },
          );
          await removeQueuedInspection(item.requestId);
          await deleteAttachment(attachment.id);
          synced += 1;
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          authExpired = true;
          await updateQueueItem(item.requestId, {
            status: 'pending',
            lastError: 'Session expired — re-pair with the original operator account to resume syncing.',
          });
          break;
        }
        if (err instanceof ApiError && (err.status === 409 || err.status === 422 || err.status === 400)) {
          conflicts += 1;
          await updateQueueItem(item.requestId, {
            status: 'needs_review',
            lastError: err.message,
          });
          continue;
        }
        failed += 1;
        const msg = err instanceof ApiError ? err.message : 'Server unreachable — kept safely in queue.';
        await markQueuedFailure(item.requestId, msg);
        if (err instanceof ApiError && err.kind === 'unreachable') {
          break;
        }
      }
    }

    const remaining = (await listQueuedInspections(scope)).length;
    return { synced, failed, conflicts, authExpired, remaining };
  });

  if (result === null) {
    const remaining = (await listQueuedInspections(scope)).length;
    return { synced: 0, failed: 0, conflicts: 0, authExpired: false, remaining };
  }
  return result;
}

export function exportQueueAsJson(items: QueuedInspection[], projectId?: string): void {
  const hasMedia = items.some((i) => i.entityType === 'media');
  const exportPayload = {
    schema_version: 'rs2-offline-queue-1',
    exported_at: new Date().toISOString(),
    project_id: projectId ?? items[0]?.projectId ?? null,
    media_notice: hasMedia
      ? 'Binary photo Blobs are NOT embedded in this JSON export. Keep this device until media sync completes or re-attach photos after importing audits.'
      : 'No pending photo Blobs in this export.',
    items,
  };
  const blob = new Blob([JSON.stringify(exportPayload, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rural-sight-pending-queue-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Validate a rs2-offline-queue-1 JSON bundle against the active project & existing queue. */
export async function previewQueueImport(
  parsed: unknown,
  activeProjectId: string,
  knownSiteIdsAndCodes: Set<string>,
): Promise<QueueImportPreview> {
  const errors: string[] = [];
  if (!parsed || typeof parsed !== 'object') {
    return { schema_version: 'rs2-offline-queue-1', project_id: null, items: [], valid_items: [], skipped_duplicates: 0, media_items_count: 0, errors: ['Invalid JSON object.'] };
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.schema_version !== 'rs2-offline-queue-1') {
    errors.push(`Unsupported schema_version (expected 'rs2-offline-queue-1').`);
  }
  const itemsRaw = Array.isArray(obj.items) ? obj.items : [];
  if (itemsRaw.length === 0) errors.push('Queue export contains no items.');

  const existing = await listQueuedInspections({ projectId: activeProjectId });
  const existingIds = new Set(existing.map((e) => e.requestId));
  const pendingSiteIds = new Set<string>();
  const valid_items: QueuedInspection[] = [];
  let skipped_duplicates = 0;
  let media_items_count = 0;

  for (const raw of itemsRaw) {
    if (!raw || typeof raw !== 'object') {
      errors.push('Skipped malformed queue entry.');
      continue;
    }
    const it = raw as QueuedInspection;
    if (!it.requestId || typeof it.requestId !== 'string') {
      errors.push('Entry missing requestId.');
      continue;
    }
    if (it.projectId !== activeProjectId) {
      errors.push(`Entry ${it.requestId.slice(0, 12)} belongs to project ${it.projectId}, not active project ${activeProjectId}.`);
      continue;
    }
    if (existingIds.has(it.requestId)) {
      skipped_duplicates += 1;
      continue;
    }
    const kind = it.entityType ?? 'audit';
    if (kind === 'site') {
      pendingSiteIds.add(it.requestId);
      pendingSiteIds.add(it.siteId);
      valid_items.push({ ...it, entityType: 'site', status: 'pending' });
    } else if (kind === 'audit') {
      const parentKnown =
        knownSiteIdsAndCodes.has(it.siteId) ||
        knownSiteIdsAndCodes.has(it.siteCode) ||
        pendingSiteIds.has(it.siteId) ||
        (it.parentRequestId ? pendingSiteIds.has(it.parentRequestId) : false);
      if (!parentKnown) {
        errors.push(`Audit ${it.requestId.slice(0, 12)} references unknown site (${it.siteCode || it.siteId}).`);
        continue;
      }
      valid_items.push({ ...it, entityType: 'audit', status: 'pending' });
    } else if (kind === 'media') {
      media_items_count += 1;
    }
  }

  return {
    schema_version: 'rs2-offline-queue-1',
    project_id: typeof obj.project_id === 'string' ? obj.project_id : null,
    items: itemsRaw as QueuedInspection[],
    valid_items,
    skipped_duplicates,
    media_items_count,
    errors,
  };
}

export async function commitQueueImport(
  preview: QueueImportPreview,
  operatorKey: string,
  projectMode: 'DEMO' | 'FIELD',
): Promise<{ queued: number; skippedDuplicates: number; mediaExcluded: number }> {
  let queued = 0;
  for (const item of preview.valid_items) {
    await enqueueInspection({
      ...item,
      operatorKey,
      projectMode,
      status: 'pending',
    });
    queued += 1;
  }
  return {
    queued,
    skippedDuplicates: preview.skipped_duplicates,
    mediaExcluded: preview.media_items_count,
  };
}
