// Command validate_openapi fetches the running server's OpenAPI documents and
// verifies that both are parseable and expose the expected REST surface.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"

	"gopkg.in/yaml.v3"
)

func main() {
	base := "http://localhost:18080"
	if len(os.Args) > 1 {
		base = strings.TrimRight(os.Args[1], "/")
	}
	yamlBody, err := get(base + "/api/openapi.yaml")
	if err != nil {
		fail(err)
	}
	var doc map[string]any
	if err := yaml.Unmarshal(yamlBody, &doc); err != nil {
		fail(fmt.Errorf("openapi.yaml is not valid YAML: %w", err))
	}
	if doc["openapi"] != "3.0.3" {
		fail(fmt.Errorf("openapi version = %v, want 3.0.3", doc["openapi"]))
	}
	paths, ok := doc["paths"].(map[string]any)
	if !ok || len(paths) < 70 {
		fail(fmt.Errorf("openapi paths missing or too few: %d", len(paths)))
	}
	for _, p := range []string{"/api/v1/instance", "/api/v1/admin/settings", "/api/v1/conversations", "/api/v1/projects", "/api/v1/agents", "/api/v1/notifications", "/api/v1/rtc/config"} {
		if _, ok := paths[p]; !ok {
			fail(fmt.Errorf("openapi missing path %s", p))
		}
	}
	servers, ok := doc["servers"].([]any)
	if !ok || len(servers) == 0 || servers[0].(map[string]any)["url"] != "/api/v1" {
		fail(fmt.Errorf("openapi servers = %v, want [{url:/api/v1}]", doc["servers"]))
	}
	components, _ := doc["components"].(map[string]any)
	schemes, _ := components["securitySchemes"].(map[string]any)
	bearer, _ := schemes["bearerAuth"].(map[string]any)
	if bearer == nil || bearer["scheme"] != "bearer" {
		fail(fmt.Errorf("openapi components.securitySchemes.bearerAuth.scheme must be bearer"))
	}
	jsonBody, err := get(base + "/api/openapi.json")
	if err != nil {
		fail(err)
	}
	var jdoc map[string]any
	if err := json.Unmarshal(jsonBody, &jdoc); err != nil {
		fail(fmt.Errorf("openapi.json is not valid JSON: %w", err))
	}
	jpaths, _ := jdoc["paths"].(map[string]any)
	if len(jpaths) != len(paths) {
		fail(fmt.Errorf("openapi.json paths = %d, yaml paths = %d", len(jpaths), len(paths)))
	}
	fmt.Printf("PASS OpenAPI YAML/JSON valid: %d paths, servers[0].url=/api/v1\n", len(paths))
}

func get(url string) ([]byte, error) {
	resp, err := http.Get(url)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s -> %d", url, resp.StatusCode)
	}
	return io.ReadAll(resp.Body)
}

func fail(err error) {
	fmt.Fprintln(os.Stderr, "OpenAPI validation failed:", err)
	os.Exit(1)
}
