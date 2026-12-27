package analyze

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// asset-query-import: `./room.css?inline` is a file that is there, so only the
// import of a stylesheet that is missing is reported.
func TestAnAssetImportWithAQueryNamesItsFile(t *testing.T) {
	root, files := classificationRequest(t, "../../testdata/asset-query-import")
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
	if len(got) != 1 || !strings.Contains(got[0], "./gone.css?inline") {
		t.Fatalf("want only ./gone.css?inline reported, got:\n%s", strings.Join(got, "\n"))
	}
}
