package identity

import "testing"

func TestSignVerify(t *testing.T) {
	pub, priv, err := Generate()
	if err != nil {
		t.Fatal(err)
	}
	sig, err := Sign(priv, "abc")
	if err != nil {
		t.Fatal(err)
	}
	if !Verify(pub, "abc", sig) {
		t.Fatal("signature should verify")
	}
	if Verify(pub, "def", sig) {
		t.Fatal("signature should fail on tampered object id")
	}
}
