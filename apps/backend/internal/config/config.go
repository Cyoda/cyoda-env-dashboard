// Package config reads the dashboard's settings from the environment and its
// secrets from files. Errors name a setting, never its value.
package config

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"strings"
	"time"
)

type Config struct {
	Port, EnvironmentName, WebDir string
	PublicURL                     *url.URL // scheme and host only
	Cyoda                         struct {
		URL                             *url.URL
		Tenant, Issuer, CredentialsFile string
	}
	OIDC struct {
		Issuer, ClientID, ClientSecret, DisplayName string
		Scopes                                      []string
	}
	Access  struct{ Claim, Value string }
	Session struct {
		Key                [32]byte
		DatabaseURL        string
		Idle, Max, Recheck time.Duration
	}
}

// SecureCookies reports whether the public address is https.
func (c *Config) SecureCookies() bool { return c.PublicURL.Scheme == "https" }

// StrictTransportSecurity reports whether answers carry HSTS: on https, but
// not on a loopback host, where it would hold for every port and so force https
// on all of the person's local servers.
func (c *Config) StrictTransportSecurity() bool {
	return c.PublicURL.Scheme == "https" && !isLoopback(c.PublicURL.Hostname())
}

type loader struct {
	getenv func(string) string
	errs   []error
}

func (l *loader) fail(name, why string) { l.errs = append(l.errs, fmt.Errorf("%s: %s", name, why)) }

func (l *loader) optional(name, def string) string {
	if v := strings.TrimSpace(l.getenv(name)); v != "" {
		return v
	}
	return def
}

func (l *loader) required(name string) string {
	v := strings.TrimSpace(l.getenv(name))
	if v == "" {
		l.fail(name, "is required")
	}
	return v
}

// secret reads the file named by the setting; its content is trimmed of surrounding whitespace.
func (l *loader) secret(name string) string {
	path := l.required(name)
	if path == "" {
		return ""
	}
	b, err := os.ReadFile(path)
	if err != nil {
		l.fail(name, "the file cannot be read")
		return ""
	}
	v := strings.TrimSpace(string(b))
	if v == "" {
		l.fail(name, "the file is empty")
	}
	return v
}

// baseURL parses scheme://host[:port] with no path, query or fragment.
func (l *loader) baseURL(name, raw string) *url.URL {
	if raw == "" {
		return nil
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.User != nil {
		l.fail(name, "must be an http or https address such as https://host")
		return nil
	}
	if (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		l.fail(name, "must not have a path, query or fragment")
		return nil
	}
	return &url.URL{Scheme: u.Scheme, Host: u.Host}
}

func (l *loader) duration(name string, def time.Duration) time.Duration {
	raw := l.optional(name, "")
	if raw == "" {
		return def
	}
	d, err := time.ParseDuration(raw)
	if err != nil || d <= 0 {
		l.fail(name, "must be a positive duration such as 5m")
		return def
	}
	return d
}

// isLoopback reports whether host is localhost, in 127.0.0.0/8 or ::1.
func isLoopback(host string) bool {
	ip := net.ParseIP(host)
	return strings.EqualFold(host, "localhost") || ip != nil && ip.IsLoopback()
}

// Port is the port the dashboard listens on. The health check needs it without
// the other settings.
func Port(getenv func(string) string) string {
	return (&loader{getenv: getenv}).optional("PORT", "8080")
}

func Load(getenv func(string) string) (*Config, error) {
	l := &loader{getenv: getenv}
	c := &Config{}

	c.Port = Port(getenv)
	c.WebDir = l.optional("DASHBOARD_WEB_DIR", "/web")
	c.EnvironmentName = l.required("DASHBOARD_ENVIRONMENT_NAME")

	c.PublicURL = l.baseURL("DASHBOARD_PUBLIC_URL", l.required("DASHBOARD_PUBLIC_URL"))
	if c.PublicURL != nil && c.PublicURL.Scheme == "http" && !isLoopback(c.PublicURL.Hostname()) {
		l.fail("DASHBOARD_PUBLIC_URL", "http is only allowed for localhost")
	}

	c.Cyoda.URL = l.baseURL("DASHBOARD_CYODA_URL", l.required("DASHBOARD_CYODA_URL"))
	c.Cyoda.Tenant = l.required("DASHBOARD_CYODA_TENANT")
	c.Cyoda.Issuer = l.optional("DASHBOARD_CYODA_ISSUER", "cyoda")
	c.Cyoda.CredentialsFile = l.required("DASHBOARD_CYODA_CREDENTIALS_FILE")
	if c.Cyoda.CredentialsFile != "" {
		if _, err := os.Stat(c.Cyoda.CredentialsFile); err != nil {
			l.fail("DASHBOARD_CYODA_CREDENTIALS_FILE", "the file cannot be read")
		}
	}

	c.OIDC.Issuer = l.required("DASHBOARD_OIDC_ISSUER")
	c.OIDC.ClientID = l.required("DASHBOARD_OIDC_CLIENT_ID")
	c.OIDC.ClientSecret = l.secret("DASHBOARD_OIDC_CLIENT_SECRET_FILE")
	c.OIDC.DisplayName = l.optional("DASHBOARD_OIDC_DISPLAY_NAME", "SSO")
	c.OIDC.Scopes = strings.Fields(l.optional("DASHBOARD_OIDC_SCOPES", "openid profile email offline_access"))
	hasOpenID := false
	for _, s := range c.OIDC.Scopes {
		hasOpenID = hasOpenID || s == "openid"
	}
	if !hasOpenID {
		l.fail("DASHBOARD_OIDC_SCOPES", "must include the openid scope")
	}

	c.Access.Claim = l.required("DASHBOARD_ACCESS_CLAIM")
	if c.Access.Claim != "" && !strings.HasPrefix(c.Access.Claim, "/") {
		l.fail("DASHBOARD_ACCESS_CLAIM", "must be a JSON Pointer starting with /")
	}
	c.Access.Value = l.required("DASHBOARD_ACCESS_VALUE")

	if raw := l.secret("DASHBOARD_SESSION_KEY_FILE"); raw != "" {
		key, err := base64.StdEncoding.DecodeString(raw)
		if err != nil || len(key) != len(c.Session.Key) {
			l.fail("DASHBOARD_SESSION_KEY_FILE", "must hold 32 bytes, base64 encoded")
		} else {
			copy(c.Session.Key[:], key)
		}
	}
	c.Session.DatabaseURL = l.secret("DASHBOARD_DATABASE_URL_FILE")
	c.Session.Idle = l.duration("DASHBOARD_SESSION_IDLE", 30*time.Minute)
	c.Session.Max = l.duration("DASHBOARD_SESSION_MAX", 8*time.Hour)
	c.Session.Recheck = l.duration("DASHBOARD_ACCESS_RECHECK", 5*time.Minute)

	if len(l.errs) > 0 {
		return nil, errors.Join(l.errs...)
	}
	return c, nil
}
