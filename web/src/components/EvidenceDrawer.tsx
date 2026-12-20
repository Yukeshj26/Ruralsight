import { useEffect, useState } from 'react';
import { apiGet } from '../api/client';
import type { EvidenceRecord, ResultEnvelope, Site } from '../api/types';
import { StatusBadge } from './StatusBadge';
import { formatDateTime, useI18n } from '../i18n';

interface EvidenceDrawerProps {
  projectId: string | null;
  sites: Site[];
  activeSiteId: string | null;
  open: boolean;
  onClose: () => void;
}

export function EvidenceDrawer({ projectId, sites, activeSiteId, open, onClose }: EvidenceDrawerProps) {
  const { t, lang } = useI18n();
  const [filterSite, setFilterSite] = useState<string>(activeSiteId ?? '');
  const [items, setItems] = useState<EvidenceRecord[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (activeSiteId) setFilterSite(activeSiteId);
  }, [activeSiteId]);

  useEffect(() => {
    if (!open || !projectId) return;
    let cancelled = false;
    setLoading(true);
    const qs = filterSite ? `?site_id=${encodeURIComponent(filterSite)}` : '';
    apiGet<ResultEnvelope<EvidenceRecord[]>>(`/projects/${projectId}/evidence${qs}`)
      .then((res) => {
        if (!cancelled) setItems(res.data);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId, filterSite]);

  if (!open) return null;

  return (
    <aside className="evidence-drawer" aria-label={t('evidence.title')}>
      <div className="evidence-drawer__header">
        <h2 style={{ fontSize: '1.2rem', margin: 0 }}>{t('evidence.title')}</h2>
        <button type="button" className="button button--small button--secondary" onClick={onClose}>
          {t('nav.close')}
        </button>
      </div>
      <div className="form__field" style={{ marginBottom: '0.75rem' }}>
        <label className="form__label" htmlFor="ev-site-filter">{t('common.site')}</label>
        <select
          id="ev-site-filter"
          className="select"
          value={filterSite}
          onChange={(e) => setFilterSite(e.target.value)}
        >
          <option value="">{t('evidence.allSites')}</option>
          {sites.map((s) => (
            <option key={s.id} value={s.id}>{s.code} — {s.name}</option>
          ))}
        </select>
      </div>
      {loading && <p className="muted">{t('common.loading')}</p>}
      {!loading && items.length === 0 && <p className="muted">{t('evidence.empty')}</p>}
      {!loading && items.map((ev) => (
        <article className="evidence-item" key={ev.id}>
          <div className="row-wrap" style={{ marginBottom: '0.35rem' }}>
            <StatusBadge tone={ev.origin === 'simulated' ? 'demo' : ev.origin === 'measured' ? 'success' : 'warning'}>
              {ev.origin}
            </StatusBadge>
            <StatusBadge tone="neutral">{ev.method}</StatusBadge>
            <StatusBadge tone="info">{ev.module}</StatusBadge>
          </div>
          <div><strong>{ev.source}</strong></div>
          <div className="muted" style={{ fontSize: '0.78rem' }}>
            {ev.reviewer_role} · {formatDateTime(ev.recorded_at, lang)}
            {ev.sample_size !== null ? ` · n=${ev.sample_size}` : ''}
            {ev.units !== 'none' ? ` · ${ev.units}` : ''}
          </div>
          {ev.formula && <div className="mono" style={{ marginTop: '0.25rem', fontSize: '0.76rem' }}>{ev.formula}</div>}
          {ev.limitations && <div className="muted" style={{ marginTop: '0.25rem' }}>{ev.limitations}</div>}
        </article>
      ))}
    </aside>
  );
}
