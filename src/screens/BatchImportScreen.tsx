import { useEffect, useState } from 'react';
import { coreApi } from '../lib/api';
import { decodeBatchPacket } from '../lib/batchQr';
import { insertLocalSignature } from '../lib/db';
import { canonicalJson, objectId } from '../lib/objects';

export function BatchImportScreen({ packet }: { packet: string }) {
  const [state, setState] = useState<'loading' | 'done' | 'error'>('loading');
  const [message, setMessage] = useState('Importing signed receipts...');

  useEffect(() => {
    async function importPacket() {
      const decoded = await decodeBatchPacket(packet);
      if (decoded.type !== 'signature.batch_response') {
        throw new Error('This QR is not a signed receipt packet.');
      }
      let imported = 0;
      for (const object of decoded.signatures) {
        const body = object.body as {
          subject?: string;
          issuer_pubkey?: string;
          claim?: string;
          signed_at?: string;
        };
        if (!body.subject || !body.issuer_pubkey || !body.claim || !body.signed_at) continue;
        const id = await objectId(object);
        await insertLocalSignature(id, body.subject, body.issuer_pubkey, body.claim, body.signed_at, canonicalJson(object));
        imported += 1;
      }
      try {
        await coreApi.ingestObjectsBatch(decoded.signatures);
      } catch {
        // Local import is the primary path. Core sync can retry later.
      }
      setMessage(`Imported ${imported} signed receipt${imported === 1 ? '' : 's'}.`);
      setState('done');
    }
    void importPacket().catch((cause) => {
      setMessage(cause instanceof Error ? cause.message : 'Unable to import receipts.');
      setState('error');
    });
  }, [packet]);

  return (
    <main className="center-stack">
      <h1>Signed receipts</h1>
      <p className={state === 'error' ? 'error' : state === 'done' ? 'success' : undefined}>{message}</p>
    </main>
  );
}
