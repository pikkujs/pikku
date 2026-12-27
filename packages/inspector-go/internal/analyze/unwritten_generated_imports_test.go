package analyze

import (
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// unwritten-generated-imports: the first run of a new project has neither its
// translations nor Pikku's own output yet. Only what no generator will write is
// reported, also through a file that passes a generated type on.
func TestAnImportNoGeneratorHasWrittenYetIsNotReported(t *testing.T) {
	root, files := classificationRequest(t, "../../testdata/unwritten-generated-imports")
	res, err := Run(protocol.Request{RouteFiles: files, Options: protocol.Options{
		RootDir: root, Tsconfig: filepath.Join(root, "tsconfig.json"),
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, d := range res.Diagnostics {
		if d.Code == diag.SourceReferenceUnresolved {
			message, _, _ := strings.Cut(d.Message, " (")
			got = append(got, message)
		}
	}
	sort.Strings(got)
	want := []string{
		"'./shared/barrel.js' has no export 'Shadowed'",
		"'./shared/barrel.js' has no export 'fallback'",
		"'./shared/contract.js' has no export 'Lost'",
		"'./shared/contract.js' has no export 'Nowhere'",
		"Cannot resolve the import './missing.js'",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("got:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}
