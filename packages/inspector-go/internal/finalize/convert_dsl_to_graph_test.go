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
	if next("Charge") != "Confirm" || Truthy(next("Confirm")) {
		t.Errorf("the try block must end at Confirm, the try node continues to After, got %v %v", next("Charge"), next("Confirm"))
	}
	if next("Recover") != "step_0_catch_1" {
		t.Errorf("Recover must run the loop, got %v", next("Recover"))
	}
	if Truthy(next("step_0_catch_1")) {
		t.Errorf("a catch block must end at its loop, got %v", next("step_0_catch_1"))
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

func rpcStep(name string) *Object {
	return Obj("type", "rpc", "stepName", name, "rpcName", name)
}

func ifStep(steps ...*Object) *Object {
	return Obj("type", "branch", "branches", []any{
		Obj("condition", Obj("type", "simple", "expression", "data.go"), "steps", objsToAny(steps)),
	})
}

func ifElseStep(thenSteps, elseSteps []*Object) *Object {
	b := ifStep(thenSteps...)
	b.Set("elseSteps", objsToAny(elseSteps))
	return b
}

func switchStep(caseSteps []*Object, defaultSteps []*Object) *Object {
	s := Obj("type", "switch", "expression", "data.k", "cases", []any{
		Obj("value", "a", "steps", objsToAny(caseSteps)),
	})
	if defaultSteps != nil {
		s.Set("defaultSteps", objsToAny(defaultSteps))
	}
	return s
}

func tryStep(trySteps, catchSteps []*Object) *Object {
	return Obj("type", "try", "trySteps", objsToAny(trySteps), "catchSteps", objsToAny(catchSteps))
}

func objsToAny(in []*Object) []any {
	out := make([]any, len(in))
	for i, o := range in {
		out[i] = o
	}
	return out
}

func dslNodes(steps ...*Object) *Object {
	return AsObject(ConvertDslToGraph("w", Obj("steps", objsToAny(steps))).Get("nodes"))
}

func wantNext(t *testing.T, nodes *Object, id string, want any) {
	t.Helper()
	n := AsObject(nodes.Get(id))
	if n == nil {
		t.Fatalf("no node %q in %v", id, nodes.Keys())
	}
	got := n.Get("next")
	if want == nil {
		if Truthy(got) {
			t.Errorf("%s must not continue, got next=%v", id, got)
		}
		return
	}
	if got != want {
		t.Errorf("%s: next = %v, want %v", id, got, want)
	}
}

func TestConvertDslToGraphIfEndingInIfLinksTheInnerArms(t *testing.T) {
	nodes := dslNodes(
		ifStep(rpcStep("Push"), ifStep(rpcStep("Scaffold"))),
		rpcStep("After"),
	)
	wantNext(t, nodes, "Scaffold", "After")
	wantNext(t, nodes, "step_0_branch0_1", "After")
	wantNext(t, nodes, "Push", "step_0_branch0_1")
}

func TestConvertDslToGraphIfEndingInIfElseLinksEveryArm(t *testing.T) {
	nodes := dslNodes(
		ifElseStep(
			[]*Object{rpcStep("Outer"), ifElseStep([]*Object{rpcStep("InnerThen")}, []*Object{rpcStep("InnerElse")})},
			[]*Object{rpcStep("OuterElse")},
		),
		rpcStep("After"),
	)
	wantNext(t, nodes, "InnerThen", "After")
	wantNext(t, nodes, "InnerElse", "After")
	wantNext(t, nodes, "OuterElse", "After")
}

func TestConvertDslToGraphIfInElseLinksTheInnerArms(t *testing.T) {
	nodes := dslNodes(
		ifElseStep(
			[]*Object{rpcStep("Then")},
			[]*Object{rpcStep("Other"), ifStep(rpcStep("InElse"))},
		),
		rpcStep("After"),
	)
	wantNext(t, nodes, "Then", "After")
	wantNext(t, nodes, "InElse", "After")
}

func TestConvertDslToGraphSwitchEndingAnIfLinksTheCases(t *testing.T) {
	nodes := dslNodes(
		ifStep(rpcStep("Lead"), switchStep([]*Object{rpcStep("CaseA")}, []*Object{rpcStep("Fallback")})),
		rpcStep("After"),
	)
	wantNext(t, nodes, "CaseA", "After")
	wantNext(t, nodes, "Fallback", "After")
}

func TestConvertDslToGraphIfEndingASwitchCaseLinksTheInnerArms(t *testing.T) {
	nodes := dslNodes(
		switchStep([]*Object{rpcStep("CaseA"), ifStep(rpcStep("InCase"))}, nil),
		rpcStep("After"),
	)
	wantNext(t, nodes, "InCase", "After")
}

func TestConvertDslToGraphTryEndingAnIfContinuesFromTheTryNode(t *testing.T) {
	nodes := dslNodes(
		ifStep(rpcStep("Lead"), tryStep([]*Object{rpcStep("Risky")}, []*Object{rpcStep("Recover")})),
		rpcStep("After"),
	)
	wantNext(t, nodes, "step_0_branch0_1", "After")
	wantNext(t, nodes, "Risky", nil)
	wantNext(t, nodes, "Recover", nil)
}

func TestConvertDslToGraphIfInsideATryBlockContinuesWithinTheBlock(t *testing.T) {
	nodes := dslNodes(
		tryStep(
			[]*Object{rpcStep("Risky"), ifStep(rpcStep("InTry"))},
			[]*Object{rpcStep("Recover")},
		),
		rpcStep("After"),
	)
	wantNext(t, nodes, "InTry", nil)
	wantNext(t, nodes, "step_0", "After")
}

func TestConvertDslToGraphThreeLevelsOfIfLinkTheInnermostArm(t *testing.T) {
	nodes := dslNodes(
		ifStep(ifStep(ifStep(rpcStep("Deep")))),
		rpcStep("After"),
	)
	wantNext(t, nodes, "Deep", "After")
}

func TestConvertDslToGraphTerminalInnerArmsStayTerminal(t *testing.T) {
	nodes := dslNodes(
		ifStep(rpcStep("Lead"), ifElseStep(
			[]*Object{Obj("type", "return", "outputs", Undefined)},
			[]*Object{rpcStep("Else")},
		)),
		rpcStep("After"),
	)
	wantNext(t, nodes, "Else", "After")
	if _, ok := AsObject(nodes.Get("step_0_branch0_1_branch0_0")).Get("next").(string); ok {
		t.Errorf("a return arm must not continue")
	}
}

func TestConvertDslToGraphLoopEndingAnIfArmKeepsItsBodyOpen(t *testing.T) {
	loop := Obj("type", "fanout", "mode", "sequential", "itemVar", "m", "sourceVar", "data.ids",
		"body", []any{rpcStep("Notify")})
	nodes := dslNodes(ifStep(rpcStep("Lead"), ifStep(loop)), rpcStep("After"))
	wantNext(t, nodes, "step_0_branch0_1_branch0_0", "After")
	wantNext(t, nodes, "Notify", nil)
}

func caseStep(value string, breaks bool, steps ...*Object) *Object {
	c := Obj("value", value, "steps", objsToAny(steps))
	if breaks {
		c.Set("breaks", true)
	}
	return c
}

func switchOf(defaultSteps []*Object, cases ...*Object) *Object {
	s := Obj("type", "switch", "expression", "data.k", "cases", func() []any {
		out := make([]any, len(cases))
		for i, c := range cases {
			out[i] = c
		}
		return out
	}())
	if defaultSteps != nil {
		s.Set("defaultSteps", objsToAny(defaultSteps))
	}
	return s
}

func caseEntries(t *testing.T, nodes *Object, switchID string) map[string]any {
	t.Helper()
	sw := AsObject(nodes.Get(switchID))
	out := map[string]any{}
	for _, c := range AsArray(sw.Get("cases")) {
		co := AsObject(c)
		out[co.Get("value").(string)] = co.Get("entry")
	}
	return out
}

func TestConvertDslToGraphEmptyIfArmGoesToTheContinuation(t *testing.T) {
	empty := Obj("condition", Obj("type", "simple", "expression", "data.a"), "steps", []any{})
	nodes := dslNodes(
		Obj("type", "branch", "branches", []any{empty}, "elseSteps", []any{rpcStep("ElseX")}),
		rpcStep("After"),
	)
	branch := AsObject(nodes.Get("step_0"))
	arm := AsObject(AsArray(branch.Get("branches"))[0])
	if Truthy(arm.Get("entry")) {
		t.Errorf("an empty arm has no entry, so the run takes the branch's next, got %v", arm.Get("entry"))
	}
	if branch.Get("next") != "After" || branch.Get("elseEntry") != "ElseX" {
		t.Errorf("branch next/elseEntry = %v / %v", branch.Get("next"), branch.Get("elseEntry"))
	}
	wantNext(t, nodes, "ElseX", "After")
}

func TestConvertDslToGraphEmptyElseIfArmKeepsItsPlace(t *testing.T) {
	cond := Obj("type", "simple", "expression", "data.a")
	nodes := dslNodes(
		Obj("type", "branch", "branches", []any{
			Obj("condition", cond, "steps", []any{rpcStep("A")}),
			Obj("condition", cond, "steps", []any{}),
		}, "elseSteps", []any{rpcStep("C")}),
		rpcStep("After"),
	)
	arms := AsArray(AsObject(nodes.Get("step_0")).Get("branches"))
	if len(arms) != 2 || AsObject(arms[0]).Get("entry") != "A" || Truthy(AsObject(arms[1]).Get("entry")) {
		t.Errorf("both arms must stay, the second empty: %v", CanonicalJSON(AsObject(nodes.Get("step_0"))))
	}
}

func TestConvertDslToGraphBreakOnlyCaseGoesToTheContinuation(t *testing.T) {
	nodes := dslNodes(
		switchOf(nil, caseStep("a", true), caseStep("b", true, rpcStep("B"))),
		rpcStep("After"),
	)
	entries := caseEntries(t, nodes, "step_0")
	if Truthy(entries["a"]) || entries["b"] != "B" {
		t.Errorf("a break-only case has no entry and b runs B, got %v", entries)
	}
	wantNext(t, nodes, "B", "After")
}

func TestConvertDslToGraphStackedLabelsStillFallThrough(t *testing.T) {
	nodes := dslNodes(
		switchOf(nil, caseStep("a", false), caseStep("b", false, rpcStep("B"))),
		rpcStep("After"),
	)
	entries := caseEntries(t, nodes, "step_0")
	if entries["a"] != "B" || entries["b"] != "B" {
		t.Errorf("stacked labels share the next case's entry, got %v", entries)
	}
}

func TestConvertDslToGraphLabelsBeforeABreakOnlyCaseDoNothing(t *testing.T) {
	nodes := dslNodes(
		switchOf(nil, caseStep("a", false), caseStep("b", true), caseStep("c", true, rpcStep("C"))),
		rpcStep("After"),
	)
	entries := caseEntries(t, nodes, "step_0")
	if Truthy(entries["a"]) || Truthy(entries["b"]) || entries["c"] != "C" {
		t.Errorf("a falls into the break-only b and does nothing, got %v", entries)
	}
}

func TestDuplicateNodeIDsFindsAStepNamedLikeAGeneratedId(t *testing.T) {
	meta := Obj("steps", []any{rpcStep("step_1"), ifStep(rpcStep("X")), rpcStep("After")})
	if got := DuplicateNodeIDs(meta); len(got) != 1 || got[0] != "step_1" {
		t.Errorf("DuplicateNodeIDs = %v, want [step_1]", got)
	}
	if got := DuplicateNodeIDs(Obj("steps", []any{ifStep(rpcStep("X")), rpcStep("After")})); len(got) != 0 {
		t.Errorf("no duplicates expected, got %v", got)
	}
}

func TestConvertDslToGraphScenarioCalls(t *testing.T) {
	meta := Obj("scenario", true, "steps", []any{
		Obj("type", "rpc", "stepName", "Settles", "rpcName", "getOrder", "virtualUser", "admin", "expectEventually", true,
			"predicateExpr", []any{"lambda", []any{"o"}, []any{"item", "o", "ok"}}, "withinExpr", "5s", "intervalExpr", 50.0),
		Obj("type", "expectError", "stepName", "Refuses", "rpcName", "placeOrder", "virtualUser", "shopper", "matchesExpr", "bad", "outputVar", "message"),
		Obj("type", "expectService", "stepName", "Emails", "serviceMethod", "email.send", "calledWithExpr", []any{"obj"}, "timesExpr", 1.0),
		Obj("type", "expectScore", "stepName", "Grades", "scorer", "brevity", "runIdExpr", []any{"step", "r", "id"}, "atLeastExpr", 0.8, "outputVar", "grade"),
		Obj("type", "runScheduledTask", "taskExpr", "sweep"),
		Obj("type", "scenarioContext", "path", []any{"orderId"}, "expr", []any{"step", "r", "id"}),
		Obj("type", "scenarioStep", "stepName", "Sees", "stepFunc", "seesIt", "phase", "then", "virtualUser", "shopper",
			"options", Obj("description", "sees it", "retries", 2.0)),
	})
	nodes := AsObject(ConvertDslToGraph("s", meta).Get("nodes"))
	for id, want := range map[string]string{
		"Settles": `{"expectEventually":true,"intervalExpr":50,"next":"Refuses","nodeId":"Settles","predicateExpr":["lambda",["o"],["item","o","ok"]],"rpcName":"getOrder","stepName":"Settles","virtualUser":"admin","withinExpr":"5s"}`,
		"Refuses": `{"flow":"expectError","matchesExpr":"bad","next":"Emails","nodeId":"Refuses","outputVar":"message","stepName":"Refuses","targetRpc":"placeOrder","virtualUser":"shopper"}`,
		"Emails":  `{"calledWithExpr":["obj"],"flow":"expectService","next":"Grades","nodeId":"Emails","serviceMethod":"email.send","stepName":"Emails","timesExpr":1}`,
		"Grades":  `{"atLeastExpr":0.8,"flow":"expectScore","next":"step_4","nodeId":"Grades","outputVar":"grade","runIdExpr":["step","r","id"],"scorer":"brevity","stepName":"Grades"}`,
		"step_4":  `{"flow":"runScheduledTask","next":"step_5","nodeId":"step_4","taskExpr":"sweep"}`,
		"step_5":  `{"expr":["step","r","id"],"flow":"scenarioContext","next":"Sees","nodeId":"step_5","path":["orderId"]}`,
		"Sees":    `{"nodeId":"Sees","options":{"description":"sees it","retries":2},"rpcName":"seesIt","scenarioStepPhase":"then","stepName":"Sees","virtualUser":"shopper"}`,
	} {
		node := AsObject(nodes.Get(id))
		if node == nil {
			t.Errorf("no node %s in %v", id, nodes.Keys())
			continue
		}
		if got := CanonicalJSON(node); got != want {
			t.Errorf("node %s\n got: %s\nwant: %s", id, got, want)
		}
	}
}

// A literal 0, false, ” or null in an option or an input is a value, not an
// absent one: `times: 0` means never called and `atLeast: 0` is a bound.
func TestConvertDslToGraphKeepsFalsyLiterals(t *testing.T) {
	meta := Obj("scenario", true, "steps", []any{
		Obj("type", "rpc", "stepName", "Settles", "rpcName", "getOrder", "expectEventually", true,
			"predicateExpr", []any{"lambda", []any{"o"}, false}, "withinExpr", 0.0, "intervalExpr", 0.0, "inputExpr", 0.0),
		Obj("type", "expectError", "stepName", "Refuses", "rpcName", "placeOrder", "matchesExpr", "", "inputExpr", nil),
		Obj("type", "expectService", "stepName", "Never", "serviceMethod", "email.send", "calledWithExpr", nil, "timesExpr", 0.0),
		Obj("type", "expectScore", "stepName", "Grades", "scorer", "s", "runIdExpr", "r", "atLeastExpr", 0.0, "atMostExpr", 0.0, "referenceExpr", false),
		Obj("type", "rpc", "stepName", "Plain", "rpcName", "plain", "inputExpr", false),
	})
	nodes := AsObject(ConvertDslToGraph("s", meta).Get("nodes"))
	for id, want := range map[string]string{
		"Settles": `{"expectEventually":true,"inputExpr":0,"intervalExpr":0,"next":"Refuses","nodeId":"Settles","predicateExpr":["lambda",["o"],false],"rpcName":"getOrder","stepName":"Settles","withinExpr":0}`,
		"Refuses": `{"flow":"expectError","inputExpr":null,"matchesExpr":"","next":"Never","nodeId":"Refuses","stepName":"Refuses","targetRpc":"placeOrder"}`,
		"Never":   `{"calledWithExpr":null,"flow":"expectService","next":"Grades","nodeId":"Never","serviceMethod":"email.send","stepName":"Never","timesExpr":0}`,
		"Grades":  `{"atLeastExpr":0,"atMostExpr":0,"flow":"expectScore","next":"Plain","nodeId":"Grades","referenceExpr":false,"runIdExpr":"r","scorer":"s","stepName":"Grades"}`,
		"Plain":   `{"inputExpr":false,"nodeId":"Plain","rpcName":"plain","stepName":"Plain"}`,
	} {
		node := AsObject(nodes.Get(id))
		if node == nil {
			t.Errorf("no node %s in %v", id, nodes.Keys())
			continue
		}
		if got := CanonicalJSON(node); got != want {
			t.Errorf("node %s\n got: %s\nwant: %s", id, got, want)
		}
	}
}
