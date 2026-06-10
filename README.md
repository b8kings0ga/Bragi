# DiveHubs Frontend PWA v0

Local-first skydiving logbook frontend for DiveHubs Core.

## Commands

```bash
npm install
npm run dev
npm run typecheck
npm test
npm run build
npm run smoke:product-v0 -- 50000 20000
```

The app opens directly to the local logbook experience. Core API calls are best-effort; creating a local skydive record does not require the Core server to be running.

## Core

Run one node:

```bash
go run ./cmd/bragi serve -data .bragi -addr 127.0.0.1:18101 -base-url http://127.0.0.1:18101
```

Run a node that can write immediately and proxy reads until it syncs known peers:

```bash
go run ./cmd/bragi serve \
  -data .bragi-node2 \
  -addr 127.0.0.1:18102 \
  -base-url http://127.0.0.1:18102 \
  -peers http://127.0.0.1:18101
```

Core stores immutable objects under `objects/` and rebuildable indexes in `index.db`. SQLite indexes are derived state; `objects/` is the truth layer.

## Storage

The app uses SQLite WASM as the local query layer. It prefers OPFS when the browser exposes it. If OPFS is unavailable, it mirrors local records into browser storage and rebuilds SQLite from that mirror on reload.

## Core API

The client module targets:

- `POST /activities/skydive`
- `POST /objects/ingest`
- `GET /objects/:id`
- `POST /signature-requests`
- `GET /signature-requests/:id`
- `POST /signature-requests/:id/sign`
- `POST /signature-packets/verify`
- `POST /evidence`
- `GET /verify/:id`
- `GET /profile/:pubkey`
- `GET /profile/:pubkey/verify`
- `GET /claims/path?from=:pubkey&to=:pubkey`
- `GET /claims/path?from=:pubkey&to=:pubkey&claim=identity_attestation`
- `POST /claims/credential`
- `GET /credentials/verify?subject_pubkey=:pubkey&credential=is_coach`
- `POST /manifests/load`
- `GET /manifests/load/:id/verify?activity_id=:object_id`
- `POST /merkle/roots`
- `GET /proofs/:id?kind=year&period=2026`
- `POST /anchors`
- `POST /summaries/user-year`
- `POST /archives/user-year`
- `POST /archives/restore`
- `GET /health`
- `GET /ready`
- `GET /inventory`
- `GET /inventory?since_created_at=:timestamp&since_object_id=:id`
- `GET /replication/objects/:id`
- `POST /replication/objects-batch`
- `POST /objects/ingest-batch`

Readiness is intentionally split:

- Writes are accepted once the node is `write_ready`.
- Reads are local after `read_ready`.
- Before `read_ready`, derived reads proxy to known peers and return `X-DiveHubs-Read-Mode: proxied`.

Archive flow:

1. Build deterministic `summary.created` for `subject_pubkey + year`.
2. Write a sealed gzip archive payload.
3. Re-read and verify payload hash and activity root.
4. Write `archive.created`.
5. Remove non-pinned raw activity objects and update derived indexes.

`/health` includes replication lag fields:

- `known_peer_objects`
- `missing_objects`
- `last_sync_duration_ms`
- `last_sync_error`

## Trust Layer

Credential claims use `claim.created` with `claim=credential_attestation`. v0 credentials are explicit strings such as `is_coach`, `is_instructor`, `is_dz_staff`, and can include `valid_from` / `valid_until`. `revocation.created` invalidates credential claims by target object id.

Coach signatures can include role scope:

- `role`
- `credential_ref`
- `scope`

`coach_signed_activities` only counts signatures whose Ed25519 signature is valid and whose signer has an active coach/instructor credential at `signed_at`. Uncredentialed or wrong-role signatures are reported as invalid for the coach-signed count.

Dropzone load manifests use `load.manifest.created` and contain a deterministic `activity_root` over activity object ids. A DZ can sign the manifest with `signature.created` using `claim=dz_attests_load_manifest`.

Offline QR packets can be checked by Core with `POST /signature-packets/verify`. Core validates request packet shape, response signature objects, duplicate subjects, issuer consistency, and signature cryptography.

Evidence uses `evidence.created` with `subject_activity_id`, `uri`, `media_type`, `sha256`, and optional `captured_at`. Core stores and verifies references; it does not interpret video, photo, or device payload content.
