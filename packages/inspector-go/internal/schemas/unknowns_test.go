package schemas

import (
	"reflect"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

func TestFindSchemaHoles(t *testing.T) {
	for name, tc := range map[string]struct {
		schema string
		want   []Hole
	}{
		"empty and never nodes by path": {
			`{"type":"object","properties":{"filter":{},"tags":{"type":"array","items":{"not":{}}},"name":{"type":"string"}}}`,
			[]Hole{{".filter", "unknown"}, {".tags[]", "never"}},
		},
		"follows a $ref and stops on a recursive one": {
			`{"type":"object","properties":{"tree":{"$ref":"#/definitions/Tree"}},"definitions":{"Tree":{"anyOf":[{"type":"array","items":{"$ref":"#/definitions/Tree"}},{"type":"object","additionalProperties":{}}]}}}`,
			[]Hole{{".tree[*]", "unknown"}},
		},
		"follows a $defs ref and reads prefixItems": {
			`{"type":"object","properties":{"a":{"$ref":"#/$defs/Loose"},"pair":{"type":"array","prefixItems":[{"type":"string"},{}]}},"$defs":{"Loose":{"type":"object","properties":{"x":{}}}}}`,
			[]Hole{{".a.x", "unknown"}, {".pair[]", "unknown"}},
		},
		"an optional never is a property that must be absent, not a hole": {
			`{"anyOf":[{"type":"object","properties":{"a":{"type":"string"},"b":{"not":{}}},"required":["a"]},{"type":"object","properties":{"b":{"type":"string"},"a":{"not":{}}},"required":["b"]}]}`,
			nil,
		},
		"a required never is a hole": {
			`{"type":"object","properties":{"a":{"not":{}}},"required":["a"]}`,
			[]Hole{{".a", "never"}},
		},
		"never beside another option of a union is not a hole": {
			`{"anyOf":[{"not":{}},{"type":"string"}]}`,
			nil,
		},
		"a union of nothing but never is a hole": {
			`{"type":"object","properties":{"a":{"anyOf":[{"not":{}},{"not":{}}]}},"required":["a"]}`,
			[]Hole{{".a", "never"}},
		},
		"no holes":     {`{"type":"object","properties":{"a":{"type":"string"}}}`, nil},
		"root unknown": {`{}`, []Hole{{"$", "unknown"}}},
	} {
		t.Run(name, func(t *testing.T) {
			if got := FindSchemaHoles(state.Raw(tc.schema)); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestCheckGeneratedHonoursDeclaredUnknowns(t *testing.T) {
	st := state.New("/p")
	tm := st.Functions.TypesMap
	tm.AddCustomType("FnOutput", "x", nil)
	st.Functions.Meta.Set("fn", &state.FunctionMeta{PikkuFuncId: "fn", Outputs: []string{"FnOutput"}})
	st.Schemas.Set("FnOutput", state.Raw(`{"type":"object","properties":{"free":{},"gone":{"not":{}}},"required":["gone"]}`))
	log := &diag.Logger{}
	CheckGenerated(log, st, map[string]map[string]bool{"FnOutput": {".free": true, ".gone": true}}, nil, false)
	entries := log.Entries()
	if len(entries) != 2 || entries[0].Code != diag.ContractTypeIsLoose {
		t.Fatalf("got %+v, want PKU466 for the declared hole and PKU492 for the never hole", entries)
	}
	entries = entries[1:]
	if entries[0].Code != diag.GeneratedSchemaHasUnknown || entries[0].Level != diag.Error {
		t.Fatalf("got %+v, want a PKU492 error for the never hole", entries)
	}
	want := "'fn' output schema 'FnOutput' admits nothing (never) at '.gone'"
	if got := entries[0].Message; len(got) < len(want) || got[:len(want)] != want {
		t.Errorf("message = %q", got)
	}
}

// A z.date() or an open object is judged by the schema's role: an input is an
// error, an output of the same shape is not, and strictObjects gates the second.
func TestCheckGeneratedJudgesDatesAndOpenObjectsByRole(t *testing.T) {
	findings := map[string]VendorFindings{
		"FnInput":  {Dates: []string{".at"}, OpenObjects: []string{"", ".stay"}},
		"FnOutput": {Dates: []string{".at"}, OpenObjects: []string{""}},
	}
	run := func(strict bool) []diag.Diagnostic {
		st := state.New("/p")
		tm := st.Functions.TypesMap
		tm.AddCustomType("FnInput", "x", nil)
		tm.AddCustomType("FnOutput", "x", nil)
		st.Functions.Meta.Set("fn", &state.FunctionMeta{PikkuFuncId: "fn", Inputs: []string{"FnInput"}, Outputs: []string{"FnOutput"}})
		st.Schemas.Set("FnInput", state.Raw(`{"type":"object"}`))
		st.Schemas.Set("FnOutput", state.Raw(`{"type":"object"}`))
		log := &diag.Logger{}
		CheckGenerated(log, st, nil, findings, strict)
		return log.Entries()
	}
	codes := func(es []diag.Diagnostic) []diag.Code {
		var out []diag.Code
		for _, e := range es {
			out = append(out, e.Code)
		}
		return out
	}
	if got := codes(run(false)); !reflect.DeepEqual(got, []diag.Code{diag.SchemaDateNotSupported}) {
		t.Errorf("strictObjects off: %v, want only the input's date", got)
	}
	want := []diag.Code{diag.SchemaDateNotSupported, diag.SchemaObjectNotStrict, diag.SchemaObjectNotStrict}
	if got := codes(run(true)); !reflect.DeepEqual(got, want) {
		t.Errorf("strictObjects on: %v, want %v: the output's date and object are not judged", got, want)
	}
}
