package web

import (
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
)

// staticHandler serves the web build. Unknown paths get index.html so the browser router can
// handle them, except under /assets/: a missing hashed file (an open tab after a new
// deployment) must fail rather than return HTML where a script was expected.
func staticHandler(dir string) http.Handler {
	files := os.DirFS(dir)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			problem(w, r, http.StatusMethodNotAllowed, "method_not_allowed", "This address only accepts GET.")
			return
		}
		name := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
		if name == "" {
			name = "index.html"
		}
		if st, err := fs.Stat(files, name); err != nil || st.IsDir() {
			if strings.HasPrefix(name, "assets/") {
				problem(w, r, http.StatusNotFound, "not_found", "This file is no longer available. Reload the page.")
				return
			}
			name = "index.html"
		}
		f, err := files.Open(name)
		if err != nil {
			problem(w, r, http.StatusNotFound, "not_found", "The web build is not available.")
			return
		}
		defer f.Close()
		rs, ok := f.(io.ReadSeeker)
		if !ok {
			problem(w, r, http.StatusInternalServerError, "internal", "The file cannot be read.")
			return
		}
		st, err := f.Stat()
		if err != nil {
			problem(w, r, http.StatusInternalServerError, "internal", "The file cannot be read.")
			return
		}
		if strings.HasPrefix(name, "assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else {
			w.Header().Set("Cache-Control", "no-cache")
		}
		http.ServeContent(w, r, name, st.ModTime(), rs)
	})
}
