package cyoda

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeFile(t *testing.T, members map[string]any) string {
	t.Helper()
	b, err := json.Marshal(members)
	if err != nil {
		t.Fatal(err)
	}
	p := filepath.Join(t.TempDir(), "cred.json")
	if err := os.WriteFile(p, b, 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

func pemOf(typ string, der []byte) string {
	return string(pem.EncodeToMemory(&pem.Block{Type: typ, Bytes: der}))
}

func TestReadCredentials(t *testing.T) {
	rsaKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	pkcs8, _ := x509.MarshalPKCS8PrivateKey(rsaKey)
	ecKey, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	ecDER, _ := x509.MarshalPKCS8PrivateKey(ecKey)

	full := func(over map[string]any) map[string]any {
		m := map[string]any{
			"clientId": "id-value", "clientSecret": "secret-value", "keyId": "kid-value",
			"privateKey": pemOf("PRIVATE KEY", pkcs8), "validTo": "2030-01-02T03:04:05Z",
		}
		for k, v := range over {
			if v == nil {
				delete(m, k)
			} else {
				m[k] = v
			}
		}
		return m
	}

	for name, pk := range map[string]string{
		"PKCS#8": pemOf("PRIVATE KEY", pkcs8),
		"PKCS#1": pemOf("RSA PRIVATE KEY", x509.MarshalPKCS1PrivateKey(rsaKey)),
	} {
		t.Run("accepts "+name, func(t *testing.T) {
			c, err := ReadCredentials(writeFile(t, full(map[string]any{"privateKey": pk})))
			if err != nil {
				t.Fatal(err)
			}
			if c.ClientID != "id-value" || c.ClientSecret != "secret-value" || c.KeyID != "kid-value" ||
				c.Key == nil || !c.Key.Equal(rsaKey) || !c.ValidTo.Equal(time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC)) {
				t.Fatalf("wrong credentials: %+v", c)
			}
		})
	}

	bad := map[string]struct {
		over   map[string]any
		member string
	}{
		"missing clientId":     {map[string]any{"clientId": nil}, "clientId"},
		"missing clientSecret": {map[string]any{"clientSecret": nil}, "clientSecret"},
		"missing keyId":        {map[string]any{"keyId": nil}, "keyId"},
		"missing privateKey":   {map[string]any{"privateKey": nil}, "privateKey"},
		"missing validTo":      {map[string]any{"validTo": nil}, "validTo"},
		"empty clientSecret":   {map[string]any{"clientSecret": ""}, "clientSecret"},
		"EC key":               {map[string]any{"privateKey": pemOf("PRIVATE KEY", ecDER)}, "privateKey"},
		"bad PEM":              {map[string]any{"privateKey": "not pem at all"}, "privateKey"},
		"garbage in PEM":       {map[string]any{"privateKey": pemOf("PRIVATE KEY", []byte("junk"))}, "privateKey"},
		"bad date":             {map[string]any{"validTo": "next tuesday"}, "validTo"},
	}
	for name, tc := range bad {
		t.Run(name, func(t *testing.T) {
			_, err := ReadCredentials(writeFile(t, full(tc.over)))
			if err == nil {
				t.Fatal("expected an error")
			}
			if !errors.Is(err, ErrCredentials) || !strings.Contains(err.Error(), tc.member) {
				t.Fatalf("error should wrap ErrCredentials and name %s: %v", tc.member, err)
			}
			for _, v := range []string{"secret-value", "id-value", "next tuesday", "not pem at all", "junk"} {
				if strings.Contains(err.Error(), v) {
					t.Fatalf("error repeats a value: %v", err)
				}
			}
		})
	}

	t.Run("unreadable file", func(t *testing.T) {
		_, err := ReadCredentials(filepath.Join(t.TempDir(), "absent"))
		if !errors.Is(err, ErrCredentials) {
			t.Fatalf("got %v", err)
		}
		if strings.Contains(err.Error(), "absent") {
			t.Fatalf("error repeats the path: %v", err)
		}
	})
	t.Run("not JSON", func(t *testing.T) {
		p := filepath.Join(t.TempDir(), "c.json")
		_ = os.WriteFile(p, []byte("hello"), 0o600)
		if _, err := ReadCredentials(p); !errors.Is(err, ErrCredentials) {
			t.Fatalf("got %v", err)
		}
	})
}
