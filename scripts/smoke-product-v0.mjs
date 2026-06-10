import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = process.cwd();
const totalRandom = Number(process.argv[2] ?? 50000);
const totalUser = Number(process.argv[3] ?? 20000);
const ports = [18401, 18402, 18403, 18404, 18405];
const nodes = ports.map((port, i) => ({ port, url: `http://127.0.0.1:${port}`, dir: '' }));
const dzNames = ['Perris', 'Elsinore', 'Arizona', 'Spaceland', 'Bay Area'];
const aircraft = ['Twin Otter', 'Caravan', 'Skyvan', 'PAC 750XL'];
const disciplines = ['belly', 'tracking', 'freefly', 'wingsuit', 'canopy', 'student', 'coach'];

function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}
function objectId(object) {
  const copy = { ...object };
  delete copy.signatures;
  return createHash('sha256').update(canonicalJson(copy)).digest('hex');
}
function pick(values) { return values[Math.floor(Math.random() * values.length)]; }
function makeActivity(index, actor, year = 2026) {
  const startedAt = new Date(Date.UTC(year, 0, 1, 9, 0, 0) + index * 1000).toISOString();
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
      exit_altitude_m: 3600 + (index % 900),
      deployment_altitude_m: 900 + (index % 300),
      freefall_seconds: 35 + (index % 30),
      canopy: `Bench ${120 + (index % 80)}`,
      discipline: pick(disciplines),
      jump_number: index + 1,
      notes: `Product v0 smoke ${index}`,
    },
  };
  return { id: objectId(object), object };
}
async function jsonFetch(url, init) {
  let last;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const res = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
      const text = await res.text();
      if (res.ok) return text ? JSON.parse(text) : null;
      last = new Error(`${res.status} ${url}: ${text}`);
    } catch (err) { last = err; }
    await new Promise((resolve) => setTimeout(resolve, 30 * (attempt + 1)));
  }
  throw last;
}
async function waitHealth(node) {
  for (let i = 0; i < 80; i++) {
    try { await jsonFetch(`${node.url}/health`); return; } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`node not healthy ${node.url}`);
}
async function inventory(node) { return await jsonFetch(`${node.url}/inventory`); }
async function runNodeQueues(jobs, worker, logEvery = 1000) {
  const queues = new Map(nodes.map((node) => [node.url, []]));
  for (const job of jobs) queues.get(job.node.url).push(job);
  let done = 0;
  const started = Date.now();
  await Promise.all([...queues.values()].map(async (queue) => {
    for (const job of queue) {
      await worker(job);
      done++;
      if (done % logEvery === 0 || done === jobs.length) console.log(`  writes ${done}/${jobs.length} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
  }));
}

async function runNodeBatchQueues(jobs, logEvery = 5000) {
  const queues = new Map(nodes.map((node) => [node.url, []]));
  for (const job of jobs) queues.get(job.node.url).push(job.object);
  let done = 0;
  const started = Date.now();
  await Promise.all([...queues.entries()].map(async ([url, queue]) => {
    for (let start = 0; start < queue.length; start += 500) {
      const batch = queue.slice(start, start + 500);
      await jsonFetch(`${url}/objects/ingest-batch`, { method: 'POST', body: JSON.stringify(batch) });
      done += batch.length;
      if (done % logEvery < batch.length || done === jobs.length) console.log(`  writes ${done}/${jobs.length} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }
  }));
}

async function waitConverged(expected, timeoutMs = 180000) {
  const start = Date.now();
  let last = [];
  while (Date.now() - start < timeoutMs) {
    last = await Promise.all(nodes.map(async (node) => (await inventory(node)).length));
    if (last.every((count) => count >= expected)) return { counts: last, elapsed_ms: Date.now() - start };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return { counts: last, elapsed_ms: Date.now() - start, timeout: true };
}

const tmp = await mkdtemp(path.join(tmpdir(), 'bragi-product-v0-'));
const children = [];
try {
  console.log(`building bragi binary in ${tmp}`);
  await new Promise((resolve, reject) => {
    const child = spawn('go', ['build', '-o', path.join(tmp, 'bragi'), './cmd/bragi'], { cwd: root, stdio: 'inherit' });
    child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`go build failed ${code}`)));
  });
  for (const [i, node] of nodes.entries()) node.dir = path.join(tmp, `node${i + 1}`);
  for (const node of nodes) {
    const peers = nodes.filter((candidate) => candidate !== node).map((candidate) => candidate.url).join(',');
    const child = spawn(path.join(tmp, 'bragi'), ['serve', '-data', node.dir, '-addr', `127.0.0.1:${node.port}`, '-base-url', node.url, '-peers', peers], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stderr.on('data', (data) => { const text = data.toString(); if (!text.includes('bragi serving')) process.stderr.write(text); });
    children.push(child);
  }
  await Promise.all(nodes.map(waitHealth));
  console.log('cluster started');

  const randomStarted = Date.now();
  const randomRecords = Array.from({ length: totalRandom }, (_, index) => ({ ...makeActivity(index, randomBytes(32).toString('hex')), target: pick(nodes) }));
  console.log(`test 1: random concurrent writes records=${totalRandom}`);
  await runNodeBatchQueues(randomRecords.map((record) => ({ node: record.target, object: record.object })));
  const randomWriteMs = Date.now() - randomStarted;
  const randomSync = await waitConverged(totalRandom);
  console.log(JSON.stringify({ test: 'random_sync', records: totalRandom, write_ms: randomWriteMs, sync_after_writes_ms: randomSync.elapsed_ms, counts: randomSync.counts, converged: !randomSync.timeout }, null, 2));

  const userPub = randomBytes(32).toString('hex');
  console.log(`test 3: one user jumps=${totalUser}`);
  const userRecords = Array.from({ length: totalUser }, (_, index) => ({ ...makeActivity(index, userPub, 2027), target: pick(nodes) }));
  const userStarted = Date.now();
  await runNodeBatchQueues(userRecords.map((record) => ({ node: record.target, object: record.object })), 5000);
  const expectedTotal = totalRandom + totalUser;
  const userSync = await waitConverged(expectedTotal, 360000);
  const profile = await jsonFetch(`${nodes[0].url}/profile/${encodeURIComponent(userPub)}/verify`);
  console.log(JSON.stringify({ test: 'profile_verify_user_jumps', user: userPub.slice(0, 12), expected_user_jumps: totalUser, total_activities: profile.total_activities, coach_signed_activities: profile.coach_signed_activities, activity_ids: profile.activity_object_ids?.length, activity_root: profile.activity_root, elapsed_ms: Date.now() - userStarted, sync_after_writes_ms: userSync.elapsed_ms, counts: userSync.counts, pass: profile.total_activities === totalUser && profile.activity_object_ids?.length === totalUser && !userSync.timeout }, null, 2));

  console.log('test 2: compaction archive + verify summary/archive');
  const archive = await jsonFetch(`${nodes[0].url}/archives/user-year`, { method: 'POST', body: JSON.stringify({ pubkey: userPub, year: 2027 }) });
  const summaryObj = await jsonFetch(`${nodes[0].url}/objects/${archive.summary_id}`);
  const archiveObj = await jsonFetch(`${nodes[0].url}/objects/${archive.archive_id}`);
  const postArchiveProfile = await jsonFetch(`${nodes[0].url}/profile/${encodeURIComponent(userPub)}/verify`);
  console.log(JSON.stringify({ test: 'compaction_verify', archive_verified: archive.verified, raw_archived: archive.raw_archived, archived_objects: archive.archived_objects, summary_type: summaryObj.type, archive_type: archiveObj.type, summary_counts: summaryObj.body?.counts, post_archive_profile_total: postArchiveProfile.total_activities, pass: archive.verified === true && archive.raw_archived === true && archive.archived_objects === totalUser && summaryObj.body?.counts?.activities === totalUser }, null, 2));
} finally {
  for (const child of children) child.kill('SIGTERM');
  await new Promise((resolve) => setTimeout(resolve, 500));
  await rm(tmp, { recursive: true, force: true });
}
