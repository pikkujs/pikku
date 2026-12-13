package analyze

import (
	"encoding/json"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// A webhook source's events carry their schemas into the meta, registered the
// way a function's `input` schema is, so Studio can say what a message carries.
func TestWebhookSourceEventsRegisterTheirSchemas(t *testing.T) {
	root, _ := filepath.Abs("../../testdata/webhook-events")
	res, err := Run(protocol.Request{RouteFiles: []string{filepath.Join(root, "src/hooks.ts")}, Options: protocol.Options{
		RootDir: root, Tsconfig: filepath.Join(root, "tsconfig.json"),
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	raw, ok := res.State.Triggers.WebhookSourceMeta.Get("bank")
	if !ok {
		t.Fatal("no bank source in the meta")
	}
	var meta struct {
		Events       []string          `json:"events"`
		EventSchemas map[string]string `json:"eventSchemas"`
	}
	if err := json.Unmarshal(raw, &meta); err != nil {
		t.Fatal(err)
	}
	if strings.Join(meta.Events, ",") != "inline.event,payment.received,refunded" {
		t.Errorf("events = %v", meta.Events)
	}
	want := map[string]string{"payment.received": "BankPaymentReceivedEvent", "refunded": "BankRefundedEvent"}
	if len(meta.EventSchemas) != len(want) {
		t.Fatalf("eventSchemas = %v, want %v", meta.EventSchemas, want)
	}
	for event, name := range want {
		if meta.EventSchemas[event] != name {
			t.Errorf("eventSchemas[%q] = %q, want %q", event, meta.EventSchemas[event], name)
		}
		ref, ok := res.State.SchemaLookup.Get(name)
		if !ok || ref.Vendor != "zod" {
			t.Errorf("schema %s is not registered as a zod schema: %+v", name, ref)
		}
	}
	var warned bool
	for _, d := range res.Diagnostics {
		warned = warned || (strings.Contains(d.Message, "'inline.event'") && string(d.Level) == "warn")
	}
	if !warned {
		t.Errorf("the inline schema drew no warning: %v", res.Diagnostics)
	}
}
