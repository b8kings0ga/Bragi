package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/b8kings0ga/Bragi/internal/core"
	"github.com/b8kings0ga/Bragi/internal/object"
	"github.com/go-chi/chi/v5"
)

func Router(svc *core.Service) http.Handler {
	r := chi.NewRouter()
	r.Use(cors)
	r.Get("/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, svc.Health(r.Context()))
	})
	r.Get("/cluster/status", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, svc.ClusterStatus(r.Context()))
	})
	r.Get("/ready", func(w http.ResponseWriter, r *http.Request) {
		health := svc.Health(r.Context())
		status := http.StatusOK
		if !health.WriteReady {
			status = http.StatusServiceUnavailable
		}
		writeJSON(w, status, health)
	})
	r.Post("/objects/ingest", func(w http.ResponseWriter, r *http.Request) {
		var env object.Envelope
		if err := json.NewDecoder(r.Body).Decode(&env); err != nil {
			writeErr(w, err)
			return
		}
		id, err := svc.Ingest(r.Context(), env)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"object_id": id})
	})
	r.Post("/objects/ingest-batch", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			writeErr(w, err)
			return
		}
		var envs []object.Envelope
		if err := json.Unmarshal(body, &envs); err != nil {
			var wrapped struct {
				Objects []object.Envelope `json:"objects"`
			}
			if err := json.Unmarshal(body, &wrapped); err != nil {
				writeErr(w, err)
				return
			}
			envs = wrapped.Objects
		}
		ids, err := svc.IngestMany(r.Context(), envs)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]any{"object_ids": ids, "count": len(ids)})
	})
	r.Post("/signature-packets/verify", func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			writeErr(w, err)
			return
		}
		var header struct {
			Type string `json:"type"`
		}
		if err := json.Unmarshal(body, &header); err != nil {
			writeErr(w, err)
			return
		}
		switch header.Type {
		case "signature.batch_request":
			var packet core.BatchSignatureRequestPacket
			if err := json.Unmarshal(body, &packet); err != nil {
				writeErr(w, err)
				return
			}
			res, err := svc.VerifyBatchSignatureRequestPacket(r.Context(), packet)
			if err != nil {
				writeErr(w, err)
				return
			}
			writeJSON(w, http.StatusOK, res)
		case "signature.batch_response":
			var packet core.BatchSignatureResponsePacket
			if err := json.Unmarshal(body, &packet); err != nil {
				writeErr(w, err)
				return
			}
			res, err := svc.VerifyBatchSignatureResponsePacket(r.Context(), packet)
			if err != nil {
				writeErr(w, err)
				return
			}
			writeJSON(w, http.StatusOK, res)
		default:
			writeErr(w, fmt.Errorf("unsupported signature packet type"))
		}
	})
	r.Get("/objects/{id}", func(w http.ResponseWriter, r *http.Request) {
		b, err := svc.GetObjectBytes(chi.URLParam(r, "id"))
		if err != nil {
			writeErr(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(b)
	})
	r.Post("/objects/batch-get", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ObjectIDs []string `json:"object_ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"objects": svc.GetObjects(req.ObjectIDs)})
	})
	r.Post("/signatures/by-subject", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		var req struct {
			Subjects []string `json:"subjects"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"objects": svc.SignatureObjectsForSubjects(r.Context(), req.Subjects)})
	})
	r.Post("/activities/skydive", func(w http.ResponseWriter, r *http.Request) {
		var req core.SkydiveRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		id, err := svc.CreateSkydive(r.Context(), req)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"object_id": id})
	})
	r.Post("/evidence", func(w http.ResponseWriter, r *http.Request) {
		var req core.EvidenceRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		id, err := svc.CreateEvidence(r.Context(), req)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"object_id": id})
	})
	r.Post("/signature-requests", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ActivityHash  string `json:"activity_hash"`
			SubjectPubKey string `json:"subject_pubkey"`
			core.SignatureRequestOptions
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		res, err := svc.CreateSignatureRequestWithOptions(r.Context(), req.ActivityHash, req.SubjectPubKey, req.SignatureRequestOptions)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, res)
	})
	r.Get("/signature-requests/{id}", func(w http.ResponseWriter, r *http.Request) {
		body, err := svc.GetSignatureRequest(chi.URLParam(r, "id"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, body)
	})
	r.Post("/signature-requests/{id}/sign", func(w http.ResponseWriter, r *http.Request) {
		var req core.SignRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		id, err := svc.SignRequest(r.Context(), chi.URLParam(r, "id"), req)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"object_id": id})
	})
	r.Get("/verify/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		res, err := svc.VerifyWithProof(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("kind"), r.URL.Query().Get("period"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	})
	r.Post("/verify-batch", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		var req struct {
			ObjectIDs []string `json:"object_ids"`
			Kind      string   `json:"kind,omitempty"`
			Period    string   `json:"period,omitempty"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"results": svc.VerifyMany(r.Context(), req.ObjectIDs, req.Kind, req.Period)})
	})
	r.Get("/profile/{pubkey}", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		res, err := svc.Profile(r.Context(), chi.URLParam(r, "pubkey"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	})
	r.Get("/profile/{pubkey}/verify", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		res, err := svc.VerifyProfile(r.Context(), chi.URLParam(r, "pubkey"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	})
	r.Post("/experience/{pubkey}/compact", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Year   int  `json:"year"`
			Anchor bool `json:"anchor"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		res, err := svc.CompactUserYear(r.Context(), chi.URLParam(r, "pubkey"), req.Year, req.Anchor)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, res)
	})
	r.Post("/anchors", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			RootHash   string `json:"root_hash"`
			PublicKey  string `json:"public_key"`
			PrivateKey string `json:"private_key,omitempty"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		id, err := svc.CreateAnchor(r.Context(), req.RootHash, req.PublicKey, req.PrivateKey)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"object_id": id})
	})
	r.Post("/merkle/roots", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Kind   string `json:"kind"`
			Period string `json:"period"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		root, err := svc.BuildMerkleRoot(r.Context(), req.Kind, req.Period)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"root_hash": root})
	})
	r.Get("/proofs/{id}", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		proof, err := svc.ProofResultForObject(r.Context(), r.URL.Query().Get("kind"), r.URL.Query().Get("period"), chi.URLParam(r, "id"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, proof)
	})
	r.Post("/summaries/user-year", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			PubKey string `json:"pubkey"`
			Year   int    `json:"year"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		res, err := svc.CreateUserYearSummary(r.Context(), req.PubKey, req.Year)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, res)
	})
	r.Post("/archives/user-year", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			PubKey string `json:"pubkey"`
			Year   int    `json:"year"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		res, err := svc.ArchiveUserYear(r.Context(), req.PubKey, req.Year)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, res)
	})
	r.Post("/archives/restore", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ArchiveID string `json:"archive_id"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		res, err := svc.RestoreArchive(r.Context(), req.ArchiveID)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, res)
	})
	r.Get("/claims/path", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		res, err := svc.ClaimPathForClaim(r.Context(), r.URL.Query().Get("from"), r.URL.Query().Get("to"), r.URL.Query().Get("claim"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	})
	r.Post("/claims/credential", func(w http.ResponseWriter, r *http.Request) {
		var req core.CredentialClaimRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		id, err := svc.CreateCredentialClaim(r.Context(), req)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"object_id": id})
	})
	r.Get("/credentials/verify", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		res, err := svc.VerifyCredential(r.Context(), r.URL.Query().Get("subject_pubkey"), r.URL.Query().Get("credential"), r.URL.Query().Get("valid_at"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	})
	r.Post("/manifests/load", func(w http.ResponseWriter, r *http.Request) {
		var req core.LoadManifestRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		id, err := svc.CreateLoadManifest(r.Context(), req)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusCreated, map[string]string{"object_id": id})
	})
	r.Get("/manifests/load/{id}/verify", func(w http.ResponseWriter, r *http.Request) {
		if !svc.ReadReady() && proxyRead(w, r, svc) {
			return
		}
		res, err := svc.VerifyLoadManifest(r.Context(), chi.URLParam(r, "id"), r.URL.Query().Get("activity_id"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	})
	r.Get("/inventory", func(w http.ResponseWriter, r *http.Request) {
		res, err := svc.InventorySince(r.Context(), r.URL.Query().Get("since_created_at"), r.URL.Query().Get("since_object_id"))
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	})
	r.Get("/replication/objects/{id}", func(w http.ResponseWriter, r *http.Request) {
		b, err := svc.GetObjectBytes(chi.URLParam(r, "id"))
		if err != nil {
			writeErr(w, err)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(b)
	})
	r.Post("/replication/objects-batch", func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ObjectIDs []string `json:"object_ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeErr(w, err)
			return
		}
		envs := make([]object.Envelope, 0, len(req.ObjectIDs))
		for _, id := range req.ObjectIDs {
			env, err := svc.GetObject(id)
			if err != nil {
				writeErr(w, err)
				return
			}
			envs = append(envs, env)
		}
		writeJSON(w, http.StatusOK, envs)
	})
	return r
}

func proxyRead(w http.ResponseWriter, r *http.Request, svc *core.Service) bool {
	if r.Header.Get("X-DiveHubs-Proxied") == "1" {
		return false
	}
	for _, peer := range svc.Peers() {
		target := strings.TrimRight(peer, "/") + r.URL.RequestURI()
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, target, nil)
		if err != nil {
			continue
		}
		req.Header.Set("X-DiveHubs-Proxied", "1")
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			continue
		}
		defer res.Body.Close()
		if res.StatusCode < 200 || res.StatusCode >= 300 {
			continue
		}
		for k, values := range res.Header {
			for _, value := range values {
				w.Header().Add(k, value)
			}
		}
		w.Header().Set("X-DiveHubs-Read-Mode", "proxied")
		w.Header().Set("X-DiveHubs-Proxied-From", peer)
		w.WriteHeader(res.StatusCode)
		_, _ = io.Copy(w, res.Body)
		return true
	}
	writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "read index not ready", "read_mode": "proxy", "peers": strconv.Itoa(len(svc.Peers()))})
	return true
}

func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
}
