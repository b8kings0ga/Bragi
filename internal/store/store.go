package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/b8kings0ga/Bragi/internal/object"
	_ "modernc.org/sqlite"
)

type Store struct {
	Dir       string
	Objects   string
	DBPath    string
	DB        *sql.DB
	CreatedAt time.Time
}

func Init(dir string) error {
	if err := os.MkdirAll(filepath.Join(dir, "objects"), 0o755); err != nil {
		return err
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, "index.db"))
	if err != nil {
		return err
	}
	defer db.Close()
	return migrate(db)
}

func Open(dir string) (*Store, error) {
	if err := Init(dir); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", filepath.Join(dir, "index.db"))
	if err != nil {
		return nil, err
	}
	if _, err := db.Exec(`pragma journal_mode=WAL; pragma busy_timeout=5000;`); err != nil {
		_ = db.Close()
		return nil, err
	}
	return &Store{Dir: dir, Objects: filepath.Join(dir, "objects"), DBPath: filepath.Join(dir, "index.db"), DB: db, CreatedAt: time.Now()}, nil
}

func (s *Store) Close() error { return s.DB.Close() }

func (s *Store) Put(ctx context.Context, env object.Envelope) (string, error) {
	id, b, err := object.ID(env)
	if err != nil {
		return "", err
	}
	path := s.path(id)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return "", err
	}
	if existing, err := os.ReadFile(path); err == nil {
		existingID, _, err := object.ID(mustDecode(existing))
		if err != nil || existingID != id {
			return "", fmt.Errorf("existing object mismatch")
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return "", err
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		return "", err
	}
	return id, s.Index(ctx, id, env)
}

func (s *Store) PutMany(ctx context.Context, envs []object.Envelope) ([]string, error) {
	ids := make([]string, 0, len(envs))
	prepared := make([]struct {
		id  string
		env object.Envelope
		b   []byte
	}, 0, len(envs))
	for _, env := range envs {
		id, b, err := object.ID(env)
		if err != nil {
			return nil, err
		}
		path := s.path(id)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			return nil, err
		}
		if existing, err := os.ReadFile(path); err == nil {
			existingID, _, err := object.ID(mustDecode(existing))
			if err != nil || existingID != id {
				return nil, fmt.Errorf("existing object mismatch")
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, err
		} else if err := os.WriteFile(path, b, 0o644); err != nil {
			return nil, err
		}
		prepared = append(prepared, struct {
			id  string
			env object.Envelope
			b   []byte
		}{id: id, env: env, b: b})
		ids = append(ids, id)
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	for _, item := range prepared {
		if err := indexWith(ctx, tx, item.id, item.env); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return ids, nil
}

func (s *Store) Get(id string) (object.Envelope, []byte, error) {
	b, err := os.ReadFile(s.path(id))
	if err != nil {
		return object.Envelope{}, nil, err
	}
	env, err := object.Decode(b)
	if err != nil {
		return env, nil, err
	}
	actual, canonicalBytes, err := object.ID(env)
	if err != nil {
		return env, nil, err
	}
	if actual != id {
		return env, nil, fmt.Errorf("object hash mismatch: got %s want %s", actual, id)
	}
	return env, canonicalBytes, nil
}

func (s *Store) Bytes(id string) ([]byte, error) {
	_, b, err := s.Get(id)
	return b, err
}

func (s *Store) IDs() ([]string, error) {
	var ids []string
	err := filepath.WalkDir(s.Objects, func(path string, d os.DirEntry, err error) error {
		if err != nil || d.IsDir() || filepath.Ext(path) != ".json" {
			return err
		}
		ids = append(ids, filepath.Base(path[:len(path)-5]))
		return nil
	})
	return ids, err
}

func (s *Store) DeleteObjectFile(id string) error {
	err := os.Remove(s.path(id))
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

func (s *Store) path(id string) string {
	if len(id) < 4 {
		return filepath.Join(s.Objects, "invalid", id+".json")
	}
	return filepath.Join(s.Objects, id[:2], id[2:4], id+".json")
}

func (s *Store) Index(ctx context.Context, id string, env object.Envelope) error {
	return indexWith(ctx, s.DB, id, env)
}

type execer interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func indexWith(ctx context.Context, db execer, id string, env object.Envelope) error {
	body, _ := json.Marshal(env.Body)
	_, err := db.ExecContext(ctx, `insert or ignore into objects(object_id,type,created_at,actor,body_json) values(?,?,?,?,?)`, id, env.Type, env.CreatedAt, env.Actor, string(body))
	if err != nil {
		return err
	}
	switch env.Type {
	case "activity.created":
		_, err = db.ExecContext(ctx, `insert or replace into activities(object_id,activity_type,started_at,actor,dz_name,jump_number,body_json) values(?,?,?,?,?,?,?)`,
			id, str(env.Body["activity_type"]), str(env.Body["started_at"]), env.Actor, str(env.Body["dz_name"]), intVal(env.Body["jump_number"]), string(body))
	case "evidence.created":
		_, err = db.ExecContext(ctx, `insert or replace into evidence(object_id,subject_activity_id,uri,media_type,sha256,captured_at,created_at,body_json) values(?,?,?,?,?,?,?,?)`,
			id, str(env.Body["subject_activity_id"]), str(env.Body["uri"]), str(env.Body["media_type"]), str(env.Body["sha256"]), str(env.Body["captured_at"]), env.CreatedAt, string(body))
	case "claim.created":
		_, err = db.ExecContext(ctx, `insert or replace into claims(object_id,issuer_pubkey,subject_pubkey,claim,created_at,body_json) values(?,?,?,?,?,?)`,
			id, str(env.Body["issuer_pubkey"]), str(env.Body["subject_pubkey"]), str(env.Body["claim"]), env.CreatedAt, string(body))
		if err == nil && str(env.Body["claim"]) == "credential_attestation" {
			_, err = db.ExecContext(ctx, `insert or replace into credentials(object_id,issuer_pubkey,subject_pubkey,credential,valid_from,valid_until,created_at,body_json) values(?,?,?,?,?,?,?,?)`,
				id, str(env.Body["issuer_pubkey"]), str(env.Body["subject_pubkey"]), str(env.Body["credential"]), str(env.Body["valid_from"]), str(env.Body["valid_until"]), env.CreatedAt, string(body))
		}
	case "signature.created":
		_, err = db.ExecContext(ctx, `insert or replace into signatures(object_id,issuer_pubkey,subject,claim,signed_at,signature) values(?,?,?,?,?,?)`,
			id, str(env.Body["issuer_pubkey"]), str(env.Body["subject"]), str(env.Body["claim"]), str(env.Body["signed_at"]), str(env.Body["signature"]))
	case "signature.request":
		requestID := str(env.Body["request_id"])
		if requestID == "" {
			requestID = id
		}
		_, err = db.ExecContext(ctx, `insert or replace into signature_requests(request_id,object_id,activity_hash,subject_pubkey,request_url,body_json) values(?,?,?,?,?,?)`,
			requestID, id, str(env.Body["activity_hash"]), str(env.Body["subject_pubkey"]), str(env.Body["request_url"]), string(body))
	case "anchor.created":
		_, err = db.ExecContext(ctx, `insert or replace into anchors(object_id,root_hash,timestamp,signature) values(?,?,?,?)`,
			id, str(env.Body["root_hash"]), str(env.Body["timestamp"]), str(env.Body["signature"]))
	case "summary.created":
		counts, _ := json.Marshal(env.Body["counts"])
		archive, _ := json.Marshal(env.Body["archive"])
		_, err = db.ExecContext(ctx, `insert or replace into summaries(object_id,scope,subject_pubkey,activity_type,year,activity_root,coach_signature_root,counts_json,archive_json,created_at) values(?,?,?,?,?,?,?,?,?,?)`,
			id, str(env.Body["summary_scope"]), str(env.Body["subject_pubkey"]), str(env.Body["activity_type"]), intVal(env.Body["year"]), str(env.Body["activity_root"]), str(env.Body["coach_signature_root"]), string(counts), string(archive), env.CreatedAt)
	case "archive.created":
		_, err = db.ExecContext(ctx, `insert or replace into archives(object_id,summary_id,subject_pubkey,year,payload_hash,archive_path,created_at) values(?,?,?,?,?,?,?)`,
			id, str(env.Body["summary_id"]), str(env.Body["subject_pubkey"]), intVal(env.Body["year"]), str(env.Body["payload_hash"]), str(env.Body["archive_path"]), env.CreatedAt)
	case "revocation.created":
		_, err = db.ExecContext(ctx, `insert or replace into revocations(object_id,target,issuer_pubkey,created_at,body_json) values(?,?,?,?,?)`,
			id, str(env.Body["target"]), str(env.Body["issuer_pubkey"]), env.CreatedAt, string(body))
	case "load.manifest.created":
		activityIDs, _ := json.Marshal(env.Body["activity_ids"])
		_, err = db.ExecContext(ctx, `insert or replace into load_manifests(object_id,dz_pubkey,dz_name,load_number,activity_root,started_at,activity_ids_json,created_at,body_json) values(?,?,?,?,?,?,?,?,?)`,
			id, str(env.Body["dz_pubkey"]), str(env.Body["dz_name"]), str(env.Body["load_number"]), str(env.Body["activity_root"]), str(env.Body["started_at"]), string(activityIDs), env.CreatedAt, string(body))
	case "profile.pinned":
		_, err = db.ExecContext(ctx, `insert or replace into pins(object_id,actor,target,created_at) values(?,?,?,?)`,
			id, env.Actor, str(env.Body["target"]), env.CreatedAt)
	}
	return err
}

func (s *Store) Rebuild(ctx context.Context) error {
	if err := migrateFresh(s.DB); err != nil {
		return err
	}
	ids, err := s.IDs()
	if err != nil {
		return err
	}
	for _, id := range ids {
		env, _, err := s.Get(id)
		if err != nil {
			return err
		}
		if err := s.Index(ctx, id, env); err != nil {
			return err
		}
	}
	return nil
}

func migrateFresh(db *sql.DB) error {
	stmts := []string{
		`drop table if exists objects`, `drop table if exists activities`, `drop table if exists evidence`, `drop table if exists claims`, `drop table if exists credentials`, `drop table if exists signatures`, `drop table if exists anchors`, `drop table if exists pins`, `drop table if exists signature_requests`, `drop table if exists merkle_roots`, `drop table if exists summaries`, `drop table if exists archives`, `drop table if exists revocations`, `drop table if exists load_manifests`,
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}
	return migrate(db)
}

func migrate(db *sql.DB) error {
	stmts := []string{
		`create table if not exists objects(object_id text primary key,type text not null,created_at text not null,actor text,body_json text not null)`,
		`create table if not exists activities(object_id text primary key,activity_type text not null,started_at text not null,actor text,dz_name text,jump_number integer,body_json text not null)`,
		`create table if not exists evidence(object_id text primary key,subject_activity_id text not null,uri text not null,media_type text not null,sha256 text not null,captured_at text,created_at text not null,body_json text not null)`,
		`create table if not exists claims(object_id text primary key,issuer_pubkey text not null,subject_pubkey text not null,claim text not null,created_at text not null,body_json text not null)`,
		`create table if not exists credentials(object_id text primary key,issuer_pubkey text not null,subject_pubkey text not null,credential text not null,valid_from text,valid_until text,created_at text not null,body_json text not null)`,
		`create table if not exists signatures(object_id text primary key,issuer_pubkey text not null,subject text not null,claim text not null,signed_at text not null,signature text not null)`,
		`create table if not exists anchors(object_id text primary key,root_hash text not null,timestamp text not null,signature text)`,
		`create table if not exists pins(object_id text primary key,actor text,target text not null,created_at text not null)`,
		`create table if not exists signature_requests(request_id text primary key,object_id text not null,activity_hash text not null,subject_pubkey text not null,request_url text not null,body_json text not null)`,
		`create table if not exists merkle_roots(object_id text primary key,kind text not null,period text not null,root_hash text not null)`,
		`create table if not exists summaries(object_id text primary key,scope text not null,subject_pubkey text not null,activity_type text not null,year integer not null,activity_root text not null,coach_signature_root text,counts_json text not null,archive_json text,created_at text not null)`,
		`create table if not exists archives(object_id text primary key,summary_id text not null,subject_pubkey text not null,year integer not null,payload_hash text not null,archive_path text not null,created_at text not null)`,
		`create table if not exists revocations(object_id text primary key,target text not null,issuer_pubkey text,created_at text not null,body_json text not null)`,
		`create table if not exists load_manifests(object_id text primary key,dz_pubkey text,dz_name text,load_number text,activity_root text not null,started_at text,activity_ids_json text not null,created_at text not null,body_json text not null)`,
		`create index if not exists idx_objects_type_created_at on objects(type, created_at)`,
		`create index if not exists idx_signatures_subject on signatures(subject)`,
		`create index if not exists idx_signatures_claim_subject on signatures(claim, subject)`,
		`create index if not exists idx_activities_started_at on activities(started_at)`,
	}
	for _, stmt := range stmts {
		if _, err := db.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

func mustDecode(b []byte) object.Envelope {
	env, _ := object.Decode(b)
	return env
}

func str(v any) string {
	s, _ := v.(string)
	return s
}

func intVal(v any) int {
	switch t := v.(type) {
	case int:
		return t
	case float64:
		return int(t)
	case json.Number:
		i, _ := t.Int64()
		return int(i)
	default:
		return 0
	}
}
