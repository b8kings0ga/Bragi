import { createHash, randomBytes } from 'node:crypto';

const nodes = [
  'http://127.0.0.1:18101',
  'http://127.0.0.1:18102',
  'http://127.0.0.1:18103',
  'http://127.0.0.1:18104',
  'http://127.0.0.1:18105',
];

const total = Number.parseInt(process.argv[2] ?? '5000', 10);
const concurrency = Number.parseInt(process.argv[3] ?? '100', 10);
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

function objectId(object) {
  const idObject = { ...object };
  delete idObject.signatures;
  return createHash('sha256').update(canonicalJson(idObject)).digest('hex');
}

function pick(values) {
  return values[Math.floor(Math.random() * values.length)];
}

function makeActivity(index) {
  const now = new Date();
  const object = {
    type: 'activity.created',
    version: '0',
    created_at: new Date(now.getTime() + index).toISOString(),
    actor: randomBytes(32).toString('hex'),
    body: {
      activity_type: 'skydive',
      started_at: new Date(now.getTime() - Math.floor(Math.random() * 86_400_000)).toISOString(),
      dz_name: pick(dzNames),
      aircraft: pick(aircraft),
      exit_altitude_m: 3500 + Math.floor(Math.random() * 1100),
      deployment_altitude_m: 900 + Math.floor(Math.random() * 450),
      freefall_seconds: 35 + Math.floor(Math.random() * 30),
      canopy: `Bench canopy ${120 + Math.floor(Math.random() * 90)}`,
      discipline: pick(disciplines),
      jump_number: 10_000 + index,
      notes: `Bench record ${index}`,
    },
  };
  return { id: objectId(object), object };
}

async function jsonFetch(url, init) {
  let lastError;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const response = await fetch(url, {
      ...init,
      headers: { 'content-type': 'application/json', ...init?.headers },
    });
    if (response.ok) {
      return response.json();
    }
    const text = await response.text();
    lastError = new Error(`${response.status} ${url}: ${text}`);
    if (!text.includes('SQLITE_BUSY') && !text.includes('database is locked')) {
      throw lastError;
    }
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

async function runPool(items, worker, limit) {
  let next = 0;
  let done = 0;
  const started = Date.now();
  async function loop() {
    while (next < items.length) {
      const index = next;
      next += 1;
      await worker(items[index], index);
      done += 1;
      if (done % 500 === 0 || done === items.length) {
        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        console.log(`  ${done}/${items.length} in ${elapsed}s`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, loop));
}

async function runNodeQueues(jobs, worker) {
  const started = Date.now();
  let done = 0;
  const byNode = new Map(nodes.map((node) => [node, []]));
  for (const job of jobs) {
    byNode.get(job.node).push(job);
  }
  async function runQueue(queue) {
    for (const job of queue) {
      await worker(job);
      done += 1;
      if (done % 500 === 0 || done === jobs.length) {
        const elapsed = ((Date.now() - started) / 1000).toFixed(1);
        console.log(`  ${done}/${jobs.length} in ${elapsed}s`);
      }
    }
  }
  await Promise.all([...byNode.values()].map(runQueue));
}

function countMapItems(maps) {
  return maps.map((items) => items.size);
}

const started = Date.now();
const records = Array.from({ length: total }, (_, index) => {
  const record = makeActivity(index + 1);
  return { ...record, target: pick(nodes) };
});

console.log(`bench started: records=${total} nodes=${nodes.length} concurrency=${concurrency}`);
console.log('phase 1: random writes');
await runNodeQueues(
  records.map((record) => ({ node: record.target, object: record.object })),
  async (job) => ingest(job.node, job.object),
);

console.log('phase 2: inventory after writes');
let inventories = await Promise.all(nodes.map(inventory));
console.log(`  counts=${countMapItems(inventories).join('/')}`);

console.log('phase 3: replicate missing objects');
const byId = new Map(records.map((record) => [record.id, record.object]));
const replicationJobs = [];
for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
  for (const [id, object] of byId) {
    if (!inventories[nodeIndex].has(id)) {
      replicationJobs.push({ node: nodes[nodeIndex], object });
    }
  }
}
console.log(`  missing copies=${replicationJobs.length}`);
await runNodeQueues(replicationJobs, async (job) => ingest(job.node, job.object));

console.log('phase 4: final inventory');
inventories = await Promise.all(nodes.map(inventory));
const counts = countMapItems(inventories);
const expected = byId.size;
const converged = counts.every((count) => count === expected);
const elapsedMs = Date.now() - started;

console.log(JSON.stringify(
  {
    records: total,
    unique_objects: expected,
    nodes: nodes.length,
    final_counts: counts,
    converged,
    elapsed_ms: elapsedMs,
    records_per_second_end_to_end: Number((total / (elapsedMs / 1000)).toFixed(2)),
  },
  null,
  2,
));
