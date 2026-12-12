// Package signin decides who may sign in through an OpenID provider and
// whether they still may later on.
package signin

import "strings"

// Admits reports whether claims carry value at the JSON Pointer. A match is a
// string equal to value, an array of strings containing it, or an object with
// it as a key. Nothing else matches: not a number, a boolean, or part of a string.
func Admits(claims map[string]any, pointer, value string) bool {
	if value == "" || !strings.HasPrefix(pointer, "/") {
		return false
	}
	var cur any = claims
	for _, tok := range strings.Split(pointer[1:], "/") {
		obj, ok := cur.(map[string]any)
		if !ok {
			return false
		}
		cur, ok = obj[strings.NewReplacer("~1", "/", "~0", "~").Replace(tok)]
		if !ok {
			return false
		}
	}
	switch v := cur.(type) {
	case string:
		return v == value
	case []any:
		for _, e := range v {
			if s, ok := e.(string); ok && s == value {
				return true
			}
		}
	case map[string]any:
		_, ok := v[value]
		return ok
	}
	return false
}
