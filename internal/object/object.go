package object

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/b8kings0ga/Bragi/internal/canonical"
)

const Version = "0"

var AllowedTypes = map[string]bool{
	"activity.created":      true,
	"evidence.created":      true,
	"claim.created":         true,
	"signature.created":     true,
	"signature.request":     true,
	"revocation.created":    true,
	"anchor.created":        true,
	"summary.created":       true,
	"archive.created":       true,
	"load.manifest.created": true,
	"profile.pinned":        true,
	"merkle.root.created":   true,
}

type Envelope struct {
	Type       string         `json:"type"`
	Version    string         `json:"version"`
	CreatedAt  string         `json:"created_at"`
	Actor      string         `json:"actor,omitempty"`
	Body       map[string]any `json:"body"`
	Signatures []SignatureRef `json:"signatures,omitempty"`
}

type SignatureRef struct {
	IssuerPubKey string `json:"issuer_pubkey"`
	Signature    string `json:"signature"`
	Claim        string `json:"claim,omitempty"`
	SignedAt     string `json:"signed_at,omitempty"`
}

func New(typ, actor string, body map[string]any) Envelope {
	return Envelope{Type: typ, Version: Version, CreatedAt: time.Now().UTC().Format(time.RFC3339), Actor: actor, Body: body}
}

func Decode(b []byte) (Envelope, error) {
	var env Envelope
	if err := json.Unmarshal(b, &env); err != nil {
		return env, err
	}
	return env, Validate(env)
}

func Validate(env Envelope) error {
	if !AllowedTypes[env.Type] {
		return fmt.Errorf("unsupported object type %q", env.Type)
	}
	if env.Version != Version {
		return fmt.Errorf("unsupported object version %q", env.Version)
	}
	if _, err := time.Parse(time.RFC3339, env.CreatedAt); err != nil {
		return fmt.Errorf("invalid created_at: %w", err)
	}
	if env.Body == nil {
		return fmt.Errorf("body is required")
	}
	if env.Type == "activity.created" {
		if err := validateActivity(env.Body); err != nil {
			return err
		}
	}
	if env.Type == "signature.created" {
		if err := validateSignatureCreated(env.Body); err != nil {
			return err
		}
	}
	if env.Type == "evidence.created" {
		if err := validateEvidence(env.Body); err != nil {
			return err
		}
	}
	return nil
}

func ID(env Envelope) (string, []byte, error) {
	if err := Validate(env); err != nil {
		return "", nil, err
	}
	idEnv := env
	idEnv.Signatures = nil
	id, _, err := canonical.Hash(idEnv)
	if err != nil {
		return "", nil, err
	}
	b, err := canonical.Marshal(env)
	if err != nil {
		return "", nil, err
	}
	return id, b, nil
}

func validateActivity(body map[string]any) error {
	activityType, _ := body["activity_type"].(string)
	if activityType == "" {
		return fmt.Errorf("activity_type is required")
	}
	if activityType != "skydive" {
		return fmt.Errorf("unsupported v0 activity_type %q", activityType)
	}
	if _, err := time.Parse(time.RFC3339, stringField(body, "started_at")); err != nil {
		return fmt.Errorf("started_at must be RFC3339")
	}
	if stringField(body, "dz_name") == "" {
		return fmt.Errorf("dz_name is required")
	}
	if d := stringField(body, "discipline"); d != "" {
		ok := map[string]bool{"belly": true, "tracking": true, "freefly": true, "wingsuit": true, "canopy": true, "student": true, "coach": true}
		if !ok[d] {
			return fmt.Errorf("invalid discipline %q", d)
		}
	}
	return nil
}

func validateSignatureCreated(body map[string]any) error {
	for _, k := range []string{"issuer_pubkey", "subject", "claim", "signed_at", "signature"} {
		if stringField(body, k) == "" {
			return fmt.Errorf("signature.created missing %s", k)
		}
	}
	if _, err := time.Parse(time.RFC3339, stringField(body, "signed_at")); err != nil {
		return fmt.Errorf("invalid signed_at")
	}
	return nil
}

func validateEvidence(body map[string]any) error {
	for _, k := range []string{"subject_activity_id", "uri", "media_type", "sha256"} {
		if stringField(body, k) == "" {
			return fmt.Errorf("evidence.created missing %s", k)
		}
	}
	if capturedAt := stringField(body, "captured_at"); capturedAt != "" {
		if _, err := time.Parse(time.RFC3339, capturedAt); err != nil {
			return fmt.Errorf("invalid captured_at")
		}
	}
	return nil
}

func stringField(body map[string]any, key string) string {
	v, _ := body[key].(string)
	return v
}
