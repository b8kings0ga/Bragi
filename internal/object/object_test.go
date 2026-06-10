package object

import (
	"strings"
	"testing"
)

func TestIDIgnoresInlineSignatures(t *testing.T) {
	env := Envelope{
		Type:      "activity.created",
		Version:   Version,
		CreatedAt: "2026-06-01T14:15:00Z",
		Actor:     "subject",
		Body: map[string]any{
			"activity_type": "skydive",
			"started_at":    "2026-06-01T14:15:00Z",
			"dz_name":       "Test DZ",
		},
	}
	unsignedID, _, err := ID(env)
	if err != nil {
		t.Fatal(err)
	}
	env.Signatures = []SignatureRef{{IssuerPubKey: "subject", Signature: "signature", SignedAt: "2026-06-01T14:16:00Z"}}
	signedID, b, err := ID(env)
	if err != nil {
		t.Fatal(err)
	}
	if signedID != unsignedID {
		t.Fatalf("inline signatures must not change object id: %s != %s", signedID, unsignedID)
	}
	if !strings.Contains(string(b), `"signatures"`) {
		t.Fatalf("canonical bytes should still preserve inline signatures: %s", string(b))
	}
}
