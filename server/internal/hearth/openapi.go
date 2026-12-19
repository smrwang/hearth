package hearth

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"

	"gopkg.in/yaml.v3"
)

// apiServerPath returns the URL path prefix at which the API is mounted.
// Behind a reverse proxy HEARTH_URL may contain a path prefix (e.g. /hearth);
// the API itself is always mounted at <prefix>/api/v1.
func apiServerPath(base string) string {
	base = strings.TrimSpace(base)
	if base == "" {
		return "/api/v1"
	}
	u, err := url.Parse(base)
	if err != nil {
		return "/api/v1"
	}
	prefix := strings.TrimRight(u.Path, "/")
	if prefix == "" || prefix == "/" {
		return "/api/v1"
	}
	return prefix + "/api/v1"
}

func (s *Server) prepareOpenAPI() error {
	var doc map[string]any
	if err := yaml.Unmarshal(s.openapiYAML, &doc); err != nil {
		return err
	}
	doc["servers"] = []any{map[string]any{"url": apiServerPath(s.publicURL)}}
	if _, ok := doc["openapi"]; !ok {
		doc["openapi"] = "3.0.3"
	}
	if info, ok := doc["info"].(map[string]any); ok {
		info["version"] = s.cfg.Version
	}
	y, err := yaml.Marshal(doc)
	if err != nil {
		return err
	}
	j, err := json.MarshalIndent(doc, "", "  ")
	if err != nil {
		return err
	}
	var check map[string]any
	if err := yaml.Unmarshal(y, &check); err != nil {
		return err
	}
	if _, ok := check["paths"]; !ok {
		return errors.New("openapi document is missing paths")
	}
	s.openapiYAML = y
	s.openapiJSON = j
	return nil
}

func (s *Server) handleOpenAPIYAML(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/yaml; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(s.openapiYAML)
}

func (s *Server) handleOpenAPIJSON(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(s.openapiJSON)
}
