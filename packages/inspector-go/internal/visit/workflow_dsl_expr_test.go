package visit

import (
	"bytes"
	"encoding/json"
	"os"
	"reflect"
	"testing"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/core"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/sourcescan"
)

const exprCasesFile = "../../../../inspector-parity/fixtures/workflow_expr/cases.json"

type exprCasesDoc struct {
	Scope json.RawMessage `json:"scope"`
	Kinds struct {
		Data  string   `json:"data"`
		State []string `json:"state"`
		Step  []string `json:"step"`
		Item  []string `json:"item"`
	} `json:"kinds"`
	Cases []struct {
		Source string          `json:"source"`
		Tree   json.RawMessage `json:"tree"`
	} `json:"cases"`
}

type mapEnv map[string]string

func (e mapEnv) nameKind(name string) string       { return e[name] }
func (e mapEnv) alias(*ast.Node) (any, bool)       { return nil, false }
func (e mapEnv) wireRead(*ast.Node, string) bool   { return false }
func (e mapEnv) key(id *ast.Node) string           { return id.Text() }
func (e mapEnv) moduleConst(*ast.Node) (any, bool) { return nil, false }

func parseExpression(t *testing.T, src string) *ast.Node {
	t.Helper()
	sf := sourcescan.Parse("expr.ts", "const __v = "+src+"\n", core.ScriptKindTS)
	decl := sf.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0]
	return decl.Initializer()
}

func treeJSON(t *testing.T, tree any) json.RawMessage {
	t.Helper()
	b, err := marshalJS(tree)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func sameJSON(t *testing.T, a, b []byte) bool {
	t.Helper()
	var x, y any
	if err := json.Unmarshal(a, &x); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, &y); err != nil {
		t.Fatal(err)
	}
	return reflect.DeepEqual(x, y)
}

func TestExprCases(t *testing.T) {
	raw, err := os.ReadFile(exprCasesFile)
	if err != nil {
		t.Fatal(err)
	}
	var doc exprCasesDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	env := mapEnv{}
	for kind, names := range map[string][]string{"state": doc.Kinds.State, "step": doc.Kinds.Step, "item": doc.Kinds.Item} {
		for _, n := range names {
			env[n] = kind
		}
	}
	env["data"] = "data"
	update := os.Getenv("UPDATE_EXPR_CASES") != ""
	for i, c := range doc.Cases {
		tree, err := compileExpr(env, parseExpression(t, c.Source))
		if err != nil {
			t.Errorf("%s: %v", c.Source, err)
			continue
		}
		got := treeJSON(t, tree)
		if update {
			doc.Cases[i].Tree = got
			continue
		}
		if !sameJSON(t, got, c.Tree) {
			t.Errorf("%s:\n got  %s\n want %s", c.Source, got, c.Tree)
		}
	}
	if update {
		var buf bytes.Buffer
		enc := json.NewEncoder(&buf)
		enc.SetEscapeHTML(false)
		enc.SetIndent("", " ")
		if err := enc.Encode(doc); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(exprCasesFile, buf.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

func TestExprRejections(t *testing.T) {
	env := mapEnv{"data": "data", "total": "state"}
	for src, want := range map[string]string{
		"unknown + 1":                       "is not a workflow variable",
		"total ** 2":                        "'**'",
		"typeof total":                      "is not an expression",
		"data.items.flatMap(x => x)":        "'flatMap'",
		"data.x?.trim()":                    "optional method call",
		"[1,,2]":                            "empty array element",
		"{ [total]: 1 }":                    "computed object key",
		"data.items.map(x => { return x })": "single expression",
		"Math.random()":                     "Math.random",
	} {
		_, err := compileExpr(env, parseExpression(t, src))
		if err == nil || !bytes.Contains([]byte(err.Error()), []byte(want)) {
			t.Errorf("%s: got %v, want error containing %q", src, err, want)
		}
	}
}
