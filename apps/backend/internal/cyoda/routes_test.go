package cyoda

import (
	"maps"
	"strings"
	"testing"
)

const anID = "0b5c2e9a-3f1d-11ee-be56-0242ac120002"

func TestAllowed(t *testing.T) {
	type params map[string]string
	for _, c := range []struct {
		method, path, pattern string
		params                params
		write                 bool
	}{
		{"GET", "/model/", "/model/", nil, false},
		{"GET", "/model/Order/12/workflow/export", "/model/{name}/{version}/workflow/export", params{"name": "Order", "version": "12"}, false},
		{"POST", "/model/Order/1/workflow/import", "/model/{name}/{version}/workflow/import", params{"name": "Order", "version": "1"}, true},
		{"GET", "/entity/Order/1234567890", "/entity/{name}/{version}", params{"name": "Order", "version": "1234567890"}, false},
		{"GET", "/entity/" + anID, "/entity/{id}", params{"id": anID}, false},
		{"GET", "/entity/" + strings.ToUpper(anID), "/entity/{id}", params{"id": strings.ToUpper(anID)}, false},
		{"GET", "/entity/" + anID + "/changes", "/entity/{id}/changes", params{"id": anID}, false},
		{"PUT", "/entity/JSON/" + anID, "/entity/JSON/{id}", params{"id": anID}, true},
		{"PUT", "/entity/JSON/" + anID + "/Approve%20it", "/entity/JSON/{id}/{transition}", params{"id": anID, "transition": "Approve it"}, true},
		{"POST", "/search/direct/Order/1", "/search/direct/{name}/{version}", params{"name": "Order", "version": "1"}, false},
		{"GET", "/entity/stats", "/entity/stats", nil, false},
		{"POST", "/entity/stats/Order/1/query", "/entity/stats/{name}/{version}/query", params{"name": "Order", "version": "1"}, false},
		{"POST", "/entity/stats/Purchase%20Order/12/query", "/entity/stats/{name}/{version}/query", params{"name": "Purchase Order", "version": "12"}, false},
		{"GET", "/model/export/SIMPLE_VIEW/Order/1", "/model/export/SIMPLE_VIEW/{name}/{version}", params{"name": "Order", "version": "1"}, false},
		{"GET", "/model/export/JSON_SCHEMA/Order/1", "/model/export/JSON_SCHEMA/{name}/{version}", params{"name": "Order", "version": "1"}, false},
		{"GET", "/audit/entity/" + anID, "/audit/entity/{id}", params{"id": anID}, false},
		{"POST", "/model/validate/Order/1", "/model/validate/{name}/{version}", params{"name": "Order", "version": "1"}, false},
		{"POST", "/model/validate/Purchase%20Order/12", "/model/validate/{name}/{version}", params{"name": "Purchase Order", "version": "12"}, false},
		{"GET", "/entity/" + anID + "/transitions", "/entity/{id}/transitions", params{"id": anID}, false},
		{"POST", "/search/async/Order/1", "/search/async/{name}/{version}", params{"name": "Order", "version": "1"}, false},
		{"POST", "/search/async/Purchase%20Order/12", "/search/async/{name}/{version}", params{"name": "Purchase Order", "version": "12"}, false},
		{"GET", "/search/async/" + anID, "/search/async/{id}", params{"id": anID}, false},
		{"GET", "/search/async/" + anID + "/status", "/search/async/{id}/status", params{"id": anID}, false},
		{"PUT", "/search/async/" + anID + "/cancel", "/search/async/{id}/cancel", params{"id": anID}, false},
	} {
		m, ok := Allowed(c.method, c.path)
		if !ok {
			t.Errorf("%s %s is refused", c.method, c.path)
			continue
		}
		if m.Pattern != c.pattern || m.Path != c.path || m.Write != c.write || !maps.Equal(m.Params, c.params) {
			t.Errorf("%s %s: %+v", c.method, c.path, m)
		}
	}
}

func TestRefused(t *testing.T) {
	for _, c := range []string{
		"DELETE /entity/Order/1", "DELETE /model/Order/1", "POST /entity/JSON/Order/1",
		"GET /clients", "POST /clients", "GET /oauth/keys/trusted", "GET /admin/x",
		"GET /platform-api/entity/fetch/transitions",
		// Validating a model's data changes nothing; reading the transitions neither. Nothing else of either.
		"GET /model/validate/Order/1", "PUT /model/validate/Order/1", "POST /model/validate/Order/0", "POST /model/validate/Order",
		"POST /model/validate/Order/1/", "POST /model/Validate/Order/1", "POST /model/validate/a%2Fb/1",
		"POST /entity/" + anID + "/transitions", "PUT /entity/" + anID + "/transitions", "GET /entity/not-a-uuid/transitions",
		"GET /entity/" + anID + "/transitions/", "GET /entity/" + anID + "/Transitions",
		"GET /platform-api/entity/fetch/transitions?entityClass=Order.1&entityId=" + anID,
		// No screen of the dashboard deletes an entity. Of the exports of a model only SIMPLE_VIEW and JSON_SCHEMA are read.
		"DELETE /entity/" + anID, "GET /model/export/SAMPLE_DATA/Order/1", "GET /model/export/simple_view/Order/1", "GET /model/export/json_schema/Order/1",
		"POST /model/export/SIMPLE_VIEW/Order/1", "POST /model/export/JSON_SCHEMA/Order/1", "GET /model/export/JSON_SCHEMA/Order",
		"PATCH /entity/" + anID, "HEAD /entity/" + anID, "HEAD /model/", "PATCH /entity/JSON/" + anID, "get /model/",
		"GET /entity/not-a-uuid", "GET /entity/Order/1x", "GET /model", "GET /model//1/workflow/export", "GET /entity/Order/1/",
		"GET ", "GET /", "GET model/", "GET //model/", "GET /model//", "GET /%6dodel/", "GET /MODEL/",
		// Versions
		"GET /entity/Order/0", "GET /entity/Order/01", "GET /entity/Order/+1", "GET /entity/Order/-1", "GET /entity/Order/",
		"GET /entity/Order/12345678901", "GET /entity/Order/%31", "GET /entity/Order/1%0A", "GET /entity/Order/1\n", "GET /entity/Order/١",
		// Statistics: the entities of every model, and a query with a body, of one model; nothing else under /entity/stats
		"GET /entity/stats/Order/1/query", "PUT /entity/stats/Order/1/query", "DELETE /entity/stats/Order/1/query",
		"GET /entity/stats/", "GET /entity/stats/states", "GET /entity/Stats", "DELETE /entity/stats",
		"POST /entity/stats", "POST /entity/stats/states", "POST /entity/stats/Order/1", "POST /entity/stats/states/Order/1",
		"POST /entity/stats/Order/0/query", "POST /entity/stats/Order/x/query", "POST /entity/stats//1/query",
		"POST /entity/stats/Order/1/query/", "POST /entity/stats/Order/1/Query", "POST /entity/stats/a%2Fb/1/query",
		"POST /entity/stats/../1/query", "POST /entity/Stats/Order/1/query",
		// Searches in the background: submit one of a model, read and cancel one by its id, nothing else.
		"GET /search/async/Order/1", "PUT /search/async/Order/1", "POST /search/async/Order/0", "POST /search/async/Order",
		"POST /search/async/Order/1/", "POST /search/async/a%2Fb/1", "POST /search/Async/Order/1",
		"POST /search/async/" + anID + "/cancel", "DELETE /search/async/" + anID, "GET /search/async/" + anID + "/cancel",
		"PUT /search/async/" + anID, "POST /search/async/" + anID, "GET /search/async/not-a-uuid",
		"GET /search/async/not-a-uuid/status", "PUT /search/async/not-a-uuid/cancel", "GET /search/async/" + anID + "/",
		"GET /search/async/" + anID + "/Status", "GET /search/async/" + anID + "/status/", "GET /search/async",
		"GET /search/async/", "POST /search/direct/" + anID + "/cancel",
		// Ids
		"GET /entity/" + strings.ReplaceAll(anID, "-", ""), "GET /entity/{" + anID + "}", "GET /entity/urn:uuid:" + anID,
		"GET /entity/" + anID + "0", "GET /entity/" + anID + "%0a", "GET /entity/g" + anID[1:], "DELETE /entity/" + anID + "/",
	} {
		method, path, _ := strings.Cut(c, " ")
		if m, ok := Allowed(method, path); ok {
			t.Errorf("%q is allowed: %+v", c, m)
		}
	}
}

func TestNamesKeepTheirMeaning(t *testing.T) {
	for raw, name := range map[string]string{
		"Purchase%20Order": "Purchase Order",
		"100%25":           "100%",
		"Gr%C3%B6%C3%9Fe":  "Größe",
		"gr%c3%b6":         "grö",
		"a%26b%3Fc%23d":    "a&b?c#d",
		"a%252Fb":          "a%2Fb",
		"a..b":             "a..b",
		"...":              "...",
		"*":                "*",
		"com.acme.Order":   "com.acme.Order",
	} {
		m, ok := Allowed("GET", "/entity/"+raw+"/1")
		if !ok || m.Params["name"] != name || m.Path != "/entity/"+raw+"/1" {
			t.Errorf("name %s: %v %+v", raw, ok, m)
		}
		m, ok = Allowed("PUT", "/entity/JSON/"+anID+"/"+raw)
		if !ok || m.Params["transition"] != name || m.Path != "/entity/JSON/"+anID+"/"+raw {
			t.Errorf("transition %s: %v %+v", raw, ok, m)
		}
	}
	// What cannot stand in a path is encoded rather than passed on.
	if m, ok := Allowed("GET", "/entity/a?b/1"); !ok || m.Path != "/entity/a%3Fb/1" || m.Params["name"] != "a?b" {
		t.Errorf("a bare question mark: %v %+v", ok, m)
	}
	for _, raw := range []string{
		"a%2Fb", "a%5Cb", `a\b`, "..", "%2e%2e", ".%2E", ".", "%2e", "%00", "a%0Ab", "a%7Fb", "a%C2%85b",
		"%FF", "a%C3", "%C0%AE%C0%AE", "%", "%2", "%zz", "",
	} {
		if m, ok := Allowed("GET", "/entity/"+raw+"/1"); ok {
			t.Errorf("name %q is allowed: %+v", raw, m)
		}
		if m, ok := Allowed("PUT", "/entity/JSON/"+anID+"/"+raw); ok {
			t.Errorf("transition %q is allowed: %+v", raw, m)
		}
	}
}
