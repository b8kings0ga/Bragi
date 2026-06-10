import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import type { DashboardStats, DiveHubsObject, LocalActivity, SignatureRequest, SkydiveBody, SyncState } from './types';

type DbHandle = {
  filename: string;
  exec: (sql: string | { sql: string; bind?: unknown[]; rowMode?: string; returnValue?: string }) => unknown;
  prepare: (sql: string) => {
    bind: (values: unknown[] | Record<string, unknown>) => unknown;
    step: () => boolean;
    get: (target: Record<string, unknown>) => Record<string, unknown>;
    stepFinalize: () => boolean;
    finalize: () => void;
  };
};

export interface LocalDb {
  db: DbHandle;
  persistent: boolean;
  filename: string;
}

let dbPromise: Promise<LocalDb> | null = null;
const MIRROR_KEY = 'divehubs.sqlite.mirror.v1';

interface MirrorState {
  activities: Array<{
    objectId: string;
    object: DiveHubsObject<SkydiveBody>;
    objectJson: string;
    syncState: SyncState;
    anchorStatus: string;
    signatureCount: number;
    pinned: boolean;
  }>;
  signatures: Array<{
    objectId: string;
    subject: string;
    issuerPubkey: string;
    claim: string;
    signedAt: string;
    objectJson: string;
  }>;
  pins: Array<{
    objectId: string;
    pinnedAt: string;
  }>;
}

const migration = `
CREATE TABLE IF NOT EXISTS objects (
  object_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  created_at TEXT NOT NULL,
  object_json TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'local'
);

CREATE TABLE IF NOT EXISTS activities (
  object_id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  activity_type TEXT NOT NULL,
  started_at TEXT NOT NULL,
  dz_name TEXT NOT NULL,
  jump_number INTEGER,
  aircraft TEXT,
  discipline TEXT,
  notes TEXT,
  object_json TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'local',
  anchor_status TEXT NOT NULL DEFAULT 'none',
  signature_count INTEGER NOT NULL DEFAULT 0,
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS signatures (
  object_id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  issuer_pubkey TEXT NOT NULL,
  claim TEXT NOT NULL,
  signed_at TEXT NOT NULL,
  object_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS anchors (
  object_id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  anchored_at TEXT NOT NULL,
  receipt_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS proofs (
  object_id TEXT PRIMARY KEY,
  subject TEXT NOT NULL,
  proof_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pins (
  object_id TEXT PRIMARY KEY,
  pinned_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS identities (
  public_key TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  label TEXT
);

CREATE TABLE IF NOT EXISTS sync_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activities_started_at ON activities(started_at);
CREATE INDEX IF NOT EXISTS idx_activities_signature_count ON activities(signature_count);
CREATE INDEX IF NOT EXISTS idx_activities_anchor_status ON activities(anchor_status);
CREATE INDEX IF NOT EXISTS idx_signatures_subject ON signatures(subject);
CREATE INDEX IF NOT EXISTS idx_signatures_claim_subject ON signatures(claim, subject);
CREATE INDEX IF NOT EXISTS idx_objects_type_created_at ON objects(type, created_at);
`;

export async function openLocalDb(): Promise<LocalDb> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const sqlite3 = await sqlite3InitModule();
      const hasOpfs = 'opfs' in sqlite3 && 'OpfsDb' in sqlite3.oo1;
      const db = hasOpfs
        ? new sqlite3.oo1.OpfsDb('/divehubs.sqlite3')
        : new sqlite3.oo1.DB('/divehubs.sqlite3', 'ct');
      const localDb = { db: db as DbHandle, persistent: hasOpfs, filename: db.filename };
      localDb.db.exec(migration);
      const activityCount = one<Record<string, unknown>>(localDb.db, 'SELECT COUNT(*) AS count FROM activities');
      const shouldHydrate = Number(activityCount?.count ?? 0) === 0 && loadMirror().activities.length > 0;
      if (!localDb.persistent || shouldHydrate) {
        hydrateMirror(localDb.db);
      }
      return localDb;
    })();
  }
  return dbPromise;
}

function loadMirror(): MirrorState {
  const raw = localStorage.getItem(MIRROR_KEY);
  if (!raw) {
    return { activities: [], signatures: [], pins: [] };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<MirrorState>;
    return {
      activities: parsed.activities ?? [],
      signatures: parsed.signatures ?? [],
      pins: parsed.pins ?? [],
    };
  } catch {
    return { activities: [], signatures: [], pins: [] };
  }
}

function saveMirror(state: MirrorState): void {
  localStorage.setItem(MIRROR_KEY, JSON.stringify(state));
}

function hydrateMirror(db: DbHandle): void {
  const mirror = loadMirror();
  for (const item of mirror.activities) {
    writeSkydiveRows(db, item.objectId, item.object, item.objectJson, item.syncState);
    run(db, 'UPDATE activities SET anchor_status = ?, signature_count = ?, pinned = ? WHERE object_id = ?', [
      item.anchorStatus,
      item.signatureCount,
      item.pinned ? 1 : 0,
      item.objectId,
    ]);
  }
  for (const item of mirror.signatures) {
    run(
      db,
      'INSERT OR REPLACE INTO signatures(object_id, subject, issuer_pubkey, claim, signed_at, object_json) VALUES(?, ?, ?, ?, ?, ?)',
      [item.objectId, item.subject, item.issuerPubkey, item.claim, item.signedAt, item.objectJson],
    );
  }
  for (const item of mirror.pins) {
    run(db, 'INSERT OR REPLACE INTO pins(object_id, pinned_at) VALUES(?, ?)', [item.objectId, item.pinnedAt]);
    run(db, 'UPDATE activities SET pinned = 1 WHERE object_id = ?', [item.objectId]);
  }
}

function mirrorActivity(
  objectId: string,
  object: DiveHubsObject<SkydiveBody>,
  objectJson: string,
  syncState: SyncState,
): void {
  const mirror = loadMirror();
  const existing = mirror.activities.find((item) => item.objectId === objectId);
  const next = {
    objectId,
    object,
    objectJson,
    syncState,
    anchorStatus: existing?.anchorStatus ?? 'none',
    signatureCount: existing?.signatureCount ?? 0,
    pinned: existing?.pinned ?? false,
  };
  mirror.activities = [next, ...mirror.activities.filter((item) => item.objectId !== objectId)];
  saveMirror(mirror);
}

function updateMirror(objectId: string, change: Partial<MirrorState['activities'][number]>): void {
  const mirror = loadMirror();
  mirror.activities = mirror.activities.map((item) => (item.objectId === objectId ? { ...item, ...change } : item));
  saveMirror(mirror);
}

function mirrorSignature(row: {
  objectId: string;
  subject: string;
  issuerPubkey: string;
  claim: string;
  signedAt: string;
  objectJson: string;
}): void {
  const mirror = loadMirror();
  mirror.signatures = [row, ...mirror.signatures.filter((item) => item.objectId !== row.objectId)];
  saveMirror(mirror);
}

function mirrorPin(objectId: string, pinned: boolean, pinnedAt = new Date().toISOString()): void {
  const mirror = loadMirror();
  mirror.pins = pinned
    ? [{ objectId, pinnedAt }, ...mirror.pins.filter((item) => item.objectId !== objectId)]
    : mirror.pins.filter((item) => item.objectId !== objectId);
  saveMirror(mirror);
}

function one<T>(db: DbHandle, sql: string, bind: unknown[] = []): T | null {
  const stmt = db.prepare(sql);
  try {
    if (bind.length > 0) {
      stmt.bind(bind);
    }
    if (!stmt.step()) {
      return null;
    }
    return stmt.get({}) as T;
  } finally {
    stmt.finalize();
  }
}

function all<T>(db: DbHandle, sql: string, bind: unknown[] = []): T[] {
  const stmt = db.prepare(sql);
  const rows: T[] = [];
  try {
    if (bind.length > 0) {
      stmt.bind(bind);
    }
    while (stmt.step()) {
      rows.push(stmt.get({}) as T);
    }
  } finally {
    stmt.finalize();
  }
  return rows;
}

function run(db: DbHandle, sql: string, bind: unknown[] = []): void {
  const stmt = db.prepare(sql);
  try {
    if (bind.length > 0) {
      stmt.bind(bind);
    }
    stmt.stepFinalize();
  } finally {
    stmt.finalize();
  }
}

function coerceActivity(row: Record<string, unknown>): LocalActivity {
  return {
    object_id: String(row.object_id),
    type: String(row.type),
    activity_type: 'skydive',
    started_at: String(row.started_at),
    dz_name: String(row.dz_name),
    jump_number: row.jump_number === null ? null : Number(row.jump_number),
    aircraft: row.aircraft === null ? null : String(row.aircraft),
    discipline: row.discipline === null ? null : String(row.discipline),
    notes: row.notes === null ? null : String(row.notes),
    object_json: String(row.object_json),
    sync_state: String(row.sync_state) as SyncState,
    anchor_status: String(row.anchor_status),
    signature_count: Number(row.signature_count),
    pinned: Number(row.pinned) === 1,
    created_at: String(row.created_at),
  };
}

export async function saveIdentity(publicKey: string, createdAt: string): Promise<void> {
  const { db } = await openLocalDb();
  run(db, 'INSERT OR IGNORE INTO identities(public_key, created_at, label) VALUES(?, ?, ?)', [
    publicKey,
    createdAt,
    'Local identity',
  ]);
}

export async function insertSkydiveActivity(
  objectId: string,
  object: DiveHubsObject<SkydiveBody>,
  objectJson: string,
  syncState: SyncState,
): Promise<void> {
  const { db } = await openLocalDb();
  writeSkydiveRows(db, objectId, object, objectJson, syncState);
  mirrorActivity(objectId, object, objectJson, syncState);
}

export async function insertSkydiveActivities(
  rows: Array<{
    objectId: string;
    object: DiveHubsObject<SkydiveBody>;
    objectJson: string;
    syncState: SyncState;
  }>,
): Promise<void> {
  if (rows.length === 0) return;
  const { db } = await openLocalDb();
  db.exec('BEGIN');
  try {
    for (const row of rows) {
      writeSkydiveRowsUncommitted(db, row.objectId, row.object, row.objectJson, row.syncState);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  const mirror = loadMirror();
  const existing = new Map(mirror.activities.map((item) => [item.objectId, item]));
  for (const row of rows) {
    const previous = existing.get(row.objectId);
    existing.set(row.objectId, {
      objectId: row.objectId,
      object: row.object,
      objectJson: row.objectJson,
      syncState: row.syncState,
      anchorStatus: previous?.anchorStatus ?? 'none',
      signatureCount: previous?.signatureCount ?? 0,
      pinned: previous?.pinned ?? false,
    });
  }
  mirror.activities = Array.from(existing.values());
  saveMirror(mirror);
}

function writeSkydiveRows(
  db: DbHandle,
  objectId: string,
  object: DiveHubsObject<SkydiveBody>,
  objectJson: string,
  syncState: SyncState,
): void {
  db.exec('BEGIN');
  try {
    writeSkydiveRowsUncommitted(db, objectId, object, objectJson, syncState);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function writeSkydiveRowsUncommitted(
  db: DbHandle,
  objectId: string,
  object: DiveHubsObject<SkydiveBody>,
  objectJson: string,
  syncState: SyncState,
): void {
  run(db, 'INSERT OR REPLACE INTO objects(object_id, type, actor, created_at, object_json, sync_state) VALUES(?, ?, ?, ?, ?, ?)', [
    objectId,
    object.type,
    object.actor,
    object.created_at,
    objectJson,
    syncState,
  ]);
  run(
    db,
    `INSERT OR REPLACE INTO activities(
      object_id, type, activity_type, started_at, dz_name, jump_number, aircraft, discipline, notes,
      object_json, sync_state, anchor_status, signature_count, pinned, created_at
    ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE((SELECT anchor_status FROM activities WHERE object_id = ?), 'none'), COALESCE((SELECT signature_count FROM activities WHERE object_id = ?), 0), COALESCE((SELECT pinned FROM activities WHERE object_id = ?), 0), ?)`,
    [
      objectId,
      object.type,
      object.body.activity_type,
      object.body.started_at,
      object.body.dz_name,
      object.body.jump_number ?? null,
      object.body.aircraft ?? null,
      disciplineText(object.body),
      object.body.notes ?? null,
      objectJson,
      syncState,
      objectId,
      objectId,
      objectId,
      object.created_at,
    ],
  );
}

function disciplineText(body: SkydiveBody): string | null {
  if (Array.isArray(body.discipline_labels) && body.discipline_labels.length > 0) {
    return body.discipline_labels.filter((label) => typeof label === 'string' && label.trim()).join(' ');
  }
  return body.discipline ?? null;
}

export async function listActivities(): Promise<LocalActivity[]> {
  const { db } = await openLocalDb();
  return all<Record<string, unknown>>(db, 'SELECT * FROM activities ORDER BY started_at DESC').map(coerceActivity);
}

export async function getActivity(objectId: string): Promise<LocalActivity | null> {
  const { db } = await openLocalDb();
  const row = one<Record<string, unknown>>(db, 'SELECT * FROM activities WHERE object_id = ?', [objectId]);
  return row ? coerceActivity(row) : null;
}

export async function setActivitySyncState(objectId: string, syncState: SyncState): Promise<void> {
  const { db } = await openLocalDb();
  run(db, 'UPDATE activities SET sync_state = ? WHERE object_id = ?', [syncState, objectId]);
  run(db, 'UPDATE objects SET sync_state = ? WHERE object_id = ?', [syncState, objectId]);
  updateMirror(objectId, { syncState });
}

export async function togglePin(objectId: string): Promise<void> {
  const { db } = await openLocalDb();
  const existing = one<Record<string, unknown>>(db, 'SELECT object_id FROM pins WHERE object_id = ?', [objectId]);
  if (existing) {
    run(db, 'DELETE FROM pins WHERE object_id = ?', [objectId]);
    run(db, 'UPDATE activities SET pinned = 0 WHERE object_id = ?', [objectId]);
    updateMirror(objectId, { pinned: false });
    mirrorPin(objectId, false);
    return;
  }
  const pinnedAt = new Date().toISOString();
  run(db, 'INSERT INTO pins(object_id, pinned_at) VALUES(?, ?)', [objectId, pinnedAt]);
  run(db, 'UPDATE activities SET pinned = 1 WHERE object_id = ?', [objectId]);
  updateMirror(objectId, { pinned: true });
  mirrorPin(objectId, true, pinnedAt);
}

export async function saveSignatureRequest(request: SignatureRequest): Promise<void> {
  const { db } = await openLocalDb();
  run(db, 'INSERT OR REPLACE INTO sync_state(key, value, updated_at) VALUES(?, ?, ?)', [
    `signature_request:${request.id}`,
    JSON.stringify(request),
    new Date().toISOString(),
  ]);
}

export async function insertLocalSignature(
  objectId: string,
  subject: string,
  issuerPubkey: string,
  claim: string,
  signedAt: string,
  objectJson: string,
): Promise<void> {
  const { db } = await openLocalDb();
  run(
    db,
    'INSERT OR REPLACE INTO signatures(object_id, subject, issuer_pubkey, claim, signed_at, object_json) VALUES(?, ?, ?, ?, ?, ?)',
    [objectId, subject, issuerPubkey, claim, signedAt, objectJson],
  );
  mirrorSignature({ objectId, subject, issuerPubkey, claim, signedAt, objectJson });
  const count = one<Record<string, unknown>>(db, 'SELECT COUNT(*) AS count FROM signatures WHERE subject = ?', [subject]);
  const signatureCount = Number(count?.count ?? 0);
  run(db, 'UPDATE activities SET signature_count = ? WHERE object_id = ?', [signatureCount, subject]);
  updateMirror(subject, { signatureCount });
}

export async function insertLocalSignatures(rows: Array<{
  objectId: string;
  subject: string;
  issuerPubkey: string;
  claim: string;
  signedAt: string;
  objectJson: string;
}>): Promise<void> {
  if (rows.length === 0) return;
  const { db } = await openLocalDb();
  db.exec('BEGIN');
  try {
    for (const row of rows) {
      run(
        db,
        'INSERT OR REPLACE INTO signatures(object_id, subject, issuer_pubkey, claim, signed_at, object_json) VALUES(?, ?, ?, ?, ?, ?)',
        [row.objectId, row.subject, row.issuerPubkey, row.claim, row.signedAt, row.objectJson],
      );
      mirrorSignature(row);
    }
    const subjects = Array.from(new Set(rows.map((row) => row.subject)));
    if (subjects.length > 0) {
      const placeholders = subjects.map(() => '?').join(',');
      run(
        db,
        `UPDATE activities
         SET signature_count = (SELECT COUNT(*) FROM signatures WHERE signatures.subject = activities.object_id)
         WHERE object_id IN (${placeholders})`,
        subjects,
      );
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const mirror = loadMirror();
  if (mirror.activities.length > 0) {
    const signedSubjects = new Set(rows.map((row) => row.subject));
    mirror.activities = mirror.activities.map((item) => (
      signedSubjects.has(item.objectId) && item.signatureCount < 1 ? { ...item, signatureCount: 1 } : item
    ));
    saveMirror(mirror);
  }
}

export async function setActivityProofStatus(
  objectId: string,
  status: { signatureValid?: boolean; anchorValid?: boolean },
): Promise<void> {
  const { db } = await openLocalDb();
  const updates: string[] = [];
  const bind: unknown[] = [];
  if (status.signatureValid) {
    updates.push('signature_count = CASE WHEN signature_count < 1 THEN 1 ELSE signature_count END');
  }
  if (status.anchorValid !== undefined) {
    updates.push('anchor_status = ?');
    bind.push(status.anchorValid ? 'anchored' : 'none');
  }
  if (updates.length === 0) return;
  bind.push(objectId);
  run(db, `UPDATE activities SET ${updates.join(', ')} WHERE object_id = ?`, bind);
  const row = one<Record<string, unknown>>(db, 'SELECT signature_count, anchor_status FROM activities WHERE object_id = ?', [objectId]);
  updateMirror(objectId, {
    signatureCount: Number(row?.signature_count ?? 0),
    anchorStatus: String(row?.anchor_status ?? 'none'),
  });
}

export async function setActivityProofStatuses(
  statuses: Array<{ objectId: string; signatureValid?: boolean; anchorValid?: boolean }>,
): Promise<void> {
  if (statuses.length === 0) return;
  const { db } = await openLocalDb();
  db.exec('BEGIN');
  try {
    for (const status of statuses) {
      const updates: string[] = [];
      const bind: unknown[] = [];
      if (status.signatureValid) {
        updates.push('signature_count = CASE WHEN signature_count < 1 THEN 1 ELSE signature_count END');
      }
      if (status.anchorValid !== undefined) {
        updates.push('anchor_status = ?');
        bind.push(status.anchorValid ? 'anchored' : 'none');
      }
      if (updates.length === 0) continue;
      bind.push(status.objectId);
      run(db, `UPDATE activities SET ${updates.join(', ')} WHERE object_id = ?`, bind);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const mirror = loadMirror();
  if (mirror.activities.length > 0) {
    const statusByID = new Map(statuses.map((status) => [status.objectId, status]));
    mirror.activities = mirror.activities.map((item) => {
      const status = statusByID.get(item.objectId);
      if (!status) return item;
      return {
        ...item,
        signatureCount: status.signatureValid && item.signatureCount < 1 ? 1 : item.signatureCount,
        anchorStatus: status.anchorValid === undefined ? item.anchorStatus : status.anchorValid ? 'anchored' : 'none',
      };
    });
    saveMirror(mirror);
  }
}

export async function listSignaturesForSubjects(subjects: string[]): Promise<Array<{
  object_id: string;
  subject: string;
  issuer_pubkey: string;
  claim: string;
  signed_at: string;
}>> {
  if (subjects.length === 0) return [];
  const { db } = await openLocalDb();
  const placeholders = subjects.map(() => '?').join(',');
  return all<Record<string, unknown>>(
    db,
    `SELECT object_id, subject, issuer_pubkey, claim, signed_at FROM signatures WHERE subject IN (${placeholders}) ORDER BY object_id`,
    subjects,
  ).map((row) => ({
    object_id: String(row.object_id),
    subject: String(row.subject),
    issuer_pubkey: String(row.issuer_pubkey),
    claim: String(row.claim),
    signed_at: String(row.signed_at),
  }));
}

export async function getDashboardStats(): Promise<DashboardStats> {
  const activities = await listActivities();
  return {
    totalSkydives: activities.length,
    recentJumps: activities.slice(0, 5),
    anchoredCount: activities.filter((activity) => activity.anchor_status !== 'none').length,
    signedCount: activities.filter((activity) => activity.signature_count > 0).length,
    pinnedMilestones: activities.filter((activity) => activity.pinned).slice(0, 5),
  };
}

export async function storageStatus(): Promise<{ persistent: boolean; filename: string }> {
  const { persistent, filename } = await openLocalDb();
  return { persistent, filename };
}

export async function exportLocalDump(identity: unknown): Promise<{
  format: string;
  exported_at: string;
  storage: { persistent: boolean; filename: string };
  identity: unknown;
  mirror: MirrorState;
  tables: Record<string, Record<string, unknown>[]>;
}> {
  const localDb = await openLocalDb();
  const tableNames = ['objects', 'activities', 'signatures', 'anchors', 'proofs', 'pins', 'identities', 'sync_state'];
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const table of tableNames) {
    tables[table] = all<Record<string, unknown>>(localDb.db, `SELECT * FROM ${table}`);
  }
  return {
    format: 'divehubs.local_dump.v0',
    exported_at: new Date().toISOString(),
    storage: { persistent: localDb.persistent, filename: localDb.filename },
    identity,
    mirror: loadMirror(),
    tables,
  };
}
