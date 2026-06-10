import { coreApi } from './api';
import { insertLocalSignatures, listActivities, listSignaturesForSubjects, setActivityProofStatuses } from './db';
import { sha256Hex } from './objects';
import type { ExperienceVerificationResult, LocalActivity } from './types';

type SignatureBody = {
  subject?: string;
  issuer_pubkey?: string;
  claim?: string;
  signed_at?: string;
};

export async function verifyExperience(): Promise<ExperienceVerificationResult> {
  const before = await listActivities();
  const localIds = new Set(before.map((activity) => activity.object_id));
  let syncedReceipts = 0;
  const messages: string[] = [];

  try {
    const objects = await coreApi.getSignaturesBySubject([...localIds]);
    const signatureRows = [];
    for (const [id, object] of Object.entries(objects)) {
      const body = object.body as SignatureBody;
      if (
        object.type !== 'signature.created' ||
        !body.subject ||
        !body.issuer_pubkey ||
        !body.claim ||
        !body.signed_at ||
        !localIds.has(body.subject)
      ) {
        continue;
      }
      signatureRows.push({
        objectId: id,
        subject: body.subject,
        issuerPubkey: body.issuer_pubkey,
        claim: body.claim,
        signedAt: body.signed_at,
        objectJson: JSON.stringify(object),
      });
      syncedReceipts += 1;
    }
    await insertLocalSignatures(signatureRows);
    messages.push('signedReceiptsSynced');
  } catch {
    messages.push('coreReceiptSyncUnavailable');
  }

  const invalidRecords: string[] = [];
  const proofStatuses: Array<{ objectId: string; signatureValid?: boolean; anchorValid?: boolean }> = [];
  const byYear = new Map<string, LocalActivity[]>();
  for (const activity of before) {
    const year = new Date(activity.started_at).getUTCFullYear().toString();
    byYear.set(year, [...(byYear.get(year) ?? []), activity]);
  }
  for (const [year, activities] of byYear) {
    try {
      const results = await coreApi.verifyObjectsBatch(
        activities.map((activity) => activity.object_id),
        { kind: 'year', period: year },
      );
      for (const activity of activities) {
        const result = results[activity.object_id];
        if (!result) {
          invalidRecords.push(activity.object_id);
          continue;
        }
      const recordValid = Boolean((result.record_hash_valid ?? result.record_integrity_valid) && result.schema_valid);
      if (!recordValid) invalidRecords.push(activity.object_id);
      proofStatuses.push({
        objectId: activity.object_id,
        signatureValid: Boolean(result.signature_valid ?? result.user_signature_valid ?? result.instructor_signature_valid),
        anchorValid: Boolean(result.anchor_valid),
      });
      }
    } catch {
      messages.push(`proofUnavailableForYear:${year}`);
    }
  }
  await setActivityProofStatuses(proofStatuses);

  const activities = await listActivities();
  const signatures = await listSignaturesForSubjects(activities.map((activity) => activity.object_id));
  const coachSignatures = signatures.filter((signature) => signature.claim === 'i_attest_this_skydive_log');
  const distinctSignedSubjects = new Set(coachSignatures.map((signature) => signature.subject));
  const distinctSigners = new Set(coachSignatures.map((signature) => signature.issuer_pubkey));
  const anchored = activities.filter((activity) => activity.anchor_status !== 'none');
  const dropzones = Array.from(new Set(activities.map((activity) => activity.dz_name).filter(Boolean))).sort((a, b) => a.localeCompare(b));

  return {
    checked_at: new Date().toISOString(),
    total_jumps: activities.length,
    self_claimed_jumps: activities.length,
    coach_claimed_jumps: distinctSignedSubjects.size,
    anchored_jumps: anchored.length,
    distinct_dropzones: dropzones.length,
    dropzones,
    distinct_verified_records: activities.filter((activity) => activity.signature_count > 0 || activity.anchor_status !== 'none').length,
    distinct_signers: distinctSigners.size,
    link_depth: estimateLinkDepth(activities, coachSignatures),
    activity_root: await proofRoot(activities.map((activity) => activity.object_id)),
    coach_signature_root: await proofRoot(coachSignatures.map((signature) => signature.object_id)),
    synced_receipts: syncedReceipts,
    invalid_records: invalidRecords,
    messages,
  };
}

function estimateLinkDepth(activities: LocalActivity[], coachSignatures: Array<{ subject: string }>): number {
  if (activities.length === 0) return 0;
  if (coachSignatures.length === 0) return 0;
  return 1;
}

async function proofRoot(ids: string[]): Promise<string> {
  if (ids.length === 0) return '';
  return sha256Hex([...ids].sort().join('\n'));
}
