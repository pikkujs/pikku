package analyze

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// An output inferred from a returned object literal holds named types. They
// are reachable only through the literal, so the custom type has to record them
// as references or the schema program never imports them (PKU456 "unknown node
// <nil>", then PKU463). A type that contains itself must not loop forever
// while its references are collected.
func TestInferredNamedOutputSchemasMatchGolden(t *testing.T) {
	root, files := classificationRequest(t, "../../testdata/inferred-named-output")
	tsconfig := filepath.Join(root, "tsconfig.json")
	res, err := Run(protocol.Request{RouteFiles: files, Options: protocol.Options{
		RootDir: root, Tsconfig: tsconfig,
		SchemaConfig: &protocol.SchemaConfig{Tsconfig: tsconfig},
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range res.Diagnostics {
		// The fixture writes `unknown` on purpose, which is reported and does
		// not change what is generated.
		if d.Level == "critical" || d.Level == "error" && d.Code != diag.ContractTypeIsLoose {
			t.Errorf("unexpected diagnostic: %s", d.Message)
		}
	}
	got := map[string]any{}
	for _, n := range []string{"ReceiveOutput", "LinesOutput", "Tree"} {
		got[n] = schemaOf(t, res, n)
	}
	golden := "../../testdata/inferred-named-output/golden.json"
	if os.Getenv("UPDATE_GOLDEN") == "1" {
		b, _ := json.MarshalIndent(got, "", "  ")
		if err := os.WriteFile(golden, append(b, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	b, err := os.ReadFile(golden)
	if err != nil {
		t.Fatal(err)
	}
	var want map[string]any
	if err := json.Unmarshal(b, &want); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		gj, _ := json.MarshalIndent(got, "", "  ")
		t.Errorf("schemas differ from testdata/inferred-named-output/golden.json; set UPDATE_GOLDEN=1 to rewrite.\n%s", gj)
	}
}
