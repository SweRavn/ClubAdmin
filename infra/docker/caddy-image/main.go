// SPDX-License-Identifier: AGPL-3.0-only
// Caddy with its standard modules, as upstream's cmd/caddy/main.go: built here
// to get the current Go and the fixed libraries of go.mod (Dockerfile).
package main

import (
	caddycmd "github.com/caddyserver/caddy/v2/cmd"

	_ "github.com/caddyserver/caddy/v2/modules/standard"
)

func main() {
	caddycmd.Main()
}
