package web

import (
	"log/slog"
	"net/http"
)

// event writes one line of the audit log. A person is named by the sub only.
func (s *server) event(r *http.Request, name string, attrs ...slog.Attr) {
	s.Log.LogAttrs(r.Context(), slog.LevelInfo, "audit", append([]slog.Attr{
		slog.String("event", name),
		slog.String("requestId", requestID(r)),
		slog.String("environment", s.Config.EnvironmentName),
	}, attrs...)...)
}
