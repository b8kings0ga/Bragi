import { coreApi, CoreApiError } from './api';
import { setActivitySyncState } from './db';
import type { DiveHubsObject } from './types';

export async function syncActivityBestEffort(objectId: string, object: DiveHubsObject): Promise<'synced' | 'pending'> {
  try {
    await coreApi.ingestObject(object);
    await setActivitySyncState(objectId, 'synced');
    return 'synced';
  } catch (firstError) {
    try {
      await coreApi.createSkydive(object);
      await setActivitySyncState(objectId, 'synced');
      return 'synced';
    } catch (secondError) {
      if (firstError instanceof CoreApiError || secondError instanceof CoreApiError) {
        await setActivitySyncState(objectId, 'pending');
        return 'pending';
      }
      await setActivitySyncState(objectId, 'failed');
      return 'pending';
    }
  }
}
