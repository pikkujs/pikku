package visit

import (
	"os"
	"path/filepath"
	"testing"
)

func TestTargetExists(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "probe.tsx"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	importer := filepath.Join(dir, "main.ts")
	for _, from := range []string{"./probe", "./probe.js", "./probe.tsx"} {
		if !targetExists(importer, from) {
			t.Errorf("%s is on disk", from)
		}
	}
	if targetExists(importer, "./missing") {
		t.Error("./missing is not on disk")
	}
}
