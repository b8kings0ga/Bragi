import { createHash, randomBytes } from 'node:crypto';

const nodes = [
  'http://127.0.0.1:18101',
  'http://127.0.0.1:18102',
  'http://127.0.0.1:18103',
  'http://127.0.0.1:18104',
  'http://127.0.0.1:18105',
];

const dzNames = ['Skydive Perris', 'Elsinore DZ', 'Skydive Arizona', 'Bay Area Skydiving', 'Skydive Spaceland'];
const aircraft = ['Twin Otter', 'Caravan', 'Skyvan', 'PAC 750XL'];
const disciplines = ['belly', 'tracking', 'freefly', 'wingsuit', 'canopy', 'student', 'coach'];

let sequence = 1;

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

function makeActivity() {
  const now = new Date();
  const actor = randomBytes(32).toString('hex');
  const jumpNumber = 1000 + sequence;
  const object = {
    type: 'activity.created',
    version: '0',
    created_at: now.toISOString(),
    actor,
    body: {
      activity_type: 'skydive',
      started_at: new Date(now.getTime() - Math.floor(Math.random() * 30) * 60_000).toISOString(),
      dz_name: pick(dzNames),
      aircraft: pick(aircraft),
      exit_altitude_m: 3800 + Math.floor(Math.random() * 600),
      deployment_altitude_m: 950 + Math.floor(Math.random() * 300),
      freefall_seconds: 42 + Math.floor(Math.random() * 18),
      canopy: `Demo canopy ${150 + Math.floor(Math.random() * 40)}`,
      discipline: pick(disciplines),
      jump_number: jumpNumber,
      notes: `Multi-core demo record ${sequence}`,
    },
  };
  sequence += 1;
  return { id: objectId(object), object };
}

async function jsonFetch(url, init) {
  const response = await fetch(url, {
    ...init,
    headers: { 'content-type': 'application/json', ...init?.headers },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${response.status} ${url}: ${text}`);
  }
  return response.json();
}

async function inventory(node) {
  const items = await jsonFetch(`${node}/inventory`);
  return new Map(items.map((item) => [item.object_id, item]));
}

async function ingest(node, object) {
  return jsonFetch(`${node}/objects/ingest`, { method: 'POST', body: JSON.stringify(object) });
}

async function replicateOnce() {
  const inventories = await Promise.all(nodes.map((node) => inventory(node).catch(() => new Map())));
  let copied = 0;

  for (let targetIndex = 0; targetIndex < nodes.length; targetIndex += 1) {
    const target = nodes[targetIndex];
    const targetInventory = inventories[targetIndex];

    for (let sourceIndex = 0; sourceIndex < nodes.length; sourceIndex += 1) {
      if (sourceIndex === targetIndex) continue;
      const source = nodes[sourceIndex];
      const sourceInventory = inventories[sourceIndex];

      for (const [id] of sourceInventory) {
        if (targetInventory.has(id)) continue;
        const object = await jsonFetch(`${source}/replication/objects/${id}`);
        await ingest(target, object);
        targetInventory.set(id, { object_id: id });
        copied += 1;
      }
    }
  }

  return { copied, counts: inventories.map((items) => items.size) };
}

async function tick() {
  const target = pick(nodes);
  const { id, object } = makeActivity();
  await ingest(target, object);
  const { copied } = await replicateOnce();
  const counts = await Promise.all(nodes.map((node) => inventory(node).then((items) => items.size).catch(() => -1)));
  console.log(
    `[${new Date().toISOString()}] wrote ${id.slice(0, 12)} to ${target.replace('http://127.0.0.1:', ':')} copied=${copied} counts=${counts.join('/')}`,
  );
}

console.log(`multi-core demo started with ${nodes.length} nodes`);
console.log(nodes.join('\n'));

await tick();
setInterval(() => {
  tick().catch((error) => console.error(`[${new Date().toISOString()}]`, error.message));
}, 1000);
