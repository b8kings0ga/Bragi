export type Discipline = string;

export type SyncState = 'local' | 'synced' | 'pending' | 'failed';

export interface Identity {
  publicKey: string;
  privateKey: string;
  createdAt: string;
}

export interface SkydiveForm {
  started_at: string;
  dz_name: string;
  jump_number?: number;
  aircraft?: string;
  exit_altitude_ft?: number;
  deployment_altitude_ft?: number;
  freefall_seconds?: number;
  canopy?: string;
  discipline?: Discipline;
  discipline_labels?: string[];
  notes?: string;
}

export interface SkydiveBody extends SkydiveForm {
  activity_type: 'skydive';
}

export interface DiveHubsSignature {
  issuer_pubkey: string;
  algorithm: 'ed25519';
  signed_at: string;
  signature: string;
}

export interface DiveHubsObject<TBody = unknown> {
  type: string;
  version: '0';
  created_at: string;
  actor: string;
  body: TBody;
  signatures?: DiveHubsSignature[];
}

export interface LocalActivity {
  object_id: string;
  type: string;
  activity_type: 'skydive';
  started_at: string;
  dz_name: string;
  jump_number: number | null;
  aircraft: string | null;
  discipline: string | null;
  notes: string | null;
  object_json: string;
  sync_state: SyncState;
  anchor_status: string;
  signature_count: number;
  pinned: boolean;
  created_at: string;
}

export interface DashboardStats {
  totalSkydives: number;
  recentJumps: LocalActivity[];
  anchoredCount: number;
  signedCount: number;
  pinnedMilestones: LocalActivity[];
}

export interface SignatureRequest {
  id: string;
  activity_hash: string;
  subject_pubkey: string;
  summary: {
    activity_type: 'skydive';
    started_at: string;
    dz_name: string;
    jump_number?: number;
  };
  request_url: string;
}

export interface BatchSignatureActivity {
  object_id: string;
  activity_type: 'skydive';
  started_at: string;
  dz_name: string;
  jump_number?: number;
  aircraft?: string;
  exit_altitude_ft?: number;
  deployment_altitude_ft?: number;
  freefall_seconds?: number;
  canopy?: string;
  discipline?: Discipline;
  discipline_labels?: string[];
  notes?: string;
  evidence_urls?: string[];
}

export interface BatchSignatureRequestPacket {
  type: 'signature.batch_request';
  version: '0';
  request_id: string;
  subject_pubkey: string;
  created_at: string;
  activities: BatchSignatureActivity[];
}

export interface BatchSignatureResponsePacket {
  type: 'signature.batch_response';
  version: '0';
  request_id: string;
  signer_pubkey: string;
  signed_at: string;
  signatures: DiveHubsObject[];
}

export interface VerifyResult {
  object_id: string;
  record_integrity_valid?: boolean;
  record_hash_valid?: boolean;
  schema_valid: boolean;
  signature_valid?: boolean;
  user_signature_valid?: boolean;
  instructor_signature_valid?: boolean;
  anchor_valid?: boolean;
  existed_before?: string;
  merkle_proof_valid?: boolean;
}

export interface CoreInventoryItem {
  object_id: string;
  type: string;
  created_at: string;
}

export interface ProfileVerifyResult {
  pubkey: string;
  total_activities: number;
  coach_signed_activities: number;
  activity_root: string;
  coach_signature_root: string;
  activity_object_ids: string[];
  valid_coach_signature_object_ids: string[];
  invalid_coach_signature_object_ids: string[];
  record_count_message: string;
  coach_signature_count_message: string;
}

export interface CoreHealth {
  state: string;
  write_ready: boolean;
  read_ready: boolean;
  syncing: boolean;
  read_mode: string;
  peers: string[];
  local_objects: number;
  known_peer_objects: number;
  missing_objects: number;
  last_sync_duration_ms?: number;
  last_sync_error?: string;
  started_at: string;
  last_sync_at?: string;
}

export interface ClusterNodeStatus {
  url: string;
  self: boolean;
  ok: boolean;
  health?: CoreHealth;
  error?: string;
  latency_ms?: number;
}

export interface ClusterStatus {
  base_url: string;
  checked_at: string;
  nodes: ClusterNodeStatus[];
  total_objects: number;
  converged: boolean;
}

export interface ClaimPathResult {
  from: string;
  to: string;
  path: string[];
  claim_object_ids: string[];
  path_length: number;
  found: boolean;
  verification_messages: string[];
}

export interface ArchiveResult {
  summary_id: string;
  archive_id: string;
  subject_pubkey: string;
  year: number;
  archived_objects: number;
  archive_path: string;
  payload_hash: string;
  verified: boolean;
  raw_archived: boolean;
}

export interface ArchiveRestoreResult {
  archive_id: string;
  summary_id: string;
  subject_pubkey: string;
  year: number;
  restored_objects: number;
  object_ids: string[];
  verified: boolean;
}

export interface ExperienceCompactResult {
  subject_pubkey: string;
  year: number;
  summary_id: string;
  archive_id?: string;
  anchor_id?: string;
  receipt_object_id?: string;
  activity_root: string;
  coach_signature_root: string;
  activity_count: number;
  coach_signed_count: number;
  archived_objects: number;
  raw_archived: boolean;
  verified: boolean;
  existed_before?: string;
  messages: string[];
}

export interface SignaturePacketVerification {
  type: string;
  valid: boolean;
  request_id?: string;
  activity_count?: number;
  signature_count?: number;
  valid_signature_object_ids?: string[];
  invalid_object_ids?: string[];
  messages: string[];
}

export interface CredentialVerification {
  subject_pubkey: string;
  credential: string;
  valid_at: string;
  valid: boolean;
  claim_object_ids: string[];
  revoked_object_ids: string[];
  message: string;
}

export interface LoadManifestVerification {
  manifest_id: string;
  activity_id?: string;
  manifest_valid: boolean;
  activity_in_load: boolean;
  activity_root: string;
  dz_signature_valid: boolean;
  messages: string[];
}

export interface ExperienceVerificationResult {
  checked_at: string;
  total_jumps: number;
  self_claimed_jumps: number;
  coach_claimed_jumps: number;
  anchored_jumps: number;
  distinct_dropzones: number;
  dropzones: string[];
  distinct_verified_records: number;
  distinct_signers: number;
  link_depth: number;
  activity_root: string;
  coach_signature_root: string;
  synced_receipts: number;
  invalid_records: string[];
  messages: string[];
}

export interface DzPlace {
  id: string;
  name: string;
  country: string | null;
  cityRegion: string | null;
  address: string[];
  website: string | null;
  phone: string | null;
  email: string | null;
  services: string[];
  labels: string[];
  training: string[];
  aircraft: string[];
  temporarilyClosed: boolean;
  mapsUri: string | null;
  longitude: number;
  latitude: number;
  searchText: string;
}
