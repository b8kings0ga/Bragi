import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import path from 'node:path';

const root = process.cwd();
const totalUsers = Number.parseInt(process.argv[2] ?? '1000', 10);
const totalRecords = Number.parseInt(process.argv[3] ?? '20000', 10);
const year = Number.parseInt(process.argv[4] ?? '2026', 10);
const nodes = [
  { url: 'http://127.0.0.1:18201', addr: '127.0.0.1:18201', dir: path.join(root, '.bragi-archive-bench/node1') },
  { url: 'http://127.0.0.1:18202', addr: '127.0.0.1:18202', dir: path.join(root, '.bragi-archive-bench/node2') },
];

const dzNames = ['Skydive Perris', 'Elsinore DZ', 'Skydive Arizona', 'Bay Area Skydiving', 'Skydive Spaceland'];
const aircraft = ['Twin Otter', 'Caravan', 'Skyvan', 'PAC 750XL'];
const disciplines = ['belly', 'tracking', 'freefly', 'wingsuit', 'canopy', 'student', 'coach'];

function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(',')}]`;
  }
  return `{${Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(',')}}`;
}

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function objectId(object) {
  const idObject = { ...object };
  delete idObject.signatures;
  return sha256Hex(canonicalJson(idObject));
}

function merkleRoot(ids) {
  let level = ids.slice().sort().map((id) => Buffer.from(id, 'hex'));
  if (level.length === 0) return sha256Hex('');
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      const right = level[i + 1] ?? left;
      next.push(Buffer.from(sha256Hex(Buffer.concat([left, right])), 'hex'));
    }
    level = next;
  }
  return level[0].toString('hex');
}

function pick(values) {
  return values[Math.floor(Math.random() * values.length)];
}

function startedAtForIndex(index) {
  const start = Date.UTC(year, 0, 1, 8, 0, 0);
  const span = Date.UTC(year + 1, 0, 1, 0, 0, 0) - start - 1;
  return new Date(start + Math.floor((index / totalRecords) * span)).toISOString();
}

function makeActivity(index, actor) {
  const startedAt = startedAtForIndex(index);
  const object = {
    type: 'activity.created',
    version: '0',
    created_at: startedAt,
    actor,
    body: {
      activity_type: 'skydive',
      started_at: startedAt,
      dz_name: pick(dzNames),
      aircraft: pick(aircraft),
      exit_altitude_m: 3500 + Math.floor(Math.random() * 1100),
      deployment_altitude_m: 850 + Math.floor(Math.random() * 500),
      freefall_seconds: 35 + Math.floor(Math.random() * 35),
      canopy: `Archive bench canopy ${120 + Math.floor(Math.random() * 90)}`,
      discipline: pick(disciplines),
      jump_number: 1 + index,
      notes: `Archive bench record ${index}`,
    },
  };
  return { id: objectId(object), object };
}

async function jsonFetch(url, init) {
  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        headers: { 'content-type': 'application/json', ...init?.headers },
      });
      if (response.ok) return response.json();
      lastError = new Error(`${response.status} ${url}: ${await response.text()}`);
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
  }
  throw lastError;
}

async function waitForNode(node) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try {
      await jsonFetch(`${node.url}/inventory`);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  throw new Error(`node did not start: ${node.url}`);
}

async function ingest(node, object) {
  return jsonFetch(`${node.url}/objects/ingest`, { method: 'POST', body: JSON.stringify(object) });
}

async function inventory(node) {
  const items = await jsonFetch(`${node.url}/inventory`);
  return new Map(items.map((item) => [item.object_id, item]));
}

async function runNodeQueues(jobs, worker) {
  const queues = new Map(nodes.map((node) => [node.url, []]));
  for (const job of jobs) queues.get(job.node.url).push(job);
  let done = 0;
  const started = Date.now();
  async function runQueue(queue) {
    for (const job of queue) {
      await worker(job);
      done += 1;
      if (done % 1000 === 0 || done === jobs.length) {
        console.log(`  ${done}/${jobs.length} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      }
    }
  }
  await Promise.all([...queues.values()].map(runQueue));
}

async function listJsonFiles(dir) {
  const files = [];
  async function walk(current) {
    let entries = [];
    try {
      entries = await import('node:fs/promises').then((fs) => fs.readdir(current, { withFileTypes: true }));
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && entry.name.endsWith('.json')) files.push(full);
    }
  }
  await walk(dir);
  return files;
}

async function sizeBytes(target) {
  if (!existsSync(target)) return 0;
  let total = 0;
  async function walk(current) {
    const fs = await import('node:fs/promises');
    const stat = await fs.stat(current);
    if (stat.isFile()) {
      total += stat.size;
      return;
    }
    if (!stat.isDirectory()) return;
    for (const entry of await fs.readdir(current)) await walk(path.join(current, entry));
  }
  await walk(target);
  return total;
}

async function archiveNode(node) {
  const objectDir = path.join(node.dir, 'objects');
  const archiveDir = path.join(node.dir, 'archives');
  await mkdir(archiveDir, { recursive: true });
  const files = await listJsonFiles(objectDir);
  const groups = new Map();
  for (const file of files) {
    const bytes = await readFile(file);
    const object = JSON.parse(bytes.toString('utf8'));
    if (object.type !== 'activity.created') continue;
    const actor = object.actor;
    const startedAt = object.body?.started_at;
    if (!actor || !startedAt || !startedAt.startsWith(String(year))) continue;
    const id = path.basename(file, '.json');
    const key = `${actor}:${year}`;
    if (!groups.has(key)) groups.set(key, { actor, ids: [], entries: [] });
    groups.get(key).ids.push(id);
    groups.get(key).entries.push({ id, file, object });
  }

  let archivedObjects = 0;
  let archiveBytes = 0;
  let summaryCount = 0;
  for (const group of [...groups.values()].sort((a, b) => a.actor.localeCompare(b.actor))) {
    group.entries.sort((a, b) => a.id.localeCompare(b.id));
    const payload = {
      format: 'divehubs.sealed_archive.v0',
      subject_pubkey: group.actor,
      year,
      objects: group.entries.map((entry) => entry.object),
    };
    const payloadCanonical = canonicalJson(payload);
    const payloadHash = sha256Hex(payloadCanonical);
    const compressed = gzipSync(payloadCanonical, { level: 9 });
    const activityRoot = merkleRoot(group.ids);
    const summary = {
      type: 'summary.created',
      version: '0',
      created_at: `${year + 1}-01-01T00:00:00Z`,
      actor: group.actor,
      body: {
        summary_scope: 'user_year',
        subject_pubkey: group.actor,
        activity_type: 'skydive',
        year,
        source: {
          from: `${year}-01-01T00:00:00Z`,
          to: `${year}-12-31T23:59:59Z`,
        },
        counts: {
          activities: group.entries.length,
        },
        activity_root: activityRoot,
        archive: {
          format: 'divehubs.sealed_archive.v0',
          compression: 'gzip',
          payload_hash: payloadHash,
          object_count: group.entries.length,
        },
        algorithm: 'divehubs-summary-user-year-v0',
      },
    };
    const summaryId = objectId(summary);
    const archivePath = path.join(archiveDir, group.actor.slice(0, 2), group.actor.slice(2, 4), `${summaryId}.json.gz`);
    await mkdir(path.dirname(archivePath), { recursive: true });
    await writeFile(archivePath, compressed);
    const reread = gunzipSync(await readFile(archivePath)).toString('utf8');
    if (sha256Hex(reread) !== payloadHash) throw new Error(`archive payload hash mismatch for ${summaryId}`);
    const restored = JSON.parse(reread);
    const restoredIds = restored.objects.map((object) => objectId(object)).sort();
    if (merkleRoot(restoredIds) !== activityRoot) throw new Error(`archive root mismatch for ${summaryId}`);
    await ingest(node, summary);
    for (const entry of group.entries) await rm(entry.file);
    archivedObjects += group.entries.length;
    archiveBytes += compressed.byteLength;
    summaryCount += 1;
  }
  return { groups: groups.size, archivedObjects, archiveBytes, summaryCount };
}

await rm(path.join(root, '.bragi-archive-bench'), { recursive: true, force: true });
await mkdir(path.join(root, '.bragi-archive-bench'), { recursive: true });
const binary = path.join(root, '.bragi-archive-bench/bragi');
await new Promise((resolve, reject) => {
  const child = spawn('go', ['build', '-o', binary, './cmd/bragi'], { cwd: root, stdio: 'inherit' });
  child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`go build exited ${code}`))));
});

const children = nodes.map((node) =>
  spawn(binary, ['serve', '-data', node.dir, '-addr', node.addr, '-base-url', node.url], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  }),
);
for (const child of children) {
  child.stderr.on('data', (data) => {
    const text = data.toString();
    if (!text.includes('bragi serving')) process.stderr.write(text);
  });
}

try {
  await Promise.all(nodes.map(waitForNode));
  const users = Array.from({ length: totalUsers }, () => randomBytes(32).toString('hex'));
  const records = Array.from({ length: totalRecords }, (_, index) => {
    const actor = users[index % users.length];
    const record = makeActivity(index, actor);
    return { ...record, target: nodes[Math.floor(Math.random() * nodes.length)] };
  });

  console.log(`archive bench started: users=${totalUsers} records=${totalRecords} year=${year} nodes=${nodes.length}`);
  console.log('phase 1: random writes');
  await runNodeQueues(records.map((record) => ({ node: record.target, object: record.object })), async (job) => ingest(job.node, job.object));

  console.log('phase 2: replicate to both nodes');
  let inventories = await Promise.all(nodes.map(inventory));
  const byId = new Map(records.map((record) => [record.id, record.object]));
  const replicationJobs = [];
  for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
    for (const [id, object] of byId) {
      if (!inventories[nodeIndex].has(id)) replicationJobs.push({ node: nodes[nodeIndex], object });
    }
  }
  console.log(`  missing copies=${replicationJobs.length}`);
  await runNodeQueues(replicationJobs, async (job) => ingest(job.node, job.object));

  inventories = await Promise.all(nodes.map(inventory));
  const rawCounts = inventories.map((items) => items.size);
  const before = [];
  for (const node of nodes) {
    before.push({
      node: node.url,
      objects_bytes: await sizeBytes(path.join(node.dir, 'objects')),
      archives_bytes: await sizeBytes(path.join(node.dir, 'archives')),
      data_bytes: await sizeBytes(node.dir),
    });
  }

  console.log('phase 3: sealed archive + raw object GC');
  const archiveResults = [];
  for (const node of nodes) archiveResults.push({ node: node.url, ...(await archiveNode(node)) });

  const after = [];
  for (const node of nodes) {
    after.push({
      node: node.url,
      objects_bytes: await sizeBytes(path.join(node.dir, 'objects')),
      archives_bytes: await sizeBytes(path.join(node.dir, 'archives')),
      data_bytes: await sizeBytes(node.dir),
    });
  }

  const result = {
    users: totalUsers,
    records: totalRecords,
    year,
    nodes: nodes.length,
    raw_counts_before_archive: rawCounts,
    archive_results: archiveResults,
    before,
    after,
    savings: before.map((item, index) => {
      const compactTruthBefore = item.objects_bytes;
      const compactTruthAfter = after[index].objects_bytes + after[index].archives_bytes;
      return {
        node: item.node,
        truth_bytes_before: compactTruthBefore,
        truth_bytes_after: compactTruthAfter,
        truth_saved_bytes: compactTruthBefore - compactTruthAfter,
        truth_saved_percent: Number((((compactTruthBefore - compactTruthAfter) / compactTruthBefore) * 100).toFixed(2)),
        total_data_saved_percent: Number((((item.data_bytes - after[index].data_bytes) / item.data_bytes) * 100).toFixed(2)),
      };
    }),
  };
  console.log(JSON.stringify(result, null, 2));
} finally {
  for (const child of children) child.kill('SIGTERM');
}
