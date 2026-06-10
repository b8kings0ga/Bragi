import { bytesToHex, isoNow } from './encoding';
import { signMessage } from './crypto';
import type { DiveHubsObject, DiveHubsSignature, Identity, SkydiveBody, SkydiveForm } from './types';

const SIGNING_DOMAIN = 'divehubs-core-v0';

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue | undefined };

function normalizeJson(value: JsonValue): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Cannot canonicalize non-finite number');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => normalizeJson(item)).join(',')}]`;
  }
  const keys = Object.keys(value).filter((key) => value[key] !== undefined).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${normalizeJson(value[key] as JsonValue)}`).join(',')}}`;
}

export function canonicalJson(value: unknown): string {
  return normalizeJson(value as JsonValue);
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

export async function objectId(object: DiveHubsObject): Promise<string> {
  const { signatures: _signatures, ...unsignedObject } = object;
  return sha256Hex(canonicalJson(unsignedObject));
}

export function createSkydiveBody(form: SkydiveForm): SkydiveBody {
  const body: SkydiveBody = {
    activity_type: 'skydive',
    started_at: new Date(form.started_at).toISOString(),
    dz_name: form.dz_name.trim(),
  };
  if (form.jump_number) body.jump_number = form.jump_number;
  if (form.aircraft?.trim()) body.aircraft = form.aircraft.trim();
  if (form.exit_altitude_ft) body.exit_altitude_ft = form.exit_altitude_ft;
  if (form.deployment_altitude_ft) body.deployment_altitude_ft = form.deployment_altitude_ft;
  if (form.freefall_seconds) body.freefall_seconds = form.freefall_seconds;
  if (form.canopy?.trim()) body.canopy = form.canopy.trim();
  if (form.discipline_labels?.length) body.discipline_labels = form.discipline_labels;
  else if (form.discipline?.trim()) body.discipline_labels = [form.discipline.trim()];
  if (form.notes?.trim()) body.notes = form.notes.trim();
  return body;
}

export async function createSignedSkydiveObject(
  form: SkydiveForm,
  identity: Identity,
): Promise<{ object: DiveHubsObject<SkydiveBody>; objectId: string; canonical: string }> {
  const unsignedObject: DiveHubsObject<SkydiveBody> = {
    type: 'activity.created',
    version: '0',
    created_at: isoNow(),
    actor: identity.publicKey,
    body: createSkydiveBody(form),
  };
  const id = await objectId(unsignedObject);
  const signature: DiveHubsSignature = {
    issuer_pubkey: identity.publicKey,
    algorithm: 'ed25519',
    signed_at: isoNow(),
    signature: signMessage(`${SIGNING_DOMAIN}:${id}`, identity.privateKey),
  };
  const signedObject = { ...unsignedObject, signatures: [signature] };
  return { object: signedObject, objectId: id, canonical: canonicalJson(signedObject) };
}

export function createSignatureObject(
  signer: Identity,
  activityHash: string,
  options: { role?: string; credential_ref?: string; scope?: string[] } = {},
): DiveHubsObject<{
  issuer_pubkey: string;
  subject: string;
  claim: string;
  signed_at: string;
  signature: string;
  role?: string;
  credential_ref?: string;
  scope?: string[];
}> {
  const signedAt = isoNow();
  const signature = signMessage(`${SIGNING_DOMAIN}:${activityHash}`, signer.privateKey);
  return {
    type: 'signature.created',
    version: '0',
    created_at: signedAt,
    actor: signer.publicKey,
    body: {
      issuer_pubkey: signer.publicKey,
      subject: activityHash,
      claim: 'i_attest_this_skydive_log',
      signed_at: signedAt,
      signature,
      role: options.role,
      credential_ref: options.credential_ref,
      scope: options.scope,
    },
  };
}
