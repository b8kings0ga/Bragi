import { navigate } from '../App';
import { getDashboardStats } from '../lib/db';
import type { DashboardStats, Identity, LocalActivity } from '../lib/types';
import { useEffect, useState } from 'react';
import { useI18n } from '../lib/i18n';

export function HomeScreen({ identity: _identity }: { identity: Identity }) {
  const { t } = useI18n();
  const [stats, setStats] = useState<DashboardStats | null>(null);

  useEffect(() => {
    void getDashboardStats().then(setStats);
  }, []);

  if (!stats) return <main className="screen">Loading summary...</main>;

  return (
    <main className="screen stack home-screen">
      <section className="hero-summary">
        <div>
          <p className="eyebrow">{t('localLogbook')}</p>
          <h1>{stats.totalSkydives} {t('jumps')}</h1>
          <p className="muted">{t('recordsStayLocal')}</p>
        </div>
      </section>

      <section className="stat-grid">
        <Stat label={t('total')} value={stats.totalSkydives} />
        <Stat label={t('signed')} value={stats.signedCount} />
        <Stat label={t('receipts')} value={stats.anchoredCount} />
        <Stat label={t('pinned')} value={stats.pinnedMilestones.length} />
      </section>

      <button className="primary home-verify-action" type="button" onClick={() => navigate('/experience/verify')}>
        {t('verifyExperience')}
      </button>

      <section className="section-card home-recent-section">
        <div className="section-head">
          <div>
            <h2>{t('recentJumps')}</h2>
            <p className="muted">{t('latestRecords')}</p>
          </div>
          <button type="button" onClick={() => navigate('/create')}>
            {t('newJump')}
          </button>
        </div>
        <div className="mobile-list">
          {stats.recentJumps.length === 0 ? (
            <EmptyState />
          ) : (
            stats.recentJumps.map((jump) => <JumpRow key={jump.object_id} jump={jump} />)
          )}
        </div>
      </section>

      <section className="section-card home-pinned-section">
        <div className="section-head">
          <div>
            <h2>{t('pinnedMilestones')}</h2>
            <p className="muted">{t('pinnedMilestonesText')}</p>
          </div>
        </div>
        <div className="mobile-list">
          {stats.pinnedMilestones.length === 0 ? (
            <p className="muted">{t('pinnedEmpty')}</p>
          ) : (
            stats.pinnedMilestones.map((jump) => <JumpRow key={jump.object_id} jump={jump} />)
          )}
        </div>
      </section>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="mobile-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function JumpRow({ jump }: { jump: LocalActivity }) {
  const { t } = useI18n();
  return (
    <button className="jump-row" type="button" onClick={() => navigate(`/logs/${jump.object_id}`)}>
      <span className="jump-number">{jump.jump_number ? `#${jump.jump_number}` : t('jump')}</span>
      <span className="jump-main">
        <strong>{jump.dz_name}</strong>
        <small>
          {new Date(jump.started_at).toLocaleDateString()}
          {jump.discipline ? ` · ${jump.discipline}` : ''}
        </small>
      </span>
      <span className="badge-stack">
        {jump.signature_count > 0 ? <span className="badge badge-signed">{t('signed')}</span> : null}
        {jump.anchor_status !== 'none' ? <span className="badge badge-receipt">{t('receipt')}</span> : null}
      </span>
    </button>
  );
}

function EmptyState() {
  const { t } = useI18n();
  return (
    <div className="empty-state">
      <p>{t('noSkydives')}</p>
      <button className="primary" type="button" onClick={() => navigate('/create')}>
        {t('createFirstLog')}
      </button>
    </div>
  );
}
