package finalize

import (
	"regexp"
	"strconv"
	"strings"
)

// Port of utils/workflow/graph/convert-dsl-to-graph.ts and
// utils/workflow/derive-workflow-plan.ts. Steps and nodes are JS values
// (*Object); members TS assigns `undefined` are set to Undefined so they keep
// their key position should a later step assign them.

func makeNodeId(step *Object, index int, prefix string) string {
	if step.Has("stepName") && Truthy(step.Get("stepName")) {
		return TemplateString(step.Get("stepName"))
	}
	return prefix + "_" + strconv.Itoa(index)
}

func isTerminalFlow(node *Object) bool {
	if node.Has("flow") {
		f := node.Get("flow")
		return f == "cancel" || f == "return" || f == "fail"
	}
	return false
}

func convertInputSource(source *Object) any {
	if source == nil {
		return Undefined
	}
	switch source.Get("from") {
	case "literal":
		return source.Get("value")
	case "input":
		return Obj("$ref", "trigger", "path", source.Get("path"))
	case "outputVar":
		return Obj("$ref", source.Get("name"), "path", source.Get("path"))
	case "item":
		return Obj("$ref", "$item", "path", source.Get("path"))
	case "stateVar":
		return Obj("$state", source.Get("name"), "path", source.Get("path"))
	case "template":
		var exprs any = Undefined
		if arr, ok := source.Get("expressions").([]any); ok {
			out := make([]any, len(arr))
			for i, e := range arr {
				out[i] = convertInputSource(AsObject(e))
			}
			exprs = out
		}
		return Obj("$template", Obj("parts", source.Get("parts"), "expressions", exprs))
	}
	return source.Get("value")
}

func convertInputs(node, step *Object) {
	inputs := step.Get("inputs")
	if !Truthy(inputs) {
		return
	}
	if inputs == "passthrough" {
		node.Set("input", Obj("$passthrough", Obj("$ref", "trigger")))
		return
	}
	in := NewObject()
	if o := AsObject(inputs); o != nil {
		for _, k := range o.Keys() {
			in.Set(k, convertInputSource(AsObject(o.Get(k))))
		}
	}
	node.Set("input", in)
}

func convertInputExpr(node, step *Object) {
	if e := step.Get("inputExpr"); !IsUndefined(e) {
		node.Set("inputExpr", e)
	}
}

func nodeID(n *Object) string { return TemplateString(n.Get("nodeId")) }

func stepsOf(v any) []*Object {
	arr := AsArray(v)
	out := make([]*Object, 0, len(arr))
	for _, x := range arr {
		o := AsObject(x)
		if o == nil {
			o = NewObject()
		}
		out = append(out, o)
	}
	return out
}

// linkToNext continues a sub-sequence to `next`. The sub-sequence's top-level
// nodes are the chain of `next` links from the first node; a loop's or
// branch's own children follow it in the slice but are not on that chain.
func linkToNext(nodes []*Object, next any) {
	if !Truthy(next) || len(nodes) == 0 {
		return
	}
	byID := make(map[string]*Object, len(nodes))
	for _, n := range nodes {
		byID[nodeID(n)] = n
	}
	linkChain(byID, nodes[0], next)
}

// linkChain sets `next` on the tail of the chain starting at `start`, unless
// the tail has one or is terminal. A tail that is a branch or switch ends the
// chain at the construct, so each of its arms continues to `next` as well. A
// try is not followed: the interpreter runs its blocks as nested chains and
// then takes the try node's own `next`. Loops and parallel bodies end per item.
func linkChain(byID map[string]*Object, start *Object, next any) {
	tail := start
	seen := map[string]bool{nodeID(tail): true}
	for {
		id, ok := tail.Get("next").(string)
		if !ok || byID[id] == nil || seen[id] {
			break
		}
		seen[id] = true
		tail = byID[id]
	}
	if Truthy(tail.Get("next")) || isTerminalFlow(tail) {
		return
	}
	tail.Set("next", next)
	var entries []any
	switch tail.Get("flow") {
	case "branch":
		for _, b := range AsArray(tail.Get("branches")) {
			entries = append(entries, AsObject(b).Get("entry"))
		}
		entries = append(entries, tail.Get("elseEntry"))
	case "switch":
		for _, c := range AsArray(tail.Get("cases")) {
			entries = append(entries, AsObject(c).Get("entry"))
		}
		entries = append(entries, tail.Get("defaultEntry"))
	}
	for _, e := range entries {
		if id, ok := e.(string); ok && byID[id] != nil {
			linkChain(byID, byID[id], next)
		}
	}
}

func convertStepToNode(step *Object, index int, steps []*Object, prefix string) []*Object {
	nodeId := makeNodeId(step, index, prefix)
	var next any = Undefined
	if index < len(steps)-1 {
		next = makeNodeId(steps[index+1], index+1, prefix)
	}

	switch step.Get("type") {
	case "rpc":
		node := Obj("nodeId", nodeId, "rpcName", step.Get("rpcName"), "stepName", step.Get("stepName"), "stepNameExpr", step.Get("stepNameExpr"), "next", next)
		if Truthy(step.Get("virtualUser")) {
			node.Set("virtualUser", step.Get("virtualUser"))
		}
		if Truthy(step.Get("expectEventually")) {
			node.Set("expectEventually", true)
			for _, k := range []string{"predicateExpr", "withinExpr", "intervalExpr"} {
				if v := step.Get(k); !IsUndefined(v) {
					node.Set(k, v)
				}
			}
		}
		if Truthy(step.Get("returns")) {
			node.Set("returns", true)
		}
		convertInputs(node, step)
		convertInputExpr(node, step)
		if Truthy(step.Get("outputVar")) {
			node.Set("outputVar", step.Get("outputVar"))
		}
		if opts := step.Get("options"); Truthy(opts) {
			o := AsObject(opts)
			options := Obj("retries", o.Get("retries"), "retryDelay", o.Get("retryDelay"))
			if d := o.Get("description"); Truthy(d) {
				options.Set("description", d)
			}
			node.Set("options", options)
			if o.Get("compensate") == false {
				node.Set("compensate", false)
			}
		}
		return []*Object{node}

	case "waitFor":
		node := Obj("nodeId", nodeId, "flow", "waitFor", "stepName", step.Get("stepName"), "stepNameExpr", step.Get("stepNameExpr"),
			"checkRpc", step.Get("checkRpc"), "inputExpr", step.Get("inputExpr"), "untilExpr", step.Get("untilExpr"),
			"everyExpr", step.Get("everyExpr"), "timeoutExpr", step.Get("timeoutExpr"), "outputVar", step.Get("outputVar"), "next", next)
		return []*Object{node}

	case "scenarioStep":
		node := Obj("nodeId", nodeId, "rpcName", step.Get("stepFunc"), "stepName", step.Get("stepName"),
			"scenarioStepPhase", step.Get("phase"), "stepNameExpr", step.Get("stepNameExpr"), "next", next)
		if Truthy(step.Get("virtualUser")) {
			node.Set("virtualUser", step.Get("virtualUser"))
		}
		convertInputs(node, step)
		convertInputExpr(node, step)
		if Truthy(step.Get("outputVar")) {
			node.Set("outputVar", step.Get("outputVar"))
		}
		if opts := step.Get("options"); Truthy(opts) {
			o := AsObject(opts)
			options := Obj("retries", o.Get("retries"), "retryDelay", o.Get("retryDelay"))
			if d := o.Get("description"); Truthy(d) {
				options.Set("description", d)
			}
			node.Set("options", options)
		}
		return []*Object{node}

	case "expectError":
		node := scenarioNode(nodeId, "expectError", step, next, "targetRpc", step.Get("rpcName"))
		convertInputs(node, step)
		convertInputExpr(node, step)
		setIfDefined(node, step, "matchesExpr", "outputVar")
		return []*Object{node}

	case "expectService":
		node := scenarioNode(nodeId, "expectService", step, next, "serviceMethod", step.Get("serviceMethod"))
		setIfDefined(node, step, "calledWithExpr", "timesExpr")
		return []*Object{node}

	case "expectScore":
		node := scenarioNode(nodeId, "expectScore", step, next, "scorer", step.Get("scorer"))
		setIfDefined(node, step, "runIdExpr", "atLeastExpr", "atMostExpr", "referenceExpr", "outputVar")
		return []*Object{node}

	case "runScheduledTask":
		return []*Object{Obj("nodeId", nodeId, "flow", "runScheduledTask", "taskExpr", step.Get("taskExpr"), "next", next)}

	case "scenarioContext":
		return []*Object{Obj("nodeId", nodeId, "flow", "scenarioContext", "path", step.Get("path"), "expr", step.Get("expr"), "next", next)}

	case "sleep":
		return []*Object{Obj("nodeId", nodeId, "flow", "sleep", "stepName", step.Get("stepName"),
			"duration", step.Get("duration"), "expression", step.Get("expression"), "durationExpr", step.Get("durationExpr"), "stepNameExpr", step.Get("stepNameExpr"), "next", next)}

	case "suspend":
		return []*Object{Obj("nodeId", nodeId, "flow", "suspend", "reason", step.Get("reason"), "stepNameExpr", step.Get("stepNameExpr"), "next", next)}

	case "milestone":
		return []*Object{Obj("nodeId", nodeId, "flow", "milestone", "reason", step.Get("name"), "stepNameExpr", step.Get("stepNameExpr"), "next", next)}

	case "approval":
		return []*Object{Obj("nodeId", nodeId, "flow", "approval", "reason", step.Get("reason"),
			"outputVar", step.Get("outputVar"), "expiry", step.Get("expiry"), "stepNameExpr", step.Get("stepNameExpr"),
			"approversExpr", step.Get("approversExpr"), "expiryExpr", step.Get("expiryExpr"),
			"approverScopeExpr", step.Get("approverScopeExpr"),
			"schemaKey", step.Get("schemaKey"), "next", next)}

	case "inline":
		return []*Object{Obj("nodeId", nodeId, "flow", "inline", "description", step.Get("description"), "next", next)}

	case "branch":
		var branchNodes []*Object
		branches := []any{}
		for i, b := range stepsOf(step.Get("branches")) {
			bs := convertStepsToNodes(stepsOf(b.Get("steps")), nodeId+"_branch"+strconv.Itoa(i))
			var entry any = Undefined
			if len(bs) > 0 {
				entry = bs[0].Get("nodeId")
				linkToNext(bs, next)
				branchNodes = append(branchNodes, bs...)
			}
			branches = append(branches, Obj("condition", b.Get("condition"), "conditionExpr", b.Get("conditionExpr"), "entry", entry))
		}
		var elseNodes []*Object
		if Truthy(step.Get("elseSteps")) {
			elseNodes = convertStepsToNodes(stepsOf(step.Get("elseSteps")), nodeId+"_else")
		}
		linkToNext(elseNodes, next)
		var elseEntry any = Undefined
		if len(elseNodes) > 0 {
			elseEntry = elseNodes[0].Get("nodeId")
		}
		node := Obj("nodeId", nodeId, "flow", "branch", "branches", branches, "elseEntry", elseEntry, "next", next)
		return append(append([]*Object{node}, branchNodes...), elseNodes...)

	case "try":
		tryNodes := convertStepsToNodes(stepsOf(step.Get("trySteps")), nodeId+"_try")
		catchNodes := convertStepsToNodes(stepsOf(step.Get("catchSteps")), nodeId+"_catch")
		var tryEntry, catchEntry any = Undefined, Undefined
		if len(tryNodes) > 0 {
			tryEntry = tryNodes[0].Get("nodeId")
		}
		if len(catchNodes) > 0 {
			catchEntry = catchNodes[0].Get("nodeId")
		}
		node := Obj("nodeId", nodeId, "flow", "try", "tryEntry", tryEntry, "catchEntry", catchEntry, "errorVar", step.Get("errorVar"), "next", next)
		return append(append([]*Object{node}, tryNodes...), catchNodes...)

	case "switch":
		var caseNodes []*Object
		cases := []any{}
		var falling []*Object
		for i, c := range stepsOf(step.Get("cases")) {
			cs := convertStepsToNodes(stepsOf(c.Get("steps")), nodeId+"_case"+strconv.Itoa(i))
			if len(cs) == 0 {
				label := Obj("value", c.Get("value"), "expression", c.Get("expression"))
				if Truthy(c.Get("breaks")) {
					for _, f := range falling {
						cases = append(cases, f)
					}
					falling = nil
					cases = append(cases, label)
				} else {
					falling = append(falling, label)
				}
				continue
			}
			entry := cs[0].Get("nodeId")
			for _, p := range falling {
				cases = append(cases, p.Clone().Set("entry", entry))
			}
			falling = nil
			cases = append(cases, Obj("value", c.Get("value"), "expression", c.Get("expression"), "entry", entry))
			linkToNext(cs, next)
			caseNodes = append(caseNodes, cs...)
		}
		var defaultEntry any = Undefined
		if Truthy(step.Get("defaultSteps")) {
			ds := convertStepsToNodes(stepsOf(step.Get("defaultSteps")), nodeId+"_default")
			if len(ds) > 0 {
				defaultEntry = ds[0].Get("nodeId")
				linkToNext(ds, next)
				caseNodes = append(caseNodes, ds...)
			}
		}
		trailing := defaultEntry
		if Nullish(trailing) {
			trailing = next
		}
		if Truthy(trailing) {
			for _, p := range falling {
				cases = append(cases, p.Clone().Set("entry", trailing))
			}
		}
		node := Obj("nodeId", nodeId, "flow", "switch", "expression", step.Get("expression"), "expr", step.Get("expr"),
			"cases", cases, "defaultEntry", defaultEntry, "next", next)
		return append([]*Object{node}, caseNodes...)

	case "parallel":
		var childNodes []*Object
		entries := []any{}
		children := stepsOf(step.Get("children"))
		for i, c := range children {
			cs := convertStepToNode(c, i, children, nodeId+"_child")
			if len(cs) > 0 {
				entries = append(entries, cs[0].Get("nodeId"))
				childNodes = append(childNodes, cs...)
			}
		}
		node := Obj("nodeId", nodeId, "flow", "parallel", "children", entries, "outputVar", step.Get("outputVar"), "next", next)
		return append([]*Object{node}, childNodes...)

	case "fanout":
		var childNodes []*Object
		body := stepsOf(step.Get("body"))
		for i, b := range body {
			childNodes = append(childNodes, convertStepToNode(b, i, body, nodeId+"_item")...)
		}
		var childEntry any = Undefined
		if len(childNodes) > 0 {
			childEntry = childNodes[0].Get("nodeId")
		}
		node := Obj("nodeId", nodeId, "flow", "fanout", "sourceVar", step.Get("sourceVar"),
			"itemVar", step.Get("itemVar"), "mode", step.Get("mode"), "childEntry", childEntry,
			"timeBetween", step.Get("timeBetween"), "sourceExpr", step.Get("sourceExpr"), "indexVar", step.Get("indexVar"), "outputVar", step.Get("outputVar"), "resultVar", step.Get("resultVar"), "itemResultExpr", step.Get("itemResultExpr"), "after", convertAfter(step, nodeId), "next", next)
		return append([]*Object{node}, childNodes...)

	case "filter":
		return []*Object{Obj("nodeId", nodeId, "flow", "filter", "sourceVar", step.Get("sourceVar"),
			"itemVar", step.Get("itemVar"), "condition", step.Get("condition"),
			"outputVar", step.Get("outputVar"), "expr", step.Get("expr"), "next", next)}

	case "arrayPredicate":
		return []*Object{Obj("nodeId", nodeId, "flow", "arrayPredicate", "mode", step.Get("mode"),
			"sourceVar", step.Get("sourceVar"), "itemVar", step.Get("itemVar"),
			"condition", step.Get("condition"), "outputVar", step.Get("outputVar"), "expr", step.Get("expr"), "next", next)}

	case "return":
		return []*Object{Obj("nodeId", nodeId, "flow", "return", "outputs", step.Get("outputs"), "spread", step.Get("spread"), "outputExpr", step.Get("outputExpr"))}

	case "fail":
		return []*Object{Obj("nodeId", nodeId, "flow", "fail", "errorName", step.Get("errorName"), "messageExpr", step.Get("messageExpr"))}

	case "cancel":
		return []*Object{Obj("nodeId", nodeId, "flow", "cancel", "reason", step.Get("reason"))}

	case "set":
		return []*Object{Obj("nodeId", nodeId, "flow", "set", "variable", step.Get("variable"),
			"value", step.Get("value"), "expression", step.Get("expression"), "expr", step.Get("expr"), "next", next)}
	}
	return nil
}

func convertStepsToNodes(steps []*Object, prefix string) []*Object {
	var all []*Object
	for i, s := range steps {
		all = append(all, convertStepToNode(s, i, steps, prefix)...)
	}
	return all
}

// DuplicateNodeIDs lists, in order, each node id the converter emits for more
// than one node: the graph keeps one and the other's links are lost.
func DuplicateNodeIDs(meta *Object) []string {
	seen := map[string]bool{}
	dup := map[string]bool{}
	var out []string
	for _, n := range convertStepsToNodes(stepsOf(meta.Get("steps")), "step") {
		id := nodeID(n)
		if seen[id] && !dup[id] {
			dup[id] = true
			out = append(out, id)
		}
		seen[id] = true
	}
	return out
}

// ConvertDslToGraph ports convertDslToGraph.
func ConvertDslToGraph(name string, meta *Object) *Object {
	nodes := convertStepsToNodes(stepsOf(meta.Get("steps")), "step")
	record := NewObject()
	for _, n := range nodes {
		record.Set(nodeID(n), n)
	}
	entry := []any{}
	if len(nodes) > 0 {
		entry = append(entry, nodes[0].Get("nodeId"))
	}
	source := "dsl"
	if Truthy(meta.Get("scenario")) {
		source = "scenario"
	} else if meta.Get("dsl") == false {
		source = "complex"
	}
	var scenario any = Undefined
	if Truthy(meta.Get("scenario")) {
		scenario = true
	}
	return Obj(
		"name", name,
		"pikkuFuncId", meta.Get("pikkuFuncId"),
		"source", source,
		"scenario", scenario,
		"title", meta.Get("title"),
		"description", meta.Get("description"),
		"tags", meta.Get("tags"),
		"expose", declaredFlag(meta.Get("expose")),
		"auth", declaredFlag(meta.Get("auth")),
		"skip", meta.Get("skip"),
		"virtualUsers", meta.Get("virtualUsers"),
		"context", meta.Get("context"),
		"nodes", record,
		"entryNodeIds", entry,
	)
}

// declaredFlag drops an option a workflow did not set: the meta records it as
// null, and the route gates read a flag only when it was declared.
func declaredFlag(v any) any {
	if b, ok := v.(bool); ok {
		return b
	}
	return Undefined
}

// ---- derive-workflow-plan.ts ----

// DeriveWorkflowPlan returns deterministic and plannedSteps (nil when the
// workflow loops).
func DeriveWorkflowPlan(steps []*Object) (bool, []any) {
	if containsLoop(steps) {
		return false, nil
	}
	return !containsConditional(steps), collectNamedSteps(steps)
}

func containsLoop(steps []*Object) bool {
	for _, s := range steps {
		switch s.Get("type") {
		case "fanout", "waitFor":
			return true
		case "branch":
			for _, b := range stepsOf(s.Get("branches")) {
				if containsLoop(stepsOf(b.Get("steps"))) {
					return true
				}
			}
			if Truthy(s.Get("elseSteps")) && containsLoop(stepsOf(s.Get("elseSteps"))) {
				return true
			}
		case "try":
			if containsLoop(stepsOf(s.Get("trySteps"))) || containsLoop(stepsOf(s.Get("catchSteps"))) {
				return true
			}
		case "switch":
			for _, c := range stepsOf(s.Get("cases")) {
				if containsLoop(stepsOf(c.Get("steps"))) {
					return true
				}
			}
			if Truthy(s.Get("defaultSteps")) && containsLoop(stepsOf(s.Get("defaultSteps"))) {
				return true
			}
		}
	}
	return false
}

func containsConditional(steps []*Object) bool {
	for _, s := range steps {
		if t := s.Get("type"); t == "branch" || t == "switch" || t == "try" {
			return true
		}
	}
	return false
}

var reasonSep = regexp.MustCompile(`[-_]`)

func reasonToLabel(reason string) string {
	s := reasonSep.ReplaceAllString(reason, " ")
	if s == "" {
		return s
	}
	// /^(.)/ matches one UTF-16 unit that is not a line terminator.
	r := []rune(s)
	if r[0] == '\n' || r[0] == '\r' || r[0] == 0x2028 || r[0] == 0x2029 {
		return s
	}
	return strings.ToUpper(string(r[0])) + string(r[1:])
}

func collectNamedSteps(steps []*Object) []any {
	planned := []any{}
	for _, s := range steps {
		switch s.Get("type") {
		case "rpc", "inline", "sleep", "waitFor":
			planned = append(planned, Obj("stepName", s.Get("stepName")))
		case "suspend":
			r := TemplateString(s.Get("reason"))
			planned = append(planned, Obj("stepName", "__workflow_suspend:"+r, "displayName", reasonToLabel(r)))
		case "milestone":
			r := TemplateString(s.Get("name"))
			planned = append(planned, Obj("stepName", "__milestone__:"+r, "displayName", reasonToLabel(r)))
		case "approval":
			r := TemplateString(s.Get("reason"))
			planned = append(planned, Obj("stepName", "__workflow_approval:"+r, "displayName", reasonToLabel(r)))
		case "parallel":
			for _, c := range stepsOf(s.Get("children")) {
				planned = append(planned, Obj("stepName", c.Get("stepName")))
			}
		case "branch":
			for _, b := range stepsOf(s.Get("branches")) {
				planned = append(planned, collectNamedSteps(stepsOf(b.Get("steps")))...)
			}
			if Truthy(s.Get("elseSteps")) {
				planned = append(planned, collectNamedSteps(stepsOf(s.Get("elseSteps")))...)
			}
		case "try":
			planned = append(planned, collectNamedSteps(stepsOf(s.Get("trySteps")))...)
			planned = append(planned, collectNamedSteps(stepsOf(s.Get("catchSteps")))...)
		case "switch":
			for _, c := range stepsOf(s.Get("cases")) {
				planned = append(planned, collectNamedSteps(stepsOf(c.Get("steps")))...)
			}
			if Truthy(s.Get("defaultSteps")) {
				planned = append(planned, collectNamedSteps(stepsOf(s.Get("defaultSteps")))...)
			}
		}
	}
	return planned
}

// convertAfter turns the set statements that follow a parallel body's step
// into set nodes without links: the runtime applies them once per item.
func convertAfter(step *Object, nodeId string) any {
	after := stepsOf(step.Get("after"))
	if len(after) == 0 {
		return Undefined
	}
	out := make([]any, len(after))
	for i, a := range after {
		out[i] = Obj("nodeId", nodeId+"_after"+strconv.Itoa(i), "flow", "set", "variable", a.Get("variable"), "expr", a.Get("expr"))
	}
	return out
}

// scenarioNode is the node of an expectError, expectService or expectScore
// step: the name, who runs it, and the one literal that says what it targets.
func scenarioNode(nodeId, flow string, step *Object, next any, targetKey string, target any) *Object {
	node := Obj("nodeId", nodeId, "flow", flow, "stepName", step.Get("stepName"), "stepNameExpr", step.Get("stepNameExpr"),
		targetKey, target, "next", next)
	if Truthy(step.Get("virtualUser")) {
		node.Set("virtualUser", step.Get("virtualUser"))
	}
	return node
}

// setIfDefined copies each key a step sets. The value is an expression tree
// or a name, and a literal 0, false, ” or null is a value: `times: 0` means
// "never called", so it must not read as absent.
func setIfDefined(node, step *Object, keys ...string) {
	for _, k := range keys {
		if v := step.Get(k); !IsUndefined(v) {
			node.Set(k, v)
		}
	}
}
