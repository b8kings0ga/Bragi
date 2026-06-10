import type { ArchiveRestoreResult, ArchiveResult, BatchSignatureRequestPacket, BatchSignatureResponsePacket, ClaimPathResult, ClusterStatus, CoreHealth, CoreInventoryItem, CredentialVerification, DiveHubsObject, ExperienceCompactResult, LoadManifestVerification, ProfileVerifyResult, SignaturePacketVerification, SignatureRequest, VerifyResult } from './types';

const DEFAULT_CORE_URLS = [
  'https://core.divehubs.com',
  'http://127.0.0.1:18101',
  'http://127.0.0.1:18102',
  'http://127.0.0.1:18103',
  'http://127.0.0.1:18104',
  'http://127.0.0.1:18105',
];

function configuredCoreUrls(): string[] {
  const configured = String(import.meta.env.VITE_CORE_NODES || import.meta.env.VITE_CORE_URL || localStorage.getItem('divehubs.core.url') || '');
  const urls = configured
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_CORE_URLS, ...urls]));
}

export class CoreApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
  }
}

export class CoreApi {
  private readonly baseUrls: string[];

  constructor(baseUrls: string | string[] = configuredCoreUrls()) {
    this.baseUrls = Array.isArray(baseUrls) ? baseUrls : [baseUrls];
  }

  private url(baseUrl: string, path: string): string {
    return `${baseUrl}${path}`;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    let lastError: CoreApiError | null = null;
    for (const baseUrl of this.baseUrls) {
      let response: Response;
      try {
        response = await fetch(this.url(baseUrl, path), {
          ...init,
          headers: {
            'content-type': 'application/json',
            ...init?.headers,
          },
        });
      } catch (error) {
        lastError = new CoreApiError(error instanceof Error ? error.message : 'Core is unreachable');
        continue;
      }
      if (!response.ok) {
        lastError = new CoreApiError(`Core returned ${response.status}`, response.status);
        if (response.status === 404 || response.status === 405 || response.status >= 500) {
          continue;
        }
        throw lastError;
      }
      localStorage.setItem('divehubs.core.url', baseUrl);
      return (await response.json()) as T;
    }
    throw lastError ?? new CoreApiError('Core is unreachable');
  }

  ingestObject(object: DiveHubsObject): Promise<{ object_id: string }> {
    return this.request('/objects/ingest', { method: 'POST', body: JSON.stringify(object) });
  }

  ingestObjectsBatch(objects: DiveHubsObject[]): Promise<{ object_ids: string[] }> {
    return this.request('/objects/ingest-batch', { method: 'POST', body: JSON.stringify({ objects }) });
  }

  createSkydive(object: DiveHubsObject): Promise<{ object_id: string }> {
    return this.request('/activities/skydive', { method: 'POST', body: JSON.stringify(object) });
  }

  createSignatureRequest(payload: {
    activity_hash: string;
    subject_pubkey: string;
    summary: SignatureRequest['summary'];
  }): Promise<SignatureRequest> {
    return this.request<SignatureRequest | CoreSignatureRequestResponse>('/signature-requests', {
      method: 'POST',
      body: JSON.stringify(payload),
    }).then((response) => normalizeSignatureRequest(response));
  }

  getSignatureRequest(id: string): Promise<SignatureRequest> {
    return this.request<SignatureRequest | CoreSignatureRequestResponse | CoreSignatureRequestPayload>(
      `/signature-requests/${encodeURIComponent(id)}`,
    ).then((response) => normalizeSignatureRequest(response));
  }

  signRequest(id: string, object: DiveHubsObject): Promise<{ object_id: string }> {
    if (object.type === 'signature.created') {
      const body = object.body as {
        issuer_pubkey?: string;
        signature?: string;
        signed_at?: string;
        role?: string;
        credential_ref?: string;
      };
      return this.request(`/signature-requests/${encodeURIComponent(id)}/sign`, {
        method: 'POST',
        body: JSON.stringify({
          issuer_pubkey: body.issuer_pubkey ?? object.actor,
          signature: body.signature,
          signed_at: body.signed_at,
          role: body.role,
          credential_ref: body.credential_ref,
        }),
      });
    }
    return this.request(`/signature-requests/${encodeURIComponent(id)}/sign`, {
      method: 'POST',
      body: JSON.stringify(object),
    });
  }

  getObject(objectId: string): Promise<DiveHubsObject> {
    return this.request(`/objects/${encodeURIComponent(objectId)}`);
  }

  getObjectsBatch(objectIds: string[]): Promise<Record<string, DiveHubsObject>> {
    return this.request<{ objects: Record<string, DiveHubsObject> }>('/objects/batch-get', {
      method: 'POST',
      body: JSON.stringify({ object_ids: objectIds }),
    }).then((response) => response.objects);
  }

  getSignaturesBySubject(subjects: string[]): Promise<Record<string, DiveHubsObject>> {
    return this.request<{ objects: Record<string, DiveHubsObject> }>('/signatures/by-subject', {
      method: 'POST',
      body: JSON.stringify({ subjects }),
    }).then((response) => response.objects);
  }

  inventory(): Promise<CoreInventoryItem[]> {
    return this.request('/inventory');
  }

  verifyObject(objectId: string, options: { kind?: string; period?: string } = {}): Promise<VerifyResult> {
    const params = new URLSearchParams();
    if (options.kind) params.set('kind', options.kind);
    if (options.period) params.set('period', options.period);
    const suffix = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/verify/${encodeURIComponent(objectId)}${suffix}`);
  }

  verifyObjectsBatch(objectIds: string[], options: { kind?: string; period?: string } = {}): Promise<Record<string, VerifyResult>> {
    return this.request<{ results: Record<string, VerifyResult> }>('/verify-batch', {
      method: 'POST',
      body: JSON.stringify({ object_ids: objectIds, kind: options.kind, period: options.period }),
    }).then((response) => response.results);
  }

  getProfile(pubkey: string): Promise<unknown> {
    return this.request(`/profile/${encodeURIComponent(pubkey)}`);
  }

  verifyProfile(pubkey: string): Promise<ProfileVerifyResult> {
    return this.request(`/profile/${encodeURIComponent(pubkey)}/verify`);
  }

  health(): Promise<CoreHealth> {
    return this.request('/health');
  }

  clusterStatus(): Promise<ClusterStatus> {
    return this.request('/cluster/status');
  }

  claimPath(from: string, to: string, claim = 'identity_attestation'): Promise<ClaimPathResult> {
    return this.request(`/claims/path?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&claim=${encodeURIComponent(claim)}`);
  }

  archiveUserYear(pubkey: string, year: number): Promise<ArchiveResult> {
    return this.request('/archives/user-year', {
      method: 'POST',
      body: JSON.stringify({ pubkey, year }),
    });
  }

  compactExperienceYear(pubkey: string, year: number, anchor = true): Promise<ExperienceCompactResult> {
    return this.request(`/experience/${encodeURIComponent(pubkey)}/compact`, {
      method: 'POST',
      body: JSON.stringify({ year, anchor }),
    });
  }

  restoreArchive(archiveId: string): Promise<ArchiveRestoreResult> {
    return this.request('/archives/restore', {
      method: 'POST',
      body: JSON.stringify({ archive_id: archiveId }),
    });
  }

  verifySignaturePacket(packet: BatchSignatureRequestPacket | BatchSignatureResponsePacket): Promise<SignaturePacketVerification> {
    return this.request('/signature-packets/verify', {
      method: 'POST',
      body: JSON.stringify(packet),
    });
  }

  createEvidence(payload: {
    actor_pubkey: string;
    subject_activity_id: string;
    uri: string;
    media_type: string;
    sha256: string;
    captured_at?: string;
  }): Promise<{ object_id: string }> {
    return this.request('/evidence', { method: 'POST', body: JSON.stringify(payload) });
  }

  createCredentialClaim(payload: {
    issuer_pubkey: string;
    subject_pubkey: string;
    credential: string;
    valid_from?: string;
    valid_until?: string;
  }): Promise<{ object_id: string }> {
    return this.request('/claims/credential', { method: 'POST', body: JSON.stringify(payload) });
  }

  verifyCredential(subjectPubkey: string, credential: string, validAt?: string): Promise<CredentialVerification> {
    const params = new URLSearchParams({ subject_pubkey: subjectPubkey, credential });
    if (validAt) params.set('valid_at', validAt);
    return this.request(`/credentials/verify?${params.toString()}`);
  }

  createLoadManifest(payload: {
    dz_pubkey: string;
    dz_name: string;
    load_number: string;
    started_at: string;
    activity_ids: string[];
    private_key?: string;
  }): Promise<{ object_id: string }> {
    return this.request('/manifests/load', { method: 'POST', body: JSON.stringify(payload) });
  }

  verifyLoadManifest(manifestId: string, activityId?: string): Promise<LoadManifestVerification> {
    const suffix = activityId ? `?activity_id=${encodeURIComponent(activityId)}` : '';
    return this.request(`/manifests/load/${encodeURIComponent(manifestId)}/verify${suffix}`);
  }
}

export const coreApi = new CoreApi();

type CoreSignatureRequestPayload = Omit<SignatureRequest, 'id'> & {
  request_id?: string;
  object_id?: string;
};

type CoreSignatureRequestResponse = {
  request_id: string;
  request_url: string;
  payload: CoreSignatureRequestPayload;
};

function normalizeSignatureRequest(response: SignatureRequest | CoreSignatureRequestResponse | CoreSignatureRequestPayload): SignatureRequest {
  if ('payload' in response) {
    return normalizeSignatureRequest({ ...response.payload, request_id: response.request_id, request_url: response.request_url });
  }
  const requestId = 'id' in response ? response.id : response.request_id;
  if (!requestId) {
    throw new CoreApiError('Core signature request response did not include an id');
  }
  return {
    id: requestId,
    activity_hash: response.activity_hash,
    subject_pubkey: response.subject_pubkey,
    summary: response.summary,
    request_url: response.request_url,
  };
}
