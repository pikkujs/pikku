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
