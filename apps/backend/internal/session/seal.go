package session

import (
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"errors"
)

// Strict, so that one sealed value has one spelling.
var encoding = base64.RawURLEncoding.Strict()

var errSeal = errors.New("sealed value cannot be opened")

// Seal encrypts plain with AES-256-GCM under a random nonce. Only Unseal with
// the same key and purpose opens it, so a value sealed for one use cannot be
// passed off in another.
func Seal(key [32]byte, purpose string, plain []byte) (string, error) {
	aead, err := newAEAD(key)
	if err != nil {
		return "", err
	}
	return encoding.EncodeToString(aead.Seal(nil, nil, plain, []byte(purpose))), nil
}

// Unseal opens a value made by Seal. Its error does not say what was wrong.
func Unseal(key [32]byte, purpose, sealed string) ([]byte, error) {
	aead, err := newAEAD(key)
	if err != nil {
		return nil, err
	}
	b, err := encoding.DecodeString(sealed)
	if err != nil {
		return nil, errSeal
	}
	plain, err := aead.Open(nil, nil, b, []byte(purpose))
	if err != nil {
		return nil, errSeal
	}
	return plain, nil
}

func newAEAD(key [32]byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}
