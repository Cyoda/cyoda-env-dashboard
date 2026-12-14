// Package cyoda calls cyoda-go on behalf of a signed-in person.
package cyoda

import (
	"crypto/rsa"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"time"
)

var (
	// ErrCredentials means cyoda-go refused the dashboard's own credentials, or
	// the credentials file is unusable. Retrying cannot help until it is fixed.
	ErrCredentials = errors.New("cyoda credentials refused")
	// ErrUnreachable means no answer that settles the matter was obtained.
	ErrUnreachable = errors.New("cyoda unreachable")
)

type Credentials struct {
	ClientID, ClientSecret, KeyID string
	Key                           *rsa.PrivateKey
	ValidTo                       time.Time
}

// ReadCredentials reads the credentials file. Errors name the JSON member at
// fault and never repeat a value.
func ReadCredentials(path string) (Credentials, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		var at *fs.PathError
		if errors.As(err, &at) {
			err = at.Err // without the path, which is the value of a setting
		}
		return Credentials{}, fmt.Errorf("%w: credentials file cannot be read: %v", ErrCredentials, err)
	}
	var f struct {
		ClientID     string `json:"clientId"`
		ClientSecret string `json:"clientSecret"`
		KeyID        string `json:"keyId"`
		PrivateKey   string `json:"privateKey"`
		ValidTo      string `json:"validTo"`
	}
	if err := json.Unmarshal(b, &f); err != nil {
		return Credentials{}, fmt.Errorf("%w: credentials file is not a JSON object of strings", ErrCredentials)
	}
	for _, m := range []struct{ name, v string }{
		{"clientId", f.ClientID}, {"clientSecret", f.ClientSecret}, {"keyId", f.KeyID},
		{"privateKey", f.PrivateKey}, {"validTo", f.ValidTo},
	} {
		if m.v == "" {
			return Credentials{}, fmt.Errorf("%w: credentials member %s is missing", ErrCredentials, m.name)
		}
	}
	key, err := parseRSAKey(f.PrivateKey)
	if err != nil {
		return Credentials{}, fmt.Errorf("%w: credentials member privateKey %v", ErrCredentials, err)
	}
	validTo, err := time.Parse(time.RFC3339, f.ValidTo)
	if err != nil {
		return Credentials{}, fmt.Errorf("%w: credentials member validTo is not an RFC 3339 time", ErrCredentials)
	}
	return Credentials{ClientID: f.ClientID, ClientSecret: f.ClientSecret, KeyID: f.KeyID, Key: key, ValidTo: validTo}, nil
}

func parseRSAKey(pemText string) (*rsa.PrivateKey, error) {
	block, _ := pem.Decode([]byte(pemText))
	if block == nil {
		return nil, errors.New("is not PEM text")
	}
	switch block.Type {
	case "RSA PRIVATE KEY":
		k, err := x509.ParsePKCS1PrivateKey(block.Bytes)
		if err != nil {
			return nil, errors.New("is not a valid PKCS#1 key")
		}
		return k, nil
	case "PRIVATE KEY":
		k, err := x509.ParsePKCS8PrivateKey(block.Bytes)
		if err != nil {
			return nil, errors.New("is not a valid PKCS#8 key")
		}
		rk, ok := k.(*rsa.PrivateKey)
		if !ok {
			return nil, errors.New("is not an RSA key")
		}
		return rk, nil
	default:
		return nil, errors.New("is neither a PKCS#1 nor a PKCS#8 private key")
	}
}
