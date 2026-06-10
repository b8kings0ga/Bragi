import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { navigate } from '../App';
import { exportLocalDump, getDashboardStats } from '../lib/db';
import { seedRandomDemoLogs } from '../lib/demo';
import { useI18n } from '../lib/i18n';
import type { DashboardStats, Identity } from '../lib/types';

export function ProfileScreen({
  identity,
  storage,
}: {
  identity: Identity;
  storage: { persistent: boolean; filename: string } | null;
}) {
  const { language, setLanguage, t } = useI18n();
  const [seeding, setSeeding] = useState(false);
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function downloadLocalData(): Promise<void> {
    try {
      const dump = await exportLocalDump(identity);
      const data = JSON.stringify(dump, null, 2);
      const filename = `divehubs-local-dump-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;

      if (Capacitor.isNativePlatform()) {
        await Filesystem.writeFile({
          path: filename,
          data,
          directory: Directory.Documents,
          encoding: Encoding.UTF8,
          recursive: true,
        });
        const uri = await Filesystem.getUri({ path: filename, directory: Directory.Documents });
        try {
          await Share.share({
            title: 'DiveHubs local data',
            text: filename,
            url: uri.uri,
            dialogTitle: t('saveLocalData'),
          });
        } catch {
          // The file is already written; dismissing or lacking a share target should not mark export as failed.
        }
        setMessage(format(t('localDataSaved'), { filename }));
        return;
      }

      const blob = new Blob([data], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setMessage(format(t('localDataSaved'), { filename }));
    } catch {
      setMessage(t('localDataDownloadFailed'));
    }
  }

  return (
    <main className="screen stack">
      <section className="profile-hero">
        <p className="eyebrow">{t('profile')}</p>
        <h1>{t('profileTitle')}</h1>
        <p className="muted">{t('profileSubtitle')}</p>
      </section>

      <section className="section-card">
        <h2>{t('publicKey')}</h2>
        <code className="long-code">{identity.publicKey}</code>
      </section>

      <section className="section-card">
        <h2>{t('localStorage')}</h2>
        <p className="muted">{storage?.persistent ? t('sqliteOpfsActive') : t('localPersistentMirrorActive')}</p>
        {storage?.filename ? <code className="long-code">{storage.filename}</code> : null}
      </section>

      <section className="section-card">
        <h2>{t('settings')}</h2>
        <fieldset className="field-group">
          <legend>{t('language')}</legend>
          <div className="choice-grid two">
            <button className={language === 'en' ? 'choice-button active' : 'choice-button'} type="button" onClick={() => setLanguage('en')}>
              {t('english')}
            </button>
            <button className={language === 'zh' ? 'choice-button active' : 'choice-button'} type="button" onClick={() => setLanguage('zh')}>
              {t('chinese')}
            </button>
          </div>
        </fieldset>
      </section>

      <section className="section-card">
        <h2>{t('recovery')}</h2>
        <p className="muted">{t('recoveryText')}</p>
        <button type="button" onClick={() => void downloadLocalData()}>
          {t('downloadLocalData')}
        </button>
      </section>

      <section className="section-card">
        <div className="section-head">
          <div>
            <h2>{t('demoData')}</h2>
            <p className="muted">{t('demoText')}</p>
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={async () => {
              setSeeding(true);
              const result = await seedRandomDemoLogs(identity, 2000);
              const nextStats = await getDashboardStats();
              setStats(nextStats);
              setMessage(format(t('demoAdded'), { created: String(result.created), signed: String(result.signed) }));
              setSeeding(false);
            }}
          >
            {seeding ? t('adding') : t('addDemoLogs')}
          </button>
        </div>
        {message ? <p className="success">{message}</p> : null}
        {stats ? <p className="muted">{format(t('localJumpsAvailable'), { count: String(stats.totalSkydives) })}</p> : null}
      </section>

      <button type="button" onClick={() => navigate('/logbook')}>
        {t('viewLogbook')}
      </button>
      <button className="primary" type="button" onClick={() => navigate('/experience/verify')}>
        {t('verifyExperience')}
      </button>
    </main>
  );
}

function format(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{{${key}}}`, value), template);
}
