package analyze

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// inline-unresolved: two inline routes with an unresolved type at the same path
// are two reports, each naming its own function.
func TestInlineRoutesAreReportedApart(t *testing.T) {
	root, files := classificationRequest(t, "../../testdata/inline-unresolved")
	res, err := Run(protocol.Request{RouteFiles: files, Options: protocol.Options{
		RootDir: root, Tsconfig: filepath.Join(root, "tsconfig.json"),
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, d := range res.Diagnostics {
		if d.Code == diag.SourceReferenceUnresolved {
			got = append(got, d.Message)
		}
	}
	if len(got) != 2 {
		t.Fatalf("got %d PKU465 diagnostics, want one per route:\n%s", len(got), strings.Join(got, "\n"))
	}
}
