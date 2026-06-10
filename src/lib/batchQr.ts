import { base64UrlToBytes, bytesToBase64Url } from './encoding';
import type { BatchSignatureRequestPacket, BatchSignatureResponsePacket, LocalActivity, SkydiveBody } from './types';

type BatchPacket = BatchSignatureRequestPacket | BatchSignatureResponsePacket;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export async function encodeBatchPacket(packet: BatchPacket): Promise<string> {
  const json = JSON.stringify(packet);
  const bytes = await maybeCompress(textEncoder.encode(json));
  const mode = bytes.compressed ? 'z' : 'j';
  return `${mode}.${bytesToBase64Url(bytes.data)}`;
}

export async function decodeBatchPacket(value: string): Promise<BatchPacket> {
  const [mode, encoded] = value.split('.', 2);
  if (!mode || !encoded) {
    throw new Error('Invalid batch packet.');
  }
  const bytes = base64UrlToBytes(encoded);
  const data = mode === 'z' ? await decompress(bytes) : bytes;
  const packet = JSON.parse(textDecoder.decode(data)) as BatchPacket;
  if (packet.type !== 'signature.batch_request' && packet.type !== 'signature.batch_response') {
    throw new Error('Unsupported batch packet.');
  }
  return packet;
}

export function buildBatchRequestPacket(
  subjectPubkey: string,
  activities: LocalActivity[],
): BatchSignatureRequestPacket {
  return {
    type: 'signature.batch_request',
    version: '0',
    request_id: crypto.randomUUID(),
    subject_pubkey: subjectPubkey,
    created_at: new Date().toISOString(),
    activities: activities.map((activity) => {
      const object = JSON.parse(activity.object_json) as { body: SkydiveBody };
      return {
        object_id: activity.object_id,
        activity_type: 'skydive',
        started_at: activity.started_at,
        dz_name: activity.dz_name,
        jump_number: activity.jump_number ?? undefined,
        aircraft: object.body.aircraft,
        exit_altitude_ft: object.body.exit_altitude_ft,
        deployment_altitude_ft: object.body.deployment_altitude_ft,
        freefall_seconds: object.body.freefall_seconds,
        canopy: object.body.canopy,
        discipline: object.body.discipline,
        discipline_labels: object.body.discipline_labels,
        notes: object.body.notes,
      };
    }),
  };
}

export function buildBatchResponsePacket(
  requestId: string,
  signerPubkey: string,
  signatures: BatchSignatureResponsePacket['signatures'],
): BatchSignatureResponsePacket {
  return {
    type: 'signature.batch_response',
    version: '0',
    request_id: requestId,
    signer_pubkey: signerPubkey,
    signed_at: new Date().toISOString(),
    signatures,
  };
}

async function maybeCompress(data: Uint8Array): Promise<{ data: Uint8Array; compressed: boolean }> {
  if (!('CompressionStream' in globalThis)) {
    return { data, compressed: false };
  }
  try {
    const compressed = await streamBytes(data, new CompressionStream('gzip'));
    return compressed.length < data.length ? { data: compressed, compressed: true } : { data, compressed: false };
  } catch {
    return { data, compressed: false };
  }
}

async function decompress(data: Uint8Array): Promise<Uint8Array> {
  if (!('DecompressionStream' in globalThis)) {
    throw new Error('This browser cannot read compressed batch QR packets.');
  }
  return streamBytes(data, new DecompressionStream('gzip'));
}

async function streamBytes(data: Uint8Array, stream: GenericTransformStream): Promise<Uint8Array> {
  const input = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const response = new Response(new Blob([input]).stream().pipeThrough(stream));
  return new Uint8Array(await response.arrayBuffer());
}
