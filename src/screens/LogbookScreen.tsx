import { useEffect, useState } from 'react';
import { navigate } from '../App';
import { listActivities } from '../lib/db';
import { useI18n } from '../lib/i18n';
import type { LocalActivity } from '../lib/types';

const maxBatchSize = 10;

export function LogbookScreen() {
  const { t } = useI18n();
  const [activities, setActivities] = useState<LocalActivity[]>([]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    void listActivities().then(setActivities);
  }, []);

  function toggleSelected(objectId: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(objectId)) {
        next.delete(objectId);
      } else if (next.size < maxBatchSize) {
        next.add(objectId);
      }
      return next;
    });
  }

  function createBatchQr(): void {
    const ids = Array.from(selected);
    if (ids.length > 0) {
      navigate(`/qr-batch?ids=${encodeURIComponent(ids.join(','))}`);
    }
  }

  return (
    <main className="screen stack">
      <div className="screen-title">
        <div>
          <p className="eyebrow">{t('logbook')}</p>
          <h1>{t('skydives')}</h1>
        </div>
        <div className="top-actions">
          <button className="primary" type="button" onClick={() => navigate('/create')}>
            {t('newJump')}
          </button>
        </div>
      </div>

      {selected.size > 0 ? (
        <section className="selection-bar">
          <span>{selected.size} selected</span>
          <button className="primary" type="button" onClick={createBatchQr}>
            {t('requestSignatures')}
          </button>
        </section>
      ) : null}

      <section className="mobile-list">
        {activities.length === 0 ? (
          <p className="muted">{t('localSkydivesEmpty')}</p>
        ) : (
          activities.map((activity) => (
            <article
              className={`logbook-row ${selected.has(activity.object_id) ? 'selected' : ''}`}
              key={activity.object_id}
            >
              <button className="row-select-zone" type="button" onClick={() => toggleSelected(activity.object_id)}>
                <span className="select-dot" aria-hidden="true">
                  {selected.has(activity.object_id) ? '✓' : ''}
                </span>
                <span className="jump-number">{activity.jump_number ? `#${activity.jump_number}` : t('jump')}</span>
                <span className="jump-main">
                  <strong>{activity.dz_name}</strong>
                  <small>
                    {new Date(activity.started_at).toLocaleDateString()}
                    {activity.discipline ? ` · ${activity.discipline}` : ''}
                  </small>
                </span>
              </button>
              <button className="row-open" type="button" onClick={() => navigate(`/logs/${activity.object_id}`)}>
                <span className="badge-stack">
                  {activity.signature_count > 0 ? <span className="badge badge-signed">{t('signed')}</span> : null}
                  {activity.anchor_status !== 'none' ? <span className="badge badge-receipt">{t('receipt')}</span> : null}
                </span>
                {t('open')}
              </button>
            </article>
          ))
        )}
      </section>
    </main>
  );
}
