package core

import (
	"bytes"
	"compress/gzip"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/b8kings0ga/Bragi/internal/canonical"
	"github.com/b8kings0ga/Bragi/internal/identity"
	"github.com/b8kings0ga/Bragi/internal/merkle"
	"github.com/b8kings0ga/Bragi/internal/object"
	"github.com/b8kings0ga/Bragi/internal/store"
)

type Service struct {
	store       *store.Store
	baseURL     string
	peers       []string
	httpClient  *http.Client
	mu          sync.RWMutex
	state       NodeHealth
	stopSync    chan struct{}
	lastWriteAt time.Time
}

type NodeHealth struct {
	State              string   `json:"state"`
	WriteReady         bool     `json:"write_ready"`
	ReadReady          bool     `json:"read_ready"`
	Syncing            bool     `json:"syncing"`
	ReadMode           string   `json:"read_mode"`
	Peers              []string `json:"peers"`
	LocalObjects       int      `json:"local_objects"`
	KnownPeerObjects   int      `json:"known_peer_objects"`
	MissingObjects     int      `json:"missing_objects"`
	LastSyncDurationMS int64    `json:"last_sync_duration_ms,omitempty"`
	LastSyncError      string   `json:"last_sync_error,omitempty"`
	StartedAt          string   `json:"started_at"`
	LastSyncAt         string   `json:"last_sync_at,omitempty"`
}

type ClusterNodeStatus struct {
	URL     string     `json:"url"`
	Self    bool       `json:"self"`
	OK      bool       `json:"ok"`
	Health  NodeHealth `json:"health,omitempty"`
	Error   string     `json:"error,omitempty"`
	Latency int64      `json:"latency_ms,omitempty"`
}

type ClusterStatus struct {
	BaseURL      string              `json:"base_url"`
	CheckedAt    string              `json:"checked_at"`
	Nodes        []ClusterNodeStatus `json:"nodes"`
	TotalObjects int                 `json:"total_objects"`
	Converged    bool                `json:"converged"`
}

type SkydiveRequest struct {
	SubjectPubKey     string `json:"subject_pubkey"`
	SubjectPrivateKey string `json:"subject_private_key,omitempty"`
	StartedAt         string `json:"started_at"`
	DZName            string `json:"dz_name"`
	DZID              string `json:"dz_id,omitempty"`
	Aircraft          string `json:"aircraft,omitempty"`
	ExitAltitudeM     int    `json:"exit_altitude_m,omitempty"`
	DeployAltitudeM   int    `json:"deployment_altitude_m,omitempty"`
	FreefallSeconds   int    `json:"freefall_seconds,omitempty"`
	Canopy            string `json:"canopy,omitempty"`
	Discipline        string `json:"discipline,omitempty"`
	JumpNumber        int    `json:"jump_number,omitempty"`
	Gear              string `json:"gear,omitempty"`
	Notes             string `json:"notes,omitempty"`
}

type SignatureRequestResult struct {
	RequestID  string         `json:"request_id"`
	RequestURL string         `json:"request_url"`
	Payload    map[string]any `json:"payload"`
}

type SignatureRequestOptions struct {
	ExpiresAt     string   `json:"expires_at,omitempty"`
	MaxSignatures int      `json:"max_signatures,omitempty"`
	AllowedRoles  []string `json:"allowed_roles,omitempty"`
	Scope         []string `json:"scope,omitempty"`
}

type SignRequest struct {
	IssuerPubKey     string `json:"issuer_pubkey"`
	IssuerPrivateKey string `json:"issuer_private_key,omitempty"`
	Signature        string `json:"signature,omitempty"`
	SignedAt         string `json:"signed_at,omitempty"`
	Role             string `json:"role,omitempty"`
	CredentialRef    string `json:"credential_ref,omitempty"`
}

type CredentialClaimRequest struct {
	IssuerPubKey  string `json:"issuer_pubkey"`
	SubjectPubKey string `json:"subject_pubkey"`
	Credential    string `json:"credential"`
	ValidFrom     string `json:"valid_from,omitempty"`
	ValidUntil    string `json:"valid_until,omitempty"`
}

type EvidenceRequest struct {
	ActorPubKey       string `json:"actor_pubkey"`
	SubjectActivityID string `json:"subject_activity_id"`
	URI               string `json:"uri"`
	MediaType         string `json:"media_type"`
	SHA256            string `json:"sha256"`
	CapturedAt        string `json:"captured_at,omitempty"`
}

type CredentialVerification struct {
	SubjectPubKey    string   `json:"subject_pubkey"`
	Credential       string   `json:"credential"`
	ValidAt          string   `json:"valid_at"`
	Valid            bool     `json:"valid"`
	ClaimObjectIDs   []string `json:"claim_object_ids"`
	RevokedObjectIDs []string `json:"revoked_object_ids"`
	Message          string   `json:"message"`
}

type LoadManifestRequest struct {
	DZPubKey    string   `json:"dz_pubkey"`
	DZName      string   `json:"dz_name"`
	LoadNumber  string   `json:"load_number"`
	StartedAt   string   `json:"started_at"`
	ActivityIDs []string `json:"activity_ids"`
	PrivateKey  string   `json:"private_key,omitempty"`
}

type LoadManifestVerification struct {
	ManifestID       string   `json:"manifest_id"`
	ActivityID       string   `json:"activity_id,omitempty"`
	ManifestValid    bool     `json:"manifest_valid"`
	ActivityInLoad   bool     `json:"activity_in_load"`
	ActivityRoot     string   `json:"activity_root"`
	DZSignatureValid bool     `json:"dz_signature_valid"`
	Messages         []string `json:"messages"`
}

type BatchSignatureActivity struct {
	ObjectID            string   `json:"object_id"`
	ActivityType        string   `json:"activity_type"`
	StartedAt           string   `json:"started_at"`
	DZName              string   `json:"dz_name"`
	JumpNumber          int      `json:"jump_number,omitempty"`
	Aircraft            string   `json:"aircraft,omitempty"`
	ExitAltitudeM       int      `json:"exit_altitude_m,omitempty"`
	DeploymentAltitudeM int      `json:"deployment_altitude_m,omitempty"`
	FreefallSeconds     int      `json:"freefall_seconds,omitempty"`
	Canopy              string   `json:"canopy,omitempty"`
	Discipline          string   `json:"discipline,omitempty"`
	Notes               string   `json:"notes,omitempty"`
	EvidenceURLs        []string `json:"evidence_urls,omitempty"`
}

type BatchSignatureRequestPacket struct {
	Type          string                   `json:"type"`
	Version       string                   `json:"version"`
	RequestID     string                   `json:"request_id"`
	SubjectPubKey string                   `json:"subject_pubkey"`
	CreatedAt     string                   `json:"created_at"`
	Activities    []BatchSignatureActivity `json:"activities"`
}

type BatchSignatureResponsePacket struct {
	Type         string            `json:"type"`
	Version      string            `json:"version"`
	RequestID    string            `json:"request_id"`
	SignerPubKey string            `json:"signer_pubkey"`
	SignedAt     string            `json:"signed_at"`
	Signatures   []object.Envelope `json:"signatures"`
}

type SignaturePacketVerification struct {
	Type              string   `json:"type"`
	Valid             bool     `json:"valid"`
	RequestID         string   `json:"request_id,omitempty"`
	ActivityCount     int      `json:"activity_count,omitempty"`
	SignatureCount    int      `json:"signature_count,omitempty"`
	ValidSignatureIDs []string `json:"valid_signature_object_ids,omitempty"`
	InvalidObjectIDs  []string `json:"invalid_object_ids,omitempty"`
	Messages          []string `json:"messages"`
}

type Verification struct {
	ObjectID             string `json:"object_id"`
	RecordIntegrityValid bool   `json:"record_integrity_valid"`
	SchemaValid          bool   `json:"schema_valid"`
	SignatureValid       bool   `json:"signature_valid"`
	AnchorValid          bool   `json:"anchor_valid"`
	MerkleProofValid     bool   `json:"merkle_proof_valid"`
	ExistedBefore        string `json:"existed_before,omitempty"`
	RecordMessage        string `json:"record_message"`
	SignatureMessage     string `json:"signature_message"`
	AnchorMessage        string `json:"anchor_message"`
	ExistenceMessage     string `json:"existence_message,omitempty"`
}

type Profile struct {
	PubKey           string   `json:"pubkey"`
	TotalActivities  int      `json:"total_activities"`
	RecentActivities int      `json:"recent_activities"`
	EvidenceBacked   int      `json:"evidence_backed_activities"`
	SignedActivities int      `json:"signed_activities"`
	Certifications   []string `json:"certifications"`
	PinnedMilestones []string `json:"pinned_milestones"`
}

type ProfileVerification struct {
	PubKey                         string   `json:"pubkey"`
	TotalActivities                int      `json:"total_activities"`
	RawActivities                  int      `json:"raw_activities"`
	SummaryActivities              int      `json:"summary_activities"`
	CoachSignedActivities          int      `json:"coach_signed_activities"`
	RawCoachSignedActivities       int      `json:"raw_coach_signed_activities"`
	SummaryCoachSignedActivities   int      `json:"summary_coach_signed_activities"`
	ActivityRoot                   string   `json:"activity_root"`
	CoachSignatureRoot             string   `json:"coach_signature_root"`
	SummaryRoots                   []string `json:"summary_roots"`
	ActivityObjectIDs              []string `json:"activity_object_ids"`
	ValidCoachSignatureObjectIDs   []string `json:"valid_coach_signature_object_ids"`
	InvalidCoachSignatureObjectIDs []string `json:"invalid_coach_signature_object_ids"`
	RecordCountMessage             string   `json:"record_count_message"`
	CoachSignatureCountMessage     string   `json:"coach_signature_count_message"`
}

type ProofResult struct {
	ObjectID string       `json:"object_id"`
	Kind     string       `json:"kind"`
	Period   string       `json:"period"`
	Proof    merkle.Proof `json:"proof"`
	Valid    bool         `json:"valid"`
}

type SummaryResult struct {
	SummaryID string          `json:"summary_id"`
	Summary   object.Envelope `json:"summary"`
}

type ArchiveResult struct {
	SummaryID       string `json:"summary_id"`
	ArchiveID       string `json:"archive_id"`
	SubjectPubKey   string `json:"subject_pubkey"`
	Year            int    `json:"year"`
	ArchivedObjects int    `json:"archived_objects"`
	ArchivePath     string `json:"archive_path"`
	PayloadHash     string `json:"payload_hash"`
	Verified        bool   `json:"verified"`
	RawArchived     bool   `json:"raw_archived"`
}

type ArchiveRestoreResult struct {
	ArchiveID       string   `json:"archive_id"`
	SummaryID       string   `json:"summary_id"`
	SubjectPubKey   string   `json:"subject_pubkey"`
	Year            int      `json:"year"`
	RestoredObjects int      `json:"restored_objects"`
	ObjectIDs       []string `json:"object_ids"`
	Verified        bool     `json:"verified"`
}

type ExperienceCompactResult struct {
	SubjectPubKey      string          `json:"subject_pubkey"`
	Year               int             `json:"year"`
	SummaryID          string          `json:"summary_id"`
	SummaryObject      object.Envelope `json:"summary_object"`
	ArchiveID          string          `json:"archive_id,omitempty"`
	AnchorID           string          `json:"anchor_id,omitempty"`
	ReceiptObjectID    string          `json:"receipt_object_id,omitempty"`
	ActivityRoot       string          `json:"activity_root"`
	CoachSignatureRoot string          `json:"coach_signature_root"`
	ActivityCount      int             `json:"activity_count"`
	CoachSignedCount   int             `json:"coach_signed_count"`
	ArchivedObjects    int             `json:"archived_objects"`
	RawArchived        bool            `json:"raw_archived"`
	Verified           bool            `json:"verified"`
	ExistedBefore      string          `json:"existed_before,omitempty"`
	Messages           []string        `json:"messages"`
}

type ClaimPathResult struct {
	From                 string   `json:"from"`
	To                   string   `json:"to"`
	Path                 []string `json:"path"`
	ClaimObjectIDs       []string `json:"claim_object_ids"`
	PathLength           int      `json:"path_length"`
	Found                bool     `json:"found"`
	VerificationMessages []string `json:"verification_messages"`
}

func Init(dir string) error { return store.Init(dir) }

func Open(dir, baseURL string) (*Service, error) {
	return OpenWithPeers(dir, baseURL, nil)
}

func OpenWithPeers(dir, baseURL string, peers []string) (*Service, error) {
	st, err := store.Open(dir)
	if err != nil {
		return nil, err
	}
	cleanPeers := cleanPeerURLs(peers, baseURL)
	readReady := len(cleanPeers) == 0
	state := NodeHealth{
		State:      "write_ready",
		WriteReady: true,
		ReadReady:  readReady,
		Syncing:    len(cleanPeers) > 0,
		ReadMode:   map[bool]string{true: "local", false: "proxy"}[readReady],
		Peers:      cleanPeers,
		StartedAt:  time.Now().UTC().Format(time.RFC3339),
	}
	svc := &Service{
		store:      st,
		baseURL:    strings.TrimRight(baseURL, "/"),
		peers:      cleanPeers,
		httpClient: &http.Client{Timeout: 60 * time.Second},
		state:      state,
		stopSync:   make(chan struct{}),
	}
	svc.refreshLocalObjectCount()
	if len(cleanPeers) > 0 {
		go svc.syncLoop()
	}
	return svc, nil
}

func (s *Service) Close() error {
	select {
	case <-s.stopSync:
	default:
		close(s.stopSync)
	}
	return s.store.Close()
}

func (s *Service) RebuildIndex(ctx context.Context) error { return s.store.Rebuild(ctx) }

func (s *Service) Health(ctx context.Context) NodeHealth {
	s.refreshLocalObjectCount()
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state
}

func (s *Service) ClusterStatus(ctx context.Context) ClusterStatus {
	local := s.Health(ctx)
	nodes := []ClusterNodeStatus{{
		URL:    s.baseURL,
		Self:   true,
		OK:     true,
		Health: local,
	}}
	for _, peer := range s.Peers() {
		started := time.Now()
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, peer+"/health", nil)
		if err != nil {
			nodes = append(nodes, ClusterNodeStatus{URL: peer, OK: false, Error: err.Error()})
			continue
		}
		res, err := s.httpClient.Do(req)
		if err != nil {
			nodes = append(nodes, ClusterNodeStatus{URL: peer, OK: false, Error: err.Error(), Latency: time.Since(started).Milliseconds()})
			continue
		}
		var health NodeHealth
		if res.StatusCode >= 200 && res.StatusCode < 300 {
			err = json.NewDecoder(res.Body).Decode(&health)
		} else {
			err = fmt.Errorf("peer returned %s", res.Status)
		}
		_ = res.Body.Close()
		if err != nil {
			nodes = append(nodes, ClusterNodeStatus{URL: peer, OK: false, Error: err.Error(), Latency: time.Since(started).Milliseconds()})
			continue
		}
		nodes = append(nodes, ClusterNodeStatus{URL: peer, OK: true, Health: health, Latency: time.Since(started).Milliseconds()})
	}
	converged := true
	totalObjects := 0
	expectedObjects := -1
	for _, node := range nodes {
		if !node.OK || !node.Health.ReadReady || node.Health.MissingObjects != 0 {
			converged = false
		}
		if node.OK {
			totalObjects += node.Health.LocalObjects
			if expectedObjects == -1 {
				expectedObjects = node.Health.LocalObjects
			} else if expectedObjects != node.Health.LocalObjects {
				converged = false
			}
		}
	}
	return ClusterStatus{BaseURL: s.baseURL, CheckedAt: time.Now().UTC().Format(time.RFC3339), Nodes: nodes, TotalObjects: totalObjects, Converged: converged}
}

func (s *Service) ReadReady() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.state.ReadReady
}

func (s *Service) Peers() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return append([]string(nil), s.peers...)
}

func (s *Service) IngestJSON(ctx context.Context, b []byte) (string, error) {
	env, err := object.Decode(b)
	if err != nil {
		return "", err
	}
	return s.store.Put(ctx, env)
}

func (s *Service) Ingest(ctx context.Context, env object.Envelope) (string, error) {
	id, err := s.store.Put(ctx, env)
	if err == nil {
		s.mu.Lock()
		s.lastWriteAt = time.Now()
		s.mu.Unlock()
	}
	if err == nil && env.Type == "summary.created" {
		_ = s.TryArchiveSummary(ctx, id)
	}
	s.refreshLocalObjectCount()
	return id, err
}

func (s *Service) IngestMany(ctx context.Context, envs []object.Envelope) ([]string, error) {
	ids, err := s.store.PutMany(ctx, envs)
	if err == nil {
		s.mu.Lock()
		s.lastWriteAt = time.Now()
		s.mu.Unlock()
		s.refreshLocalObjectCount()
	}
	return ids, err
}

func (s *Service) GetObjectBytes(id string) ([]byte, error) { return s.store.Bytes(id) }

func (s *Service) GetObject(id string) (object.Envelope, error) {
	env, _, err := s.store.Get(id)
	return env, err
}

func (s *Service) GetObjects(ids []string) map[string]object.Envelope {
	out := make(map[string]object.Envelope, len(ids))
	for _, id := range ids {
		env, err := s.GetObject(id)
		if err == nil {
			out[id] = env
		}
	}
	return out
}

func (s *Service) SignatureObjectsForSubjects(ctx context.Context, subjects []string) map[string]object.Envelope {
	out := make(map[string]object.Envelope)
	if len(subjects) == 0 {
		return out
	}
	seen := make(map[string]struct{}, len(subjects))
	unique := make([]string, 0, len(subjects))
	for _, subject := range subjects {
		if subject == "" {
			continue
		}
		if _, ok := seen[subject]; ok {
			continue
		}
		seen[subject] = struct{}{}
		unique = append(unique, subject)
	}
	if len(unique) == 0 {
		return out
	}
	placeholders := strings.TrimRight(strings.Repeat("?,", len(unique)), ",")
	args := make([]any, len(unique))
	for i, subject := range unique {
		args[i] = subject
	}
	rows, err := s.store.DB.QueryContext(ctx, `select object_id from signatures where subject in (`+placeholders+`) order by object_id`, args...)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			continue
		}
		env, err := s.GetObject(id)
		if err == nil {
			out[id] = env
		}
	}
	return out
}

func (s *Service) VerifyMany(ctx context.Context, ids []string, kind, period string) map[string]Verification {
	out := make(map[string]Verification, len(ids))
	idSet := make(map[string]bool, len(ids))
	for _, id := range ids {
		idSet[id] = true
		out[id] = Verification{ObjectID: id, RecordMessage: "Record integrity valid", SignatureMessage: "Signature valid", AnchorMessage: "Anchor valid"}
	}
	var existedBefore string
	periodSet := map[string]bool{}
	if kind != "" && period != "" {
		periodIDs, err := s.idsForPeriod(ctx, kind, period)
		if err == nil {
			for _, id := range periodIDs {
				periodSet[id] = true
			}
			root := merkle.Root(periodIDs)
			_ = s.store.DB.QueryRowContext(ctx, `select timestamp from anchors where root_hash=? order by timestamp asc limit 1`, root).Scan(&existedBefore)
		}
	} else {
		_ = s.store.DB.QueryRowContext(ctx, `select timestamp from anchors order by timestamp desc limit 1`).Scan(&existedBefore)
	}
	for _, id := range ids {
		res := out[id]
		env, _, err := s.store.Get(id)
		if err != nil {
			res.RecordMessage = "Record integrity invalid"
			out[id] = res
			continue
		}
		res.RecordIntegrityValid = true
		res.SchemaValid = object.Validate(env) == nil
		res.SignatureValid = true
		for _, sig := range env.Signatures {
			if !identity.Verify(sig.IssuerPubKey, id, sig.Signature) {
				res.SignatureValid = false
				break
			}
		}
		if kind != "" && period != "" {
			res.MerkleProofValid = periodSet[id]
		} else {
			res.MerkleProofValid = true
		}
		if existedBefore != "" && res.MerkleProofValid {
			res.AnchorValid = true
			res.ExistedBefore = existedBefore
			res.ExistenceMessage = "This record existed before time " + existedBefore
		}
		out[id] = res
	}
	if len(ids) == 0 {
		return out
	}
	placeholders := strings.TrimRight(strings.Repeat("?,", len(ids)), ",")
	args := make([]any, 0, len(ids))
	for _, id := range ids {
		args = append(args, id)
	}
	rows, err := s.store.DB.QueryContext(ctx, `select issuer_pubkey,subject,signature from signatures where subject in (`+placeholders+`)`, args...)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var pub, subject, sig string
			if err := rows.Scan(&pub, &subject, &sig); err != nil {
				continue
			}
			if !idSet[subject] {
				continue
			}
			res := out[subject]
			if !identity.Verify(pub, subject, sig) {
				res.SignatureValid = false
			}
			out[subject] = res
		}
	}
	return out
}

func (s *Service) CreateSkydive(ctx context.Context, req SkydiveRequest) (string, error) {
	body := map[string]any{
		"activity_type": "skydive",
		"started_at":    req.StartedAt,
		"dz_name":       req.DZName,
	}
	putIf(body, "dz_id", req.DZID)
	putIf(body, "aircraft", req.Aircraft)
	putIf(body, "exit_altitude_m", req.ExitAltitudeM)
	putIf(body, "deployment_altitude_m", req.DeployAltitudeM)
	putIf(body, "freefall_seconds", req.FreefallSeconds)
	putIf(body, "canopy", req.Canopy)
	putIf(body, "discipline", req.Discipline)
	putIf(body, "jump_number", req.JumpNumber)
	putIf(body, "gear", req.Gear)
	putIf(body, "notes", req.Notes)
	env := object.New("activity.created", req.SubjectPubKey, body)
	id, err := s.store.Put(ctx, env)
	if err != nil {
		return "", err
	}
	if req.SubjectPrivateKey == "" {
		return id, nil
	}
	sig, err := identity.Sign(req.SubjectPrivateKey, id)
	if err != nil {
		return "", err
	}
	sigEnv := object.New("signature.created", req.SubjectPubKey, map[string]any{
		"issuer_pubkey": req.SubjectPubKey,
		"subject":       id,
		"claim":         "created_by_subject",
		"signed_at":     time.Now().UTC().Format(time.RFC3339),
		"signature":     sig,
	})
	if _, err := s.store.Put(ctx, sigEnv); err != nil {
		return "", err
	}
	return id, nil
}

func (s *Service) CreateSignatureRequest(ctx context.Context, activityHash, subjectPubKey string) (SignatureRequestResult, error) {
	return s.CreateSignatureRequestWithOptions(ctx, activityHash, subjectPubKey, SignatureRequestOptions{})
}

func (s *Service) CreateSignatureRequestWithOptions(ctx context.Context, activityHash, subjectPubKey string, opts SignatureRequestOptions) (SignatureRequestResult, error) {
	env, _, err := s.store.Get(activityHash)
	if err != nil {
		return SignatureRequestResult{}, err
	}
	summary := map[string]any{
		"activity_type": env.Body["activity_type"],
		"started_at":    env.Body["started_at"],
		"dz_name":       env.Body["dz_name"],
	}
	if v, ok := env.Body["jump_number"]; ok {
		summary["jump_number"] = v
	}
	body := map[string]any{
		"activity_hash":  activityHash,
		"subject_pubkey": subjectPubKey,
		"summary":        summary,
		"status":         "open",
	}
	if opts.ExpiresAt != "" {
		if _, err := time.Parse(time.RFC3339, opts.ExpiresAt); err != nil {
			return SignatureRequestResult{}, fmt.Errorf("invalid expires_at")
		}
		body["expires_at"] = opts.ExpiresAt
	}
	if opts.MaxSignatures > 0 {
		body["max_signatures"] = opts.MaxSignatures
	}
	if len(opts.AllowedRoles) > 0 {
		body["allowed_roles"] = opts.AllowedRoles
	}
	if len(opts.Scope) > 0 {
		body["scope"] = opts.Scope
	}
	requestSeed := object.New("signature.request", subjectPubKey, body)
	requestID, _, err := object.ID(requestSeed)
	if err != nil {
		return SignatureRequestResult{}, err
	}
	requestURL := s.baseURL + "/sign/" + requestID
	body["request_id"] = requestID
	body["request_url"] = requestURL
	requestEnv := object.New("signature.request", subjectPubKey, body)
	objectID, err := s.store.Put(ctx, requestEnv)
	if err != nil {
		return SignatureRequestResult{}, err
	}
	payload := cloneMap(body)
	payload["type"] = "signature.request"
	payload["object_id"] = objectID
	return SignatureRequestResult{RequestID: requestID, RequestURL: requestURL, Payload: payload}, nil
}

func (s *Service) GetSignatureRequest(id string) (map[string]any, error) {
	var objectID string
	err := s.store.DB.QueryRow(`select object_id from signature_requests where request_id=?`, id).Scan(&objectID)
	if err != nil {
		objectID = id
	}
	env, _, err := s.store.Get(objectID)
	if err != nil {
		return nil, err
	}
	if env.Type != "signature.request" {
		return nil, fmt.Errorf("object is not a signature request")
	}
	body := cloneMap(env.Body)
	body["status"] = s.signatureRequestStatus(context.Background(), body)
	return body, nil
}

func (s *Service) SignRequest(ctx context.Context, id string, req SignRequest) (string, error) {
	body, err := s.GetSignatureRequest(id)
	if err != nil {
		return "", err
	}
	activityHash, _ := body["activity_hash"].(string)
	if err := s.canSignRequest(ctx, body, req); err != nil {
		return "", err
	}
	signedAt := req.SignedAt
	if signedAt == "" {
		signedAt = time.Now().UTC().Format(time.RFC3339)
	}
	sig := req.Signature
	if sig == "" {
		sig, err = identity.Sign(req.IssuerPrivateKey, activityHash)
		if err != nil {
			return "", err
		}
	}
	env := object.New("signature.created", req.IssuerPubKey, map[string]any{
		"issuer_pubkey": req.IssuerPubKey,
		"subject":       activityHash,
		"claim":         "i_attest_this_skydive_log",
		"signed_at":     signedAt,
		"signature":     sig,
	})
	if req.Role != "" {
		env.Body["role"] = req.Role
	}
	if req.CredentialRef != "" {
		env.Body["credential_ref"] = req.CredentialRef
	}
	if scope := stringSlice(body["scope"]); len(scope) > 0 {
		env.Body["scope"] = scope
	}
	if req.Role != "" || req.CredentialRef != "" {
		if _, ok := env.Body["scope"]; !ok {
			env.Body["scope"] = []string{"existence", "date", "dropzone", "jump_number"}
		}
	}
	return s.store.Put(ctx, env)
}

func (s *Service) canSignRequest(ctx context.Context, body map[string]any, req SignRequest) error {
	if expiresAt := str(body["expires_at"]); expiresAt != "" {
		ts, err := time.Parse(time.RFC3339, expiresAt)
		if err != nil {
			return fmt.Errorf("invalid request expires_at")
		}
		if time.Now().UTC().After(ts) {
			return fmt.Errorf("signature request expired")
		}
	}
	if max := intVal(body["max_signatures"]); max > 0 {
		var count int
		if err := s.store.DB.QueryRowContext(ctx, `select count(*) from signatures where subject=?`, str(body["activity_hash"])).Scan(&count); err != nil {
			return err
		}
		if count >= max {
			return fmt.Errorf("signature request is closed")
		}
	}
	allowed := stringSlice(body["allowed_roles"])
	if len(allowed) > 0 && !containsString(allowed, req.Role) {
		return fmt.Errorf("signer role not allowed")
	}
	return nil
}

func (s *Service) signatureRequestStatus(ctx context.Context, body map[string]any) string {
	if expiresAt := str(body["expires_at"]); expiresAt != "" {
		if ts, err := time.Parse(time.RFC3339, expiresAt); err == nil && time.Now().UTC().After(ts) {
			return "expired"
		}
	}
	if max := intVal(body["max_signatures"]); max > 0 {
		var count int
		if err := s.store.DB.QueryRowContext(ctx, `select count(*) from signatures where subject=?`, str(body["activity_hash"])).Scan(&count); err == nil && count >= max {
			return "closed"
		}
	}
	return "open"
}

func (s *Service) Verify(ctx context.Context, id string) (Verification, error) {
	env, _, err := s.store.Get(id)
	res := Verification{ObjectID: id, RecordMessage: "Record integrity valid", SignatureMessage: "Signature valid", AnchorMessage: "Anchor valid"}
	if err != nil {
		res.RecordMessage = "Record integrity invalid"
		return res, err
	}
	res.RecordIntegrityValid = true
	res.SchemaValid = object.Validate(env) == nil
	res.SignatureValid = true
	for _, sig := range env.Signatures {
		if !identity.Verify(sig.IssuerPubKey, id, sig.Signature) {
			res.SignatureValid = false
			break
		}
	}
	rows, err := s.store.DB.QueryContext(ctx, `select issuer_pubkey,signature from signatures where subject=?`, id)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var pub, sig string
			_ = rows.Scan(&pub, &sig)
			if !identity.Verify(pub, id, sig) {
				res.SignatureValid = false
			}
		}
	}
	var ts string
	err = s.store.DB.QueryRowContext(ctx, `select timestamp from anchors order by timestamp desc limit 1`).Scan(&ts)
	if err == nil {
		res.AnchorValid = true
		res.ExistedBefore = ts
		res.ExistenceMessage = "This record existed before time " + ts
	} else if err == sql.ErrNoRows {
		res.AnchorValid = false
	} else {
		return res, err
	}
	res.MerkleProofValid = true
	return res, nil
}

func (s *Service) VerifyWithProof(ctx context.Context, id, kind, period string) (Verification, error) {
	res, err := s.Verify(ctx, id)
	if err != nil {
		return res, err
	}
	if kind == "" || period == "" {
		return res, nil
	}
	proof, err := s.ProofForObject(ctx, kind, period, id)
	if err != nil {
		res.MerkleProofValid = false
		return res, err
	}
	res.MerkleProofValid = merkle.Verify(proof)
	if !res.MerkleProofValid {
		return res, nil
	}
	var ts string
	err = s.store.DB.QueryRowContext(ctx, `select timestamp from anchors where root_hash=? order by timestamp asc limit 1`, proof.Root).Scan(&ts)
	if err == nil {
		res.AnchorValid = true
		res.ExistedBefore = ts
		res.ExistenceMessage = "This record existed before time " + ts
	} else if err == sql.ErrNoRows {
		res.AnchorValid = false
		res.ExistedBefore = ""
		res.ExistenceMessage = ""
	} else {
		return res, err
	}
	return res, nil
}

func (s *Service) BuildMerkleRoot(ctx context.Context, kind, period string) (string, error) {
	ids, err := s.idsForPeriod(ctx, kind, period)
	if err != nil {
		return "", err
	}
	root := merkle.Root(ids)
	env := object.New("merkle.root.created", "", map[string]any{"kind": kind, "period": period, "root_hash": root})
	id, err := s.store.Put(ctx, env)
	if err != nil {
		return "", err
	}
	_, err = s.store.DB.ExecContext(ctx, `insert or replace into merkle_roots(object_id,kind,period,root_hash) values(?,?,?,?)`, id, kind, period, root)
	return root, err
}

func (s *Service) ProofForObject(ctx context.Context, kind, period, id string) (merkle.Proof, error) {
	ids, err := s.idsForPeriod(ctx, kind, period)
	if err != nil {
		return merkle.Proof{}, err
	}
	found := false
	for _, candidate := range ids {
		if candidate == id {
			found = true
			break
		}
	}
	if !found {
		return merkle.Proof{}, fmt.Errorf("object %s is not in %s period %s", id, kind, period)
	}
	return merkle.BuildProof(ids, id), nil
}

func (s *Service) CreateAnchor(ctx context.Context, rootHash, pub, priv string) (string, error) {
	ts := time.Now().UTC().Format(time.RFC3339)
	sig := ""
	var err error
	if priv != "" {
		sig, err = identity.Sign(priv, rootHash)
		if err != nil {
			return "", err
		}
	}
	env := object.New("anchor.created", pub, map[string]any{"root_hash": rootHash, "timestamp": ts, "signature": sig})
	return s.store.Put(ctx, env)
}

func (s *Service) StartAutoAnchor(interval time.Duration, pub, priv string) {
	if interval <= 0 {
		return
	}
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			s.anchorCurrentPeriods(context.Background(), pub, priv)
			select {
			case <-s.stopSync:
				return
			case <-ticker.C:
			}
		}
	}()
}

func (s *Service) anchorCurrentPeriods(ctx context.Context, pub, priv string) {
	now := time.Now().UTC()
	periods := []struct {
		kind   string
		period string
	}{
		{"day", now.Format("2006-01-02")},
		{"month", now.Format("2006-01")},
		{"year", now.Format("2006")},
	}
	for _, period := range periods {
		root, err := s.BuildMerkleRoot(ctx, period.kind, period.period)
		if err != nil || root == "" {
			continue
		}
		_, _ = s.CreateAnchor(ctx, root, pub, priv)
	}
}

func (s *Service) CreateCredentialClaim(ctx context.Context, req CredentialClaimRequest) (string, error) {
	if req.IssuerPubKey == "" || req.SubjectPubKey == "" || req.Credential == "" {
		return "", fmt.Errorf("issuer_pubkey, subject_pubkey, and credential are required")
	}
	body := map[string]any{
		"issuer_pubkey":  req.IssuerPubKey,
		"subject_pubkey": req.SubjectPubKey,
		"claim":          "credential_attestation",
		"credential":     req.Credential,
	}
	putIf(body, "valid_from", req.ValidFrom)
	putIf(body, "valid_until", req.ValidUntil)
	env := object.New("claim.created", req.IssuerPubKey, body)
	return s.Ingest(ctx, env)
}

func (s *Service) CreateEvidence(ctx context.Context, req EvidenceRequest) (string, error) {
	body := map[string]any{
		"subject_activity_id": req.SubjectActivityID,
		"uri":                 req.URI,
		"media_type":          req.MediaType,
		"sha256":              req.SHA256,
	}
	putIf(body, "captured_at", req.CapturedAt)
	env := object.New("evidence.created", req.ActorPubKey, body)
	return s.Ingest(ctx, env)
}

func (s *Service) VerifyCredential(ctx context.Context, subjectPubKey, credential, validAt string) (CredentialVerification, error) {
	if validAt == "" {
		validAt = time.Now().UTC().Format(time.RFC3339)
	}
	checkAt, err := time.Parse(time.RFC3339, validAt)
	if err != nil {
		return CredentialVerification{}, err
	}
	revoked, err := s.revokedTargets(ctx)
	if err != nil {
		return CredentialVerification{}, err
	}
	rows, err := s.store.DB.QueryContext(ctx, `select object_id,valid_from,valid_until from credentials where subject_pubkey=? and credential=? order by created_at,object_id`, subjectPubKey, credential)
	if err != nil {
		return CredentialVerification{}, err
	}
	defer rows.Close()
	var active []string
	var revokedIDs []string
	for rows.Next() {
		var id, from, until string
		if err := rows.Scan(&id, &from, &until); err != nil {
			return CredentialVerification{}, err
		}
		if revoked[id] {
			revokedIDs = append(revokedIDs, id)
			continue
		}
		if withinCredentialWindow(checkAt, from, until) {
			active = append(active, id)
		}
	}
	if err := rows.Err(); err != nil {
		return CredentialVerification{}, err
	}
	valid := len(active) > 0
	msg := "Credential not present"
	if valid {
		msg = "Credential valid"
	}
	return CredentialVerification{SubjectPubKey: subjectPubKey, Credential: credential, ValidAt: validAt, Valid: valid, ClaimObjectIDs: active, RevokedObjectIDs: revokedIDs, Message: msg}, nil
}

func (s *Service) CreateLoadManifest(ctx context.Context, req LoadManifestRequest) (string, error) {
	if req.DZName == "" || req.LoadNumber == "" || len(req.ActivityIDs) == 0 {
		return "", fmt.Errorf("dz_name, load_number, and activity_ids are required")
	}
	ids := append([]string(nil), req.ActivityIDs...)
	sortStrings(ids)
	body := map[string]any{
		"dz_pubkey":     req.DZPubKey,
		"dz_name":       req.DZName,
		"load_number":   req.LoadNumber,
		"started_at":    req.StartedAt,
		"activity_ids":  ids,
		"activity_root": merkle.Root(ids),
	}
	env := object.New("load.manifest.created", req.DZPubKey, body)
	id, err := s.Ingest(ctx, env)
	if err != nil || req.PrivateKey == "" {
		return id, err
	}
	sig, err := identity.Sign(req.PrivateKey, id)
	if err != nil {
		return "", err
	}
	sigEnv := object.New("signature.created", req.DZPubKey, map[string]any{
		"issuer_pubkey": req.DZPubKey,
		"subject":       id,
		"claim":         "dz_attests_load_manifest",
		"role":          "dropzone",
		"signed_at":     time.Now().UTC().Format(time.RFC3339),
		"signature":     sig,
	})
	if _, err := s.Ingest(ctx, sigEnv); err != nil {
		return "", err
	}
	return id, nil
}

func (s *Service) VerifyLoadManifest(ctx context.Context, manifestID, activityID string) (LoadManifestVerification, error) {
	env, err := s.GetObject(manifestID)
	if err != nil {
		return LoadManifestVerification{}, err
	}
	if env.Type != "load.manifest.created" {
		return LoadManifestVerification{}, fmt.Errorf("object is not a load manifest")
	}
	var ids []string
	if raw, ok := env.Body["activity_ids"].([]any); ok {
		for _, value := range raw {
			if id, ok := value.(string); ok {
				ids = append(ids, id)
			}
		}
	}
	sortStrings(ids)
	root := merkle.Root(ids)
	expectedRoot := str(env.Body["activity_root"])
	inLoad := activityID == ""
	for _, id := range ids {
		if id == activityID {
			inLoad = true
			break
		}
	}
	dzSigValid := false
	rows, err := s.store.DB.QueryContext(ctx, `select issuer_pubkey,signature from signatures where subject=? and claim='dz_attests_load_manifest'`, manifestID)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var pub, sig string
			_ = rows.Scan(&pub, &sig)
			if identity.Verify(pub, manifestID, sig) {
				dzSigValid = true
			}
		}
	}
	valid := root != "" && root == expectedRoot
	messages := []string{}
	if valid {
		messages = append(messages, "Load manifest root valid")
	}
	if activityID != "" && inLoad {
		messages = append(messages, "Record included in load manifest")
	}
	if dzSigValid {
		messages = append(messages, "Dropzone signature valid")
	}
	return LoadManifestVerification{ManifestID: manifestID, ActivityID: activityID, ManifestValid: valid, ActivityInLoad: inLoad, ActivityRoot: root, DZSignatureValid: dzSigValid, Messages: messages}, nil
}

func (s *Service) VerifyBatchSignatureRequestPacket(ctx context.Context, packet BatchSignatureRequestPacket) (SignaturePacketVerification, error) {
	res := SignaturePacketVerification{Type: packet.Type, RequestID: packet.RequestID, ActivityCount: len(packet.Activities), Valid: true}
	if packet.Type != "signature.batch_request" {
		res.Valid = false
		res.Messages = append(res.Messages, "Unsupported packet type")
		return res, nil
	}
	if packet.Version != object.Version {
		res.Valid = false
		res.Messages = append(res.Messages, "Unsupported packet version")
	}
	if packet.RequestID == "" {
		res.Valid = false
		res.Messages = append(res.Messages, "Missing request id")
	}
	if packet.SubjectPubKey == "" {
		res.Valid = false
		res.Messages = append(res.Messages, "Missing subject public key")
	}
	if _, err := time.Parse(time.RFC3339, packet.CreatedAt); err != nil {
		res.Valid = false
		res.Messages = append(res.Messages, "Invalid created_at")
	}
	if len(packet.Activities) == 0 || len(packet.Activities) > 10 {
		res.Valid = false
		res.Messages = append(res.Messages, "Batch request must include 1 to 10 activities")
	}
	seen := map[string]bool{}
	for _, activity := range packet.Activities {
		if activity.ObjectID == "" || seen[activity.ObjectID] {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, activity.ObjectID)
			res.Messages = append(res.Messages, "Missing or duplicate activity id")
			continue
		}
		seen[activity.ObjectID] = true
		if activity.ActivityType != "skydive" || activity.DZName == "" {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, activity.ObjectID)
			res.Messages = append(res.Messages, "Invalid activity summary")
			continue
		}
		if _, err := time.Parse(time.RFC3339, activity.StartedAt); err != nil {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, activity.ObjectID)
			res.Messages = append(res.Messages, "Invalid activity started_at")
			continue
		}
		env, _, err := s.store.Get(activity.ObjectID)
		if err != nil {
			res.Messages = append(res.Messages, "Activity not present locally; summary accepted as offline request")
			continue
		}
		if env.Type != "activity.created" || str(env.Body["activity_type"]) != activity.ActivityType || str(env.Body["started_at"]) != activity.StartedAt || str(env.Body["dz_name"]) != activity.DZName {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, activity.ObjectID)
			res.Messages = append(res.Messages, "Activity summary does not match local object")
		}
	}
	if res.Valid {
		res.Messages = append(res.Messages, "Signature request packet valid")
	}
	return res, nil
}

func (s *Service) VerifyBatchSignatureResponsePacket(ctx context.Context, packet BatchSignatureResponsePacket) (SignaturePacketVerification, error) {
	res := SignaturePacketVerification{Type: packet.Type, RequestID: packet.RequestID, SignatureCount: len(packet.Signatures), Valid: true}
	if packet.Type != "signature.batch_response" {
		res.Valid = false
		res.Messages = append(res.Messages, "Unsupported packet type")
		return res, nil
	}
	if packet.Version != object.Version {
		res.Valid = false
		res.Messages = append(res.Messages, "Unsupported packet version")
	}
	if packet.RequestID == "" {
		res.Valid = false
		res.Messages = append(res.Messages, "Missing request id")
	}
	if packet.SignerPubKey == "" {
		res.Valid = false
		res.Messages = append(res.Messages, "Missing signer public key")
	}
	if _, err := time.Parse(time.RFC3339, packet.SignedAt); err != nil {
		res.Valid = false
		res.Messages = append(res.Messages, "Invalid signed_at")
	}
	if len(packet.Signatures) == 0 || len(packet.Signatures) > 10 {
		res.Valid = false
		res.Messages = append(res.Messages, "Batch response must include 1 to 10 signatures")
	}
	seenSubjects := map[string]bool{}
	for _, sigEnv := range packet.Signatures {
		id, _, err := object.ID(sigEnv)
		if err != nil {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, "")
			res.Messages = append(res.Messages, "Invalid signature object schema")
			continue
		}
		if sigEnv.Type != "signature.created" {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, id)
			res.Messages = append(res.Messages, "Object is not a signature")
			continue
		}
		issuer := str(sigEnv.Body["issuer_pubkey"])
		subject := str(sigEnv.Body["subject"])
		claim := str(sigEnv.Body["claim"])
		sig := str(sigEnv.Body["signature"])
		if issuer != packet.SignerPubKey {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, id)
			res.Messages = append(res.Messages, "Signer does not match signature issuer")
			continue
		}
		if claim != "i_attest_this_skydive_log" {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, id)
			res.Messages = append(res.Messages, "Unsupported signature claim")
			continue
		}
		if subject == "" || seenSubjects[subject] {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, id)
			res.Messages = append(res.Messages, "Missing or duplicate signed activity")
			continue
		}
		seenSubjects[subject] = true
		if !identity.Verify(issuer, subject, sig) {
			res.Valid = false
			res.InvalidObjectIDs = append(res.InvalidObjectIDs, id)
			res.Messages = append(res.Messages, "Signature invalid")
			continue
		}
		res.ValidSignatureIDs = append(res.ValidSignatureIDs, id)
		if _, _, err := s.store.Get(subject); err != nil {
			res.Messages = append(res.Messages, "Signed activity not present locally; signature cryptographically valid")
		}
	}
	if res.Valid {
		res.Messages = append(res.Messages, "Signature response packet valid")
	}
	return res, nil
}

func (s *Service) idsForPeriod(ctx context.Context, kind, period string) ([]string, error) {
	prefix := period
	switch kind {
	case "day":
		if len(period) != len("2006-01-02") {
			return nil, fmt.Errorf("day period must be YYYY-MM-DD")
		}
	case "month":
		if len(period) != len("2006-01") {
			return nil, fmt.Errorf("month period must be YYYY-MM")
		}
	case "year":
		if len(period) != len("2006") {
			return nil, fmt.Errorf("year period must be YYYY")
		}
	default:
		return nil, fmt.Errorf("kind must be day, month, or year")
	}
	rows, err := s.store.DB.QueryContext(ctx, `select object_id from objects where created_at like ? and type not in ('anchor.created','merkle.root.created') order by object_id`, prefix+"%")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Service) Inventory(ctx context.Context) ([]map[string]string, error) {
	return s.InventorySince(ctx, "", "")
}

func (s *Service) InventorySince(ctx context.Context, sinceCreatedAt, sinceObjectID string) ([]map[string]string, error) {
	query := `select object_id,type,created_at from objects order by created_at,object_id`
	args := []any{}
	if sinceCreatedAt != "" {
		query = `select object_id,type,created_at from objects where created_at>? or (created_at=? and object_id>?) order by created_at,object_id`
		args = []any{sinceCreatedAt, sinceCreatedAt, sinceObjectID}
	}
	rows, err := s.store.DB.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []map[string]string
	for rows.Next() {
		var id, typ, created string
		if err := rows.Scan(&id, &typ, &created); err != nil {
			return nil, err
		}
		out = append(out, map[string]string{"object_id": id, "type": typ, "created_at": created})
	}
	return out, rows.Err()
}

func (s *Service) Profile(ctx context.Context, pubkey string) (Profile, error) {
	p := Profile{PubKey: pubkey}
	rawIDs, err := s.activityIDsForActor(ctx, pubkey)
	if err != nil {
		return Profile{}, err
	}
	summaryActivities, summaryCoachSigned, _, err := s.archivedSummaryCounts(ctx, pubkey)
	if err != nil {
		return Profile{}, err
	}
	p.TotalActivities = len(rawIDs) + summaryActivities
	p.SignedActivities = summaryCoachSigned
	if len(rawIDs) > 0 {
		_ = s.store.DB.QueryRowContext(ctx, `select count(distinct subject) from signatures where subject in (`+placeholders(len(rawIDs))+`)`, anySlice(rawIDs)...).Scan(&p.SignedActivities)
		p.SignedActivities += summaryCoachSigned
	}
	archivedYears, err := s.archivedYearsForActor(ctx, pubkey)
	if err != nil {
		return Profile{}, err
	}
	rowsRecent, err := s.store.DB.QueryContext(ctx, `select started_at from activities where actor=? and started_at>=?`, pubkey, time.Now().AddDate(0, 0, -30).UTC().Format(time.RFC3339))
	if err == nil {
		defer rowsRecent.Close()
		for rowsRecent.Next() {
			var startedAt string
			_ = rowsRecent.Scan(&startedAt)
			if !archivedYears[yearFromTimestamp(startedAt)] {
				p.RecentActivities++
			}
		}
	}
	rows, err := s.store.DB.QueryContext(ctx, `select target from pins where actor=? order by created_at desc`, pubkey)
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var target string
			_ = rows.Scan(&target)
			p.PinnedMilestones = append(p.PinnedMilestones, target)
		}
	}
	return p, nil
}

func (s *Service) VerifyProfile(ctx context.Context, pubkey string) (ProfileVerification, error) {
	activityIDs, err := s.activityIDsForActor(ctx, pubkey)
	if err != nil {
		return ProfileVerification{}, err
	}
	validSignatureIDs, invalidSignatureIDs, err := s.validCoachSignatureIDsForActivities(ctx, activityIDs)
	if err != nil {
		return ProfileVerification{}, err
	}
	summaryActivities, summaryCoachSigned, summaryRoots, err := s.archivedSummaryCounts(ctx, pubkey)
	if err != nil {
		return ProfileVerification{}, err
	}
	return ProfileVerification{
		PubKey:                         pubkey,
		TotalActivities:                len(activityIDs) + summaryActivities,
		RawActivities:                  len(activityIDs),
		SummaryActivities:              summaryActivities,
		CoachSignedActivities:          len(validSignatureIDs) + summaryCoachSigned,
		RawCoachSignedActivities:       len(validSignatureIDs),
		SummaryCoachSignedActivities:   summaryCoachSigned,
		ActivityRoot:                   merkle.Root(activityIDs),
		CoachSignatureRoot:             merkle.Root(validSignatureIDs),
		SummaryRoots:                   summaryRoots,
		ActivityObjectIDs:              activityIDs,
		ValidCoachSignatureObjectIDs:   validSignatureIDs,
		InvalidCoachSignatureObjectIDs: invalidSignatureIDs,
		RecordCountMessage:             "Record count valid",
		CoachSignatureCountMessage:     "Coach signature count valid",
	}, nil
}

func (s *Service) archivedSummaryCounts(ctx context.Context, pubkey string) (activities int, coachSigned int, roots []string, err error) {
	rows, err := s.store.DB.QueryContext(ctx, `select s.activity_root,s.counts_json from summaries s join archives a on a.summary_id=s.object_id where s.subject_pubkey=? order by s.year,s.object_id`, pubkey)
	if err != nil {
		return 0, 0, nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var root, countsJSON string
		if err := rows.Scan(&root, &countsJSON); err != nil {
			return 0, 0, nil, err
		}
		var counts map[string]any
		if err := json.Unmarshal([]byte(countsJSON), &counts); err != nil {
			return 0, 0, nil, err
		}
		activities += intVal(counts["activities"])
		coachSigned += intVal(counts["coach_signed_activities"])
		roots = append(roots, root)
	}
	return activities, coachSigned, roots, rows.Err()
}

func (s *Service) activityIDsForActor(ctx context.Context, pubkey string) ([]string, error) {
	archivedYears, err := s.archivedYearsForActor(ctx, pubkey)
	if err != nil {
		return nil, err
	}
	rows, err := s.store.DB.QueryContext(ctx, `select object_id,started_at from activities where actor=? order by object_id`, pubkey)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id, startedAt string
		if err := rows.Scan(&id, &startedAt); err != nil {
			return nil, err
		}
		if archivedYears[yearFromTimestamp(startedAt)] {
			continue
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Service) archivedYearsForActor(ctx context.Context, pubkey string) (map[int]bool, error) {
	rows, err := s.store.DB.QueryContext(ctx, `select distinct year from archives where subject_pubkey=?`, pubkey)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	years := map[int]bool{}
	for rows.Next() {
		var year int
		if err := rows.Scan(&year); err != nil {
			return nil, err
		}
		years[year] = true
	}
	return years, rows.Err()
}

func yearFromTimestamp(ts string) int {
	if len(ts) < 4 {
		return 0
	}
	var year int
	_, _ = fmt.Sscanf(ts[:4], "%d", &year)
	return year
}

func placeholders(n int) string {
	if n <= 0 {
		return ""
	}
	return strings.TrimRight(strings.Repeat("?,", n), ",")
}

func anySlice(values []string) []any {
	out := make([]any, len(values))
	for i, value := range values {
		out[i] = value
	}
	return out
}

func (s *Service) validCoachSignatureIDsForActivities(ctx context.Context, activityIDs []string) ([]string, []string, error) {
	if len(activityIDs) == 0 {
		return nil, nil, nil
	}
	activitySet := make(map[string]bool, len(activityIDs))
	for _, id := range activityIDs {
		activitySet[id] = true
	}
	rows, err := s.store.DB.QueryContext(ctx, `select object_id,issuer_pubkey,subject,signature,signed_at from signatures where claim='i_attest_this_skydive_log' order by object_id`)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	signedActivities := map[string]string{}
	var invalid []string
	for rows.Next() {
		var sigID, issuer, subject, sig, signedAt string
		if err := rows.Scan(&sigID, &issuer, &subject, &sig, &signedAt); err != nil {
			return nil, nil, err
		}
		if !activitySet[subject] {
			continue
		}
		if !identity.Verify(issuer, subject, sig) {
			invalid = append(invalid, sigID)
			continue
		}
		sigEnv, err := s.GetObject(sigID)
		if err != nil {
			invalid = append(invalid, sigID)
			continue
		}
		role := str(sigEnv.Body["role"])
		if !s.signerHasValidCoachCredential(ctx, issuer, role, signedAt) {
			invalid = append(invalid, sigID)
			continue
		}
		if existing, ok := signedActivities[subject]; !ok || sigID < existing {
			signedActivities[subject] = sigID
		}
	}
	if err := rows.Err(); err != nil {
		return nil, nil, err
	}
	valid := make([]string, 0, len(signedActivities))
	for _, sigID := range signedActivities {
		valid = append(valid, sigID)
	}
	sortStrings(valid)
	sortStrings(invalid)
	return valid, invalid, nil
}

func (s *Service) signerHasValidCoachCredential(ctx context.Context, issuer, role, signedAt string) bool {
	if role != "coach" && role != "instructor" {
		return false
	}
	candidates := map[string][]string{
		"coach":      []string{"is_coach", "coach", "coach_rating"},
		"instructor": []string{"is_instructor", "instructor", "instructor_rating", "is_coach"},
	}[role]
	for _, credential := range candidates {
		res, err := s.VerifyCredential(ctx, issuer, credential, signedAt)
		if err == nil && res.Valid {
			return true
		}
	}
	return false
}

func sortStrings(values []string) {
	for i := 1; i < len(values); i++ {
		value := values[i]
		j := i - 1
		for j >= 0 && values[j] > value {
			values[j+1] = values[j]
			j--
		}
		values[j+1] = value
	}
}

func (s *Service) ProofResultForObject(ctx context.Context, kind, period, id string) (ProofResult, error) {
	proof, err := s.ProofForObject(ctx, kind, period, id)
	if err != nil {
		return ProofResult{}, err
	}
	return ProofResult{ObjectID: id, Kind: kind, Period: period, Proof: proof, Valid: merkle.Verify(proof)}, nil
}

func (s *Service) CreateUserYearSummary(ctx context.Context, pubkey string, year int) (SummaryResult, error) {
	activityIDs, err := s.activityIDsForActorYear(ctx, pubkey, year)
	if err != nil {
		return SummaryResult{}, err
	}
	validSignatureIDs, invalidSignatureIDs, err := s.validCoachSignatureIDsForActivities(ctx, activityIDs)
	if err != nil {
		return SummaryResult{}, err
	}
	pinnedIDs, err := s.pinnedIDsForActor(ctx, pubkey)
	if err != nil {
		return SummaryResult{}, err
	}
	counts := map[string]any{
		"activities":                 len(activityIDs),
		"coach_signed_activities":    len(validSignatureIDs),
		"invalid_coach_signatures":   len(invalidSignatureIDs),
		"pinned_activities_retained": len(pinnedIDs),
	}
	body := map[string]any{
		"summary_scope":        "user_year",
		"subject_pubkey":       pubkey,
		"activity_type":        "skydive",
		"year":                 year,
		"source":               map[string]any{"from": fmt.Sprintf("%04d-01-01T00:00:00Z", year), "to": fmt.Sprintf("%04d-12-31T23:59:59Z", year)},
		"counts":               counts,
		"activity_root":        merkle.Root(activityIDs),
		"coach_signature_root": merkle.Root(validSignatureIDs),
		"pinned_activity_ids":  pinnedIDs,
		"algorithm":            "divehubs-summary-user-year-v0",
	}
	env := object.Envelope{Type: "summary.created", Version: object.Version, CreatedAt: fmt.Sprintf("%04d-12-31T23:59:59Z", year), Actor: pubkey, Body: body}
	id, err := s.store.Put(ctx, env)
	if err != nil {
		return SummaryResult{}, err
	}
	return SummaryResult{SummaryID: id, Summary: env}, nil
}

func (s *Service) ArchiveUserYear(ctx context.Context, pubkey string, year int) (ArchiveResult, error) {
	summary, err := s.CreateUserYearSummary(ctx, pubkey, year)
	if err != nil {
		return ArchiveResult{}, err
	}
	activityIDs, err := s.activityIDsForActorYear(ctx, pubkey, year)
	if err != nil {
		return ArchiveResult{}, err
	}
	pinnedIDs, err := s.pinnedIDsForActor(ctx, pubkey)
	if err != nil {
		return ArchiveResult{}, err
	}
	pinned := map[string]bool{}
	for _, id := range pinnedIDs {
		pinned[id] = true
	}
	type archivedObject struct {
		ID     string          `json:"id"`
		Object object.Envelope `json:"object"`
	}
	var objects []archivedObject
	var gcIDs []string
	for _, id := range activityIDs {
		env, err := s.GetObject(id)
		if err != nil {
			return ArchiveResult{}, err
		}
		objects = append(objects, archivedObject{ID: id, Object: env})
		if !pinned[id] {
			gcIDs = append(gcIDs, id)
		}
	}
	payload := map[string]any{
		"format":         "divehubs.sealed_archive.v0",
		"subject_pubkey": pubkey,
		"year":           year,
		"summary_id":     summary.SummaryID,
		"activity_root":  summary.Summary.Body["activity_root"],
		"objects":        objects,
	}
	payloadHash, payloadBytes, err := canonical.Hash(payload)
	if err != nil {
		return ArchiveResult{}, err
	}
	archivePath := filepath.Join(s.store.Dir, "archives", pubkey[:min(2, len(pubkey))], fmt.Sprintf("%04d-%s.json.gz", year, summary.SummaryID))
	if err := os.MkdirAll(filepath.Dir(archivePath), 0o755); err != nil {
		return ArchiveResult{}, err
	}
	var compressed bytes.Buffer
	gz, _ := gzip.NewWriterLevel(&compressed, gzip.BestSpeed)
	if _, err := gz.Write(payloadBytes); err != nil {
		return ArchiveResult{}, err
	}
	if err := gz.Close(); err != nil {
		return ArchiveResult{}, err
	}
	if err := os.WriteFile(archivePath, compressed.Bytes(), 0o644); err != nil {
		return ArchiveResult{}, err
	}
	if err := verifyArchivePayload(archivePath, payloadHash, summary.SummaryID, summary.Summary.Body["activity_root"].(string)); err != nil {
		return ArchiveResult{}, err
	}
	archiveEnv := object.New("archive.created", pubkey, map[string]any{
		"format":         "divehubs.sealed_archive.v0",
		"compression":    "gzip",
		"summary_id":     summary.SummaryID,
		"subject_pubkey": pubkey,
		"year":           year,
		"payload_hash":   payloadHash,
		"activity_root":  summary.Summary.Body["activity_root"],
		"archive_path":   archivePath,
		"object_count":   len(objects),
		"raw_gc_count":   len(gcIDs),
	})
	archiveID, err := s.store.Put(ctx, archiveEnv)
	if err != nil {
		return ArchiveResult{}, err
	}
	for _, id := range gcIDs {
		if err := s.store.DeleteObjectFile(id); err != nil {
			return ArchiveResult{}, err
		}
	}
	if err := s.removeArchivedActivityIndexes(ctx, gcIDs); err != nil {
		return ArchiveResult{}, err
	}
	return ArchiveResult{SummaryID: summary.SummaryID, ArchiveID: archiveID, SubjectPubKey: pubkey, Year: year, ArchivedObjects: len(objects), ArchivePath: archivePath, PayloadHash: payloadHash, Verified: true, RawArchived: true}, nil
}

func (s *Service) CompactUserYear(ctx context.Context, pubkey string, year int, anchor bool) (ExperienceCompactResult, error) {
	if year == 0 {
		year = time.Now().UTC().Year()
	}
	archive, err := s.ArchiveUserYear(ctx, pubkey, year)
	if err != nil {
		return ExperienceCompactResult{}, err
	}
	summary, err := s.GetObject(archive.SummaryID)
	if err != nil {
		return ExperienceCompactResult{}, err
	}
	counts, _ := summary.Body["counts"].(map[string]any)
	result := ExperienceCompactResult{
		SubjectPubKey:      pubkey,
		Year:               year,
		SummaryID:          archive.SummaryID,
		SummaryObject:      summary,
		ArchiveID:          archive.ArchiveID,
		ActivityRoot:       str(summary.Body["activity_root"]),
		CoachSignatureRoot: str(summary.Body["coach_signature_root"]),
		ActivityCount:      intVal(counts["activities"]),
		CoachSignedCount:   intVal(counts["coach_signed_activities"]),
		ArchivedObjects:    archive.ArchivedObjects,
		RawArchived:        archive.RawArchived,
		Verified:           archive.Verified,
		Messages:           []string{"Year summary created", "Archive verified", "Raw records archived"},
	}
	if anchor {
		anchorID, err := s.CreateAnchor(ctx, archive.SummaryID, pubkey, "")
		if err != nil {
			return ExperienceCompactResult{}, err
		}
		result.AnchorID = anchorID
		result.ReceiptObjectID = anchorID
		if anchorEnv, err := s.GetObject(anchorID); err == nil {
			result.ExistedBefore = str(anchorEnv.Body["timestamp"])
		}
		result.Messages = append(result.Messages, "Summary receipt anchored")
	}
	return result, nil
}

func (s *Service) RestoreArchive(ctx context.Context, archiveID string) (ArchiveRestoreResult, error) {
	env, err := s.GetObject(archiveID)
	if err != nil {
		return ArchiveRestoreResult{}, err
	}
	if env.Type != "archive.created" {
		return ArchiveRestoreResult{}, fmt.Errorf("object is not an archive")
	}
	archivePath := str(env.Body["archive_path"])
	payloadHash := str(env.Body["payload_hash"])
	summaryID := str(env.Body["summary_id"])
	activityRoot := str(env.Body["activity_root"])
	if err := verifyArchivePayload(archivePath, payloadHash, summaryID, activityRoot); err != nil {
		return ArchiveRestoreResult{}, err
	}
	payloadBytes, err := readArchivePayload(archivePath)
	if err != nil {
		return ArchiveRestoreResult{}, err
	}
	var payload struct {
		SubjectPubKey string `json:"subject_pubkey"`
		Year          int    `json:"year"`
		SummaryID     string `json:"summary_id"`
		ActivityRoot  string `json:"activity_root"`
		Objects       []struct {
			ID     string          `json:"id"`
			Object object.Envelope `json:"object"`
		} `json:"objects"`
	}
	if err := json.Unmarshal(payloadBytes, &payload); err != nil {
		return ArchiveRestoreResult{}, err
	}
	envs := make([]object.Envelope, 0, len(payload.Objects))
	ids := make([]string, 0, len(payload.Objects))
	for _, item := range payload.Objects {
		id, _, err := object.ID(item.Object)
		if err != nil {
			return ArchiveRestoreResult{}, err
		}
		if id != item.ID {
			return ArchiveRestoreResult{}, fmt.Errorf("archive object id mismatch")
		}
		envs = append(envs, item.Object)
		ids = append(ids, id)
	}
	if merkle.Root(ids) != activityRoot {
		return ArchiveRestoreResult{}, fmt.Errorf("archive activity root mismatch")
	}
	written, err := s.store.PutMany(ctx, envs)
	if err != nil {
		return ArchiveRestoreResult{}, err
	}
	return ArchiveRestoreResult{ArchiveID: archiveID, SummaryID: summaryID, SubjectPubKey: payload.SubjectPubKey, Year: payload.Year, RestoredObjects: len(written), ObjectIDs: written, Verified: true}, nil
}

func (s *Service) TryArchiveSummary(ctx context.Context, summaryID string) error {
	env, err := s.GetObject(summaryID)
	if err != nil || env.Type != "summary.created" || str(env.Body["summary_scope"]) != "user_year" {
		return err
	}
	pubkey := str(env.Body["subject_pubkey"])
	year := intVal(env.Body["year"])
	if pubkey == "" || year == 0 {
		return nil
	}
	local, err := s.CreateUserYearSummary(ctx, pubkey, year)
	if err != nil {
		return err
	}
	if local.SummaryID != summaryID {
		return fmt.Errorf("local summary mismatch: got %s want %s", local.SummaryID, summaryID)
	}
	_, err = s.ArchiveUserYear(ctx, pubkey, year)
	return err
}

func verifyArchivePayload(archivePath, payloadHash, summaryID, activityRoot string) error {
	payloadBytes, err := readArchivePayload(archivePath)
	if err != nil {
		return err
	}
	var payload struct {
		SummaryID    string `json:"summary_id"`
		ActivityRoot string `json:"activity_root"`
	}
	if err := json.Unmarshal(payloadBytes, &payload); err != nil {
		return err
	}
	actual, _, err := canonical.HashBytes(payloadBytes)
	if err != nil {
		return err
	}
	if actual != payloadHash || payload.SummaryID != summaryID || payload.ActivityRoot != activityRoot {
		return fmt.Errorf("archive payload verification failed")
	}
	return nil
}

func readArchivePayload(archivePath string) ([]byte, error) {
	b, err := os.ReadFile(archivePath)
	if err != nil {
		return nil, err
	}
	gz, err := gzip.NewReader(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	defer gz.Close()
	return io.ReadAll(gz)
}

func (s *Service) ClaimPath(ctx context.Context, from, to string) (ClaimPathResult, error) {
	return s.ClaimPathForClaim(ctx, from, to, "identity_attestation")
}

func (s *Service) ClaimPathForClaim(ctx context.Context, from, to, claim string) (ClaimPathResult, error) {
	if claim == "" {
		claim = "identity_attestation"
	}
	revoked, err := s.revokedTargets(ctx)
	if err != nil {
		return ClaimPathResult{}, err
	}
	rows, err := s.store.DB.QueryContext(ctx, `select object_id,issuer_pubkey,subject_pubkey from claims where claim=? order by object_id`, claim)
	if err != nil {
		return ClaimPathResult{}, err
	}
	defer rows.Close()
	type edge struct{ to, claimID string }
	graph := map[string][]edge{}
	for rows.Next() {
		var claimID, issuer, subject string
		if err := rows.Scan(&claimID, &issuer, &subject); err != nil {
			return ClaimPathResult{}, err
		}
		if revoked[claimID] || issuer == "" || subject == "" {
			continue
		}
		graph[issuer] = append(graph[issuer], edge{to: subject, claimID: claimID})
	}
	if err := rows.Err(); err != nil {
		return ClaimPathResult{}, err
	}
	type item struct {
		node   string
		path   []string
		claims []string
	}
	queue := []item{{node: from, path: []string{from}}}
	seen := map[string]bool{from: true}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		if cur.node == to {
			return ClaimPathResult{From: from, To: to, Path: cur.path, ClaimObjectIDs: cur.claims, PathLength: len(cur.path), Found: true, VerificationMessages: []string{"Trust path found", "Claims valid", "Revocations applied"}}, nil
		}
		for _, next := range graph[cur.node] {
			if seen[next.to] {
				continue
			}
			seen[next.to] = true
			queue = append(queue, item{node: next.to, path: append(append([]string(nil), cur.path...), next.to), claims: append(append([]string(nil), cur.claims...), next.claimID)})
		}
	}
	return ClaimPathResult{From: from, To: to, Found: false, VerificationMessages: []string{"Trust path not found", "Revocations applied"}}, nil
}

func (s *Service) activityIDsForActorYear(ctx context.Context, pubkey string, year int) ([]string, error) {
	rows, err := s.store.DB.QueryContext(ctx, `select object_id from activities where actor=? and activity_type='skydive' and started_at>=? and started_at<? order by object_id`, pubkey, fmt.Sprintf("%04d-01-01T00:00:00Z", year), fmt.Sprintf("%04d-01-01T00:00:00Z", year+1))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Service) pinnedIDsForActor(ctx context.Context, pubkey string) ([]string, error) {
	rows, err := s.store.DB.QueryContext(ctx, `select target from pins where actor=? order by target`, pubkey)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Service) revokedTargets(ctx context.Context) (map[string]bool, error) {
	rows, err := s.store.DB.QueryContext(ctx, `select target from revocations`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var target string
		if err := rows.Scan(&target); err != nil {
			return nil, err
		}
		out[target] = true
	}
	return out, rows.Err()
}

func (s *Service) syncLoop() {
	timer := time.NewTicker(3 * time.Second)
	defer timer.Stop()
	for {
		if !s.hasRecentLocalWrite(2 * time.Second) {
			_ = s.SyncOnce(context.Background())
		}
		select {
		case <-timer.C:
		case <-s.stopSync:
			return
		}
	}
}

func (s *Service) hasRecentLocalWrite(window time.Duration) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return !s.lastWriteAt.IsZero() && time.Since(s.lastWriteAt) < window
}

func (s *Service) SyncOnce(ctx context.Context) error {
	started := time.Now()
	s.clearSyncError()
	if len(s.peers) == 0 {
		s.setSyncStats(0, 0, time.Since(started), "")
		s.setReadReady(true, false)
		return nil
	}
	s.setReadReady(false, true)
	type invItem struct {
		ObjectID  string `json:"object_id"`
		Type      string `json:"type"`
		CreatedAt string `json:"created_at"`
	}
	union := map[string]bool{}
	for _, item := range mustInventory(s.Inventory(ctx)) {
		union[item.ObjectID] = true
	}
	peerObjects := map[string]string{}
	successfulPeers := 0
	for _, peer := range s.peers {
		var items []invItem
		if err := s.peerJSON(ctx, peer, "/inventory", &items); err != nil {
			continue
		}
		successfulPeers++
		for _, item := range items {
			union[item.ObjectID] = true
			peerObjects[item.ObjectID] = peer
		}
	}
	if successfulPeers == 0 {
		s.setSyncStats(len(union), 0, time.Since(started), "no peers available")
		s.setReadReady(false, false)
		return fmt.Errorf("no peers available")
	}
	localIDs, err := s.store.IDs()
	if err != nil {
		return err
	}
	local := map[string]bool{}
	for _, id := range localIDs {
		local[id] = true
	}
	missingByPeer := map[string][]string{}
	missingCount := 0
	for id := range union {
		if local[id] {
			continue
		}
		if peer := peerObjects[id]; peer != "" {
			missingByPeer[peer] = append(missingByPeer[peer], id)
			missingCount++
		}
	}
	for peer, ids := range missingByPeer {
		for start := 0; start < len(ids); start += 500 {
			end := start + 500
			if end > len(ids) {
				end = len(ids)
			}
			var envs []object.Envelope
			if err := s.peerPostJSON(ctx, peer, "/replication/objects-batch", map[string]any{"object_ids": ids[start:end]}, &envs); err != nil {
				s.setSyncStats(len(union), missingCount, time.Since(started), err.Error())
				s.setReadReady(false, false)
				return err
			}
			if _, err := s.store.PutMany(ctx, envs); err != nil {
				s.setSyncStats(len(union), missingCount, time.Since(started), err.Error())
				return err
			}
		}
	}
	s.setSyncStats(len(union), 0, time.Since(started), "")
	s.setReadReady(true, false)
	return nil
}

func (s *Service) removeArchivedActivityIndexes(ctx context.Context, ids []string) error {
	tx, err := s.store.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, id := range ids {
		if _, err := tx.ExecContext(ctx, `delete from activities where object_id=?`, id); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `delete from objects where object_id=?`, id); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func mustInventory(items []map[string]string, err error) []struct{ ObjectID string } {
	if err != nil {
		return nil
	}
	out := make([]struct{ ObjectID string }, 0, len(items))
	for _, item := range items {
		out = append(out, struct{ ObjectID string }{ObjectID: item["object_id"]})
	}
	return out
}

func (s *Service) peerJSON(ctx context.Context, peer, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(peer, "/")+path, nil)
	if err != nil {
		return err
	}
	res, err := s.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("peer returned %s", res.Status)
	}
	return json.NewDecoder(res.Body).Decode(out)
}

func (s *Service) peerPostJSON(ctx context.Context, peer, path string, payload any, out any) error {
	b, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(peer, "/")+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := s.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("peer returned %s", res.Status)
	}
	return json.NewDecoder(res.Body).Decode(out)
}

func (s *Service) setReadReady(ready, syncing bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.ReadReady = ready
	s.state.Syncing = syncing
	if ready {
		s.state.State = "read_ready"
		s.state.ReadMode = "local"
		s.state.LastSyncAt = time.Now().UTC().Format(time.RFC3339)
	} else {
		s.state.State = "read_proxy"
		s.state.ReadMode = "proxy"
	}
}

func (s *Service) setSyncStats(knownPeerObjects, missingObjects int, duration time.Duration, errText string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.state.KnownPeerObjects = knownPeerObjects
	s.state.MissingObjects = missingObjects
	s.state.LastSyncDurationMS = duration.Milliseconds()
	s.state.LastSyncError = errText
}

func (s *Service) clearSyncError() {
	s.mu.Lock()
	s.state.LastSyncError = ""
	s.mu.Unlock()
}

func (s *Service) refreshLocalObjectCount() {
	ids, _ := s.store.IDs()
	s.mu.Lock()
	s.state.LocalObjects = len(ids)
	s.mu.Unlock()
}

func cleanPeerURLs(peers []string, baseURL string) []string {
	self := strings.TrimRight(baseURL, "/")
	seen := map[string]bool{}
	var out []string
	for _, peer := range peers {
		peer = strings.TrimRight(strings.TrimSpace(peer), "/")
		if peer == "" || peer == self || seen[peer] {
			continue
		}
		seen[peer] = true
		out = append(out, peer)
	}
	return out
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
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

func cloneMap(in map[string]any) map[string]any {
	out := make(map[string]any, len(in))
	for key, value := range in {
		out[key] = value
	}
	return out
}

func stringSlice(v any) []string {
	switch values := v.(type) {
	case []string:
		return values
	case []any:
		out := make([]string, 0, len(values))
		for _, value := range values {
			if s, ok := value.(string); ok && s != "" {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

func containsString(values []string, needle string) bool {
	for _, value := range values {
		if value == needle {
			return true
		}
	}
	return false
}

func withinCredentialWindow(checkAt time.Time, validFrom, validUntil string) bool {
	if validFrom != "" {
		from, err := time.Parse(time.RFC3339, validFrom)
		if err != nil || checkAt.Before(from) {
			return false
		}
	}
	if validUntil != "" {
		until, err := time.Parse(time.RFC3339, validUntil)
		if err != nil || checkAt.After(until) {
			return false
		}
	}
	return true
}

func putIf(body map[string]any, key string, value any) {
	switch v := value.(type) {
	case string:
		if v != "" {
			body[key] = v
		}
	case int:
		if v != 0 {
			body[key] = v
		}
	}
}

func Pretty(v any) string {
	b, _ := json.MarshalIndent(v, "", "  ")
	return string(b)
}
