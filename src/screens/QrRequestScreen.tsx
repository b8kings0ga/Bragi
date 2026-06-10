import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { getActivity, saveSignatureRequest } from '../lib/db';
import { coreApi } from '../lib/api';
import { buildBatchRequestPacket, encodeBatchPacket } from '../lib/batchQr';
import type { Identity, SignatureRequest } from '../lib/types';

export function QrRequestScreen({ identity, objectId }: { identity: Identity; objectId: string }) {
  const [request, setRequest] = useState<SignatureRequest | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [requestUrl, setRequestUrl] = useState<string | null>(null);
  const [mode, setMode] = useState<'core' | 'offline' | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function createRequest() {
      const activity = await getActivity(objectId);
      if (!activity) {
        setError('Record not found in local logbook.');
        return;
      }
      try {
        await coreApi.ingestObject(JSON.parse(activity.object_json));
        const created = await coreApi.createSignatureRequest({
          activity_hash: activity.object_id,
          subject_pubkey: identity.publicKey,
          summary: {
            activity_type: 'skydive',
            started_at: activity.started_at,
            dz_name: activity.dz_name,
            jump_number: activity.jump_number ?? undefined,
          },
        });
        await saveSignatureRequest(created);
        setRequest(created);
        setRequestUrl(created.request_url);
        setMode('core');
        setQr(await QRCode.toDataURL(created.request_url, { margin: 1, width: 420, errorCorrectionLevel: 'M' }));
      } catch (cause) {
        try {
          const packet = buildBatchRequestPacket(identity.publicKey, [activity]);
          const encoded = await encodeBatchPacket(packet);
          const offlineUrl = `${window.location.origin}/sign-batch/${encoded}`;
          setRequestUrl(offlineUrl);
          setMode('offline');
          setQr(await QRCode.toDataURL(offlineUrl, { margin: 1, width: 420, errorCorrectionLevel: 'M' }));
        } catch {
          setError(cause instanceof Error ? cause.message : 'Unable to create signature request.');
        }
      }
    }
    void createRequest();
  }, [identity.publicKey, objectId]);

  return (
    <main className="screen center-stack qr-screen">
      <div>
        <p className="eyebrow">Signature request</p>
        <h1>Show this QR</h1>
      </div>
      {error ? (
        <p className="error">{error}</p>
      ) : (
        <>
          {qr ? <img className="qr qr-large" src={qr} alt="Signature request QR code" /> : <p>Preparing QR...</p>}
          <p className="scan-text">Scan to sign this skydive record.</p>
          {mode === 'offline' ? <p className="muted">This QR can still be signed locally.</p> : null}
          {requestUrl ? <code className="long-code">{requestUrl}</code> : request ? <code className="long-code">{request.request_url}</code> : null}
        </>
      )}
    </main>
  );
}
