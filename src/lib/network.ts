const nodeConfig = String(import.meta.env.VITE_CORE_NODES || import.meta.env.VITE_CORE_URL || localStorage.getItem('divehubs.core.url') || '');
const defaultCoreNodes = [
  'https://core.divehubs.com',
  'http://127.0.0.1:18101',
  'http://127.0.0.1:18102',
  'http://127.0.0.1:18103',
  'http://127.0.0.1:18104',
  'http://127.0.0.1:18105',
];

const configuredNodes = nodeConfig
  .split(',')
  .map((node: string) => node.trim())
  .filter(Boolean);

export interface CoreNodeStatus {
  url: string;
  count: number;
  ok: boolean;
  writeReady?: boolean;
  readReady?: boolean;
  readMode?: string;
  syncing?: boolean;
  peers?: number;
  missingObjects?: number;
  lastSyncDurationMs?: number;
  lastSyncError?: string;
}

export const coreNodes = Array.from(new Set([...defaultCoreNodes, ...configuredNodes]));

export async function getCoreNodeStatuses(): Promise<CoreNodeStatus[]> {
  return Promise.all(
    coreNodes.map(async (url) => {
      try {
        const response = await fetch(`${url}/health`);
        if (!response.ok) {
          return { url, count: -1, ok: false };
        }
        const health = (await response.json()) as {
          local_objects?: number;
          write_ready?: boolean;
          read_ready?: boolean;
          read_mode?: string;
          syncing?: boolean;
          peers?: string[];
          missing_objects?: number;
          last_sync_duration_ms?: number;
          last_sync_error?: string;
        };
        return {
          url,
          count: health.local_objects ?? 0,
          ok: true,
          writeReady: Boolean(health.write_ready),
          readReady: Boolean(health.read_ready),
          readMode: health.read_mode ?? 'unknown',
          syncing: Boolean(health.syncing),
          peers: health.peers?.length ?? 0,
          missingObjects: health.missing_objects ?? 0,
          lastSyncDurationMs: health.last_sync_duration_ms,
          lastSyncError: health.last_sync_error,
        };
      } catch {
        return { url, count: -1, ok: false };
      }
    }),
  );
}
