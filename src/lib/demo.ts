import { coreApi } from './api';
import { createIdentity } from './crypto';
import { insertLocalSignature, insertLocalSignatures, insertSkydiveActivities, insertSkydiveActivity, togglePin } from './db';
import { canonicalJson, createSignatureObject, createSignedSkydiveObject, objectId } from './objects';
import { syncActivityBestEffort } from './sync';
import type { DiveHubsObject, Identity, SkydiveForm, SkydiveBody } from './types';

type SignatureBody = ReturnType<typeof createSignatureObject>['body'];

const demoLogs: SkydiveForm[] = [
  {
    started_at: '2026-06-01T09:15',
    dz_name: 'Skydive Perris',
    jump_number: 121,
    aircraft: 'Twin Otter',
    exit_altitude_ft: 13000,
    deployment_altitude_ft: 3500,
    freefall_seconds: 51,
    canopy: 'Sabre 2 170',
    discipline: 'belly',
    notes: 'Stable four-way practice. Coach reviewed the exit and signed this record.',
  },
  {
    started_at: '2026-06-02T11:30',
    dz_name: 'Elsinore DZ',
    jump_number: 122,
    aircraft: 'Caravan',
    exit_altitude_ft: 12500,
    deployment_altitude_ft: 3400,
    freefall_seconds: 48,
    canopy: 'Sabre 2 170',
    discipline: 'tracking',
    notes: 'Tracking jump with clean separation.',
  },
  {
    started_at: '2026-06-03T15:10',
    dz_name: 'Skydive Arizona',
    jump_number: 123,
    aircraft: 'Skyvan',
    exit_altitude_ft: 13500,
    deployment_altitude_ft: 3200,
    freefall_seconds: 54,
    canopy: 'Pilot 168',
    discipline: 'belly',
    notes: 'Pinned as a milestone: first clean linked exit of the camp.',
  },
  {
    started_at: '2026-06-04T08:45',
    dz_name: 'Skydive Perris',
    jump_number: 124,
    aircraft: 'Twin Otter',
    exit_altitude_ft: 13000,
    deployment_altitude_ft: 3700,
    freefall_seconds: 50,
    canopy: 'Pilot 168',
    discipline: 'coach',
    notes: 'Coach jump focused on approach discipline.',
  },
];

export async function seedDemoLogs(owner: Identity): Promise<{ created: number; signedObjectId: string; coachPubkey: string }> {
  const coach = await createIdentity();
  const createdIds: string[] = [];

  for (const log of demoLogs) {
    const { object, objectId: activityId, canonical } = await createSignedSkydiveObject(log, owner);
    await insertSkydiveActivity(activityId, object, canonical, 'local');
    createdIds.push(activityId);
    await syncActivityBestEffort(activityId, object);
  }

  const pinned = createdIds[2];
  if (pinned) {
    await togglePin(pinned);
  }

  const signedObjectId = createdIds[0];
  const signatureObject = createSignatureObject(coach, signedObjectId);
  const signatureId = await objectId(signatureObject);
  const signatureJson = canonicalJson(signatureObject);
  await insertLocalSignature(
    signatureId,
    signedObjectId,
    coach.publicKey,
    signatureObject.body.claim,
    signatureObject.body.signed_at,
    signatureJson,
  );

  try {
    await coreApi.ingestObject(signatureObject);
  } catch {
    // The local signature is the product path for this demo; Core sync is best effort.
  }

  return { created: createdIds.length, signedObjectId, coachPubkey: coach.publicKey };
}

const dzNames = [
  'Skydive Perris',
  'Elsinore DZ',
  'Skydive Arizona',
  'Skydive Spaceland',
  'Skydive Chicago',
  'Skydive Dubai',
  'Empuriabrava',
  'Skydive Sebastian',
  'Paraclete XP',
  'Skydive Algarve',
];

const aircraft = ['Twin Otter', 'Caravan', 'Skyvan', 'PAC 750', 'King Air', 'Cessna 208'];
const canopies = ['Sabre 2 170', 'Pilot 168', 'Safire 169', 'Spectre 170', 'Pulse 170'];
const disciplines: NonNullable<SkydiveForm['discipline']>[] = ['belly', 'tracking', 'freefly', 'wingsuit', 'canopy', 'student', 'coach'];

export async function seedRandomDemoLogs(
  owner: Identity,
  count = 2000,
): Promise<{ created: number; signed: number; coachPubkey: string }> {
  const coach = await createIdentity();
  const start = new Date('2026-01-01T09:00:00.000Z').getTime();
  const end = new Date('2026-12-31T17:30:00.000Z').getTime();
  const activityRows: Array<{
    objectId: string;
    object: DiveHubsObject<SkydiveBody>;
    objectJson: string;
    syncState: 'local';
  }> = [];
  const activityObjects: DiveHubsObject<SkydiveBody>[] = [];
  const signatureObjects: DiveHubsObject<SignatureBody>[] = [];

  for (let index = 0; index < count; index += 1) {
    const log = randomLog(index + 1, start, end);
    const { object, objectId: activityId, canonical } = await createSignedSkydiveObject(log, owner);
    activityRows.push({ objectId: activityId, object, objectJson: canonical, syncState: 'local' });
    activityObjects.push(object);

    if (index % 3 !== 0) {
      const signatureObject = createSignatureObject(coach, activityId, {
        role: 'coach',
        scope: ['existence', 'date', 'dropzone', 'jump_number'],
      });
      signatureObjects.push(signatureObject);
    }
  }

  await insertSkydiveActivities(activityRows);

  const signatureRows = [];
  for (const signatureObject of signatureObjects) {
    const body = signatureObject.body;
    const signatureId = await objectId(signatureObject);
    signatureRows.push({
      objectId: signatureId,
      subject: body.subject,
      issuerPubkey: body.issuer_pubkey,
      claim: body.claim,
      signedAt: body.signed_at,
      objectJson: canonicalJson(signatureObject),
    });
  }
  await insertLocalSignatures(signatureRows);

  const pinned = activityRows[Math.floor(activityRows.length / 2)]?.objectId;
  if (pinned) {
    await togglePin(pinned);
  }

  void syncObjectsInChunks([...activityObjects, ...signatureObjects]);

  return { created: activityRows.length, signed: signatureObjects.length, coachPubkey: coach.publicKey };
}

function randomLog(jumpNumber: number, start: number, end: number): SkydiveForm {
  const startedAt = new Date(start + Math.floor(Math.random() * (end - start)));
  const discipline = pick(disciplines);
  return {
    started_at: toLocalInputDate(startedAt),
    dz_name: pick(dzNames),
    jump_number: jumpNumber,
    aircraft: pick(aircraft),
    exit_altitude_ft: 11500 + Math.floor(Math.random() * 2500),
    deployment_altitude_ft: 3000 + Math.floor(Math.random() * 1500),
    freefall_seconds: 38 + Math.floor(Math.random() * 25),
    canopy: pick(canopies),
    discipline,
    notes: randomNote(discipline),
  };
}

function randomNote(discipline: string): string {
  const notes = [
    `Training ${discipline} flow with clean separation.`,
    `Stable exit, controlled approach, routine landing pattern.`,
    `Coach reviewed the main points after landing.`,
    `Weather hold cleared before this load.`,
    `Good canopy traffic awareness on final.`,
  ];
  return pick(notes);
}

function pick<T>(values: T[]): T {
  return values[Math.floor(Math.random() * values.length)];
}

function toLocalInputDate(date: Date): string {
  return date.toISOString().slice(0, 16);
}

async function syncObjectsInChunks(objects: DiveHubsObject[]): Promise<void> {
  const chunkSize = 100;
  for (let index = 0; index < objects.length; index += chunkSize) {
    const chunk = objects.slice(index, index + chunkSize);
    try {
      await coreApi.ingestObjectsBatch(chunk);
    } catch {
      return;
    }
  }
}
