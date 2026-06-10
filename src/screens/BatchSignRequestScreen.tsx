import QRCode from 'qrcode';
import { useEffect, useMemo, useState } from 'react';
import { buildBatchResponsePacket, decodeBatchPacket, encodeBatchPacket } from '../lib/batchQr';
import { coreApi } from '../lib/api';
import { createSignatureObject } from '../lib/objects';
import type { BatchSignatureRequestPacket, DiveHubsObject, Identity } from '../lib/types';

export function BatchSignRequestScreen({ identity, packet }: { identity: Identity; packet: string }) {
  const [request, setRequest] = useState<BatchSignatureRequestPacket | null>(null);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [state, setState] = useState<'loading' | 'ready' | 'signed' | 'error'>('loading');
  const [message, setMessage] = useState<string | null>(null);
  const [responseQr, setResponseQr] = useState<string | null>(null);
  const [responseUrl, setResponseUrl] = useState<string | null>(null);

  useEffect(() => {
    decodeBatchPacket(packet)
      .then((decoded) => {
        if (decoded.type !== 'signature.batch_request') {
          throw new Error('This QR is not a batch signature request.');
        }
        setRequest(decoded);
        setSelected(new Set(decoded.activities.map((activity) => activity.object_id)));
        setState('ready');
      })
      .catch((cause) => {
        setMessage(cause instanceof Error ? cause.message : 'Unable to read batch request.');
        setState('error');
      });
  }, [packet]);

  const selectedCount = useMemo(() => selected.size, [selected]);

  function toggle(objectId: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(objectId)) next.delete(objectId);
      else next.add(objectId);
      return next;
    });
  }

  async function signSelected(): Promise<void> {
    if (!request || selected.size === 0) return;
    setMessage(null);
    try {
      const signatures: DiveHubsObject[] = request.activities
        .filter((activity) => selected.has(activity.object_id))
        .map((activity) =>
          createSignatureObject(identity, activity.object_id, {
            role: 'coach',
            scope: ['existence', 'date', 'dropzone', 'jump_number'],
          }),
        );
      try {
        await coreApi.ingestObjectsBatch(signatures);
        setMessage('Signed receipts sent. The QR below can also be shown back to the jumper.');
      } catch {
        setMessage('Core is unavailable. Show this receipt QR to the jumper.');
      }
      const response = buildBatchResponsePacket(
        request.request_id,
        identity.publicKey,
        signatures,
      );
      const encoded = await encodeBatchPacket(response);
      const importUrl = `${window.location.origin}/import-batch/${encoded}`;
      setResponseUrl(importUrl);
      setResponseQr(await QRCode.toDataURL(importUrl, { margin: 1, width: 420, errorCorrectionLevel: 'M' }));
      setState('signed');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Unable to sign selected records.');
      setState('error');
    }
  }

  return (
    <main className="screen stack batch-sign-screen">
      <section className="review-hero">
        <p className="eyebrow">Review request</p>
        <h1>Sign the facts, not the story.</h1>
        <p className="muted">{selectedCount} selected</p>
      </section>

      {message ? <p className={state === 'error' ? 'error' : 'success'}>{message}</p> : null}

      <section className="batch-review-list">
        {request?.activities.map((activity) => (
          <button
            className={`batch-review-row ${selected.has(activity.object_id) ? 'selected' : ''}`}
            key={activity.object_id}
            type="button"
            onClick={() => toggle(activity.object_id)}
          >
            <span className="select-dot" aria-hidden="true">
              {selected.has(activity.object_id) ? '✓' : ''}
            </span>
            <span>
              <strong>{activity.dz_name}</strong>
              <small>
                {new Date(activity.started_at).toLocaleString()}
                {activity.jump_number ? ` · #${activity.jump_number}` : ''}
              </small>
              <small>
                {[activity.discipline, activity.aircraft, activity.freefall_seconds ? `${activity.freefall_seconds}s freefall` : undefined]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              {activity.notes ? <small>{activity.notes}</small> : null}
            </span>
            <span className="badge-stack">
              <span className="badge badge-signed">Record hash valid</span>
              <span className="badge">Ready to sign</span>
            </span>
          </button>
        ))}
      </section>

      {responseQr ? (
        <section className="center-stack qr-screen">
          <img className="qr qr-large" src={responseQr} alt="Batch signature receipt QR code" />
          <p className="scan-text">Return signed receipts.</p>
          {responseUrl ? <code className="long-code">{responseUrl}</code> : null}
        </section>
      ) : null}

      {state !== 'signed' ? (
        <section className="sticky-summary">
          <span>
            {request?.activities.length ?? 0} records · {selectedCount} valid
          </span>
          <button className="primary" type="button" disabled={state !== 'ready' || selectedCount === 0} onClick={() => void signSelected()}>
            Sign {selectedCount} records
          </button>
        </section>
      ) : null}
    </main>
  );
}
