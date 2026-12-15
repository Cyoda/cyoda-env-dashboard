package signin

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestAdmits(t *testing.T) {
	cases := []struct {
		name, claims, pointer, value string
		want                         bool
	}{
		{"string", `{"role":"ops"}`, "/role", "ops", true},
		{"array", `{"groups":["dev","ops"]}`, "/groups", "ops", true},
		{"object key", `{"urn:x:roles":{"ops":{"1":"org"}}}`, "/urn:x:roles", "ops", true},
		{"nested", `{"realm_access":{"roles":["ops"]}}`, "/realm_access/roles", "ops", true},
		{"escaped slash", `{"https://x/roles":["ops"]}`, "/https:~1~1x~1roles", "ops", true},
		{"escaped tilde", `{"a~b":"ops"}`, "/a~0b", "ops", true},
		{"part of a string", `{"role":"devops"}`, "/role", "ops", false},
		{"other case", `{"role":"OPS"}`, "/role", "ops", false},
		{"absent", `{}`, "/role", "ops", false},
		{"null", `{"role":null}`, "/role", "ops", false},
		{"number", `{"role":1}`, "/role", "1", false},
		{"true", `{"ops":true}`, "/ops", "true", false},
		{"empty value", `{"role":""}`, "/role", "", false},
		{"empty pointer", `{"ops":1}`, "", "ops", false},
		{"pointer without a leading slash", `{"role":"ops"}`, "role", "ops", false},
		{"array of non-strings", `{"groups":[1,true,null]}`, "/groups", "1", false},
		{"array through an index", `{"groups":["ops"]}`, "/groups/0", "ops", false},
		{"through a string", `{"role":"ops"}`, "/role/x", "ops", false},
		{"object without the key", `{"roles":{"dev":1}}`, "/roles", "ops", false},
		{"empty array", `{"groups":[]}`, "/groups", "ops", false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			var claims map[string]any
			if err := json.NewDecoder(strings.NewReader(c.claims)).Decode(&claims); err != nil {
				t.Fatal(err)
			}
			if got := Admits(claims, c.pointer, c.value); got != c.want {
				t.Fatalf("Admits(%s, %q, %q) = %v, want %v", c.claims, c.pointer, c.value, got, c.want)
			}
		})
	}
}
