import { useEffect, useState } from 'react';
import { navigate } from '../App';
import { coreApi } from '../lib/api';
import { createSignatureObject } from '../lib/objects';
import type { Identity, SignatureRequest } from '../lib/types';

export function SignRequestScreen({ requestId, identity }: { requestId: string; identity: Identity }) {
  const [request, setRequest] = useState<SignatureRequest | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'signed' | 'error'>('loading');
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    coreApi
      .getSignatureRequest(requestId)
      .then((loaded) => {
        setRequest(loaded);
        setState('ready');
      })
      .catch((cause) => {
        setMessage(cause instanceof Error ? cause.message : 'Unable to load request.');
        setState('error');
      });
  }, [requestId]);

  async function sign() {
    if (!request) return;
    setMessage(null);
    try {
      const object = createSignatureObject(identity, request.activity_hash);
      await coreApi.signRequest(request.id, object);
      setState('signed');
      setMessage('Signed receipt sent.');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : 'Unable to send signature.');
      setState('error');
    }
  }

  return (
    <main className="screen stack">
      <section className="review-hero">
        <p className="eyebrow">Review request</p>
        <h1>Sign the facts, not the story.</h1>
        <p className="muted">Check the record details before signing.</p>
      </section>

      {request ? (
        <section className="section-card detail-grid">
          <Info label="DZ" value={request.summary.dz_name} />
          <Info label="Date" value={new Date(request.summary.started_at).toLocaleString()} />
          <Info label="Jump" value={request.summary.jump_number ? `#${request.summary.jump_number}` : 'Not set'} />
          <Info label="Proof" value={`${request.activity_hash.slice(0, 16)}...`} />
        </section>
      ) : state === 'loading' ? (
        <p>Loading request...</p>
      ) : null}

      {message ? <p className={state === 'signed' ? 'success' : 'error'}>{message}</p> : null}

      <section className="action-grid">
        <button className="primary" type="button" disabled={state !== 'ready'} onClick={sign}>
          {state === 'signed' ? 'Signed' : 'Sign record'}
        </button>
        <button type="button" onClick={() => navigate('/')}>
          Reject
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
