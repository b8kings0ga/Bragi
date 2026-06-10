import { useEffect, useState } from 'react';
import { coreApi } from '../lib/api';
import { useI18n } from '../lib/i18n';
import type { VerifyResult } from '../lib/types';

export function VerifyScreen({ objectId }: { objectId: string }) {
  const { t } = useI18n();
  const [result, setResult] = useState<VerifyResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    coreApi
      .verifyObject(objectId)
      .then(setResult)
      .catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to verify record.'));
  }, [objectId]);

  return (
    <main className="screen stack">
      <section className="review-hero">
        <p className="eyebrow">{t('verify')}</p>
        <h1>{t('checkReceipt')}</h1>
        <p className="muted">{t('checkReceiptText')}</p>
      </section>
      <section className="section-card">
        <h2>{t('proof')}</h2>
        <code className="long-code">{objectId}</code>
      </section>
      {error ? <p className="error">{error}</p> : !result ? <p>{t('checkingProof')}</p> : null}
      <div className="verify-list">
        <VerifyLine
          label={t('recordHashValid')}
          valid={Boolean(result && (result.record_hash_valid ?? result.record_integrity_valid) && result.schema_valid)}
        />
        <VerifyLine
          label={t('signatureValid')}
          valid={Boolean(result && (result.signature_valid ?? result.user_signature_valid ?? result.instructor_signature_valid))}
        />
        <VerifyLine label={t('anchorValid')} valid={Boolean(result?.anchor_valid)} value={result?.anchor_valid ? undefined : t('noReceiptYet')} />
        <VerifyLine label={t('existedBeforeTimestamp')} valid={Boolean(result?.existed_before)} value={result?.existed_before ?? t('noReceiptYet')} />
      </div>
    </main>
  );
}

function VerifyLine({ label, valid, value }: { label: string; valid: boolean; value?: string }) {
  const { t } = useI18n();
  return (
    <div className={`verify-line ${valid ? 'ok' : 'unknown'}`}>
      <span>{label}</span>
      <strong>{valid ? value ?? t('yes') : value ?? t('notPresent')}</strong>
    </div>
  );
}
