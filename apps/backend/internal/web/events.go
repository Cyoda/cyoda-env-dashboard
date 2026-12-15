package web

import (
	"log/slog"
	"net/http"

	"github.com/Cyoda/cyoda-env-dashboard/apps/backend/internal/cyoda"
)

// event writes one line of the audit log. A person is named by the sub only.
func (s *server) event(r *http.Request, name string, attrs ...slog.Attr) {
	s.Log.LogAttrs(r.Context(), slog.LevelInfo, "audit", append([]slog.Attr{
		slog.String("event", name),
		slog.String("requestId", requestID(r)),
		slog.String("environment", s.Config.EnvironmentName),
	}, attrs...)...)
}

// writeEvent records an attempt to change something in cyoda-go, with the names
// and ids of its path but never the query or the body, which hold the data. The status is
// that of cyoda.Proxy.Serve.
func (s *server) writeEvent(r *http.Request, person string, m cyoda.Match, status int) {
	s.event(r, "write",
		slog.String("person", person),
		slog.String("method", r.Method),
		slog.String("pattern", m.Pattern),
		slog.Any("params", m.Params),
		slog.Int("status", status),
	)
}
