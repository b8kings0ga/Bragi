import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { buildBatchRequestPacket, encodeBatchPacket } from '../lib/batchQr';
import { getActivity } from '../lib/db';
import type { Identity, LocalActivity } from '../lib/types';

export function BatchQrRequestScreen({ identity, objectIds }: { identity: Identity; objectIds: string[] }) {
  const [activities, setActivities] = useState<LocalActivity[]>([]);
  const [qr, setQr] = useState<string | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function buildQr() {
      const loaded = await Promise.all(objectIds.slice(0, 10).map((id) => getActivity(id)));
      const found = loaded.filter((activity): activity is LocalActivity => activity !== null);
      if (found.length === 0) {
        setError('No local records selected.');
        return;
      }
      const packet = buildBatchRequestPacket(identity.publicKey, found);
      const encoded = await encodeBatchPacket(packet);
      const requestUrl = `${window.location.origin}/sign-batch/${encoded}`;
      setActivities(found);
      setUrl(requestUrl);
      setQr(await QRCode.toDataURL(requestUrl, { margin: 1, width: 420, errorCorrectionLevel: 'M' }));
    }
    void buildQr().catch((cause) => setError(cause instanceof Error ? cause.message : 'Unable to prepare batch QR.'));
  }, [identity.publicKey, objectIds]);

  return (
    <main className="screen center-stack qr-screen">
      <div>
        <p className="eyebrow">Request signatures</p>
        <h1>{activities.length || objectIds.length} jumps selected</h1>
      </div>
      {error ? (
        <p className="error">{error}</p>
      ) : (
        <>
          {qr ? <img className="qr qr-large" src={qr} alt="Batch signature request QR code" /> : <p>Preparing QR...</p>}
          <p className="scan-text">Scan to review and sign these records.</p>
          <section className="section-card batch-list">
            {activities.map((activity) => (
              <div key={activity.object_id}>
                <strong>{activity.dz_name}</strong>
                <small>
                  {new Date(activity.started_at).toLocaleString()}
                  {activity.jump_number ? ` · #${activity.jump_number}` : ''}
                </small>
              </div>
            ))}
          </section>
          {url ? <code className="long-code">{url}</code> : null}
        </>
      )}
    </main>
  );
}
