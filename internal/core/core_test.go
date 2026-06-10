package core

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/b8kings0ga/Bragi/internal/identity"
	"github.com/b8kings0ga/Bragi/internal/object"
)

func TestSkydiveSignatureRequestVerifyAndRebuild(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	pub, priv, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	coachPub, coachPriv, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	activityID, err := svc.CreateSkydive(context.Background(), SkydiveRequest{
		SubjectPubKey:     pub,
		SubjectPrivateKey: priv,
		StartedAt:         time.Now().UTC().Format(time.RFC3339),
		DZName:            "Test DZ",
		JumpNumber:        123,
		Discipline:        "belly",
	})
	if err != nil {
		t.Fatal(err)
	}
	req, err := svc.CreateSignatureRequest(context.Background(), activityID, pub)
	if err != nil {
		t.Fatal(err)
	}
	if req.RequestURL != "http://example.test/sign/"+req.RequestID {
		t.Fatalf("bad request url: %s", req.RequestURL)
	}
	if _, err := svc.CreateCredentialClaim(context.Background(), CredentialClaimRequest{IssuerPubKey: pub, SubjectPubKey: coachPub, Credential: "is_coach", ValidFrom: "2026-01-01T00:00:00Z"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SignRequest(context.Background(), req.RequestID, SignRequest{IssuerPubKey: coachPub, IssuerPrivateKey: coachPriv, Role: "coach"}); err != nil {
		t.Fatal(err)
	}
	res, err := svc.Verify(context.Background(), activityID)
	if err != nil {
		t.Fatal(err)
	}
	if !res.RecordIntegrityValid || !res.SignatureValid || res.RecordMessage != "Record integrity valid" {
		t.Fatalf("bad verification: %+v", res)
	}
	if err := svc.RebuildIndex(context.Background()); err != nil {
		t.Fatal(err)
	}
	profile, err := svc.Profile(context.Background(), pub)
	if err != nil {
		t.Fatal(err)
	}
	if profile.TotalActivities != 1 || profile.SignedActivities != 1 {
		t.Fatalf("bad profile: %+v", profile)
	}
	proof, err := svc.VerifyProfile(context.Background(), pub)
	if err != nil {
		t.Fatal(err)
	}
	if proof.TotalActivities != 1 || proof.CoachSignedActivities != 1 {
		t.Fatalf("bad profile proof counts: %+v", proof)
	}
	if len(proof.ActivityObjectIDs) != 1 || proof.ActivityObjectIDs[0] != activityID {
		t.Fatalf("bad profile proof activity ids: %+v", proof.ActivityObjectIDs)
	}
	if proof.ActivityRoot == "" || proof.CoachSignatureRoot == "" {
		t.Fatalf("profile proof roots should be present: %+v", proof)
	}
	if len(proof.InvalidCoachSignatureObjectIDs) != 0 {
		t.Fatalf("expected no invalid coach signatures: %+v", proof.InvalidCoachSignatureObjectIDs)
	}
}

func TestArchiveUserYearCreatesSummaryAndRemovesRawActivities(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	pub, _, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	first, err := svc.CreateSkydive(context.Background(), SkydiveRequest{SubjectPubKey: pub, StartedAt: "2026-01-02T12:00:00Z", DZName: "Archive DZ", JumpNumber: 1})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateSkydive(context.Background(), SkydiveRequest{SubjectPubKey: pub, StartedAt: "2026-02-02T12:00:00Z", DZName: "Archive DZ", JumpNumber: 2}); err != nil {
		t.Fatal(err)
	}
	res, err := svc.ArchiveUserYear(context.Background(), pub, 2026)
	if err != nil {
		t.Fatal(err)
	}
	if !res.Verified || !res.RawArchived || res.ArchivedObjects != 2 {
		t.Fatalf("bad archive result: %+v", res)
	}
	if _, err := os.Stat(res.ArchivePath); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.GetObject(first); err == nil {
		t.Fatalf("expected raw activity to be archived out of objects/")
	}
	if _, err := svc.GetObject(res.SummaryID); err != nil {
		t.Fatalf("summary should remain available: %v", err)
	}
	proof, err := svc.VerifyProfile(context.Background(), pub)
	if err != nil {
		t.Fatal(err)
	}
	if proof.TotalActivities != 2 || proof.RawActivities != 0 || proof.SummaryActivities != 2 {
		t.Fatalf("profile proof should use archived summary counts after raw GC: %+v", proof)
	}
	restore, err := svc.RestoreArchive(context.Background(), res.ArchiveID)
	if err != nil {
		t.Fatal(err)
	}
	if !restore.Verified || restore.RestoredObjects != 2 {
		t.Fatalf("bad restore result: %+v", restore)
	}
	if _, err := svc.GetObject(first); err != nil {
		t.Fatalf("expected raw activity restored: %v", err)
	}
}

func TestVerifyWithProofUsesMatchingAnchorRoot(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	pub, priv, err := identity.Generate()
	if err != nil {
		t.Fatal(err)
	}
	activityID, err := svc.CreateSkydive(context.Background(), SkydiveRequest{SubjectPubKey: pub, SubjectPrivateKey: priv, StartedAt: "2026-03-02T12:00:00Z", DZName: "Anchor DZ", JumpNumber: 1})
	if err != nil {
		t.Fatal(err)
	}
	root, err := svc.BuildMerkleRoot(context.Background(), "year", "2026")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CreateAnchor(context.Background(), root, pub, priv); err != nil {
		t.Fatal(err)
	}
	res, err := svc.VerifyWithProof(context.Background(), activityID, "year", "2026")
	if err != nil {
		t.Fatal(err)
	}
	if !res.RecordIntegrityValid || !res.MerkleProofValid || !res.AnchorValid || res.ExistedBefore == "" {
		t.Fatalf("bad anchored proof verification: %+v", res)
	}
}

func TestClaimPathAppliesRevocations(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	a, _, _ := identity.Generate()
	b, _, _ := identity.Generate()
	c, _, _ := identity.Generate()
	ab := object.New("claim.created", a, map[string]any{"issuer_pubkey": a, "subject_pubkey": b, "claim": "identity_attestation"})
	bc := object.New("claim.created", b, map[string]any{"issuer_pubkey": b, "subject_pubkey": c, "claim": "identity_attestation"})
	if _, err := svc.Ingest(context.Background(), ab); err != nil {
		t.Fatal(err)
	}
	bcID, err := svc.Ingest(context.Background(), bc)
	if err != nil {
		t.Fatal(err)
	}
	path, err := svc.ClaimPath(context.Background(), a, c)
	if err != nil {
		t.Fatal(err)
	}
	if !path.Found || path.PathLength != 3 {
		t.Fatalf("expected path before revocation: %+v", path)
	}
	rev := object.New("revocation.created", b, map[string]any{"issuer_pubkey": b, "target": bcID, "reason": "test"})
	if _, err := svc.Ingest(context.Background(), rev); err != nil {
		t.Fatal(err)
	}
	path, err = svc.ClaimPath(context.Background(), a, c)
	if err != nil {
		t.Fatal(err)
	}
	if path.Found {
		t.Fatalf("expected path to be revoked: %+v", path)
	}
}

func TestCredentialClaimVerifyAndRevocation(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	issuer, _, _ := identity.Generate()
	subject, _, _ := identity.Generate()
	claimID, err := svc.CreateCredentialClaim(context.Background(), CredentialClaimRequest{
		IssuerPubKey: issuer, SubjectPubKey: subject, Credential: "is_coach", ValidFrom: "2026-01-01T00:00:00Z", ValidUntil: "2026-12-31T23:59:59Z",
	})
	if err != nil {
		t.Fatal(err)
	}
	res, err := svc.VerifyCredential(context.Background(), subject, "is_coach", "2026-06-01T00:00:00Z")
	if err != nil {
		t.Fatal(err)
	}
	if !res.Valid || len(res.ClaimObjectIDs) != 1 {
		t.Fatalf("expected credential valid: %+v", res)
	}
	rev := object.New("revocation.created", issuer, map[string]any{"issuer_pubkey": issuer, "target": claimID, "reason": "expired"})
	if _, err := svc.Ingest(context.Background(), rev); err != nil {
		t.Fatal(err)
	}
	res, err = svc.VerifyCredential(context.Background(), subject, "is_coach", "2026-06-01T00:00:00Z")
	if err != nil {
		t.Fatal(err)
	}
	if res.Valid || len(res.RevokedObjectIDs) != 1 {
		t.Fatalf("expected credential revoked: %+v", res)
	}
}

func TestRoleScopedSignatureAndLoadManifest(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	jumper, _, _ := identity.Generate()
	coach, coachPriv, _ := identity.Generate()
	dz, dzPriv, _ := identity.Generate()
	activityID, err := svc.CreateSkydive(context.Background(), SkydiveRequest{SubjectPubKey: jumper, StartedAt: "2026-05-01T12:00:00Z", DZName: "Trust DZ", JumpNumber: 1})
	if err != nil {
		t.Fatal(err)
	}
	req, err := svc.CreateSignatureRequest(context.Background(), activityID, jumper)
	if err != nil {
		t.Fatal(err)
	}
	sigID, err := svc.SignRequest(context.Background(), req.RequestID, SignRequest{IssuerPubKey: coach, IssuerPrivateKey: coachPriv, Role: "coach", CredentialRef: "credential-hash"})
	if err != nil {
		t.Fatal(err)
	}
	sigObj, err := svc.GetObject(sigID)
	if err != nil {
		t.Fatal(err)
	}
	if sigObj.Body["role"] != "coach" || sigObj.Body["credential_ref"] != "credential-hash" {
		t.Fatalf("expected role scoped signature: %+v", sigObj.Body)
	}
	manifestID, err := svc.CreateLoadManifest(context.Background(), LoadManifestRequest{DZPubKey: dz, DZName: "Trust DZ", LoadNumber: "42", StartedAt: "2026-05-01T12:00:00Z", ActivityIDs: []string{activityID}, PrivateKey: dzPriv})
	if err != nil {
		t.Fatal(err)
	}
	manifest, err := svc.VerifyLoadManifest(context.Background(), manifestID, activityID)
	if err != nil {
		t.Fatal(err)
	}
	if !manifest.ManifestValid || !manifest.ActivityInLoad || !manifest.DZSignatureValid {
		t.Fatalf("bad manifest verification: %+v", manifest)
	}
}

func TestVerifyBatchSignaturePackets(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	jumper, _, _ := identity.Generate()
	coach, coachPriv, _ := identity.Generate()
	activityID, err := svc.CreateSkydive(context.Background(), SkydiveRequest{SubjectPubKey: jumper, StartedAt: "2026-06-01T12:00:00Z", DZName: "Packet DZ", JumpNumber: 88})
	if err != nil {
		t.Fatal(err)
	}
	reqPacket := BatchSignatureRequestPacket{
		Type:          "signature.batch_request",
		Version:       object.Version,
		RequestID:     "packet-request-1",
		SubjectPubKey: jumper,
		CreatedAt:     "2026-06-01T13:00:00Z",
		Activities: []BatchSignatureActivity{{
			ObjectID:     activityID,
			ActivityType: "skydive",
			StartedAt:    "2026-06-01T12:00:00Z",
			DZName:       "Packet DZ",
			JumpNumber:   88,
		}},
	}
	reqRes, err := svc.VerifyBatchSignatureRequestPacket(context.Background(), reqPacket)
	if err != nil {
		t.Fatal(err)
	}
	if !reqRes.Valid || reqRes.ActivityCount != 1 {
		t.Fatalf("bad request packet verification: %+v", reqRes)
	}
	sig, err := identity.Sign(coachPriv, activityID)
	if err != nil {
		t.Fatal(err)
	}
	sigEnv := object.New("signature.created", coach, map[string]any{
		"issuer_pubkey": coach,
		"subject":       activityID,
		"claim":         "i_attest_this_skydive_log",
		"signed_at":     "2026-06-01T13:01:00Z",
		"signature":     sig,
		"role":          "coach",
	})
	respPacket := BatchSignatureResponsePacket{
		Type:         "signature.batch_response",
		Version:      object.Version,
		RequestID:    reqPacket.RequestID,
		SignerPubKey: coach,
		SignedAt:     "2026-06-01T13:02:00Z",
		Signatures:   []object.Envelope{sigEnv},
	}
	respRes, err := svc.VerifyBatchSignatureResponsePacket(context.Background(), respPacket)
	if err != nil {
		t.Fatal(err)
	}
	if !respRes.Valid || respRes.SignatureCount != 1 || len(respRes.ValidSignatureIDs) != 1 {
		t.Fatalf("bad response packet verification: %+v", respRes)
	}
	respPacket.Signatures[0].Body["signature"] = sig[:len(sig)-2] + "xx"
	respRes, err = svc.VerifyBatchSignatureResponsePacket(context.Background(), respPacket)
	if err != nil {
		t.Fatal(err)
	}
	if respRes.Valid || len(respRes.InvalidObjectIDs) != 1 {
		t.Fatalf("expected invalid signature packet: %+v", respRes)
	}
}

func TestSignatureRequestLifecycle(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	jumper, _, _ := identity.Generate()
	coach, coachPriv, _ := identity.Generate()
	buddy, buddyPriv, _ := identity.Generate()
	activityID, err := svc.CreateSkydive(context.Background(), SkydiveRequest{SubjectPubKey: jumper, StartedAt: "2026-06-01T12:00:00Z", DZName: "Lifecycle DZ", JumpNumber: 12})
	if err != nil {
		t.Fatal(err)
	}
	req, err := svc.CreateSignatureRequestWithOptions(context.Background(), activityID, jumper, SignatureRequestOptions{
		ExpiresAt:     time.Now().UTC().Add(time.Hour).Format(time.RFC3339),
		MaxSignatures: 1,
		AllowedRoles:  []string{"coach"},
		Scope:         []string{"existence", "date"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SignRequest(context.Background(), req.RequestID, SignRequest{IssuerPubKey: buddy, IssuerPrivateKey: buddyPriv, Role: "buddy"}); err == nil {
		t.Fatalf("expected role rejection")
	}
	sigID, err := svc.SignRequest(context.Background(), req.RequestID, SignRequest{IssuerPubKey: coach, IssuerPrivateKey: coachPriv, Role: "coach"})
	if err != nil {
		t.Fatal(err)
	}
	sigObj, err := svc.GetObject(sigID)
	if err != nil {
		t.Fatal(err)
	}
	if got := stringSlice(sigObj.Body["scope"]); len(got) != 2 || got[0] != "existence" || got[1] != "date" {
		t.Fatalf("expected request scope on signature: %+v", sigObj.Body)
	}
	loaded, err := svc.GetSignatureRequest(req.RequestID)
	if err != nil {
		t.Fatal(err)
	}
	if loaded["status"] != "closed" {
		t.Fatalf("expected closed request: %+v", loaded)
	}
	if _, err := svc.SignRequest(context.Background(), req.RequestID, SignRequest{IssuerPubKey: coach, IssuerPrivateKey: coachPriv, Role: "coach"}); err == nil {
		t.Fatalf("expected max signatures rejection")
	}
	expired, err := svc.CreateSignatureRequestWithOptions(context.Background(), activityID, jumper, SignatureRequestOptions{ExpiresAt: time.Now().UTC().Add(-time.Hour).Format(time.RFC3339)})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SignRequest(context.Background(), expired.RequestID, SignRequest{IssuerPubKey: coach, IssuerPrivateKey: coachPriv}); err == nil {
		t.Fatalf("expected expired request rejection")
	}
}

func TestEvidenceCreatedIndexesAndRebuilds(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	pub, _, _ := identity.Generate()
	activityID, err := svc.CreateSkydive(context.Background(), SkydiveRequest{SubjectPubKey: pub, StartedAt: "2026-06-01T12:00:00Z", DZName: "Evidence DZ"})
	if err != nil {
		t.Fatal(err)
	}
	evidenceID, err := svc.CreateEvidence(context.Background(), EvidenceRequest{
		ActorPubKey:       pub,
		SubjectActivityID: activityID,
		URI:               "s3://bucket/video.mp4",
		MediaType:         "video/mp4",
		SHA256:            "abc123",
		CapturedAt:        "2026-06-01T12:05:00Z",
	})
	if err != nil {
		t.Fatal(err)
	}
	env, err := svc.GetObject(evidenceID)
	if err != nil {
		t.Fatal(err)
	}
	if env.Type != "evidence.created" || env.Body["subject_activity_id"] != activityID {
		t.Fatalf("bad evidence object: %+v", env)
	}
	if err := svc.RebuildIndex(context.Background()); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := svc.store.DB.QueryRow(`select count(*) from evidence where subject_activity_id=?`, activityID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("expected evidence index after rebuild, got %d", count)
	}
}

func TestAnchorCurrentPeriodsCreatesAnchorReceipts(t *testing.T) {
	dir := t.TempDir()
	svc, err := Open(dir, "http://example.test")
	if err != nil {
		t.Fatal(err)
	}
	defer svc.Close()
	pub, priv, _ := identity.Generate()
	if _, err := svc.CreateSkydive(context.Background(), SkydiveRequest{SubjectPubKey: pub, StartedAt: time.Now().UTC().Format(time.RFC3339), DZName: "Anchor DZ"}); err != nil {
		t.Fatal(err)
	}
	svc.anchorCurrentPeriods(context.Background(), pub, priv)
	var anchors int
	if err := svc.store.DB.QueryRow(`select count(*) from anchors`).Scan(&anchors); err != nil {
		t.Fatal(err)
	}
	if anchors == 0 {
		t.Fatalf("expected anchor receipts")
	}
}
