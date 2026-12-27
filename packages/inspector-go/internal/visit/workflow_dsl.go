package visit

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/checker"
	"github.com/microsoft/typescript-go/shim/scanner"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/jsjson"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// Port of utils/workflow/dsl/extract-dsl-workflow.ts. Steps are built as
// jsObj values whose key order is the TS object literals' order, so the meta
// serializes exactly as the TS extractor's does.

// errStringLiteralMessage is the message extract-node-value.ts's
// extractStringLiteral throws; it ends up inside DSL failure reasons.
const errStringLiteralMessage = "Unable to extract string literal from node"

type dslContextVar struct {
	typ string
	def any
}

type dslCtx struct {
	consumed       map[*ast.Node]bool
	s              *Context
	outputVars     map[string]bool
	inputParamName *string // nil: no input parameter is declared
	errors         *[]dslValidationError
	loopVars       map[string]bool
	contextVars    *state.Map[dslContextVar]
	stateVars      map[string]bool
	declared       *int
	depth          int
	strict         bool      // pikkuWorkflowFunc: unrecognized constructs are errors, not dropped
	arrow          *ast.Node // the workflow function itself
	scenario       bool      // pikkuScenario: the body is compiled under the DSL rules, plus the scenario calls
	stepSites      map[string]dslStepSite
	bindings       *dslBindings           // shared: where each variable declaration lives
	armKeys        map[string]string      // while a parallel body's arms extract: the key each bound name shares
	aliases        map[*ast.Node]dslAlias // shared: each destructured name, by its binding element
	trailing       *[]*jsObj              // shared: steps the statement being extracted adds after its own
}

// dslAlias is a name a destructuring declared: every read of it is a read of
// the path it names in the input (root "data") or in a step result (root
// "step", under key).
type dslAlias struct {
	root string
	key  string
	path []any
}

// inputSource is the legacy input source of the alias, as extractInputSource
// reads the path it stands for: one field of the input or of a step result,
// and nothing for a deeper path.
func (a dslAlias) inputSource() *jsObj {
	if len(a.path) != 1 {
		return nil
	}
	if a.root == exprKindStep {
		return newObj("from", "outputVar", "name", a.key, "path", a.path[0])
	}
	return newObj("from", "input", "path", a.path[0])
}

// tree is the expression a read of the alias compiles to.
func (a dslAlias) tree() []any {
	out := []any{a.root}
	if a.root == exprKindStep {
		out = append(out, a.key)
	}
	return append(out, a.path...)
}

// aliasKeyPrefix marks the key of a destructured name, which is no variable:
// no lookup of a workflow variable or step result can match it.
const aliasKeyPrefix = "\x00alias:"

// generatedNodeID is every id shape convertStepToNode makes for a step with no
// name: step_<n>, then a nested prefix (branch, else, try, catch, case, default,
// child, item) and index per level, and the after-sets of a loop body.
var generatedNodeID = regexp.MustCompile(`^step_[0-9]+(_(branch[0-9]+|else|try|catch|case[0-9]+|default|child|item|after[0-9]+|[0-9]+))*$`)

// dslStepSite is where a step name was first used; a name is its graph node id.
type dslStepSite struct {
	start int
	line  int
}

// claimStepName refuses a second call site using a step name the graph already
// holds a node for. The same call site extracted again, or run once per item
// of a loop, keeps its one node.
func (c *dslCtx) claimStepName(call *ast.Node, stepName string) {
	if !c.strict || stepName == "" {
		return
	}
	start := tsutil.NodeStart(call)
	line := scanner.GetECMALineOfPosition(ast.GetSourceFileOfNode(call), start) + 1
	if generatedNodeID.MatchString(stepName) {
		c.addError(fmt.Sprintf("step name '%s' looks like a node id the compiler generates (step_<n>, step_<n>_branch<n>_<n>, ...); choose another name", stepName))
		return
	}
	first, seen := c.stepSites[stepName]
	if !seen {
		c.stepSites[stepName] = dslStepSite{start: start, line: line}
		return
	}
	if first.start != start {
		c.addError(fmt.Sprintf("step name '%s' is used by more than one step (line %d and line %d); step names must be unique", stepName, first.line, line))
	}
}

func (c *dslCtx) addError(msg string) {
	*c.errors = append(*c.errors, dslValidationError{message: msg})
}

func (c *dslCtx) markOutput(name string) {
	c.outputVars[name] = true
}

// dslBindings gives every variable declaration of the body its own key, so no
// two declarations share a slot, however their scopes relate. The first
// declaration of a name keeps it; another declaration of it is `name_2`,
// `name_3`, ..., skipping any identifier the source already uses, so a key is
// always a name that can be printed back as source and compiles to itself.
type dslBindings struct {
	keys  map[*ast.Node]string
	taken map[string]bool
	used  map[string]bool
}

// sourceIdentifiers is every identifier written in the file.
func sourceIdentifiers(n *ast.Node) map[string]bool {
	out := map[string]bool{}
	var visit func(x *ast.Node)
	visit = func(x *ast.Node) {
		if ast.IsIdentifier(x) {
			out[x.Text()] = true
		}
		x.ForEachChild(func(ch *ast.Node) bool { visit(ch); return false })
	}
	visit(ast.GetSourceFileOfNode(n).AsNode())
	return out
}

// declKey is the key of the variable a declaration creates.
func (c *dslCtx) declKey(decl *ast.Node) string {
	if k, ok := c.bindings.keys[decl]; ok {
		return k
	}
	name := decl.Name().Text()
	key := name
	for n := 2; c.bindings.taken[key]; n++ {
		key = name + "_" + strconv.Itoa(n)
		for c.bindings.used[key] && !c.bindings.taken[key] {
			n++
			key = name + "_" + strconv.Itoa(n)
		}
	}
	c.bindings.taken[key] = true
	c.bindings.keys[decl] = key
	return key
}

// keyOf is the key of the variable an identifier names: the declaration it
// resolves to when that is one the body declared, else the identifier's text.
func (c *dslCtx) keyOf(id *ast.Node) string {
	if decl := c.declOf(id); decl != nil {
		if k, ok := c.bindings.keys[decl]; ok {
			return k
		}
		if _, ok := c.aliases[decl]; ok {
			return aliasKeyPrefix + id.Text()
		}
	}
	return id.Text()
}

// declOf is the declaration an identifier resolves to, or nil.
func (c *dslCtx) declOf(id *ast.Node) *ast.Node {
	var sym *ast.Symbol
	if id.Parent != nil && ast.IsShorthandPropertyAssignment(id.Parent) && id.Parent.Name() == id {
		sym = c.s.Checker.GetShorthandAssignmentValueSymbol(id.Parent)
	} else {
		sym = c.s.Checker.GetSymbolAtLocation(id)
	}
	if sym == nil {
		return nil
	}
	return sym.ValueDeclaration
}

// aliasOf is the destructured name an identifier reads, if it is one.
func (c *dslCtx) aliasOf(id *ast.Node) (dslAlias, bool) {
	if id == nil || !ast.IsIdentifier(id) {
		return dslAlias{}, false
	}
	decl := c.declOf(id)
	if decl == nil {
		return dslAlias{}, false
	}
	a, ok := c.aliases[decl]
	return a, ok
}

// freshKey is a key for a variable the source does not name: base, or
// base_2, base_3, ..., never an identifier the source uses or a taken key.
func (c *dslCtx) freshKey(base string) string {
	key := base
	for n := 2; c.bindings.taken[key] || c.bindings.used[key]; n++ {
		key = base + "_" + strconv.Itoa(n)
	}
	c.bindings.taken[key] = true
	return key
}

// isStateBound is true for a variable that lives in the workflow's state.
func (c *dslCtx) isStateBound(key string) bool { return c.stateVars[key] && !c.outputVars[key] }

func isLetDeclaration(decl *ast.Node) bool {
	return decl.Parent != nil && decl.Parent.Flags&ast.NodeFlagsLet != 0
}

// bindStepOutput says where a step's result goes: `outputState` for a
// variable in state, otherwise the step map under `key`.
func (c *dslCtx) bindStepOutput(step *jsObj, key string, stateBound bool) {
	if stateBound {
		c.stateVars[key] = true
		step.Set("outputState", key)
		return
	}
	c.markOutput(key)
}

func (c *dslCtx) addDerivedError(msg string) {
	*c.errors = append(*c.errors, dslValidationError{message: msg, derived: true})
}

func (c *dslCtx) isInputParam(name string) bool {
	return c.inputParamName != nil && *c.inputParamName == name
}

// child is the `{ ...context, outputVars: new Map(...), loopVars: ... }` copy
// a fanout body extracts with: errors and contextVars are shared, depth is
// copied.
func (c *dslCtx) child(itemVar string) *dslCtx {
	cc := *c
	cc.outputVars = make(map[string]bool, len(c.outputVars))
	for k := range c.outputVars {
		cc.outputVars[k] = true
	}
	cc.loopVars = make(map[string]bool, len(c.loopVars)+1)
	for k := range c.loopVars {
		cc.loopVars[k] = true
	}
	cc.loopVars[itemVar] = true
	return &cc
}

func (c *dslCtx) stringLiteral(n *ast.Node) (string, error) {
	c.consumed[specStrip(n)] = true
	v, err := c.s.extractStringLiteral(n)
	if err != nil {
		return "", fmt.Errorf("%s", errStringLiteralMessage)
	}
	return v, nil
}

// exactString is a string fixed when the workflow compiles: a string literal,
// or a const whose initializer is one. stringLiteral also reads a template, a
// concatenation or a let as text, which a graph field taken as it is would
// hold instead of the value the body computes.
func (c *dslCtx) exactString(n *ast.Node) (string, bool) {
	v, ok := c.resolveString(n)
	if ok {
		c.consumed[specStrip(n)] = true
	}
	return v, ok
}

func (c *dslCtx) resolveString(n *ast.Node) (string, bool) {
	n = specStrip(n)
	switch {
	case n == nil:
	case ast.IsStringLiteral(n), ast.IsNoSubstitutionTemplateLiteral(n):
		return n.Text(), true
	case ast.IsIdentifier(n):
		if decl := c.declOf(n); decl != nil && ast.IsVariableDeclaration(decl) && isConstList(decl.Parent) && decl.Initializer() != nil {
			return c.resolveString(decl.Initializer())
		}
	}
	return "", false
}

// exactNumber is a number fixed when the workflow compiles: a numeric
// literal, or a const whose initializer is one.
func (c *dslCtx) exactNumber(n *ast.Node) (float64, bool) {
	n = specStrip(n)
	c.consumed[n] = true
	switch {
	case n == nil:
	case ast.IsNumericLiteral(n):
		return jsNumber(n.Text()), true
	case ast.IsPrefixUnaryExpression(n) && n.AsPrefixUnaryExpression().Operator == ast.KindMinusToken && ast.IsNumericLiteral(specStrip(n.AsPrefixUnaryExpression().Operand)):
		c.consumed[specStrip(n.AsPrefixUnaryExpression().Operand)] = true
		return -jsNumber(specStrip(n.AsPrefixUnaryExpression().Operand).Text()), true
	case ast.IsIdentifier(n):
		if decl := c.declOf(n); decl != nil && ast.IsVariableDeclaration(decl) && isConstList(decl.Parent) && decl.Initializer() != nil {
			return c.exactNumber(decl.Initializer())
		}
	}
	return 0, false
}

type dslResult struct {
	ok      bool
	steps   []*jsObj
	context any // *jsObj | undefined
	asserts any // true | undefined
	reason  string
}

// isUncalledFunction: a function the walk must not step into because
// nothing says it runs (declared, or assigned to a name).
func isUncalledFunction(n *ast.Node) bool {
	if ast.IsFunctionDeclaration(n) {
		return true
	}
	if !ast.IsFunctionExpression(n) && !ast.IsArrowFunction(n) {
		return false
	}
	parent := n.Parent
	if parent == nil || !ast.IsCallExpression(parent) {
		return true
	}
	for _, a := range parent.Arguments() {
		if a == n {
			return false
		}
	}
	return true
}

func hasScenarioExpectation(body *ast.Node) bool {
	found := false
	var visit func(n *ast.Node)
	visit = func(n *ast.Node) {
		if found {
			return
		}
		if ast.IsCallExpression(n) && isScenarioExpectationCall(n) {
			found = true
			return
		}
		if n != body && isUncalledFunction(n) {
			return
		}
		n.ForEachChild(func(c *ast.Node) bool { visit(c); return false })
	}
	visit(body)
	return found
}

func (s *Context) extractDSLWorkflow(funcNode *ast.Node, scenario bool) (res dslResult) {
	defer func() {
		if r := recover(); r != nil {
			res = dslResult{reason: fmt.Sprint(r)}
		}
	}()
	arrow := findWorkflowFunction(funcNode)
	if arrow == nil {
		return dslResult{reason: "Could not find async arrow function in workflow definition"}
	}
	var inputParamName *string
	var inputPattern *ast.Node
	if params := arrow.Parameters(); len(params) >= 2 {
		switch {
		case params[1].Initializer() != nil:
			return dslResult{reason: formatValidationErrors([]dslValidationError{{message: inputDefaultMessage(params[1])}})}
		case ast.IsIdentifier(params[1].Name()):
			name := params[1].Name().Text()
			inputParamName = &name
		case ast.IsObjectBindingPattern(params[1].Name()) && params[1].Initializer() == nil:
			inputPattern = params[1].Name()
		default:
			return dslResult{reason: "Could not determine input parameter name"}
		}
	}
	var errs []dslValidationError
	ctx := &dslCtx{
		consumed:       map[*ast.Node]bool{},
		s:              s,
		outputVars:     map[string]bool{},
		inputParamName: inputParamName,
		errors:         &errs,
		loopVars:       map[string]bool{},
		contextVars:    state.NewMap[dslContextVar](),
		stateVars:      map[string]bool{},
		declared:       new(int),
		strict:         true,
		scenario:       scenario,
		arrow:          arrow,
		stepSites:      map[string]dslStepSite{},
		bindings:       &dslBindings{keys: map[*ast.Node]string{}, taken: map[string]bool{}, used: sourceIdentifiers(arrow)},
		aliases:        map[*ast.Node]dslAlias{},
		trailing:       &[]*jsObj{},
	}
	var inputGuard *jsObj
	if inputPattern != nil {
		inputGuard = ctx.bindPattern(arrow.Parameters()[1], inputPattern, dslAlias{root: exprKindData}, "")
	}
	body := arrow.Body()
	pe := validateNoDisallowedPatterns(body)
	pe = append(pe, validateStrictConstructs(body)...)
	spec := validateDslSpec(arrow, scenario)
	if len(pe) > 0 {
		return dslResult{reason: formatValidationErrors(append(pe, spec...))}
	}
	if ae := validateAwaitedCalls(body); len(ae) > 0 {
		return dslResult{reason: formatValidationErrors(append(ae, spec...))}
	}
	steps := ctx.extractSteps(body, false)
	ctx.validateInputAssignments(body)
	ctx.validateBuiltinMemberReads(body)
	if inputGuard != nil {
		steps = append([]*jsObj{inputGuard}, steps...)
	}
	if len(spec) > 0 {
		errs = withoutDerived(errs)
	}
	if errs = append(errs, spec...); len(errs) > 0 {
		return dslResult{reason: formatValidationErrors(errs)}
	}
	if n := ctx.unconsumedSource(); n != nil {
		line, column := lineAndCharacter(n)
		message := fmt.Sprintf("The graph has no translation for `%s` at line %d, column %d. Remove the unsupported syntax or move it into a step function.", specText(n), line+1, column+1)
		return dslResult{reason: formatValidationErrors([]dslValidationError{{message: message}})}
	}
	res = dslResult{ok: true, steps: steps, context: jsUndefined, asserts: jsUndefined}
	if ctx.contextVars.Len() > 0 {
		wc := newObj()
		for _, name := range ctx.contextVars.Keys() {
			v := ctx.contextVars.At(name)
			wc.Set(name, newObj("type", v.typ, "default", v.def))
		}
		res.context = wc
	}
	if hasScenarioExpectation(body) {
		res.asserts = true
	}
	return res
}

func findWorkflowFunction(n *ast.Node) *ast.Node {
	funcProp := func(obj *ast.Node) *ast.Node {
		for _, p := range obj.Properties() {
			if ast.IsPropertyAssignment(p) && ast.IsIdentifier(p.Name()) && p.Name().Text() == "func" {
				if ast.IsArrowFunction(p.Initializer()) {
					return p.Initializer()
				}
			}
		}
		return nil
	}
	if ast.IsCallExpression(n) {
		if args := n.Arguments(); len(args) > 0 {
			if ast.IsArrowFunction(args[0]) {
				return args[0]
			}
			if ast.IsObjectLiteralExpression(args[0]) {
				if f := funcProp(args[0]); f != nil {
					return f
				}
			}
		}
	}
	if ast.IsObjectLiteralExpression(n) {
		return funcProp(n)
	}
	return nil
}

func (c *dslCtx) extractSteps(body *ast.Node, incrementDepth bool) []*jsObj {
	steps := []*jsObj{}
	if !ast.IsBlock(body) {
		return steps
	}
	if incrementDepth {
		c.depth++
	}
	for _, stmt := range body.Statements() {
		steps = append(steps, c.extractCheckedAll(stmt)...)
	}
	if incrementDepth {
		c.depth--
	}
	return steps
}

// extractChecked is extractStep for a DSL workflow, where a statement that is
// neither a step nor a literal declaration is an error rather than dropped.
func (c *dslCtx) extractChecked(stmt *ast.Node) *jsObj {
	errsBefore, declaredBefore := len(*c.errors), *c.declared
	st := c.extractStep(stmt)
	if st == nil && c.strict && len(*c.errors) == errsBefore && *c.declared == declaredBefore {
		c.addDerivedError("The statement '" + describeStatement(stmt) + "' is not represented in the workflow graph, so it would be silently dropped. " +
			"Move it into a step function, or express it as a step, an assignment, a loop or a branch.")
	}
	return st
}

// extractCheckedAll is extractChecked plus the steps the statement left to
// run after its own: the guard of a destructured step result.
func (c *dslCtx) extractCheckedAll(stmt *ast.Node) []*jsObj {
	steps := []*jsObj{}
	if st := c.extractChecked(stmt); st != nil {
		steps = append(steps, st)
	}
	steps = append(steps, *c.trailing...)
	*c.trailing = nil
	return steps
}

func (c *dslCtx) extractStep(stmt *ast.Node) *jsObj {
	c.consumed[stmt] = true
	switch {
	case ast.IsVariableStatement(stmt):
		return c.extractVariableDeclaration(stmt)
	case ast.IsExpressionStatement(stmt):
		return c.extractExpressionStatement(stmt)
	case ast.IsIfStatement(stmt):
		return c.extractBranch(stmt)
	case ast.IsSwitchStatement(stmt):
		return c.extractSwitch(stmt)
	case ast.IsTryStatement(stmt):
		return c.extractTry(stmt)
	case ast.IsForOfStatement(stmt):
		reason := ""
		fanout := c.extractSequentialFanout(stmt, &reason)
		if fanout == nil && containsWorkflowCall(stmt.AsForInOrOfStatement().Statement) {
			msg := reason
			if msg == "" {
				msg = "its iterable must be a data array (an identifier or field like 'data.items'), not a computed/inline " +
					"iterable such as '[...Array(n).keys()]'. Iterate over a real input array, or compute the list in " +
					"a pikku function and iterate over its result."
			}
			c.addError("The for-of loop '" + utf16Prefix(tsutil.NodeText(stmt), 60) + "' can't be expressed in a DSL workflow — " + msg)
		}
		return fanout
	case ast.IsReturnStatement(stmt):
		return c.extractReturn(stmt)
	case ast.IsThrowStatement(stmt):
		expr := specStrip(stmt.Expression())
		c.consumed[expr] = true
		if st := c.extractThrowCancel(stmt); st != nil || !c.strict {
			return st
		}
		return c.extractFail(stmt)
	}
	return nil
}

func declarations(stmt *ast.Node) (*ast.Node, []*ast.Node) {
	list := stmt.AsVariableStatement().DeclarationList
	return list, list.AsVariableDeclarationList().Declarations.Nodes
}

func awaitedCall(n *ast.Node) *ast.Node {
	if n != nil && ast.IsAwaitExpression(n) && ast.IsCallExpression(n.Expression()) {
		return n.Expression()
	}
	return nil
}

func (c *dslCtx) extractVariableDeclaration(stmt *ast.Node) *jsObj {
	_, decls := declarations(stmt)
	if len(decls) != 1 {
		c.addError("A single declaration statement may only declare one variable in DSL workflows. Split '" + utf16Prefix(tsutil.NodeText(stmt), 60) + "' into separate statements.")
		return nil
	}
	decl := decls[0]
	if c.scenario && c.isVirtualUserName(decl) {
		c.consumePath(decl.Initializer())
		// A name for a virtual user: `{ virtualUser: x }` resolves it to its id.
		*c.declared++
		return nil
	}
	if !ast.IsIdentifier(decl.Name()) {
		return c.extractDestructuredDeclaration(decl)
	}
	varName := c.declKey(decl)
	init := decl.Initializer()
	if init == nil {
		c.stateVars[varName] = true
		if c.depth > 0 {
			// A fresh `let x` in a body that runs again starts from undefined.
			return newObj("type", "set", "variable", varName)
		}
		*c.declared++
		return nil
	}
	if lit, ok := extractLiteralValue(init); ok && c.depth > 0 {
		c.stateVars[varName] = true
		return newObj("type", "set", "variable", varName, "value", lit, "expr", c.exprTree(init))
	} else if ok {
		c.consumeLiteral(init)
		t := c.s.Checker.GetTypeAtLocation(decl)
		c.contextVars.Set(varName, dslContextVar{typ: c.s.inferSimpleType(t), def: lit})
		c.stateVars[varName] = true
		*c.declared++
		return nil
	}
	if call := awaitedCall(init); call != nil {
		// A `let` holding a step result is a variable in state, so it can be
		// reassigned; a `const` stays a step output.
		stateBound := isLetDeclaration(decl)
		var ov any = varName
		approvalVar := varName
		if stateBound {
			ov, approvalVar = jsUndefined, ""
		}
		if c.scenario && isScenarioExpectStep(call) != "" {
			if step := c.extractScenarioExpect(call, ov); step != nil {
				c.touchType(decl)
				c.bindStepOutput(step, varName, stateBound)
				return step
			}
		}
		if isWorkflowDoCall(call) || isScenarioStepCall(call) {
			var step *jsObj
			switch {
			case isScenarioStepCall(call):
				step = c.extractScenarioStep(call, ov)
			default:
				step = c.extractRpcStep(call, ov)
			}
			if step != nil {
				c.touchType(decl)
				c.bindStepOutput(step, varName, stateBound)
				return step
			}
		}
		if isWorkflowApprovalCall(call) {
			if step := c.extractApprovalStep(call, approvalVar); step != nil {
				c.touchType(decl)
				c.bindStepOutput(step, varName, stateBound)
				return step
			}
		}
		if isWorkflowWaitForCall(call) {
			if step := c.extractWaitForStep(call, ov); step != nil {
				c.touchType(decl)
				c.bindStepOutput(step, varName, stateBound)
				return step
			}
		}
		if isParallelFanout(call) || isParallelGroup(call) {
			var step *jsObj
			if isParallelFanout(call) {
				step = c.extractParallelFanout(call)
			} else {
				step = c.extractParallelGroup(call)
			}
			if step != nil {
				c.touchType(decl)
				c.bindStepOutput(step, varName, stateBound)
				if !stateBound {
					step.Set("outputVar", varName)
				}
				return step
			}
		}
	}
	if ast.IsCallExpression(init) {
		switch propertyCallName(init) {
		case "filter":
			if st := c.extractArrayFilter(init, varName); st != nil {
				c.touchType(decl)
				c.markOutput(varName)
				return st
			}
		}
		if m := propertyCallName(init); m == "some" || m == "every" {
			if st := c.extractArrayPredicate(init, varName); st != nil {
				c.touchType(decl)
				c.markOutput(varName)
				return st
			}
		}
	}
	if c.strict {
		return c.extractStateDeclaration(varName, init)
	}
	return nil
}

func (c *dslCtx) extractDestructuredDeclaration(decl *ast.Node) *jsObj {
	init := decl.Initializer()
	if call := awaitedCall(init); call != nil && isParallelGroup(call) && ast.IsArrayBindingPattern(decl.Name()) {
		elements := decl.Name().Elements()
		allSimple := true
		for _, el := range elements {
			if !ast.IsBindingElement(el) || !ast.IsIdentifier(el.Name()) || el.AsBindingElement().DotDotDotToken != nil {
				allSimple = false
				break
			}
		}
		if allSimple {
			if step := c.extractParallelGroup(call); step != nil {
				children := step.Steps("children")
				if len(elements) != len(children) {
					c.addError(fmt.Sprintf("Destructuring binds %d name(s) but Promise.all has %d step(s). They must match so each result can be bound to its step.", len(elements), len(children)))
					return nil
				}
				for i, el := range elements {
					name := el.Name().Text()
					children[i].Set("outputVar", name)
					c.touchType(el.Name())
					c.markOutput(name)
				}
				return step
			}
		}
	}
	text := utf16Prefix(tsutil.NodeText(decl.Parent), 60)
	if ast.IsArrayBindingPattern(decl.Name()) {
		c.refusePattern(decl.Name())
		c.addError("The destructuring '" + text + "' uses an array pattern, which DSL workflows only allow as `const [a, b] = await Promise.all([...])`. Read the elements by index instead, e.g. `const first = data.items[0]`.")
		return nil
	}
	if !isConstList(decl.Parent) {
		c.refusePattern(decl.Name())
		c.addError("The destructuring '" + text + "' declares its names with let or var. A destructured name is a read-only alias of the field it names: destructure with const, or declare a let per value (`let a = data.a`).")
		return nil
	}
	init = specStrip(init)
	call := awaitedCall(init)
	switch {
	case init != nil && ast.IsIdentifier(init) && c.isInputParamNode(init) && c.inputReassigned():
		c.refusePattern(decl.Name())
		c.addError("The destructuring '" + text + "' reads the input parameter '" + init.Text() + "', which this workflow also assigns to. A destructured name reads the field wherever it is used, so it would not follow the new value. Destructure the value you assign instead (`const { a } = await workflow.do(...)`), or stop reassigning '" + init.Text() + "'.")
		return nil
	case init != nil && ast.IsIdentifier(init) && c.isInputParamNode(init):
		c.consumed[init] = true
		return c.bindPattern(decl, decl.Name(), dslAlias{root: exprKindData}, init.Text())
	case call != nil && (isWorkflowDoCall(call) || isScenarioStepCall(call)):
		if !c.checkPattern(decl, decl.Name()) {
			c.refusePattern(decl.Name())
			return nil
		}
		key := c.freshKey("result")
		var step *jsObj
		if isScenarioStepCall(call) {
			step = c.extractScenarioStep(call, key)
		} else {
			step = c.extractRpcStep(call, key)
		}
		if step == nil {
			c.refusePattern(decl.Name())
			return nil
		}
		c.touchType(decl)
		c.bindStepOutput(step, key, false)
		if guard := c.bindPattern(decl, decl.Name(), dslAlias{root: exprKindStep, key: key}, "(intermediate value)"); guard != nil {
			*c.trailing = append(*c.trailing, guard)
		}
		return step
	case call != nil && (isWorkflowWaitForCall(call) || isWorkflowApprovalCall(call) || isParallelGroup(call) || isParallelFanout(call) || isScenarioExpectStep(call) != ""):
		c.refusePattern(decl.Name())
		callee := tsutil.NodeText(call.Expression())
		c.addError("Destructuring a step result is not supported for " + callee + "(...): only an awaited workflow.do result can be destructured. Assign it to a variable first (e.g. `const result = await " + callee + "(...)`) and read its properties.")
		return nil
	}
	c.refusePattern(decl.Name())
	c.addError("The destructuring '" + text + "' reads from '" + utf16Prefix(getSourceText(init), 60) + "'. A DSL workflow destructures only its input parameter (`const { a } = data`) or an awaited step result (`const { a } = await workflow.do(...)`). Reach a nested field with a nested pattern (`const { customer: { id } } = data`), or bind the value to a const and read its fields.")
	return nil
}

// inputReassigned: the body assigns to the input parameter somewhere, with =,
// a compound assignment, ++ or --.
func (c *dslCtx) inputReassigned() bool {
	params := c.arrow.Parameters()
	if len(params) < 2 || !ast.IsIdentifier(params[1].Name()) {
		return false
	}
	isInput := func(n *ast.Node) bool {
		n = specStrip(n)
		return n != nil && ast.IsIdentifier(n) && c.declOf(n) == params[1]
	}
	found := false
	var visit func(n *ast.Node)
	visit = func(n *ast.Node) {
		if found {
			return
		}
		switch {
		case ast.IsBinaryExpression(n) && specIsAssignmentOperator(n.AsBinaryExpression().OperatorToken.Kind) && isInput(n.AsBinaryExpression().Left):
			found = true
			return
		case ast.IsPrefixUnaryExpression(n) && isIncDec(n.AsPrefixUnaryExpression().Operator) && isInput(n.AsPrefixUnaryExpression().Operand):
			found = true
			return
		case ast.IsPostfixUnaryExpression(n) && isIncDec(n.AsPostfixUnaryExpression().Operator) && isInput(n.AsPostfixUnaryExpression().Operand):
			found = true
			return
		}
		n.ForEachChild(func(ch *ast.Node) bool { visit(ch); return false })
	}
	visit(c.arrow.Body())
	return found
}

// prototypeKeys are the property names a DSL body may not read.
var prototypeKeys = map[string]bool{"__proto__": true, "constructor": true, "prototype": true}

// isInputParamNode: id is the workflow's input parameter itself, not a name
// that shadows it.
func (c *dslCtx) isInputParamNode(id *ast.Node) bool {
	params := c.arrow.Parameters()
	return len(params) >= 2 && c.declOf(id) == params[1]
}

// checkPattern refuses what a destructuring would do that a path read does
// not: a default, a rest element, an array pattern or a computed key.
func (c *dslCtx) checkPattern(owner, pattern *ast.Node) bool {
	if ast.IsVariableDeclaration(owner) {
		owner = owner.Parent
	}
	text := utf16Prefix(tsutil.NodeText(owner), 60)
	if ast.IsArrayBindingPattern(pattern) {
		c.addError("The destructuring '" + text + "' nests an array pattern, which DSL workflows do not support. Read the elements by index instead, e.g. `const first = data.items[0]`.")
		return false
	}
	for _, el := range pattern.Elements() {
		b := el.AsBindingElement()
		switch {
		case b.DotDotDotToken != nil:
			c.addError("The destructuring '" + text + "' collects the remaining fields with '..." + tsutil.NodeText(el.Name()) + "', which the workflow graph cannot express. Destructure the fields you need by name, or read the whole value instead.")
			return false
		case el.Initializer() != nil:
			c.addError("The destructuring '" + text + "' gives '" + tsutil.NodeText(el.Name()) + "' a default value. A default applies only when the field is undefined, which the workflow graph has no exact expression for. Destructure without the default and handle the missing value where it is read (e.g. `a === undefined ? 1 : a`).")
			return false
		case b.PropertyName != nil && !ast.IsIdentifier(b.PropertyName) && !ast.IsStringLiteral(b.PropertyName):
			c.addError("The destructuring '" + text + "' uses the computed key '" + tsutil.NodeText(b.PropertyName) + "'. Destructure by a fixed property name, or read the value by index (e.g. `data[key]`).")
			return false
		case prototypeKeys[patternKey(el)]:
			c.addError("The destructuring '" + text + "' reads '" + patternKey(el) + "', which reaches the prototype and is not allowed in DSL workflows. Destructure the value's own fields.")
			return false
		case isWorkflowWireIdentifier(el.Name()):
			c.addError("The destructuring '" + text + "' binds '" + el.Name().Text() + "', the name a DSL body calls its steps on. Bind the field to another name (`{ " + el.Name().Text() + ": other }`).")
			return false
		}
		if !ast.IsIdentifier(el.Name()) && !c.checkPattern(owner, el.Name()) {
			return false
		}
	}
	return true
}

// refusePattern binds every name of a refused destructuring, so a read of one
// adds no second error to the refusal.
func (c *dslCtx) refusePattern(pattern *ast.Node) {
	for _, el := range pattern.Elements() {
		if !ast.IsBindingElement(el) {
			continue
		}
		if ast.IsIdentifier(el.Name()) {
			c.aliases[el] = dslAlias{root: exprKindData, path: []any{el.Name().Text()}}
		} else {
			c.refusePattern(el.Name())
		}
	}
}

// bindPattern makes every name of an object pattern an alias of the path it
// names under base, and returns the guard that throws where the destructuring
// would; nil when the pattern is refused. label names base in the message.
func (c *dslCtx) bindPattern(owner, pattern *ast.Node, base dslAlias, label string) *jsObj {
	if !c.checkPattern(owner, pattern) {
		c.refusePattern(pattern)
		return nil
	}
	branches := []*jsObj{}
	var bind func(p *ast.Node, path []any, prop string)
	bind = func(p *ast.Node, path []any, prop string) {
		branches = append(branches, destructureGuardArm(p, dslAlias{root: base.root, key: base.key, path: path}, label, prop))
		for _, el := range p.Elements() {
			b := el.AsBindingElement()
			name := el.Name()
			if b.PropertyName != nil {
				name = b.PropertyName
			}
			at := append(append([]any{}, path...), name.Text())
			if ast.IsIdentifier(el.Name()) {
				c.aliases[el] = dslAlias{root: base.root, key: base.key, path: at}
			} else {
				bind(el.Name(), at, name.Text())
			}
		}
	}
	bind(pattern, nil, "")
	return newObj("type", "branch", "branches", branches, "elseSteps", jsUndefined)
}

// patternKey is the property a binding element reads, or "" for a computed
// key.
func patternKey(el *ast.Node) string {
	key := el.AsBindingElement().PropertyName
	if key == nil {
		key = el.Name()
	}
	if ast.IsIdentifier(key) || ast.IsStringLiteral(key) {
		return key.Text()
	}
	return ""
}

func firstPatternProp(pattern *ast.Node) (string, bool) {
	els := pattern.Elements()
	if len(els) == 0 {
		return "", false
	}
	if prop := els[0].AsBindingElement().PropertyName; prop != nil {
		return prop.Text(), true
	}
	return els[0].Name().Text(), true
}

// destructureGuardArm is `if (obj == null) throw new TypeError(...)`: a
// destructuring throws on a null or undefined object, at the statement, before
// anything after it runs, and a read of an alias would only throw later. The
// message is the one V8 gives; prop is the key obj was read by, "" at the top.
func destructureGuardArm(pattern *ast.Node, obj dslAlias, label, prop string) *jsObj {
	first, hasFirst := firstPatternProp(pattern)
	// of names the object: the source's name for it, or, for the input
	// parameter's own pattern (label ""), V8's description of the value.
	of := func(head string) []any {
		if label != "" {
			return []any{head + label + "' as it is ", obj.tree(), "."}
		}
		return []any{head, []any{"?:", []any{"===", obj.tree(), nil}, "object null", "undefined"}, "' as it is ", obj.tree(), "."}
	}
	var parts []any
	switch {
	case prop == "" && hasFirst:
		parts = of("Cannot destructure property '" + first + "' of '")
	case prop == "":
		parts = of("Cannot destructure '")
	case hasFirst:
		parts = []any{"Cannot read properties of ", obj.tree(), " (reading '" + first + "')"}
	case len(obj.path) == 1:
		parts = of("Cannot destructure property '" + prop + "' of '")
	default:
		parts = []any{"Cannot read properties of ", obj.tree(), ""}
	}
	fail := newObj("type", "fail", "errorName", "TypeError", "messageExpr", append([]any{"tpl"}, parts...))
	return newObj(
		"condition", newObj("type", "simple", "expression", getSourceTextOfTree(obj, label)+" == null"),
		"conditionExpr", []any{"==", obj.tree(), nil},
		"steps", []*jsObj{fail},
	)
}

var identifierName = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)

// getSourceTextOfTree is the legacy source text of an alias path: the input's
// label or the step result's key, and the path it reads.
func getSourceTextOfTree(obj dslAlias, label string) string {
	text := label
	if obj.root == exprKindStep {
		text = obj.key
	} else if text == "" {
		text = "data"
	}
	for _, p := range obj.path {
		k := p.(string)
		if identifierName.MatchString(k) {
			text += "." + k
		} else {
			text += "['" + escapeSingleQuoted(k) + "']"
		}
	}
	return text
}

// escapeSingleQuoted escapes s for a single-quoted JavaScript string.
func escapeSingleQuoted(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch r {
		case '\\':
			b.WriteString(`\\`)
		case '\'':
			b.WriteString(`\'`)
		case '\n':
			b.WriteString(`\n`)
		case '\r':
			b.WriteString(`\r`)
		case '\u2028':
			b.WriteString(`\u2028`)
		case '\u2029':
			b.WriteString(`\u2029`)
		default:
			b.WriteRune(r)
		}
	}
	return b.String()
}

func (c *dslCtx) extractExpressionStatement(stmt *ast.Node) *jsObj {
	expr := stmt.Expression()
	for ast.IsParenthesizedExpression(expr) {
		expr = expr.Expression()
	}
	if ast.IsBinaryExpression(expr) && specIsAssignmentOperator(expr.AsBinaryExpression().OperatorToken.Kind) && c.strict {
		be := expr.AsBinaryExpression()
		if target := specStrip(be.Left); !ast.IsIdentifier(target) && (specStepCall(be.Right) != "" || specIsPromiseAllShape(be.Right)) {
			c.addError("The assignment '" + utf16Prefix(tsutil.NodeText(stmt), 60) + "' writes a step result into '" + utf16Prefix(tsutil.NodeText(be.Left), 40) + "', which the workflow graph cannot hold: the step would run and the property keep its old value. Bind the result to its own name first (`const result = await workflow.do(...)`) and read that, or assign the name to the property of a let (`cur.x = result`).")
			return nil
		}
	}
	if st, ok := c.extractScenarioContextWrite(expr); ok {
		return st
	}
	if c.strict {
		if st, ok := c.extractStateUpdate(expr); ok {
			return st
		}
	}
	outputVar := ""
	hasOutput := false
	// An assignment to a variable in state writes the step result there.
	stateBound := false
	if ast.IsBinaryExpression(expr) && expr.AsBinaryExpression().OperatorToken.Kind == ast.KindEqualsToken {
		be := expr.AsBinaryExpression()
		if _, ok := c.aliasOf(be.Left); ok {
			c.addError("The assignment '" + utf16Prefix(tsutil.NodeText(stmt), 60) + "' writes to '" + be.Left.Text() + "', a destructured name. A destructured name is a read-only alias of the field it names: bind the new value to a new name.")
			return nil
		}
		if ast.IsIdentifier(be.Left) {
			c.consumed[expr] = true
			c.consumed[be.Left] = true
			outputVar = c.keyOf(be.Left)
			hasOutput = true
			stateBound = c.isStateBound(outputVar)
			if c.contextVars.Has(outputVar) {
				rhsCall := awaitedCall(be.Right)
				if rhsCall == nil || !(isWorkflowDoCall(rhsCall) || isWorkflowWaitForCall(rhsCall) || isWorkflowApprovalCall(rhsCall)) {
					if lit, ok := extractLiteralValue(be.Right); ok {
						return newObj("type", "set", "variable", outputVar, "value", lit, "expr", c.exprTree(be.Right))
					}
					return newObj("type", "set", "variable", outputVar, "expression", getSourceText(be.Right), "expr", c.exprTree(be.Right))
				}
			}
		}
		expr = be.Right
	}
	call := awaitedCall(expr)
	if call == nil {
		if c.strict && hasOutput && c.outputVars[outputVar] {
			c.addError("The assignment '" + utf16Prefix(tsutil.NodeText(stmt), 60) + "' reassigns '" + outputVar + "', which holds a step result: later reads of it would still see the step result, not the new value. Declare it with a default (let " + outputVar + " = 0) before the step, or bind the new value to a new name.")
		}
		return nil
	}
	ov := orUndef(outputVar, hasOutput && !stateBound)
	if c.scenario && isScenarioRunScheduledTask(call) {
		return c.extractRunScheduledTask(call)
	}
	if c.scenario && isScenarioExpectStep(call) != "" {
		step := c.extractScenarioExpect(call, ov)
		if hasOutput && outputVar != "" && step != nil {
			c.touchType(expr)
			c.bindStepOutput(step, outputVar, stateBound)
		}
		return step
	}
	if isWorkflowDoCall(call) || isScenarioStepCall(call) {
		var step *jsObj
		switch {
		case isScenarioStepCall(call):
			step = c.extractScenarioStep(call, ov)
		default:
			step = c.extractRpcStep(call, ov)
		}
		if hasOutput && outputVar != "" && step != nil {
			c.touchType(expr)
			c.bindStepOutput(step, outputVar, stateBound)
		}
		return step
	}
	if isWorkflowWaitForCall(call) {
		step := c.extractWaitForStep(call, ov)
		if hasOutput && outputVar != "" && step != nil {
			c.touchType(expr)
			c.bindStepOutput(step, outputVar, stateBound)
		}
		return step
	}
	if isWorkflowSleepCall(call) {
		return c.extractSleepStep(call)
	}
	if isWorkflowSuspendCall(call) {
		return c.extractSuspendStep(call)
	}
	if isWorkflowMilestoneCall(call) {
		return c.extractMilestoneStep(call)
	}
	if isWorkflowApprovalCall(call) {
		approvalVar := outputVar
		if stateBound {
			approvalVar = ""
		}
		step := c.extractApprovalStep(call, approvalVar)
		if outputVar != "" && step != nil {
			c.touchType(expr)
			c.bindStepOutput(step, outputVar, stateBound)
		}
		return step
	}
	if isParallelFanout(call) || isParallelGroup(call) {
		var step *jsObj
		if isParallelFanout(call) {
			step = c.extractParallelFanout(call)
		} else {
			step = c.extractParallelGroup(call)
		}
		if step != nil && hasOutput && outputVar != "" {
			c.touchType(expr)
			c.bindStepOutput(step, outputVar, stateBound)
			if !stateBound {
				step.Set("outputVar", outputVar)
			}
		}
		return step
	}
	return nil
}

func errMessage(err error) string { return err.Error() }

// extractRpcStep: outputVar is a string or jsUndefined.
func (c *dslCtx) extractRpcStep(call *ast.Node, outputVar any) *jsObj {
	c.consumed[call] = true
	args := call.Arguments()
	if len(args) < 2 {
		return nil
	}
	stepName, err := c.stringLiteral(args[0])
	if err == nil {
		c.claimStepName(call, stepName)
		rpcName, exactName := c.exactString(args[1])
		if !exactName {
			rpcName, err = c.stringLiteral(args[1])
		}
		if err == nil && c.strict && !exactName {
			c.addError("The function name '" + utf16Prefix(tsutil.NodeText(args[1]), 60) + "' of step '" + stepName + "' is not a string literal, so the graph would call the function named by its text rather than by its value. Name the function as a literal (workflow.do('" + stepName + "', 'myFunction', ...)), and branch with if/switch to call a different one.")
			return nil
		}
		if err == nil {
			var inputs, inputExpr any = jsUndefined, jsUndefined
			if len(args) >= 3 {
				inputs = c.extractInputSources(args[2])
				inputExpr = c.exprTree(args[2])
			}
			expectEventually := isWorkflowExpectEventuallyCall(call)
			optionsIndex := 3
			if expectEventually {
				optionsIndex = 4
			}
			var optionsArg *ast.Node
			if len(args) > optionsIndex {
				optionsArg = args[optionsIndex]
			}
			var options any = jsUndefined
			if optionsArg != nil && ast.IsObjectLiteralExpression(optionsArg) {
				options = c.extractStepOptions(optionsArg)
			} else if optionsArg != nil && c.strict && !c.scenario {
				c.addError("The step options '" + utf16Prefix(tsutil.NodeText(optionsArg), 60) + "' of step '" + stepName + "' are not an object literal, so the graph would run the step without them. Write them inline, as in { retries: 3, retryDelay: '1s' }.")
			}
			var predicateExpr any = jsUndefined
			var optionsNode *ast.Node
			if c.scenario {
				optionsNode = c.scenarioOptions(call, wireMethod(call))
				optionsArg = optionsNode
				if expectEventually && len(args) > 3 {
					predicateExpr = c.lambdaTree(args[3])
				}
			}
			nameExpr := c.exprTree(args[0])
			vu := c.virtualUserOption(optionsArg)
			step := newObj(
				"type", "rpc",
				"stepName", stepName,
				"stepNameExpr", nameExpr,
				"rpcName", rpcName,
				"outputVar", outputVar,
				"inputs", inputs,
				"inputExpr", inputExpr,
				"options", options,
				"virtualUser", vu,
				"expectEventually", orUndef(true, expectEventually),
			)
			if c.scenario {
				method, wireArgs := wireMethod(call), []any{nameExpr, rpcName}
				if len(args) >= 3 {
					wireArgs = append(wireArgs, positional(inputExpr))
				}
				if expectEventually {
					wireArgs = []any{nameExpr, rpcName, positional(inputExpr), predicateExpr}
				}
				step.Set("wireCall", wireCall(method, wireArgs, c.scenarioOptionsTree(optionsNode, vu)))
			}
			return step
		}
	}
	c.addError("Failed to extract RPC step: " + errMessage(err))
	return nil
}

var waitForOptionKeys = map[string]bool{"check": true, "input": true, "until": true, "every": true, "timeout": true}

// extractWaitForStep reads a workflow.waitFor call. A malformed call is
// reported by validateDslSpec, so it yields no step and no error of its own.
func (c *dslCtx) extractWaitForStep(call *ast.Node, outputVar any) *jsObj {
	c.consumed[call] = true
	args := call.Arguments()
	if len(args) != 2 || !ast.IsObjectLiteralExpression(args[1]) {
		return nil
	}
	stepName, err := c.stringLiteral(args[0])
	if err != nil {
		c.addError("Failed to extract waitFor step: " + errMessage(err))
		return nil
	}
	c.claimStepName(call, stepName)
	c.consumed[args[1]] = true
	var checkRpc string
	var inputExpr, untilExpr, everyExpr, timeoutExpr any = jsUndefined, jsUndefined, jsUndefined, jsUndefined
	seen := map[string]bool{}
	for _, p := range args[1].Properties() {
		if !ast.IsPropertyAssignment(p) || !(ast.IsIdentifier(p.Name()) || ast.IsStringLiteral(p.Name())) {
			return nil
		}
		key := p.Name().Text()
		init := p.Initializer()
		seen[key] = true
		switch key {
		case "check":
			v, err := c.stringLiteral(init)
			if err != nil {
				return nil
			}
			checkRpc = v
		case "input":
			inputExpr = c.exprTree(init)
		case "until":
			if !ast.IsArrowFunction(specStrip(init)) {
				return nil
			}
			untilExpr = c.lambdaTree(init)
		case "every":
			everyExpr = c.exprTree(init)
		case "timeout":
			timeoutExpr = c.exprTree(init)
		default:
			return nil
		}
	}
	if !seen["check"] || !seen["until"] || !seen["every"] || !seen["timeout"] {
		return nil
	}
	return newObj(
		"type", "waitFor",
		"stepName", stepName,
		"stepNameExpr", c.exprTree(args[0]),
		"checkRpc", checkRpc,
		"inputExpr", inputExpr,
		"untilExpr", untilExpr,
		"everyExpr", everyExpr,
		"timeoutExpr", timeoutExpr,
		"outputVar", outputVar,
	)
}

func (c *dslCtx) extractScenarioStep(call *ast.Node, outputVar any) *jsObj {
	c.consumed[call] = true
	phase := scenarioStepPhase(call)
	if phase == "" {
		return nil
	}
	args := call.Arguments()
	if len(args) < 2 {
		return nil
	}
	stepName, err := c.stringLiteral(args[0])
	if err != nil {
		c.addError("Failed to extract scenario step: " + errMessage(err))
		return nil
	}
	c.claimStepName(call, stepName)
	stepFunc := dynamicScenarioStepTarget
	if v, ok := c.exactString(args[1]); ok {
		stepFunc = v
	} else if v, err := c.stringLiteral(args[1]); err == nil {
		if c.strict {
			c.addError("The step function name '" + utf16Prefix(tsutil.NodeText(args[1]), 60) + "' of step '" + stepName + "' is not a string literal, so the graph would call the step function named by its text rather than by its value. Name it as a literal, and branch with if/switch to call a different one.")
			return nil
		}
		stepFunc = v
	}
	var inputs, inputExpr any = jsUndefined, jsUndefined
	if len(args) >= 3 {
		inputs = c.extractInputSources(args[2])
		inputExpr = c.exprTree(args[2])
	}
	var optionsArg *ast.Node
	if len(args) >= 4 {
		optionsArg = args[3]
	}
	var options any = jsUndefined
	if optionsArg != nil && ast.IsObjectLiteralExpression(optionsArg) {
		options = c.extractStepOptions(optionsArg)
	}
	var optionsNode *ast.Node
	if c.scenario {
		optionsNode = c.scenarioOptions(call, phase)
		optionsArg = optionsNode
	}
	nameExpr := c.exprTree(args[0])
	vu := c.virtualUserOption(optionsArg)
	step := newObj(
		"type", "scenarioStep",
		"stepName", stepName,
		"stepNameExpr", nameExpr,
		"stepFunc", stepFunc,
		"phase", phase,
		"outputVar", outputVar,
		"inputs", inputs,
		"inputExpr", inputExpr,
		"options", options,
		"virtualUser", vu,
	)
	if c.scenario {
		wireArgs := []any{nameExpr, stepFunc}
		if len(args) >= 3 {
			wireArgs = append(wireArgs, positional(inputExpr))
		}
		step.Set("wireCall", wireCall(phase, wireArgs, c.scenarioOptionsTree(optionsNode, vu)))
	}
	return step
}

func extractNumberLiteral(n *ast.Node) (float64, bool) {
	if ast.IsNumericLiteral(n) {
		return jsNumber(n.Text()), true
	}
	return 0, false
}

// extractStepOptions reads the options of a step. A workflow's graph holds
// them as fixed values, so in a workflow body each one must be fixed when it
// compiles; a scenario's wire call carries its options as an expression.
func (c *dslCtx) extractStepOptions(obj *ast.Node) any {
	c.consumed[obj] = true
	options := newObj()
	checked := c.strict && !c.scenario
	refuse := func(p *ast.Node, why string) {
		if checked {
			c.addError("The step option '" + utf16Prefix(tsutil.NodeText(p), 60) + "' " + why)
		}
	}
	for _, p := range obj.Properties() {
		if (ast.IsPropertyAssignment(p) || ast.IsShorthandPropertyAssignment(p)) && ast.IsComputedPropertyName(p.Name()) {
			if checked {
				c.addError(computedKeyMessage("step option", p, "{ retries: 3 }"))
			}
			continue
		}
		if !ast.IsPropertyAssignment(p) && !ast.IsShorthandPropertyAssignment(p) {
			refuse(p, "is not a 'key: value' member, so the graph would run the step without it. Write each option as key: literal, as in { retries: 3 }.")
			continue
		}
		key, _ := memberKey(p.Name())
		init := p.Name()
		if ast.IsPropertyAssignment(p) {
			init = p.Initializer()
		}
		switch key {
		case "retries":
			if v, ok := c.exactNumber(init); ok && v < 0 {
				refuse(p, "is negative. Retries are a count: write zero or more, as in retries: 3.")
			} else if ok {
				options.Set("retries", v)
			} else {
				refuse(p, "is not a number literal, so the graph would run the step without it. Write the count as a literal, as in retries: 3.")
			}
		case "retryDelay":
			if v, ok := c.exactString(init); ok {
				options.Set("retryDelay", v)
			} else if v, ok := c.exactNumber(init); ok && v < 0 {
				refuse(p, "is negative. Write a delay of zero or more, as in retryDelay: '5s'.")
			} else if ok {
				options.Set("retryDelay", v)
			} else {
				refuse(p, "is not a string or number literal, so the graph would run the step without it. Write the delay as a literal, as in retryDelay: '5s'.")
			}
		case "compensate":
			if specStrip(init).Kind == ast.KindFalseKeyword {
				c.consumed[specStrip(init)] = true
				options.Set("compensate", false)
			} else {
				c.addError("compensate on a call site can only be `false`: a step's compensation is declared on the function itself.")
			}
		case "description":
			if v, ok := c.exactString(init); ok {
				options.Set("description", v)
			} else if v, err := c.stringLiteral(init); err == nil && !checked {
				options.Set("description", v)
			} else {
				refuse(p, "is not a string literal, so the graph would hold its text rather than its value. Write the description as a literal.")
			}
		case "virtualUser":
		default:
			refuse(p, "is not a step option, so the graph would run the step without it. The options are retries, retryDelay, description and compensate.")
		}
	}
	if options.DefinedLen() == 0 {
		return jsUndefined
	}
	return options
}

func (c *dslCtx) extractSleepStep(call *ast.Node) *jsObj {
	c.consumed[call] = true
	args := call.Arguments()
	if len(args) < 2 {
		return nil
	}
	stepName, err := c.stringLiteral(args[0])
	if err != nil {
		c.addError("Failed to extract sleep step: " + errMessage(err))
		return nil
	}
	c.claimStepName(call, stepName)
	var duration any
	if v, ok := extractNumberLiteral(args[1]); ok {
		c.consumed[args[1]] = true
		duration = v
	} else if v, ok := c.exactString(args[1]); ok {
		duration = v
	} else {
		return newObj("type", "sleep", "stepName", stepName, "duration", "", "expression", tsutil.NodeText(args[1]), "durationExpr", c.exprTree(args[1]), "stepNameExpr", c.exprTree(args[0]))
	}
	return newObj("type", "sleep", "stepName", stepName, "duration", duration, "stepNameExpr", c.exprTree(args[0]))
}

func (c *dslCtx) extractSuspendStep(call *ast.Node) *jsObj {
	c.consumed[call] = true
	args := call.Arguments()
	if len(args) < 1 {
		return nil
	}
	reason, err := c.stringLiteral(args[0])
	if err != nil {
		c.addError("Failed to extract suspend step: " + errMessage(err))
		return nil
	}
	return newObj("type", "suspend", "reason", reason, "stepNameExpr", c.exprTree(args[0]))
}

func (c *dslCtx) extractMilestoneStep(call *ast.Node) *jsObj {
	c.consumed[call] = true
	args := call.Arguments()
	if len(args) < 1 {
		return nil
	}
	name, err := c.stringLiteral(args[0])
	if err != nil {
		c.addError("Failed to extract milestone step: " + errMessage(err))
		return nil
	}
	return newObj("type", "milestone", "name", name, "stepNameExpr", c.exprTree(args[0]))
}

var approvalOptionKeys = map[string]bool{
	"schema": true, "approvers": true, "expiry": true, "approverScope": true,
}

// extractApprovalStep: the approval policy is read from the literal options.
// `schema` must be an exported module-level const, which the compiled workflow
// refers to by `schemaKey` and generated code imports as `schemaImport`.
func (c *dslCtx) extractApprovalStep(call *ast.Node, outputVar string) *jsObj {
	c.consumed[call] = true
	args := call.Arguments()
	if len(args) < 1 {
		return nil
	}
	reason, err := c.stringLiteral(args[0])
	if err != nil {
		c.addError("Failed to extract approval step: " + errMessage(err))
		return nil
	}
	step := newObj("type", "approval", "reason", reason)
	var expiryExpr, approversExpr = any(jsUndefined), any(jsUndefined)
	extra := map[string]any{}
	hasSchema := false
	if outputVar != "" {
		step.Set("outputVar", outputVar)
	}
	if len(args) > 1 && ast.IsObjectLiteralExpression(args[1]) {
		c.consumed[args[1]] = true
		for _, p := range args[1].Properties() {
			if ast.IsShorthandPropertyAssignment(p) && p.Name().Text() == "schema" {
				hasSchema = true
				c.approvalSchema(step, p.Name())
				continue
			}
			if !ast.IsPropertyAssignment(p) && !ast.IsShorthandPropertyAssignment(p) {
				if c.strict {
					c.addError("The approval option '" + utf16Prefix(tsutil.NodeText(p), 60) + "' is not a 'key: value' or shorthand member, so the graph would ask for the approval without it. Write each option as key: value.")
				}
				continue
			}
			nameNode := p.Name()
			if ast.IsComputedPropertyName(nameNode) {
				if c.strict {
					c.addError(computedKeyMessage("approval option", p, "{ expiry: '48h' }"))
				}
				continue
			}
			key, ok := memberKey(nameNode)
			if !ok {
				key = tsutil.NodeText(nameNode)
			}
			if !approvalOptionKeys[key] {
				if c.strict {
					c.addError("The approval option '" + key + "' is not part of the DSL. Use schema, approvers, expiry or approverScope.")
				}
				continue
			}
			init := nameNode
			if ast.IsPropertyAssignment(p) {
				init = p.Initializer()
			}
			switch key {
			case "schema":
				hasSchema = true
				c.approvalSchema(step, init)
			case "expiry":
				expiryExpr = c.exprTree(init)
				if ast.IsNumericLiteral(init) {
					step.Set("expiry", jsNumber(init.Text()))
				} else if ast.IsStringLiteral(init) {
					step.Set("expiry", init.Text())
				}
			case "approvers":
				approversExpr = c.exprTree(init)
				if ast.IsStringLiteral(init) {
					step.Set("approvers", init.Text())
				}
			case "approverScope":
				extra[key] = c.exprTree(init)
				if ast.IsStringLiteral(init) {
					step.Set("approverScope", init.Text())
				}
			default:
				extra[key] = c.exprTree(init)
			}
		}
	}
	step.Set("stepNameExpr", c.exprTree(args[0]))
	step.Set("approversExpr", approversExpr)
	step.Set("expiryExpr", expiryExpr)
	if e, ok := extra["approverScope"]; ok {
		step.Set("approverScopeExpr", e)
	}
	if c.strict && !hasSchema {
		c.addError("The approval '" + reason + "' has no schema. Pass an exported module-level const, e.g. `schema: Decision` with `export const Decision = z.object({...})`.")
	}
	return step
}

// approvalSchema records where the schema value lives: the module-level const
// it names, exported, so generated code can import it.
func (c *dslCtx) approvalSchema(step *jsObj, expr *ast.Node) {
	c.consumePath(expr)
	key, file, name, ok := c.resolveApprovalSchema(expr)
	if !ok {
		if c.strict {
			c.addError("The approval schema '" + getSourceText(expr) + "' must be an exported module-level const so the compiled workflow can import it, e.g. `export const Decision = z.object({...})`.")
		}
		return
	}
	step.Set("schemaKey", key)
	step.Set("schemaImport", newObj("file", file, "name", name))
}

func (c *dslCtx) resolveApprovalSchema(expr *ast.Node) (key, file, name string, ok bool) {
	for expr != nil && (ast.IsParenthesizedExpression(expr) || ast.IsAsExpression(expr) || ast.IsSatisfiesExpression(expr) || ast.IsNonNullExpression(expr)) {
		expr = expr.Expression()
	}
	if expr == nil || !ast.IsIdentifier(expr) {
		return
	}
	chk := c.s.Checker
	sym := c.s.resolveAlias(chk.GetSymbolAtLocation(expr))
	decl := tsutil.FirstDecl(sym)
	if decl == nil || !ast.IsVariableDeclaration(decl) || !ast.IsIdentifier(decl.Name()) {
		return
	}
	list := decl.Parent
	if list == nil || !ast.IsVariableDeclarationList(list) || list.Flags&ast.NodeFlagsConst == 0 {
		return
	}
	stmt := list.Parent
	if stmt == nil || !ast.IsVariableStatement(stmt) || stmt.Parent == nil || !ast.IsSourceFile(stmt.Parent) {
		return
	}
	sf := stmt.Parent.AsSourceFile()
	modSym := chk.GetSymbolAtLocation(sf.AsNode())
	if modSym == nil {
		modSym = sf.AsNode().Symbol()
	}
	if modSym == nil {
		return
	}
	declSym := chk.GetSymbolAtLocation(decl.Name())
	for _, exp := range chk.GetExportsOfModule(modSym) {
		if c.s.resolveAlias(exp) == declSym {
			name = exp.Name
			break
		}
	}
	if name == "" || name == "default" {
		return
	}
	rel, err := filepath.Rel(c.s.RootDir, sf.FileName())
	if err != nil || strings.HasPrefix(rel, "..") || strings.Contains(rel, "node_modules") {
		return
	}
	rel = filepath.ToSlash(rel)
	file = rel
	key = strings.TrimSuffix(rel, filepath.Ext(rel)) + "#" + name
	return key, file, name, true
}

func (c *dslCtx) extractThrowCancel(stmt *ast.Node) *jsObj {
	if !isThrowCancelException(stmt) {
		return nil
	}
	expr := stmt.Expression()
	var args []*ast.Node
	if ast.IsNewExpression(expr) {
		if list := expr.AsNewExpression().Arguments; list != nil {
			args = list.Nodes
		}
	} else {
		args = expr.Arguments()
	}
	trees := []any{}
	for _, a := range args[:min(len(args), 2)] {
		trees = append(trees, c.exprTree(a))
	}
	return newObj("type", "cancel", "cancelArgs", trees)
}

func parseCondition(expr *ast.Node) *jsObj {
	if ast.IsBinaryExpression(expr) {
		be := expr.AsBinaryExpression()
		switch be.OperatorToken.Kind {
		case ast.KindAmpersandAmpersandToken:
			return newObj("type", "and", "conditions", []*jsObj{parseCondition(be.Left), parseCondition(be.Right)})
		case ast.KindBarBarToken:
			return newObj("type", "or", "conditions", []*jsObj{parseCondition(be.Left), parseCondition(be.Right)})
		}
	}
	if ast.IsParenthesizedExpression(expr) {
		return parseCondition(expr.Expression())
	}
	return newObj("type", "simple", "expression", getSourceText(expr))
}

func (c *dslCtx) extractBranch(stmt *ast.Node) *jsObj {
	branches := []*jsObj{}
	var elseSteps any = jsUndefined
	for current := stmt; current != nil; {
		c.consumed[current] = true
		is := current.AsIfStatement()
		cond := parseCondition(is.Expression)
		condExpr := c.exprTree(is.Expression)
		var steps []*jsObj
		if ast.IsBlock(is.ThenStatement) {
			steps = c.extractSteps(is.ThenStatement, true)
		} else {
			steps = c.extractStepsFromStatement(is.ThenStatement)
		}
		branches = append(branches, newObj("condition", cond, "conditionExpr", condExpr, "steps", steps))
		switch {
		case is.ElseStatement == nil:
			current = nil
		case ast.IsIfStatement(is.ElseStatement):
			current = is.ElseStatement
		default:
			if ast.IsBlock(is.ElseStatement) {
				elseSteps = c.extractSteps(is.ElseStatement, true)
			} else {
				elseSteps = c.extractStepsFromStatement(is.ElseStatement)
			}
			current = nil
		}
	}
	return newObj("type", "branch", "branches", branches, "elseSteps", elseSteps)
}

func (c *dslCtx) extractTry(stmt *ast.Node) *jsObj {
	ts := stmt.AsTryStatement()
	if ts.FinallyBlock != nil || ts.CatchClause == nil {
		return nil
	}
	trySteps := c.extractSteps(ts.TryBlock, true)
	cc := ts.CatchClause.AsCatchClause()
	var errorVar any = jsUndefined
	if decl := cc.VariableDeclaration; decl != nil {
		if !ast.IsIdentifier(decl.Name()) {
			return nil
		}
		name := decl.Name().Text()
		errorVar = name
		prev, had := c.loopVars[name]
		c.loopVars[name] = true
		defer func() {
			if had {
				c.loopVars[name] = prev
			} else {
				delete(c.loopVars, name)
			}
		}()
	}
	catchSteps := c.extractSteps(cc.Block, true)
	return newObj("type", "try", "trySteps", trySteps, "catchSteps", catchSteps, "errorVar", errorVar)
}

func (c *dslCtx) extractStepsFromStatement(stmt *ast.Node) []*jsObj {
	c.depth++
	steps := c.extractCheckedAll(stmt)
	c.depth--
	return steps
}

func (c *dslCtx) extractSwitch(stmt *ast.Node) *jsObj {
	ss := stmt.AsSwitchStatement()
	expression := getSourceText(ss.Expression)
	exprTree := c.exprTree(ss.Expression)
	cases := []*jsObj{}
	var defaultSteps any = jsUndefined
	for _, clause := range ss.CaseBlock.AsCaseBlock().Clauses.Nodes {
		cl := clause.AsCaseOrDefaultClause()
		if clause.Kind == ast.KindCaseClause {
			value, expr := extractCaseValue(cl.Expression)
			steps := c.extractCaseSteps(cl.Statements.Nodes)
			entry := newObj("value", value, "expression", expr, "steps", steps)
			if len(steps) == 0 && len(cl.Statements.Nodes) > 0 {
				entry.Set("breaks", true)
			}
			cases = append(cases, entry)
		} else {
			defaultSteps = c.extractCaseSteps(cl.Statements.Nodes)
		}
	}
	return newObj("type", "switch", "expression", expression, "expr", exprTree, "cases", cases, "defaultSteps", defaultSteps)
}

// extractCaseValue returns (value, expression), each possibly undefined.
func extractCaseValue(expr *ast.Node) (any, any) {
	if v, ok := literalScalar(expr); ok {
		return v, jsUndefined
	}
	return jsUndefined, getSourceText(expr)
}

// literalScalar: a string, numeric, true/false or null literal.
func literalScalar(expr *ast.Node) (any, bool) {
	switch {
	case ast.IsStringLiteral(expr):
		return expr.Text(), true
	case ast.IsNumericLiteral(expr):
		return jsNumber(expr.Text()), true
	case expr.Kind == ast.KindTrueKeyword:
		return true, true
	case expr.Kind == ast.KindFalseKeyword:
		return false, true
	case expr.Kind == ast.KindNullKeyword:
		return nil, true
	}
	return nil, false
}

func (c *dslCtx) extractCaseSteps(stmts []*ast.Node) []*jsObj {
	steps := []*jsObj{}
	c.depth++
	for _, stmt := range stmts {
		if ast.IsBreakStatement(stmt) {
			break
		}
		steps = append(steps, c.extractCheckedAll(stmt)...)
	}
	c.depth--
	return steps
}

// arrowItemPredicate is the shared shape of filter/some/every: a property
// call on a source path whose first argument is an arrow with an identifier
// first parameter and an expression body.
func arrowItemPredicate(call *ast.Node) (sourceVar, itemVar string, cond *jsObj, ok bool) {
	if !ast.IsPropertyAccessExpression(call.Expression()) {
		return
	}
	sourceVar, ok = extractSourcePath(call.Expression().Expression())
	if !ok {
		return
	}
	ok = false
	args := call.Arguments()
	if len(args) == 0 || !ast.IsArrowFunction(args[0]) {
		return
	}
	fn := args[0]
	params := fn.Parameters()
	if len(params) == 0 || !ast.IsIdentifier(params[0].Name()) {
		return
	}
	if ast.IsBlock(fn.Body()) {
		return
	}
	return sourceVar, params[0].Name().Text(), parseCondition(fn.Body()), true
}

func (c *dslCtx) extractArrayFilter(call *ast.Node, outputVar string) *jsObj {
	sourceVar, itemVar, cond, ok := arrowItemPredicate(call)
	if !ok {
		return nil
	}
	return newObj("type", "filter", "sourceVar", sourceVar, "itemVar", itemVar, "condition", cond, "outputVar", outputVar, "expr", c.exprTree(call))
}

func (c *dslCtx) extractArrayPredicate(call *ast.Node, outputVar string) *jsObj {
	mode := propertyCallName(call)
	sourceVar, itemVar, cond, ok := arrowItemPredicate(call)
	if !ok {
		return nil
	}
	return newObj("type", "arrayPredicate", "mode", mode, "sourceVar", sourceVar, "itemVar", itemVar, "condition", cond, "outputVar", outputVar, "expr", c.exprTree(call))
}

// callOf is `await call` or `call`.
func callOf(expr *ast.Node) *ast.Node {
	if ast.IsAwaitExpression(expr) {
		if ast.IsCallExpression(expr.Expression()) {
			return expr.Expression()
		}
		return nil
	}
	if ast.IsCallExpression(expr) {
		return expr
	}
	return nil
}

// extractFanoutBodyStep appends the step a workflow call statement makes and
// reports whether stmt was one.
func (c *dslCtx) extractFanoutBodyStep(stmt *ast.Node, body *[]*jsObj) bool {
	c.consumed[stmt] = true
	if ast.IsVariableStatement(stmt) {
		_, decls := declarations(stmt)
		if len(decls) != 1 {
			return false
		}
		decl := decls[0]
		call := awaitedCall(decl.Initializer())
		if call == nil || (!isWorkflowDoCall(call) && !isScenarioStepCall(call) && !isWorkflowWaitForCall(call)) || !ast.IsIdentifier(decl.Name()) {
			return false
		}
		var varName any = jsUndefined
		if ast.IsIdentifier(decl.Name()) {
			key := c.declKey(decl)
			if c.armKeys != nil {
				// The arms of a parallel body bind one result: they share a key.
				if shared, ok := c.armKeys[decl.Name().Text()]; ok {
					c.bindings.keys[decl], key = shared, shared
				} else {
					c.armKeys[decl.Name().Text()] = key
				}
			}
			varName = key
		}
		var step *jsObj
		if isScenarioStepCall(call) {
			step = c.extractScenarioStep(call, varName)
		} else if isWorkflowWaitForCall(call) {
			step = c.extractWaitForStep(call, varName)
		} else {
			step = c.extractRpcStep(call, varName)
		}
		if step == nil {
			return false
		}
		if name, ok := varName.(string); ok {
			c.touchType(decl)
			c.markOutput(name)
		}
		*body = append(*body, step)
		return true
	}
	if !ast.IsExpressionStatement(stmt) && !ast.IsReturnStatement(stmt) {
		return false
	}
	expr := stmt.Expression()
	if expr == nil {
		return false
	}
	call := callOf(expr)
	if call == nil {
		return false
	}
	var st *jsObj
	switch {
	case isWorkflowSleepCall(call):
		st = c.extractSleepStep(call)
	case isWorkflowSuspendCall(call):
		st = c.extractSuspendStep(call)
	case isWorkflowMilestoneCall(call):
		st = c.extractMilestoneStep(call)
	case isScenarioStepCall(call):
		st = c.extractScenarioStep(call, jsUndefined)
	case isWorkflowDoCall(call):
		st = c.extractRpcStep(call, jsUndefined)
	case isWorkflowWaitForCall(call):
		st = c.extractWaitForStep(call, jsUndefined)
	}
	if st == nil {
		return false
	}
	*body = append(*body, st)
	return true
}

// extractLoopBodyStatement extracts one statement of a sequential loop body:
// a workflow call, or anything a top-level statement may be.
func (c *dslCtx) extractLoopBodyStatement(stmt *ast.Node, body *[]*jsObj) {
	errsBefore := len(*c.errors)
	if c.extractFanoutBodyStep(stmt, body) {
		return
	}
	if !c.strict || len(*c.errors) != errsBefore {
		return
	}
	c.depth++
	*body = append(*body, c.extractCheckedAll(stmt)...)
	c.depth--
}

func (c *dslCtx) extractParallelFanout(call *ast.Node) *jsObj {
	c.consumed[call] = true
	step, why := c.matchParallelFanout(call)
	if step == nil && c.strict && why != "" {
		c.addError("The parallel fanout '" + utf16Prefix(tsutil.NodeText(call), 60) + "' could not be expressed in a DSL workflow, " +
			"so it would be silently dropped from the graph: " + why)
	}
	return step
}

func (c *dslCtx) matchParallelFanout(call *ast.Node) (*jsObj, string) {
	mapCall := call.Arguments()[0]
	if !ast.IsCallExpression(mapCall) || !ast.IsPropertyAccessExpression(mapCall.Expression()) {
		return nil, "Promise.all needs 'items.map(...)' as its argument."
	}
	sourceVar, ok := extractSourcePath(mapCall.Expression().Expression())
	if !ok {
		return nil, "the array being mapped must be a data array (an identifier or field like 'data.items'), not a computed expression or a call such as 'items.filter(...).map(...)'. Compute it in a step first."
	}
	margs := mapCall.Arguments()
	if len(margs) == 0 || !ast.IsArrowFunction(margs[0]) {
		return nil, "the map callback must be an inline arrow function."
	}
	mapFn := margs[0]
	c.consumed[mapCall] = true
	c.consumed[mapFn] = true
	mapFn.ForEachChild(func(n *ast.Node) bool {
		if n.Kind == ast.KindAsyncKeyword {
			c.consumed[n] = true
		}
		return false
	})
	params := mapFn.Parameters()
	if len(params) > 2 {
		return nil, "the map callback can only bind the item and its index."
	}
	if len(params) == 0 || !ast.IsIdentifier(params[0].Name()) {
		return nil, "the map callback must take the item as a plain identifier parameter (no destructuring)."
	}
	itemVar := params[0].Name().Text()
	child := c.child(itemVar)
	var indexVar any = jsUndefined
	if len(params) > 1 {
		if !ast.IsIdentifier(params[1].Name()) {
			return nil, "the map callback must take the index as a plain identifier parameter (no destructuring)."
		}
		child.loopVars[params[1].Name().Text()] = true
		indexVar = params[1].Name().Text()
	}
	body := []*jsObj{}
	after := []*jsObj{}
	var resultVar, itemResult any = jsUndefined, jsUndefined
	errsBefore := len(*c.errors)
	fb := mapFn.Body()
	if c.strict {
		if d := firstDestructuring(fb); d != nil {
			c.addError("The parallel loop body '" + utf16Prefix(getSourceText(fb), 60) + "' destructures '" + utf16Prefix(tsutil.NodeText(d), 60) + "'. A parallel body binds its one step result to a name: write `const result = await workflow.do(...)` and read `result.x`.")
			return nil, ""
		}
	}
	if ast.IsBlock(fb) {
		bad := false
		returned := false
		for _, stmt := range fb.Statements() {
			c.consumed[stmt] = true
			if !c.strict {
				child.extractFanoutBodyStep(stmt, &body)
				continue
			}
			if returned {
				bad = true
				continue
			}
			if len(body) == 0 {
				if child.extractFanoutBodyStep(stmt, &body) {
					if ast.IsVariableStatement(stmt) {
						_, decls := declarations(stmt)
						resultVar = child.declKey(decls[0])
					}
					continue
				}
				if ast.IsIfStatement(stmt) || ast.IsSwitchStatement(stmt) {
					picked, name, ok := child.extractFanoutArms(stmt)
					if ok {
						body = append(body, picked)
						resultVar = name
						continue
					}
					if len(*c.errors) == errsBefore {
						c.addParallelBodyError(fb)
					}
				}
				bad = true
				continue
			}
			switch {
			case ast.IsReturnStatement(stmt) && (stmt.Expression() == nil || !containsWorkflowCall(stmt.Expression())):
				returned = true
				if stmt.Expression() != nil {
					itemResult = child.exprTree(stmt.Expression())
				}
				continue
			case ast.IsExpressionStatement(stmt):
				if st, ok := child.extractStateUpdate(stmt.Expression()); ok {
					after = append(after, st)
					continue
				}
			}
			bad = true
		}
		if c.strict && (bad || len(body) > 1) && len(body) > 0 && len(*c.errors) == errsBefore {
			c.addParallelBodyError(fb)
		}
	} else if doCall := callOf(fb); doCall != nil {
		if isScenarioStepCall(doCall) {
			if st := child.extractScenarioStep(doCall, jsUndefined); st != nil {
				body = append(body, st)
			}
		} else if isWorkflowDoCall(doCall) {
			if st := child.extractRpcStep(doCall, jsUndefined); st != nil {
				body = append(body, st)
			}
		} else if isWorkflowWaitForCall(doCall) {
			if st := child.extractWaitForStep(doCall, jsUndefined); st != nil {
				body = append(body, st)
			}
		}
	}
	for _, st := range fanoutBodySteps(body) {
		if t, _ := st.Str("type"); t == "waitFor" {
			c.addError("The parallel loop body '" + utf16Prefix(getSourceText(fb), 60) + "' calls workflow.waitFor, which is not supported inside a parallel loop. " +
				"Use a sequential for..of loop, or move the wait into a child workflow and call it once per item.")
			return nil, ""
		}
	}
	if len(*c.errors) != errsBefore {
		return nil, ""
	}
	if len(body) == 0 {
		return nil, "the map callback contains no 'workflow.do' call the DSL can model. Move work that is not a flat list of steps into a pikku function."
	}
	return newObj("type", "fanout", "sourceVar", sourceVar, "itemVar", itemVar, "mode", "parallel", "body", body,
		"sourceExpr", c.exprTree(mapCall.Expression().Expression()), "indexVar", indexVar,
		"resultVar", resultVar, "after", orUndef(after, len(after) > 0), "itemResultExpr", itemResult), ""
}

// firstDestructuring is the first variable declaration in body that
// destructures, outside nested functions.
func firstDestructuring(body *ast.Node) *ast.Node {
	var found *ast.Node
	var visit func(n *ast.Node)
	visit = func(n *ast.Node) {
		if found != nil || tsutil.IsFunctionLike(n) {
			return
		}
		if ast.IsVariableDeclaration(n) && !ast.IsIdentifier(n.Name()) {
			found = n
			return
		}
		n.ForEachChild(func(ch *ast.Node) bool { visit(ch); return false })
	}
	if ast.IsBlock(body) {
		for _, st := range body.Statements() {
			visit(st)
		}
	}
	return found
}

// fanoutBodySteps flattens the arms of a parallel body that picks its step with
// a branch or switch.
func fanoutBodySteps(body []*jsObj) []*jsObj {
	out := []*jsObj{}
	for _, st := range body {
		switch t, _ := st.Str("type"); t {
		case "branch":
			for _, b := range st.Steps("branches") {
				out = append(out, b.Steps("steps")...)
			}
			out = append(out, st.Steps("elseSteps")...)
		case "switch":
			for _, cs := range st.Steps("cases") {
				out = append(out, cs.Steps("steps")...)
			}
			out = append(out, st.Steps("defaultSteps")...)
		default:
			out = append(out, st)
		}
	}
	return out
}

// fanoutArm extracts one arm of a parallel body's if/switch: nothing, or one
// step optionally bound to a const. bound is the name the step result binds.
func (c *dslCtx) fanoutArm(stmts []*ast.Node, isSwitch bool) (steps []*jsObj, bound string, ok bool) {
	steps = []*jsObj{}
	for _, stmt := range stmts {
		if ast.IsBlock(stmt) {
			inner, name, innerOk := c.fanoutArm(stmt.Statements(), isSwitch)
			if !innerOk || len(steps)+len(inner) > 1 {
				return nil, "", false
			}
			steps, bound = append(steps, inner...), name
			continue
		}
		if isSwitch && ast.IsBreakStatement(stmt) {
			break
		}
		if len(steps) > 0 || !c.extractFanoutBodyStep(stmt, &steps) {
			return nil, "", false
		}
		if ast.IsVariableStatement(stmt) {
			_, decls := declarations(stmt)
			if ast.IsIdentifier(decls[0].Name()) {
				bound = c.declKey(decls[0])
			}
		}
	}
	return steps, bound, true
}

// extractFanoutArms is a parallel body whose one step is picked by an if/else
// or a switch: every arm holds one step or nothing.
func (c *dslCtx) extractFanoutArms(stmt *ast.Node) (*jsObj, any, bool) {
	var bound any = jsUndefined
	errsBefore := len(*c.errors)
	c.armKeys = map[string]string{}
	defer func() { c.armKeys = nil }()
	armOf := func(stmts []*ast.Node, isSwitch bool) ([]*jsObj, bool) {
		steps, name, ok := c.fanoutArm(stmts, isSwitch)
		if !ok {
			return nil, false
		}
		if name != "" {
			if prev, has := bound.(string); has && prev != name {
				c.addError("The parallel loop body '" + utf16Prefix(getSourceText(stmt), 60) + "' binds the step result to '" + prev + "' in one arm and '" + name +
					"' in another: a parallel body has one result, so every arm that binds it must use the same name.")
				return nil, false
			}
			bound = name
		}
		return steps, true
	}
	if ast.IsSwitchStatement(stmt) {
		ss := stmt.AsSwitchStatement()
		cases := []*jsObj{}
		var defaultSteps any = jsUndefined
		for _, clause := range ss.CaseBlock.AsCaseBlock().Clauses.Nodes {
			cl := clause.AsCaseOrDefaultClause()
			steps, ok := armOf(cl.Statements.Nodes, true)
			if !ok {
				return nil, nil, false
			}
			if clause.Kind == ast.KindCaseClause {
				value, expr := extractCaseValue(cl.Expression)
				cases = append(cases, newObj("value", value, "expression", expr, "steps", steps))
			} else {
				defaultSteps = steps
			}
		}
		return newObj("type", "switch", "expression", getSourceText(ss.Expression), "expr", c.exprTree(ss.Expression), "cases", cases, "defaultSteps", defaultSteps), bound, len(*c.errors) == errsBefore
	}
	branches := []*jsObj{}
	var elseSteps any = jsUndefined
	for current := stmt; current != nil; {
		c.consumed[current] = true
		is := current.AsIfStatement()
		steps, ok := armOf([]*ast.Node{is.ThenStatement}, false)
		if !ok || len(steps) == 0 {
			return nil, nil, false
		}
		branches = append(branches, newObj("condition", parseCondition(is.Expression), "conditionExpr", c.exprTree(is.Expression), "steps", steps))
		switch {
		case is.ElseStatement == nil:
			current = nil
		case ast.IsIfStatement(is.ElseStatement):
			current = is.ElseStatement
		default:
			steps, ok := armOf([]*ast.Node{is.ElseStatement}, false)
			if !ok {
				return nil, nil, false
			}
			elseSteps = steps
			current = nil
		}
	}
	return newObj("type", "branch", "branches", branches, "elseSteps", elseSteps), bound, len(*c.errors) == errsBefore
}

func (c *dslCtx) extractParallelGroup(call *ast.Node) *jsObj {
	c.consumed[call] = true
	args := call.Arguments()
	if len(args) == 0 || !ast.IsArrayLiteralExpression(args[0]) {
		return nil
	}
	c.consumed[args[0]] = true
	children := []*jsObj{}
	for _, el := range args[0].Elements() {
		errsBefore := len(*c.errors)
		var st *jsObj
		if ast.IsCallExpression(el) {
			if isScenarioStepCall(el) {
				st = c.extractScenarioStep(el, jsUndefined)
			} else if isWorkflowDoCall(el) {
				st = c.extractRpcStep(el, jsUndefined)
			}
		}
		if st != nil {
			children = append(children, st)
		} else if c.strict && len(*c.errors) == errsBefore {
			c.addError("The Promise.all member '" + describeStatement(el) + "' is not represented in the workflow graph, so it would be silently dropped. A Promise.all list may only hold workflow.do steps.")
		}
	}
	if len(children) == 0 {
		return nil
	}
	return newObj("type", "parallel", "children", children)
}

func containsWorkflowCall(n *ast.Node) bool {
	found := false
	var visit func(x *ast.Node)
	visit = func(x *ast.Node) {
		if found {
			return
		}
		if ast.IsCallExpression(x) {
			if isWorkflowDoCall(x) || isScenarioStepCall(x) || isWorkflowSleepCall(x) ||
				isWorkflowSuspendCall(x) || isWorkflowApprovalCall(x) || isWorkflowExpectEventuallyCall(x) {
				found = true
				return
			}
		}
		x.ForEachChild(func(ch *ast.Node) bool { visit(ch); return false })
	}
	visit(n)
	return found
}

// sleepTimeBetween reads a `timeBetween` from an `await workflow.sleep(...)`
// expression statement; ok is false when the statement is not one or its
// duration does not resolve.
func (c *dslCtx) sleepTimeBetween(stmt *ast.Node) (string, bool) {
	if !ast.IsExpressionStatement(stmt) {
		return "", false
	}
	call := awaitedCall(stmt.Expression())
	if call == nil || !isWorkflowSleepCall(call) {
		return "", false
	}
	args := call.Arguments()
	if len(args) < 2 {
		return "", false
	}
	if v, ok := extractNumberLiteral(args[1]); ok {
		c.consumed[args[1]] = true
		return string(jsjson.MustMarshal(v)) + "ms", true
	}
	return c.exactString(args[1])
}

func (c *dslCtx) extractSequentialFanout(stmt *ast.Node, reason *string) *jsObj {
	if !isSequentialFanout(stmt) {
		return nil
	}
	itemVar, sourceVar, ok := extractForOfVariable(stmt)
	if !ok {
		return nil
	}
	loopBody := stmt.AsForInOrOfStatement().Statement
	bodyStatements := []*ast.Node{loopBody}
	if ast.IsBlock(loopBody) {
		bodyStatements = loopBody.Statements()
	}
	body := []*jsObj{}
	var timeBetween any = jsUndefined
	child := c.child(itemVar)
	for _, st := range bodyStatements {
		child.extractLoopBodyStatement(st, &body)
		if v, ok := c.sleepTimeBetween(st); ok {
			timeBetween = v
		}
		if ast.IsIfStatement(st) {
			if then := st.AsIfStatement().ThenStatement; ast.IsBlock(then) {
				for _, ts := range then.Statements() {
					if v, ok := c.sleepTimeBetween(ts); ok {
						timeBetween = v
					}
				}
			}
		}
	}
	if len(body) == 0 && c.strict {
		*reason = "its body contains no statement the DSL can model."
		return nil
	}
	if len(body) == 0 {
		branching := false
		for _, st := range bodyStatements {
			if ast.IsIfStatement(st) || ast.IsSwitchStatement(st) {
				branching = true
			}
		}
		if branching {
			*reason = "its body only calls 'workflow.do' inside an if/switch, and a DSL fanout body is a flat list of steps with no branch member — the DSL cannot express a per-item condition. Lift the condition out of the loop, or move it into a pikku function."
		} else {
			*reason = "its body contains no 'workflow.do' call the DSL can model. Move a loop that does other work into a pikku function."
		}
		return nil
	}
	return newObj("type", "fanout", "sourceVar", sourceVar, "itemVar", itemVar, "mode", "sequential", "body", body, "timeBetween", timeBetween,
		"sourceExpr", c.exprTree(stmt.AsForInOrOfStatement().Expression))
}

func (c *dslCtx) extractOutputBinding(expr *ast.Node) *jsObj {
	if a, ok := c.aliasOf(expr); ok {
		if src := a.inputSource(); src != nil {
			return src
		}
		return newObj("from", "expression", "expression", getSourceText(expr))
	}
	if ast.IsPropertyAccessExpression(expr) {
		if _, ok := c.aliasOf(expr.Expression()); ok {
			return newObj("from", "expression", "expression", getSourceText(expr))
		}
	}
	if ast.IsPropertyAccessExpression(expr) {
		propPath := expr.Name().Text()
		// TS compares a null objName to a null inputParamName, so a non-identifier
		// receiver in a workflow without an input parameter reads as input.
		if !ast.IsIdentifier(expr.Expression()) && c.inputParamName == nil {
			return newObj("from", "input", "path", propPath)
		}
		if ast.IsIdentifier(expr.Expression()) {
			objName := c.keyOf(expr.Expression())
			if c.outputVars[objName] {
				return newObj("from", "outputVar", "name", objName, "path", propPath)
			}
			if c.isStateVar(objName) {
				return newObj("from", "stateVar", "name", objName, "path", propPath)
			}
			if c.isInputParam(objName) {
				return newObj("from", "input", "path", propPath)
			}
		}
	}
	if ast.IsIdentifier(expr) {
		name := c.keyOf(expr)
		if c.outputVars[name] {
			return newObj("from", "outputVar", "name", name)
		}
		if c.isStateVar(name) {
			return newObj("from", "stateVar", "name", name)
		}
		if c.isInputParam(name) {
			return newObj("from", "input", "path", name)
		}
	}
	if v, ok := literalScalar(expr); ok {
		return newObj("from", "literal", "value", v)
	}
	return newObj("from", "expression", "expression", getSourceText(expr))
}

func (c *dslCtx) extractReturn(stmt *ast.Node) *jsObj {
	expr := stmt.Expression()
	if expr == nil {
		return nil
	}
	if call := callOf(expr); call != nil {
		if isWorkflowDoCall(call) {
			step := c.extractRpcStep(call, jsUndefined)
			if step != nil {
				step.Set("returns", true)
			}
			return step
		}
		if isWorkflowSleepCall(call) {
			return c.extractSleepStep(call)
		}
	}
	outputExpr := c.exprTree(expr)
	if ast.IsIdentifier(expr) {
		name := c.keyOf(expr)
		if c.outputVars[name] || c.isStateVar(name) {
			return newObj("type", "return", "outputs", newObj(), "spread", []string{name}, "outputExpr", outputExpr)
		}
		return newObj("type", "return", "outputs", newObj(), "outputExpr", outputExpr)
	}
	if !ast.IsObjectLiteralExpression(expr) {
		return newObj("type", "return", "outputs", newObj(), "outputExpr", outputExpr)
	}
	outputs := newObj()
	spread := []string{}
	for _, p := range expr.Properties() {
		switch {
		case ast.IsPropertyAssignment(p) || ast.IsShorthandPropertyAssignment(p):
			if !ast.IsIdentifier(p.Name()) {
				continue
			}
			propName := p.Name().Text()
			var binding *jsObj
			if _, ok := c.aliasOf(p.Name()); ok && ast.IsShorthandPropertyAssignment(p) {
				binding = c.extractOutputBinding(p.Name())
			} else if ast.IsShorthandPropertyAssignment(p) {
				key := c.keyOf(p.Name())
				switch {
				case c.outputVars[key]:
					binding = newObj("from", "outputVar", "name", key)
				case c.isStateVar(key):
					binding = newObj("from", "stateVar", "name", key)
				default:
					binding = newObj("from", "input", "path", propName)
				}
			} else {
				binding = c.extractOutputBinding(p.Initializer())
			}
			outputs.Set(propName, binding)
		case ast.IsSpreadAssignment(p) && ast.IsIdentifier(p.Expression()):
			spread = append(spread, p.Expression().Text())
		}
	}
	ret := newObj("type", "return", "outputs", outputs, "outputExpr", outputExpr)
	if len(spread) > 0 {
		ret.Set("spread", spread)
	}
	return ret
}

// extractInputSources returns a jsObj of input sources, "passthrough" or
// undefined.
func (c *dslCtx) extractInputSources(n *ast.Node) any {
	if ast.IsIdentifier(n) && (c.isInputParam(n.Text()) || c.outputVars[c.keyOf(n)]) {
		return "passthrough"
	}
	if !ast.IsObjectLiteralExpression(n) {
		return jsUndefined
	}
	inputs := newObj()
	for _, p := range n.Properties() {
		if !ast.IsPropertyAssignment(p) && !ast.IsShorthandPropertyAssignment(p) {
			continue
		}
		if !ast.IsIdentifier(p.Name()) {
			continue
		}
		propName := p.Name().Text()
		var source *jsObj
		if a, ok := c.aliasOf(p.Name()); ok && ast.IsShorthandPropertyAssignment(p) {
			source = a.inputSource()
		} else if ast.IsShorthandPropertyAssignment(p) {
			key := c.keyOf(p.Name())
			switch {
			case c.loopVars[propName]:
				source = newObj("from", "item", "path", propName)
			case c.outputVars[key]:
				source = newObj("from", "outputVar", "name", key)
			case c.isStateVar(key):
				source = newObj("from", "stateVar", "name", key)
			default:
				if v, ok := c.resolveConstantValue(p.Name()); ok {
					source = newObj("from", "literal", "value", v)
				} else {
					source = newObj("from", "input", "path", propName)
				}
			}
		} else {
			source = c.extractInputSource(p.Initializer())
		}
		if source != nil {
			inputs.Set(propName, source)
		}
	}
	if inputs.DefinedLen() == 0 {
		return jsUndefined
	}
	return inputs
}

func inputSourceToInlineValue(src *jsObj) any {
	from, _ := src.Str("from")
	switch from {
	case "literal":
		return src.Get("value")
	case "input":
		return newObj("$ref", "trigger", "path", src.Get("path"))
	case "outputVar":
		return newObj("$ref", src.Get("name"), "path", src.Get("path"))
	case "item":
		return newObj("$ref", "$item", "path", src.Get("path"))
	case "template":
		exprs := src.Get("expressions").([]*jsObj)
		vals := make([]any, len(exprs))
		for i, e := range exprs {
			vals[i] = inputSourceToInlineValue(e)
		}
		return newObj("$template", newObj("parts", src.Get("parts"), "expressions", vals))
	}
	return jsUndefined
}

func (c *dslCtx) extractInputSource(n *ast.Node) *jsObj {
	if a, ok := c.aliasOf(n); ok {
		return a.inputSource()
	}
	if ast.IsPropertyAccessExpression(n) {
		if _, ok := c.aliasOf(n.Expression()); ok {
			return nil
		}
	}
	if ast.IsPropertyAccessExpression(n) && ast.IsIdentifier(n.Expression()) {
		objName := n.Expression().Text()
		objKey := c.keyOf(n.Expression())
		propName := n.Name().Text()
		if c.isInputParam(objName) {
			return newObj("from", "input", "path", propName)
		}
		if c.loopVars[objName] {
			return newObj("from", "item", "path", propName)
		}
		if c.outputVars[objKey] {
			return newObj("from", "outputVar", "name", objKey, "path", propName)
		}
		if c.isStateVar(objKey) {
			return newObj("from", "stateVar", "name", objKey, "path", propName)
		}
	}
	if ast.IsIdentifier(n) {
		name := n.Text()
		key := c.keyOf(n)
		if c.loopVars[name] {
			return newObj("from", "item", "path", name)
		}
		if c.outputVars[key] {
			return newObj("from", "outputVar", "name", key)
		}
		if c.isStateVar(key) {
			return newObj("from", "stateVar", "name", key)
		}
		if v, ok := c.resolveConstantValue(n); ok {
			return newObj("from", "literal", "value", v)
		}
		return newObj("from", "input", "path", name)
	}
	if v, ok := literalScalar(n); ok {
		return newObj("from", "literal", "value", v)
	}
	if ast.IsObjectLiteralExpression(n) {
		obj := newObj()
		for _, p := range n.Properties() {
			if ast.IsPropertyAssignment(p) && ast.IsIdentifier(p.Name()) {
				if src := c.extractInputSource(p.Initializer()); src != nil {
					obj.Set(p.Name().Text(), inputSourceToInlineValue(src))
				}
			}
		}
		return newObj("from", "literal", "value", obj)
	}
	if ast.IsArrayLiteralExpression(n) {
		arr := []any{}
		for _, el := range n.Elements() {
			if src := c.extractInputSource(el); src != nil {
				arr = append(arr, inputSourceToInlineValue(src))
			}
		}
		return newObj("from", "literal", "value", arr)
	}
	if ast.IsNoSubstitutionTemplateLiteral(n) {
		return newObj("from", "literal", "value", n.Text())
	}
	if ast.IsTemplateExpression(n) {
		te := n.AsTemplateExpression()
		parts := []string{te.Head.Text()}
		exprs := []*jsObj{}
		for _, span := range te.TemplateSpans.Nodes {
			sp := span.AsTemplateSpan()
			if src := c.extractInputSource(sp.Expression); src != nil {
				exprs = append(exprs, src)
			} else {
				exprs = append(exprs, newObj("from", "literal", "value", getSourceText(sp.Expression)))
			}
			parts = append(parts, sp.Literal.Text())
		}
		return newObj("from", "template", "parts", parts, "expressions", exprs)
	}
	return nil
}

// resolveConstantValue resolves an identifier naming a `const` with a fully
// literal initializer to that value.
func (c *dslCtx) resolveConstantValue(id *ast.Node) (any, bool) {
	sym := c.s.Checker.GetSymbolAtLocation(id)
	if sym == nil {
		return nil, false
	}
	decl := sym.ValueDeclaration
	if decl == nil && len(sym.Declarations) > 0 {
		decl = sym.Declarations[0]
	}
	if decl == nil || !ast.IsVariableDeclaration(decl) {
		return nil, false
	}
	list := decl.Parent
	if list == nil || !ast.IsVariableDeclarationList(list) || list.Flags&ast.NodeFlagsConst == 0 {
		return nil, false
	}
	if decl.Initializer() == nil {
		return nil, false
	}
	return extractLiteralValue(decl.Initializer())
}

// extractLiteralValue returns the JS value of a literal expression (null is
// Go nil), or ok=false for undefined.
func extractLiteralValue(expr *ast.Node) (any, bool) {
	if v, ok := literalScalar(expr); ok {
		return v, true
	}
	if ast.IsArrayLiteralExpression(expr) {
		vals := []any{}
		for _, el := range expr.Elements() {
			v, ok := extractLiteralValue(el)
			if !ok {
				return nil, false
			}
			vals = append(vals, v)
		}
		return vals, true
	}
	if ast.IsObjectLiteralExpression(expr) {
		obj := newObj()
		for _, p := range expr.Properties() {
			if !ast.IsPropertyAssignment(p) || !ast.IsIdentifier(p.Name()) {
				return nil, false
			}
			v, ok := extractLiteralValue(p.Initializer())
			if !ok {
				return nil, false
			}
			obj.Set(p.Name().Text(), v)
		}
		return obj, true
	}
	return nil, false
}

func (s *Context) inferSimpleType(t *checker.Type) string {
	switch {
	case t.Flags()&checker.TypeFlagsStringLiteral != 0:
		return "string"
	case t.Flags()&checker.TypeFlagsNumberLiteral != 0:
		return "number"
	case t.Flags()&checker.TypeFlagsBooleanLiteral != 0:
		return "boolean"
	}
	typeStr := s.typeToString(t)
	switch {
	case typeStr == "string", typeStr == "number", typeStr == "boolean":
		return typeStr
	case strings.HasSuffix(typeStr, "[]") || strings.HasPrefix(typeStr, "Array<"):
		return "array"
	}
	return "object"
}

// touchType asks the checker for a node's type and drops the answer. The TS
// extractor records every step output's type (outputVars, arrayVars) and never
// reads it back, so the port keeps no type; but the lookup decides when the
// checker first creates the literal types in it, and union members print, and
// so become schema enums, in that creation order (tsutil.TypeToString).
func (c *dslCtx) touchType(n *ast.Node) {
	c.s.Checker.GetTypeAtLocation(n)
}

func (c *dslCtx) addParallelBodyError(body *ast.Node) {
	c.addError("The parallel loop body '" + utf16Prefix(getSourceText(body), 60) + "' has more than one step: a parallel body may run one step per item. " +
		"Move the body into a child workflow and call it once per item.")
}

func withoutDerived(errs []dslValidationError) []dslValidationError {
	kept := []dslValidationError{}
	for _, e := range errs {
		if !e.derived {
			kept = append(kept, e)
		}
	}
	return kept
}

// extractFail is `throw new Name(message)`: the run fails with that error.
func (c *dslCtx) extractFail(stmt *ast.Node) *jsObj {
	expr := specStrip(stmt.Expression())
	if expr == nil || !ast.IsNewExpression(expr) || !ast.IsIdentifier(expr.Expression()) {
		return nil
	}
	var messageExpr any = jsUndefined
	if l := expr.AsNewExpression().Arguments; l != nil && len(l.Nodes) > 0 {
		messageExpr = c.exprTree(l.Nodes[0])
	}
	return newObj("type", "fail", "errorName", expr.Expression().Text(), "messageExpr", messageExpr)
}
