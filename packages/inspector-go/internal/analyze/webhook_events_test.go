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
	if strings.Join(meta.Events, ",") != "inline.event,opaque,payment.received,refunded" {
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

	// An event whose schema has no traceable vendor is a warning that skips its
	// schema, never a critical.
	var opaqueWarned bool
	for _, d := range res.Diagnostics {
		if strings.Contains(d.Message, "event 'opaque'") {
			opaqueWarned = string(d.Level) == "warn"
			if d.Code != "PKU489" {
				t.Errorf("opaque schema diagnostic code = %q", d.Code)
			}
		}
		if string(d.Level) == "critical" {
			t.Errorf("unexpected critical: %v", d)
		}
	}
	if !opaqueWarned {
		t.Errorf("the vendor-less schema drew no warning: %v", res.Diagnostics)
	}
	if _, ok := meta.EventSchemas["opaque"]; ok {
		t.Errorf("opaque event must record no schema: %v", meta.EventSchemas)
	}

	// `bank-payment` + `received` collides with `bank` + `payment.received`:
	// both are registered, under different names.
	rawPay, _ := res.State.Triggers.WebhookSourceMeta.Get("bank-payment")
	var pay struct {
		EventSchemas map[string]string `json:"eventSchemas"`
	}
	_ = json.Unmarshal(rawPay, &pay)
	collided := pay.EventSchemas["received"]
	if collided == "" || collided == "BankPaymentReceivedEvent" || !strings.HasPrefix(collided, "BankPaymentReceivedEvent_") {
		t.Errorf("colliding event schema name = %q", collided)
	}
	if _, ok := res.State.SchemaLookup.Get(collided); !ok {
		t.Errorf("colliding schema %q is not registered", collided)
	}
	if _, ok := res.State.SchemaLookup.Get("BankPaymentReceivedEvent"); !ok {
		t.Errorf("the first schema was overwritten")
	}

	// `({...} as const)` still reaches the object literal.
	rawLedger, _ := res.State.Triggers.WebhookSourceMeta.Get("ledger")
	var ledger struct {
		EventSchemas map[string]string `json:"eventSchemas"`
	}
	_ = json.Unmarshal(rawLedger, &ledger)
	if ledger.EventSchemas["posted"] != "LedgerPostedEvent" {
		t.Errorf("parenthesised events recorded %v", ledger.EventSchemas)
	}
}
