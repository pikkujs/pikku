package analyze

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/jsjson"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// defineCache reaches state.caches with its ttl in seconds, and the build
// refuses what no backend would accept: a ttl under a minute.
func TestCacheFixture(t *testing.T) {
	root, _ := filepath.Abs("../../testdata/caches")
	res, err := Run(protocol.Request{RouteFiles: []string{filepath.Join(root, "src/caches.ts")}, Options: protocol.Options{
		RootDir: root, Tsconfig: filepath.Join(root, "tsconfig.json"),
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	defs := res.State.Caches.Definitions
	if len(defs) != 2 {
		t.Fatalf("caches: %d definitions, want 2: %s", len(defs), jsjson.MustMarshal(defs))
	}
	for i, want := range []string{
		`{"prefix":"items","ttl":300,"schema":"CacheSchema_items","description":"The item list","sourceFile":`,
		`{"prefix":"seconds","ttl":3600,"schema":"CacheSchema_seconds","sourceFile":`,
	} {
		if !strings.HasPrefix(string(defs[i]), want) {
			t.Errorf("definition %d = %s, want prefix %s", i, defs[i], want)
		}
	}
	if res.State.Caches.Files.Len() != 1 {
		t.Errorf("files = %v", res.State.Caches.Files.Values())
	}
	if !res.State.SchemaLookup.Has("CacheSchema_items") {
		t.Errorf("schemaLookup lacks CacheSchema_items")
	}

	want := map[string]string{
		"Cache 'bad prefix' has an invalid 'prefix'":                      "PKU124",
		"Cache 'short' has a 'ttl' of 30 seconds":                         "PKU124",
		"Cache 'millis' has an invalid 'ttl': '500ms'":                    "PKU124",
		"Cache 'under' has a 'ttl' of 59 seconds":                         "PKU124",
		"Cache 'computed' has a non-literal 'ttl'":                        "PKU124",
		"Cache has a non-literal 'prefix': `PREFIX`":                      "PKU118",
		"Cache 'schemaless' is missing the required 'schema'":             "PKU111",
		"Cache 'items' is declared with different schemas: 'itemsSchema'": "PKU124",
	}
	for msg, code := range want {
		found := false
		for _, d := range res.Diagnostics {
			if strings.Contains(d.Message, msg) && string(d.Code) == code {
				found = true
			}
		}
		if !found {
			t.Errorf("no %s diagnostic containing %q: %v", code, msg, res.Diagnostics)
		}
	}
	if len(res.Diagnostics) != len(want) {
		t.Errorf("%d diagnostics, want %d: %v", len(res.Diagnostics), len(want), res.Diagnostics)
	}
}
