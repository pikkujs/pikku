package analyze

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// inline-unknown: a function written inline in a wiring says unknown in its own
// input and output exactly as a named one does, so PKU492 leaves those places alone
// and still reports a hole its source did not write.
func TestInlineWiringFunctionDeclaredUnknowns(t *testing.T) {
	root, files := classificationRequest(t, "../../testdata/inline-unknown")
	tsconfig := filepath.Join(root, "tsconfig.json")
	res, err := Run(protocol.Request{RouteFiles: files, Options: protocol.Options{
		RootDir: root, Tsconfig: tsconfig,
		SchemaConfig: &protocol.SchemaConfig{Tsconfig: tsconfig},
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, d := range res.Diagnostics {
		if d.Code == diag.GeneratedSchemaHasUnknown {
			got = append(got, d.Message)
		}
	}
	if len(got) != 1 {
		t.Fatalf("got %d PKU492 diagnostics, want 1 (the never element):\n%s", len(got), strings.Join(got, "\n"))
	}
	if !strings.Contains(got[0], "output schema") || !strings.Contains(got[0], "at '.tags[]'") {
		t.Errorf("diagnostic = %s", got[0])
	}
}
