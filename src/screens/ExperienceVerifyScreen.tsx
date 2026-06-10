import { useEffect, useState } from 'react';
import { coreApi } from '../lib/api';
import { verifyExperience } from '../lib/experienceVerify';
import { useI18n } from '../lib/i18n';
import type { ExperienceCompactResult, ExperienceVerificationResult, Identity } from '../lib/types';

export function ExperienceVerifyScreen({ identity }: { identity: Identity }) {
  const { t } = useI18n();
  const [result, setResult] = useState<ExperienceVerificationResult | null>(null);
  const [compactResult, setCompactResult] = useState<ExperienceCompactResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);

  useEffect(() => {
    void runVerify();
  }, []);

  async function runVerify(): Promise<void> {
    setError(null);
    setResult(null);
    try {
      setResult(await verifyExperience());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('unableToVerifyExperience'));
    }
  }

  async function compactYear(): Promise<void> {
    setError(null);
    setCompacting(true);
    try {
      const year = new Date().getUTCFullYear();
      const compacted = await coreApi.compactExperienceYear(identity.publicKey, year, true);
      setCompactResult(compacted);
      setResult(await verifyExperience());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('compactUnavailable'));
    } finally {
      setCompacting(false);
    }
  }

  return (
    <main className="screen stack">
      <section className="review-hero">
        <p className="eyebrow">{t('verifyExperience')}</p>
        <h1>{t('experienceProof')}</h1>
        <p className="muted">{t('experienceProofText')}</p>
      </section>

      {error ? <p className="error">{error}</p> : null}
      {!result && !error ? <p>{t('checkingExperience')}</p> : null}

      {result ? (
        <>
          <section className="stat-grid experience-grid">
            <Stat label={t('totalJumps')} value={result.total_jumps} />
            <Stat label={t('selfClaimed')} value={result.self_claimed_jumps} />
            <Stat label={t('coachClaimed')} value={result.coach_claimed_jumps} />
            <Stat label={t('receipts')} value={result.anchored_jumps} />
          </section>

          <section className="section-card detail-grid">
            <Info label={t('acrossDzs')} value={String(result.distinct_dropzones)} />
            <Info label={t('distinctVerify')} value={String(result.distinct_verified_records)} />
            <Info label={t('distinctSigners')} value={String(result.distinct_signers)} />
            <Info label={t('linkDepth')} value={String(result.link_depth)} />
          </section>

          <section className="verify-list">
            <VerifyLine label={t('recordCountValid')} valid={result.invalid_records.length === 0} value={`${result.total_jumps} ${t('records')}`} />
            <VerifyLine label={t('coachSignatureCountValid')} valid={result.coach_claimed_jumps > 0} value={`${result.coach_claimed_jumps} ${t('records')}`} />
            <VerifyLine label={t('anchorCoverage')} valid={result.anchored_jumps > 0} value={`${result.anchored_jumps} ${t('records')}`} />
            <VerifyLine label={t('distinctDropzones')} valid={result.distinct_dropzones > 0} value={`${result.distinct_dropzones} ${t('dzs')}`} />
          </section>

          <section className="section-card">
            <h2>{t('dropzones')}</h2>
            {result.dropzones.length === 0 ? (
              <p className="muted">{t('noDzsYet')}</p>
            ) : (
              <div className="badge-row">
                {result.dropzones.map((dz) => (
                  <span className="badge" key={dz}>{dz}</span>
                ))}
              </div>
            )}
          </section>

          <section className="section-card">
            <h2>{t('proofRoots')}</h2>
            <p className="muted">{t('proofRootsText')}</p>
            <code className="long-code">{result.activity_root || t('noActivityRoot')}</code>
            <code className="long-code">{result.coach_signature_root || t('noCoachReceiptRoot')}</code>
          </section>

          <section className="section-card">
            <h2>{t('syncResult')}</h2>
            <p className="muted">{format(t('importedSignedReceipts'), { count: String(result.synced_receipts) })}</p>
            <p className="muted">{format(t('checkedAt'), { time: new Date(result.checked_at).toLocaleString() })}</p>
            {result.messages.map((message) => (
              <p className="muted" key={message}>{renderMessage(message, t)}</p>
            ))}
          </section>

          <section className="section-card">
            <h2>{t('compactReceipt')}</h2>
            {compactResult ? (
              <div className="detail-grid">
                <Info label={t('yearSummaryAvailable')} value={compactResult.verified ? t('yes') : t('notPresent')} />
                <Info label={t('archiveVerified')} value={compactResult.raw_archived ? t('yes') : t('notPresent')} />
                <Info label={t('rawRecordsArchived')} value={String(compactResult.archived_objects)} />
                <Info label={t('existedBeforeTimestamp')} value={compactResult.existed_before || t('notPresent')} />
                <Info label={t('summaryId')} value={short(compactResult.summary_id)} />
                <Info label={t('archiveId')} value={short(compactResult.archive_id ?? '')} />
                <Info label={t('receiptId')} value={short(compactResult.receipt_object_id ?? '')} />
                <Info
                  label={String(compactResult.year)}
                  value={format(t('compactedCounts'), {
                    activities: String(compactResult.activity_count),
                    signed: String(compactResult.coach_signed_count),
                  })}
                />
              </div>
            ) : (
              <p className="muted">{t('yearSummaryAvailable')}: {t('notPresent')}</p>
            )}
            <button className="primary" type="button" disabled={compacting} onClick={() => void compactYear()}>
              {compacting ? t('compacting') : t('compactYear')}
            </button>
          </section>

          <button className="primary" type="button" onClick={() => void runVerify()}>
            {t('verifyAgain')}
          </button>
        </>
      ) : null}
    </main>
  );
}

function short(value: string): string {
  return value ? `${value.slice(0, 10)}...${value.slice(-8)}` : '';
}

function format(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{{${key}}}`, value), template);
}

function renderMessage(message: string, t: ReturnType<typeof useI18n>['t']): string {
  if (message === 'signedReceiptsSynced') return t('signedReceiptsSynced');
  if (message === 'coreReceiptSyncUnavailable') return t('coreReceiptSyncUnavailable');
  if (message.startsWith('proofUnavailableForYear:')) {
    return format(t('proofUnavailableForYear'), { year: message.split(':')[1] ?? '' });
  }
  return message;
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="mobile-stat">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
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

function VerifyLine({ label, valid, value }: { label: string; valid: boolean; value: string }) {
  return (
    <div className={`verify-line ${valid ? 'ok' : 'unknown'}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}
