package cyoda

import (
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"
)

// routes is everything the dashboard's screens call. A path off this list must
// never reach cyoda-go: the person's token would also admit the deletion of all
// entities of a model and the administration of clients and keys.
var routes = []struct {
	method, pattern string
	write           bool
}{
	{http.MethodGet, "/model/", false},
	{http.MethodGet, "/model/{name}/{version}/workflow/export", false},
	{http.MethodGet, "/model/export/SIMPLE_VIEW/{name}/{version}", false},
	{http.MethodGet, "/model/export/JSON_SCHEMA/{name}/{version}", false},
	{http.MethodPost, "/model/{name}/{version}/workflow/import", true},
	{http.MethodPost, "/model/validate/{name}/{version}", false}, // a check with a body; it changes nothing
	{http.MethodGet, "/entity/{name}/{version}", false},
	{http.MethodGet, "/entity/{id}", false},
	{http.MethodGet, "/entity/{id}/changes", false},
	{http.MethodGet, "/entity/{id}/transitions", false},
	{http.MethodPut, "/entity/JSON/{id}", true},
	{http.MethodPut, "/entity/JSON/{id}/{transition}", true},
	{http.MethodPost, "/search/direct/{name}/{version}", false}, // a query with a body
	{http.MethodPost, "/search/async/{name}/{version}", false},  // a query that runs in the background
	{http.MethodGet, "/search/async/{id}", false},
	{http.MethodGet, "/search/async/{id}/status", false},
	{http.MethodPut, "/search/async/{id}/cancel", false},             // stops a search; it changes no entity
	{http.MethodGet, "/entity/stats", false},                         // how many entities each model has
	{http.MethodPost, "/entity/stats/{name}/{version}/query", false}, // a count with a body
	{http.MethodGet, "/audit/entity/{id}", false},
}

var (
	uuid    = regexp.MustCompile(`^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$`)
	version = regexp.MustCompile(`^[1-9][0-9]{0,9}$`)
)

// Match is a call on the allow-list.
type Match struct {
	Pattern string            // as in routes
	Path    string            // escaped, rebuilt from the parsed segments
	Params  map[string]string // decoded
	Write   bool              // it can change something
}

// Allowed reports whether the dashboard passes on a call. escapedPath is the
// path as the browser sent it, without the /api prefix.
func Allowed(method, escapedPath string) (Match, bool) {
	segments := strings.Split(escapedPath, "/")
	for _, r := range routes {
		if r.method != method {
			continue
		}
		if path, params, ok := match(strings.Split(r.pattern, "/"), segments); ok {
			return Match{Pattern: r.pattern, Path: path, Params: params, Write: r.write}, true
		}
	}
	return Match{}, false
}

func match(pattern, segments []string) (path string, params map[string]string, ok bool) {
	if len(pattern) != len(segments) {
		return "", nil, false
	}
	rebuilt := make([]string, len(segments))
	params = map[string]string{}
	for i, raw := range segments {
		rebuilt[i] = raw
		switch pattern[i] {
		case "{id}":
			params["id"], ok = raw, uuid.MatchString(raw)
		case "{version}":
			params["version"], ok = raw, version.MatchString(raw)
		case "{name}", "{transition}":
			var name string
			name, rebuilt[i], ok = parseName(raw)
			params[strings.Trim(pattern[i], "{}")] = name
		default:
			ok = raw == pattern[i]
		}
		if !ok {
			return "", nil, false
		}
	}
	return strings.Join(rebuilt, "/"), params, true
}

// parseName decodes a segment and refuses whatever a server behind this one
// could take for more than one segment, or for another one.
func parseName(raw string) (name, escaped string, ok bool) {
	name, err := url.PathUnescape(raw)
	if err != nil || name == "" || name == "." || name == ".." || !utf8.ValidString(name) ||
		strings.ContainsAny(name, `/\`) || strings.ContainsFunc(name, unicode.IsControl) {
		return "", "", false
	}
	// This is raw itself, unless raw holds characters that must be encoded.
	return name, (&url.URL{Path: name, RawPath: raw}).EscapedPath(), true
}
