package finalize

import "testing"

func TestConvertDslToGraphBranchEndingInLoopLinksTheLoop(t *testing.T) {
	fanout := func(mode string) *Object {
		return Obj("type", "fanout", "mode", mode, "itemVar", "m", "sourceVar", "data.ids",
			"body", []any{Obj("type", "rpc", "stepName", "Notify", "rpcName", "notify")})
	}
	for _, mode := range []string{"parallel", "sequential"} {
		meta := Obj("steps", []any{
			Obj("type", "branch", "branches", []any{
				Obj("condition", Obj("type", "simple", "expression", "data.go"), "steps", []any{fanout(mode)}),
			}),
			Obj("type", "rpc", "stepName", "After", "rpcName", "after"),
		})
		nodes := AsObject(ConvertDslToGraph("w", meta).Get("nodes"))
		loop := AsObject(nodes.Get("step_0_branch0_0"))
		if loop == nil {
			t.Fatalf("%s: no loop node in %v", mode, nodes.Keys())
		}
		if loop.Get("next") != "After" {
			t.Errorf("%s: the loop must continue to 'After', got %v", mode, loop.Get("next"))
		}
		if body := AsObject(nodes.Get("Notify")); Truthy(body.Get("next")) {
			t.Errorf("%s: the loop body must not continue past the loop, got next=%v", mode, body.Get("next"))
		}
	}
}

func TestConvertDslToGraphWaitFor(t *testing.T) {
	wait := Obj("type", "waitFor", "stepName", "Wait", "stepNameExpr", "Wait", "checkRpc", "checkHost",
		"inputExpr", []any{"obj"}, "untilExpr", []any{"lambda", []any{"r"}, []any{"item", "r", "ok"}},
		"everyExpr", "1s", "timeoutExpr", "1m", "outputVar", "w")
	steps := []*Object{wait, Obj("type", "rpc", "stepName", "After", "rpcName", "after")}
	meta := Obj("steps", []any{wait, steps[1]})
	nodes := AsObject(ConvertDslToGraph("w", meta).Get("nodes"))
	node := AsObject(nodes.Get("Wait"))
	if node == nil {
		t.Fatalf("no waitFor node in %v", nodes.Keys())
	}
	want := `{"checkRpc":"checkHost","everyExpr":"1s","flow":"waitFor","inputExpr":["obj"],"next":"After","nodeId":"Wait","outputVar":"w",` +
		`"stepName":"Wait","stepNameExpr":"Wait","timeoutExpr":"1m","untilExpr":["lambda",["r"],["item","r","ok"]]}`
	if got := CanonicalJSON(node); got != want {
		t.Errorf("node\n got: %s\nwant: %s", got, want)
	}
	if det, planned := DeriveWorkflowPlan(steps); det || planned != nil {
		t.Errorf("a waitFor workflow is not deterministic, got %v %v", det, planned)
	}
	if got := collectNamedSteps(steps[:1]); len(got) != 1 {
		t.Errorf("planned steps %v", got)
	}
}
