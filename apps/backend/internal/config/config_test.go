package config

import (
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func writeFile(t *testing.T, name, content string) string {
	t.Helper()
	p := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(p, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
	return p
}

// validEnv returns a complete environment; override replaces or (with "") removes entries.
func validEnv(t *testing.T) map[string]string {
	key := strings.Repeat("k", 32)
	return map[string]string{
		"DASHBOARD_PUBLIC_URL":              "https://dash.example.com",
		"DASHBOARD_ENVIRONMENT_NAME":        "Demo",
		"DASHBOARD_CYODA_URL":               "http://cyoda:8080",
		"DASHBOARD_CYODA_TENANT":            "acme",
		"DASHBOARD_OIDC_ISSUER":             "https://idp.example.com",
		"DASHBOARD_OIDC_CLIENT_ID":          "dash",
		"DASHBOARD_ACCESS_CLAIM":            "/roles",
		"DASHBOARD_ACCESS_VALUE":            "admin",
		"DASHBOARD_OIDC_CLIENT_SECRET_FILE": writeFile(t, "oidc", "s3cret\n"),
		"DASHBOARD_SESSION_KEY_FILE":        writeFile(t, "key", encodeKey(key)+"\n"),
		"DASHBOARD_DATABASE_URL_FILE":       writeFile(t, "db", "postgres://u:p@h/d\n"),
		"DASHBOARD_CYODA_CREDENTIALS_FILE":  writeFile(t, "cred", "{}"),
	}
}

func getenv(m map[string]string) func(string) string {
	return func(k string) string { return m[k] }
}

func TestLoadComplete(t *testing.T) {
	env := validEnv(t)
	cfg, err := Load(getenv(env))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "8080" || cfg.WebDir != "/web" || cfg.EnvironmentName != "Demo" {
		t.Errorf("basics: %+v", cfg)
	}
	if cfg.PublicURL.String() != "https://dash.example.com" || !cfg.SecureCookies() {
		t.Errorf("public url %v secure %v", cfg.PublicURL, cfg.SecureCookies())
	}
	if cfg.Cyoda.URL.String() != "http://cyoda:8080" || cfg.Cyoda.Tenant != "acme" || cfg.Cyoda.Issuer != "cyoda" {
		t.Errorf("cyoda: %+v", cfg.Cyoda)
	}
	if cfg.Cyoda.CredentialsFile != env["DASHBOARD_CYODA_CREDENTIALS_FILE"] {
		t.Errorf("credentials file path: %q", cfg.Cyoda.CredentialsFile)
	}
	o := cfg.OIDC
	if o.Issuer != "https://idp.example.com" || o.ClientID != "dash" || o.ClientSecret != "s3cret" || o.DisplayName != "SSO" {
		t.Errorf("oidc: %+v", o)
	}
	if strings.Join(o.Scopes, " ") != "openid profile email offline_access" {
		t.Errorf("scopes: %v", o.Scopes)
	}
	if cfg.Access.Claim != "/roles" || cfg.Access.Value != "admin" {
		t.Errorf("access: %+v", cfg.Access)
	}
	s := cfg.Session
	if string(s.Key[:]) != strings.Repeat("k", 32) || s.DatabaseURL != "postgres://u:p@h/d" {
		t.Errorf("session secrets not read or not trimmed")
	}
	if s.Idle != 30*time.Minute || s.Max != 8*time.Hour || s.Recheck != 5*time.Minute {
		t.Errorf("durations: %+v", s)
	}
}

func TestLoadOverrides(t *testing.T) {
	env := validEnv(t)
	env["PORT"] = "9000"
	env["DASHBOARD_WEB_DIR"] = "/srv/web"
	env["DASHBOARD_PUBLIC_URL"] = "http://localhost:5180"
	env["DASHBOARD_CYODA_ISSUER"] = "other"
	env["DASHBOARD_OIDC_SCOPES"] = "openid email"
	env["DASHBOARD_OIDC_DISPLAY_NAME"] = "Corp"
	env["DASHBOARD_SESSION_IDLE"] = "10m"
	env["DASHBOARD_SESSION_MAX"] = "2h"
	env["DASHBOARD_ACCESS_RECHECK"] = "1m"
	cfg, err := Load(getenv(env))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != "9000" || cfg.WebDir != "/srv/web" || cfg.SecureCookies() {
		t.Errorf("basics: %+v", cfg)
	}
	if cfg.Cyoda.Issuer != "other" || cfg.OIDC.DisplayName != "Corp" || len(cfg.OIDC.Scopes) != 2 {
		t.Errorf("overrides: %+v %+v", cfg.Cyoda, cfg.OIDC)
	}
	if cfg.Session.Idle != 10*time.Minute || cfg.Session.Max != 2*time.Hour || cfg.Session.Recheck != time.Minute {
		t.Errorf("durations: %+v", cfg.Session)
	}
}

func TestLoadNamesEverySettingAtOnce(t *testing.T) {
	_, err := Load(func(string) string { return "" })
	if err == nil {
		t.Fatal("expected error")
	}
	for _, name := range []string{"DASHBOARD_PUBLIC_URL", "DASHBOARD_ACCESS_CLAIM", "DASHBOARD_ACCESS_VALUE",
		"DASHBOARD_OIDC_CLIENT_SECRET_FILE", "DASHBOARD_CYODA_CREDENTIALS_FILE"} {
		if !strings.Contains(err.Error(), name) {
			t.Errorf("error does not name %s", name)
		}
	}
}

func TestLoadRejects(t *testing.T) {
	short := encodeKey(strings.Repeat("k", 16))
	cases := []struct {
		setting, value string
		file           bool
	}{
		{"DASHBOARD_PUBLIC_URL", "http://dash.example.com", false},
		{"DASHBOARD_PUBLIC_URL", "https://h/path", false},
		{"DASHBOARD_PUBLIC_URL", "nonsense-value", false},
		{"DASHBOARD_CYODA_URL", "http://cyoda:8080/api", false},
		{"DASHBOARD_ACCESS_CLAIM", "roles", false},
		{"DASHBOARD_SESSION_KEY_FILE", short, true},
		{"DASHBOARD_ACCESS_RECHECK", "0s", false},
		{"DASHBOARD_ACCESS_RECHECK", "abc", false},
		{"DASHBOARD_OIDC_SCOPES", "profile email", false},
	}
	for _, c := range cases {
		t.Run(c.setting+"="+c.value, func(t *testing.T) {
			env := validEnv(t)
			value := c.value
			if c.file {
				value = writeFile(t, "bad", c.value)
			}
			env[c.setting] = value
			_, err := Load(getenv(env))
			if err == nil {
				t.Fatal("expected error")
			}
			if !strings.Contains(err.Error(), c.setting) {
				t.Errorf("error does not name %s: %v", c.setting, err)
			}
			if strings.Contains(err.Error(), c.value) {
				t.Errorf("error contains the bad value: %v", err)
			}
		})
	}
}

func TestLoadRejectsMissingSecretFile(t *testing.T) {
	env := validEnv(t)
	env["DASHBOARD_OIDC_CLIENT_SECRET_FILE"] = filepath.Join(t.TempDir(), "absent")
	_, err := Load(getenv(env))
	if err == nil || !strings.Contains(err.Error(), "DASHBOARD_OIDC_CLIENT_SECRET_FILE") {
		t.Fatalf("got %v", err)
	}
}

func encodeKey(s string) string { return base64.StdEncoding.EncodeToString([]byte(s)) }
