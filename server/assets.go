// Package hearthserver embeds the static web shell and the OpenAPI contract.
package hearthserver

import "embed"

// Assets contains the built web shell (or its placeholder) and the source OpenAPI YAML.
// The openapi YAML is the single source for both /api/openapi.yaml and /api/openapi.json.
//
//go:embed openapi.yaml all:static
var Assets embed.FS
