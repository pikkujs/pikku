package analyze

import (
	"path/filepath"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

func throwsOf(t *testing.T, id string) []state.ThrownError {
	t.Helper()
	root, files := classificationRequest(t, "../../testdata/function-throws")
	res, err := Run(protocol.Request{RouteFiles: files, Options: protocol.Options{
		RootDir: root, Tsconfig: filepath.Join(root, "tsconfig.json"),
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	meta := res.State.Functions.Meta.At(id)
	if meta == nil {
		t.Fatalf("no meta for %s", id)
	}
	return meta.Throws
}

func TestFunctionThrowsRegisteredError(t *testing.T) {
	got := throwsOf(t, "direct")
	if len(got) != 1 || got[0].Name != "ProjectNotFound" || got[0].Status == nil || *got[0].Status != 404 || got[0].Message != "No such project" {
		t.Errorf("throws = %+v, want ProjectNotFound 404 'No such project'", got)
	}
}

func TestFunctionThrowsErrorBuiltInAFactory(t *testing.T) {
	got := throwsOf(t, "viaFactory")
	if len(got) != 1 || got[0].Name != "Conflict" || got[0].Status != nil {
		t.Errorf("throws = %+v, want Conflict with no registered status", got)
	}
}

func TestFunctionThrowsIgnoresNonPikkuErrors(t *testing.T) {
	if got := throwsOf(t, "notPikku"); len(got) != 0 {
		t.Errorf("throws = %+v, want none (a rethrow and a plain Error subclass)", got)
	}
}
