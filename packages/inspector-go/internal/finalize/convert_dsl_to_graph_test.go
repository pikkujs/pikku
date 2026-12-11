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

func TestConvertDslToGraphTry(t *testing.T) {
	rpc := func(name string) *Object { return Obj("type", "rpc", "stepName", name, "rpcName", name) }
	loop := Obj("type", "fanout", "mode", "sequential", "itemVar", "m", "sourceVar", "data.ids", "body", []any{rpc("Notify")})
	meta := Obj("steps", []any{
		Obj("type", "try", "errorVar", "e",
			"trySteps", []any{rpc("Charge"), rpc("Confirm")},
			"catchSteps", []any{rpc("Recover"), loop}),
		rpc("After"),
	})
	nodes := AsObject(ConvertDslToGraph("w", meta).Get("nodes"))
	try := AsObject(nodes.Get("step_0"))
	if try == nil {
		t.Fatalf("no try node in %v", nodes.Keys())
	}
	want := `{"catchEntry":"Recover","errorVar":"e","flow":"try","next":"After","nodeId":"step_0","tryEntry":"Charge"}`
	if got := CanonicalJSON(try); got != want {
		t.Errorf("node\n got: %s\nwant: %s", got, want)
	}
	next := func(id string) any { return AsObject(nodes.Get(id)).Get("next") }
	if next("Charge") != "Confirm" || next("Confirm") != "After" {
		t.Errorf("the try chain must run Charge, Confirm, After, got %v %v", next("Charge"), next("Confirm"))
	}
	if next("Recover") != "step_0_catch_1" {
		t.Errorf("Recover must run the loop, got %v", next("Recover"))
	}
	if next("step_0_catch_1") != "After" {
		t.Errorf("a catch ending in a loop must link the loop to After, got %v", next("step_0_catch_1"))
	}
	if Truthy(next("Notify")) {
		t.Errorf("the loop body must not continue past the loop, got %v", next("Notify"))
	}
}

func TestConvertDslToGraphTryEmptyBlocks(t *testing.T) {
	meta := Obj("steps", []any{
		Obj("type", "try", "trySteps", []any{}, "catchSteps", []any{}),
		Obj("type", "rpc", "stepName", "After", "rpcName", "after"),
	})
	node := AsObject(AsObject(ConvertDslToGraph("w", meta).Get("nodes")).Get("step_0"))
	if got, want := CanonicalJSON(node), `{"flow":"try","next":"After","nodeId":"step_0"}`; got != want {
		t.Errorf("node\n got: %s\nwant: %s", got, want)
	}
}

func TestDeriveWorkflowPlanTry(t *testing.T) {
	steps := []*Object{Obj("type", "try",
		"trySteps", []any{Obj("type", "rpc", "stepName", "Charge")},
		"catchSteps", []any{Obj("type", "rpc", "stepName", "Recover")})}
	det, planned := DeriveWorkflowPlan(steps)
	if det || len(planned) != 2 {
		t.Errorf("a try is not deterministic and plans both blocks, got %v %v", det, planned)
	}
}

func TestConvertDslToGraphParallelBodyArmsHaveNoNext(t *testing.T) {
	rpc := func(name string) *Object { return Obj("type", "rpc", "stepName", name, "rpcName", name) }
	pick := Obj("type", "switch", "expression", "ch", "expr", []any{"item", "ch"},
		"cases", []any{
			Obj("value", "a", "steps", []any{rpc("A")}),
			Obj("value", "b", "steps", []any{}),
			Obj("value", "c", "steps", []any{rpc("C")}),
		}, "defaultSteps", []any{rpc("D")})
	meta := Obj("steps", []any{
		Obj("type", "fanout", "mode", "parallel", "itemVar", "ch", "sourceVar", "data.chs", "body", []any{pick}),
		rpc("After"),
	})
	nodes := AsObject(ConvertDslToGraph("w", meta).Get("nodes"))
	fan := AsObject(nodes.Get("step_0"))
	if fan.Get("childEntry") != "step_0_item_0" {
		t.Fatalf("childEntry must be the switch node, got %v", fan.Get("childEntry"))
	}
	for _, id := range []string{"A", "C", "D"} {
		if n := AsObject(nodes.Get(id)); n == nil || Truthy(n.Get("next")) {
			t.Errorf("arm %s must exist and have no next, got %v", id, n)
		}
	}
}
