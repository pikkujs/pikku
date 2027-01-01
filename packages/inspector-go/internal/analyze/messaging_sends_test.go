package analyze

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// PKU959: only a send on the imported provider goes around the service.
func TestMessagingSends(t *testing.T) {
	root, _ := filepath.Abs("../../testdata/messaging-sends")
	res, err := Run(protocol.Request{RouteFiles: []string{filepath.Join(root, "src/functions.ts"), filepath.Join(root, "src/slack.messaging.ts")}, Options: protocol.Options{RootDir: root, Tsconfig: filepath.Join(root, "tsconfig.json")}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var found []string
	for _, d := range res.Diagnostics {
		if d.Code != diag.SentWithoutMessaging {
			continue
		}
		if d.Level != diag.Error {
			t.Errorf("expected an error, got %v", d)
		}
		found = append(found, d.Message)
	}
	if len(found) != 1 || !strings.Contains(found[0], "src/functions.ts:5") || !strings.Contains(found[0], "messaging.slack.send") {
		t.Fatalf("expected the one send on the import, got %v", found)
	}
}

// The setup pass writes the types, so it has to know messaging.slack too.
func TestMessagingNamedInSetup(t *testing.T) {
	root, _ := filepath.Abs("../../testdata/messaging-sends")
	res, err := Run(protocol.Request{RouteFiles: []string{filepath.Join(root, "src/slack.messaging.ts")}, Options: protocol.Options{RootDir: root, SetupOnly: true}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if named := res.State.NamedServices; len(named) != 1 || named[0].Service != "messaging" || named[0].Name != "slack" {
		t.Fatalf("expected messaging.slack alone, got %+v", named)
	}
}
