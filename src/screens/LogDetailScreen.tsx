import { useEffect, useState } from 'react';
import { navigate } from '../App';
import { getActivity, togglePin } from '../lib/db';
import { useI18n } from '../lib/i18n';
import type { LocalActivity } from '../lib/types';

export function LogDetailScreen({ objectId }: { objectId: string }) {
  const { t } = useI18n();
  const [activity, setActivity] = useState<LocalActivity | null>(null);

  useEffect(() => {
    void getActivity(objectId).then(setActivity);
  }, [objectId]);

  if (!activity) {
    return <main className="screen stack">{t('recordNotFound')}</main>;
  }

  return (
    <main className="screen stack">
      <section className="detail-hero">
        <p className="eyebrow">{t('skydiveRecord')}</p>
        <h1>{activity.jump_number ? `${t('jump')} #${activity.jump_number}` : activity.dz_name}</h1>
        <p className="muted">
          {activity.dz_name} · {new Date(activity.started_at).toLocaleString()}
        </p>
        <div className="badge-row">
          {activity.signature_count > 0 ? <span className="badge badge-signed">{t('signed')}</span> : <span className="badge">{t('unsigned')}</span>}
          {activity.anchor_status !== 'none' ? <span className="badge badge-receipt">{t('receipt')}</span> : <span className="badge">{t('noReceiptYet')}</span>}
          {activity.pinned ? <span className="badge badge-pinned">{t('pinned')}</span> : null}
        </div>
      </section>

      <section className="section-card detail-grid">
        <Info label={t('aircraft')} value={activity.aircraft ?? t('notPresent')} />
        <Info label={t('discipline')} value={activity.discipline ?? t('notPresent')} />
        <Info label={t('signatures')} value={String(activity.signature_count)} />
        <Info label={t('receipt')} value={activity.anchor_status === 'none' ? t('noReceiptYet') : activity.anchor_status} />
      </section>

      {activity.notes ? (
        <section className="section-card">
          <h2>{t('notes')}</h2>
          <p className="notes">{activity.notes}</p>
        </section>
      ) : null}

      <section className="section-card">
        <h2>{t('proof')}</h2>
        <code className="short-proof">{activity.object_id.slice(0, 18)}...{activity.object_id.slice(-10)}</code>
      </section>

      <section className="action-grid">
        <button className="primary" type="button" onClick={() => navigate(`/qr/${activity.object_id}`)}>
          {t('requestSignatureQr')}
        </button>
        <button type="button" onClick={() => navigate(`/verify/${activity.object_id}`)}>
          {t('verify')}
        </button>
        <button
          type="button"
          onClick={async () => {
            await togglePin(activity.object_id);
            setActivity(await getActivity(objectId));
          }}
        >
          {activity.pinned ? t('unpin') : t('pin')}
        </button>
      </section>
    </main>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="info-cell">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
