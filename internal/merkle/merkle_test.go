package merkle

import "testing"

func TestProofVerifiesOddLeaves(t *testing.T) {
	leaves := []string{"c", "a", "b"}
	proof := BuildProof(leaves, "b")
	if proof.Root == "" {
		t.Fatal("missing root")
	}
	if !Verify(proof) {
		t.Fatal("proof should verify")
	}
}
