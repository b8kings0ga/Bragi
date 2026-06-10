import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const nodes = [
  'http://127.0.0.1:18101',
  'http://127.0.0.1:18102',
  'http://127.0.0.1:18103',
  'http://127.0.0.1:18104',
  'http://127.0.0.1:18105',
];

const nodeDbPaths = [
  '.bragi-nodes/node1/index.db',
  '.bragi-nodes/node2/index.db',
  '.bragi-nodes/node3/index.db',
  '.bragi-nodes/node4/index.db',
  '.bragi-nodes/node5/index.db',
];

const userCount = Number.parseInt(process.argv[2] ?? '50', 10);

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

function objectId(object) {
  const idObject = { ...object };
  delete idObject.signatures;
  return createHash('sha256').update(canonicalJson(idObject)).digest('hex');
}

function pick(values) {
  return values[Math.floor(Math.random() * values.length)];
}

async function jsonFetch(url, init) {
  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await fetch(url, {
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
    });
    if (response.ok) return response.json();
    const text = await response.text();
    lastError = new Error(`${response.status} ${url}: ${text}`);
    if (!text.includes('SQLITE_BUSY') && !text.includes('database is locked')) throw lastError;
    await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
  }
  throw lastError;
}

async function ingest(node, object) {
  return jsonFetch(`${node}/objects/ingest`, { method: 'POST', body: JSON.stringify(object) });
}

async function inventory(node) {
  const items = await jsonFetch(`${node}/inventory`);
  return new Map(items.map((item) => [item.object_id, item]));
}

function claimObject(issuer, subject, index) {
  return {
    type: 'claim.created',
    version: '0',
    created_at: new Date(Date.now() + index).toISOString(),
    actor: issuer,
    body: {
      issuer_pubkey: issuer,
      subject_pubkey: subject,
      claim: 'identity_attestation',
      context: 'met_in_person',
      signed_at: new Date(Date.now() + index).toISOString(),
    },
  };
}

async function runNodeQueues(jobs, worker) {
  const byNode = new Map(nodes.map((node) => [node, []]));
  for (const job of jobs) byNode.get(job.node).push(job);
  await Promise.all([...byNode.values()].map(async (queue) => {
    for (const job of queue) await worker(job);
  }));
}

async function replicateAll(records) {
  let inventories = await Promise.all(nodes.map(inventory));
  const byId = new Map(records.map((record) => [record.id, record.object]));
  const jobs = [];
  for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
    for (const [id, object] of byId) {
      if (!inventories[nodeIndex].has(id)) jobs.push({ node: nodes[nodeIndex], object });
    }
  }
  await runNodeQueues(jobs, async (job) => ingest(job.node, job.object));
  inventories = await Promise.all(nodes.map(inventory));
  return inventories.map((items) => items.size);
}

function readEdges(dbPath) {
  const output = execFileSync('sqlite3', [
    dbPath,
    "select issuer_pubkey || '|' || subject_pubkey from claims where claim='identity_attestation' order by issuer_pubkey, subject_pubkey;",
  ], { encoding: 'utf8' });
  return output.trim().split('\n').filter(Boolean).map((line) => line.split('|'));
}

function shortestPath(edges, start, end) {
  const graph = new Map();
  for (const [from, to] of edges) {
    if (!graph.has(from)) graph.set(from, []);
    graph.get(from).push(to);
  }
  for (const values of graph.values()) values.sort();
  const queue = [[start]];
  const seen = new Set([start]);
  while (queue.length > 0) {
    const path = queue.shift();
    const last = path[path.length - 1];
    if (last === end) return path;
    for (const next of graph.get(last) ?? []) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push([...path, next]);
    }
  }
  return [];
}

const users = Array.from({ length: userCount }, () => randomBytes(32).toString('hex'));
const records = [];
let index = 0;
for (let i = 0; i < users.length - 1; i += 1) {
  for (const [issuer, subject] of [[users[i], users[i + 1]], [users[i + 1], users[i]]]) {
    index += 1;
    const object = claimObject(issuer, subject, index);
    records.push({ id: objectId(object), object, target: pick(nodes) });
  }
}

const started = Date.now();
console.log(`claim bench started: users=${userCount} claims=${records.length}`);
await runNodeQueues(records.map((record) => ({ node: record.target, object: record.object })), async (job) => ingest(job.node, job.object));
const counts = await replicateAll(records);
const paths = nodeDbPaths.map((dbPath) => shortestPath(readEdges(dbPath), users[0], users[users.length - 1]));
const pathSignatures = paths.map((path) => path.join('>'));
const converged = counts.every((count) => count === records.length) && pathSignatures.every((path) => path === pathSignatures[0]);
console.log(JSON.stringify({
  users: userCount,
  claims: records.length,
  final_counts: counts,
  path_lengths: paths.map((path) => path.length),
  first_to_last_path: paths[0].map((user) => user.slice(0, 10)),
  converged,
  elapsed_ms: Date.now() - started,
}, null, 2));
