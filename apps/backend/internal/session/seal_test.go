package session

import (
	"bytes"
	"encoding/base64"
	"strings"
	"testing"
)

func TestSealRoundTrip(t *testing.T) {
	key := [32]byte{1}
	for _, plain := range []string{"", "refresh-token"} {
		a, err := Seal(key, "p", []byte(plain))
		if err != nil {
			t.Fatal(err)
		}
		b, err := Seal(key, "p", []byte(plain))
		if err != nil {
			t.Fatal(err)
		}
		if a == b {
			t.Error("sealing twice gives the same text, so equal tokens can be recognised")
		}
		if plain != "" && strings.Contains(a, plain) {
			t.Error("the sealed text contains the plain text")
		}
		got, err := Unseal(key, "p", a)
		if err != nil || !bytes.Equal(got, []byte(plain)) {
			t.Errorf("Unseal = %q, %v; want %q", got, err, plain)
		}
	}
}

func TestSealRejects(t *testing.T) {
	key := [32]byte{1}
	sealed, err := Seal(key, "p", []byte("refresh-token"))
	if err != nil {
		t.Fatal(err)
	}
	rejects := func(name string, key [32]byte, purpose, sealed string) {
		t.Helper()
		if got, err := Unseal(key, purpose, sealed); err == nil || got != nil {
			t.Errorf("%s: Unseal = %q, %v; want an error", name, got, err)
		}
	}
	raw, err := base64.RawURLEncoding.DecodeString(sealed)
	if err != nil {
		t.Fatal(err)
	}
	for i := range raw {
		changed := bytes.Clone(raw)
		changed[i] ^= 1
		rejects("changed byte", key, "p", base64.RawURLEncoding.EncodeToString(changed))
	}
	rejects("other key", [32]byte{2}, "p", sealed)
	rejects("other purpose", key, "q", sealed)
	rejects("cut short", key, "p", sealed[:8])
	rejects("empty", key, "p", "")
	rejects("not base64url", key, "p", "!"+sealed[1:])
}
