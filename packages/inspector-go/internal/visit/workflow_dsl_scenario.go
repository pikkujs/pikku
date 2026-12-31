package visit

import (
	"github.com/microsoft/typescript-go/shim/ast"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// The scenario calls a compiled scenario body adds to the workflow DSL:
// expectError, expectService, expectScore, runScheduledTask, and the options
// `{ virtualUser }` every scenario call takes. Each compiles to a step that
// carries a `wireCall`: the name of a method of the run's wire and its
// arguments as expression trees. The graph holds them as `wireCall` nodes the
// interpreter calls without knowing what they do.

// scenarioWireMethods is the allowlist of wire methods a scenario may call: the
// scenario API. Nothing else compiles to a wireCall.
var scenarioWireMethods = map[string]bool{
	"do": true, "given": true, "when": true, "then": true, "expectEventually": true,
	"expectError": true, "expectService": true, "expectScore": true,
	"runScheduledTask": true, "setContext": true,
}

// wireCall is the `wireCall` of a step: `wire[method](...args, options)`. A
// method outside the allowlist cannot be written by the extractor.
func wireCall(method string, args []any, options any) *jsObj {
	if !scenarioWireMethods[method] {
		panic("wireCall: '" + method + "' is not a scenario wire method")
	}
	return newObj("method", method, "args", args, "options", options)
}

// scenarioOptionsTree is the options of a scenario call as one expression tree:
// `virtualUser` as the literal name of the virtual user it resolved to, every
// other option as the tree of its value. Undefined when the call has none.
func (c *dslCtx) scenarioOptionsTree(opt *ast.Node, vu any) any {
	if opt == nil || len(opt.Properties()) == 0 {
		return jsUndefined
	}
	out := []any{"obj"}
	for _, p := range opt.Properties() {
		switch {
		case ast.IsShorthandPropertyAssignment(p):
			if !isUndefined(vu) {
				out = append(out, []any{"virtualUser", vu})
			}
		case ast.IsPropertyAssignment(p) && isPropKey(p.Name(), "virtualUser"):
			if !isUndefined(vu) {
				out = append(out, []any{"virtualUser", vu})
			}
		case ast.IsPropertyAssignment(p):
			if key, ok := memberKey(p.Name()); ok {
				out = append(out, []any{key, c.exprTree(p.Initializer())})
			}
		}
	}
	return out
}

// positional keeps an argument's place when a later one is given: an absent
// input is `undefined`.
func positional(tree any) any {
	if isUndefined(tree) {
		return []any{"undef"}
	}
	return tree
}

// scenarioOptionKeys is the options each scenario call accepts; any other key
// is refused rather than dropped from the graph.
var scenarioOptionKeys = map[string][]string{
	"do":               {"virtualUser", "description", "retries", "retryDelay"},
	"given":            {"virtualUser", "description", "retries", "retryDelay"},
	"when":             {"virtualUser", "description", "retries", "retryDelay"},
	"then":             {"virtualUser", "description", "retries", "retryDelay"},
	"expectEventually": {"virtualUser", "within", "interval", "retries", "retryDelay"},
	"expectError":      {"virtualUser", "matches", "retries", "retryDelay"},
	"expectService":    {"virtualUser", "calledWith", "times", "retries", "retryDelay"},
	"expectScore":      {"virtualUser", "atLeast", "atMost", "reference", "retries", "retryDelay"},
}

// scenarioOptionsIndex is where each scenario call takes its options.
var scenarioOptionsIndex = map[string]int{
	"do": 3, "given": 3, "when": 3, "then": 3,
	"expectEventually": 4, "expectError": 3, "expectService": 2, "expectScore": 3,
}

func isScenarioExpectStep(call *ast.Node) string {
	switch m := wireMethod(call); m {
	case "expectError", "expectService", "expectScore":
		return m
	}
	return ""
}

func isScenarioRunScheduledTask(call *ast.Node) bool { return wireMethod(call) == "runScheduledTask" }

// scenarioOptions returns the options object literal of a scenario call, or nil
// when there is none. A scenario compiles under the DSL rules, so options that
// are not a literal object, or carry a key the call does not take, are errors.
func (c *dslCtx) scenarioOptions(call *ast.Node, method string) *ast.Node {
	if !c.scenario {
		return nil
	}
	args := call.Arguments()
	idx := scenarioOptionsIndex[method]
	if len(args) <= idx {
		return nil
	}
	opt := specStrip(args[idx])
	if !ast.IsObjectLiteralExpression(opt) {
		c.addError("The options of '" + method + "' must be an object literal, so the graph can read them.")
		return nil
	}
	c.consumed[opt] = true
	allowed := map[string]bool{}
	for _, k := range scenarioOptionKeys[method] {
		allowed[k] = true
	}
	for _, p := range opt.Properties() {
		shorthandVirtualUser := ast.IsShorthandPropertyAssignment(p) && p.Name().Text() == "virtualUser"
		if !shorthandVirtualUser && (!ast.IsPropertyAssignment(p) || !(ast.IsIdentifier(p.Name()) || ast.IsStringLiteral(p.Name())) || !allowed[p.Name().Text()]) {
			c.addError("The option '" + specText(p) + "' of '" + method + "' is not part of the scenario DSL. Use " + joinKeys(scenarioOptionKeys[method]) + ".")
		}
	}
	return opt
}

func joinKeys(keys []string) string {
	out := ""
	for i, k := range keys {
		switch {
		case i == 0:
			out = k
		case i == len(keys)-1:
			out += " or " + k
		default:
			out += ", " + k
		}
	}
	return out
}

// virtualUserOption is the name of the virtual user a call runs as. In a
// scenario a `virtualUser` that is not `virtualUsers.x` (the scenario's own
// binding) or a name taken from it is an error: the call would otherwise run as
// nobody, or as whoever a lookalike names.
func (c *dslCtx) virtualUserOption(opt *ast.Node) any {
	if !c.scenario {
		if opt != nil && ast.IsObjectLiteralExpression(opt) {
			for _, p := range opt.Properties() {
				if (ast.IsPropertyAssignment(p) || ast.IsShorthandPropertyAssignment(p)) && isPropKey(p.Name(), "virtualUser") {
					c.addError("The step option 'virtualUser' can't be expressed in a DSL workflow: virtual users belong to pikkuScenario, and a graph step would run without it. Move the call into a pikkuScenario.")
					break
				}
			}
		}
		return jsUndefined
	}
	if opt == nil {
		return jsUndefined
	}
	for _, p := range opt.Properties() {
		var name string
		var ok bool
		var shown string
		switch {
		case ast.IsPropertyAssignment(p) && isPropKey(p.Name(), "virtualUser"):
			c.consumePath(p.Initializer())
			name, ok = c.virtualUserNameOf(p.Initializer())
			shown = specText(p.Initializer())
		case ast.IsShorthandPropertyAssignment(p) && p.Name().Text() == "virtualUser":
			c.consumed[p.Name()] = true
			name, ok = c.virtualUserNameOfSymbol(c.s.Checker.GetShorthandAssignmentValueSymbol(p))
			shown = "virtualUser"
		default:
			continue
		}
		if ok {
			return name
		}
		c.addError("The virtualUser '" + shown + "' is not a virtual user the graph can name. Write virtualUsers.<name>, or a name destructured from virtualUsers.")
	}
	return jsUndefined
}

// isContextVirtualUsers: n is the `virtualUsers` the scenario's third
// parameter binds (`{ scenario, virtualUsers }`), not a lookalike.
func (c *dslCtx) isContextVirtualUsers(n *ast.Node) bool {
	return c.contextBinding(n) == "virtualUsers"
}

// isContextWire: n is the run's wire the third parameter binds, `workflow` (or
// a scenario's `scenario`), under its own name.
func (c *dslCtx) isContextWire(n *ast.Node) bool {
	switch c.contextBinding(n) {
	case "workflow":
		return ast.IsIdentifier(specStrip(n)) && specStrip(n).Text() == "workflow"
	case "scenario":
		return c.scenario && ast.IsIdentifier(specStrip(n)) && specStrip(n).Text() == "scenario"
	}
	return false
}

// contextBinding is the property of the third parameter (`{ workflow }`,
// `{ scenario, virtualUsers }`) that the identifier n binds, or "".
func (c *dslCtx) contextBinding(n *ast.Node) string {
	n = specStrip(n)
	if n == nil || !ast.IsIdentifier(n) || c.arrow == nil {
		return ""
	}
	decl := bindingDeclaration(c.s.Checker.GetSymbolAtLocation(n))
	if decl == nil || !ast.IsBindingElement(decl) || decl.AsBindingElement().DotDotDotToken != nil || decl.Initializer() != nil {
		return ""
	}
	pattern := decl.Parent
	if pattern == nil || !ast.IsObjectBindingPattern(pattern) || pattern.Parent == nil || pattern.Parent.Kind != ast.KindParameter {
		return ""
	}
	params := c.arrow.Parameters()
	if pattern.Parent.Parent != c.arrow || len(params) < 3 || params[2] != pattern.Parent {
		return ""
	}
	key := decl.Name()
	if prop := decl.AsBindingElement().PropertyName; prop != nil {
		key = prop
	}
	if !ast.IsIdentifier(key) && !ast.IsStringLiteral(key) {
		return ""
	}
	return key.Text()
}

func bindingDeclaration(sym *ast.Symbol) *ast.Node {
	if sym == nil {
		return nil
	}
	if sym.ValueDeclaration != nil {
		return sym.ValueDeclaration
	}
	return tsutil.FirstDecl(sym)
}

func isConstList(list *ast.Node) bool {
	return list != nil && ast.IsVariableDeclarationList(list) && list.Flags&ast.NodeFlagsConst != 0
}

// virtualUserNameOf resolves a `virtualUser` value to the virtual user's id:
// `virtualUsers.x`, `virtualUsers['x']`, or a const name taken from them.
func (c *dslCtx) virtualUserNameOf(init *ast.Node) (string, bool) {
	init = specStrip(init)
	switch {
	case init == nil:
		return "", false
	case ast.IsPropertyAccessExpression(init):
		if c.isContextVirtualUsers(init.Expression()) {
			return init.Name().Text(), true
		}
	case ast.IsElementAccessExpression(init):
		if arg := init.AsElementAccessExpression().ArgumentExpression; arg != nil && ast.IsStringLiteral(arg) && c.isContextVirtualUsers(init.Expression()) {
			return arg.Text(), true
		}
	case ast.IsIdentifier(init):
		return c.virtualUserNameOfSymbol(c.s.Checker.GetSymbolAtLocation(init))
	}
	return "", false
}

func (c *dslCtx) virtualUserNameOfSymbol(sym *ast.Symbol) (string, bool) {
	decl := bindingDeclaration(sym)
	switch {
	case decl == nil:
	case ast.IsVariableDeclaration(decl) && ast.IsIdentifier(decl.Name()) && isConstList(decl.Parent):
		init := specStrip(decl.Initializer())
		if init != nil && (ast.IsPropertyAccessExpression(init) || ast.IsElementAccessExpression(init)) {
			return c.virtualUserNameOf(init)
		}
	case ast.IsBindingElement(decl) && ast.IsIdentifier(decl.Name()) && decl.Initializer() == nil && decl.AsBindingElement().DotDotDotToken == nil:
		pattern := decl.Parent
		if pattern == nil || !ast.IsObjectBindingPattern(pattern) || pattern.Parent == nil || !ast.IsVariableDeclaration(pattern.Parent) {
			break
		}
		vd := pattern.Parent
		if !isConstList(vd.Parent) || !c.isContextVirtualUsers(vd.Initializer()) {
			break
		}
		key := decl.Name()
		if prop := decl.AsBindingElement().PropertyName; prop != nil {
			key = prop
		}
		if ast.IsIdentifier(key) || ast.IsStringLiteral(key) {
			return key.Text(), true
		}
	}
	return "", false
}

// isVirtualUserName: a declaration that only names virtual users, so it is not
// a step and not a workflow variable. A destructuring of virtualUsers that
// carries a default, a rest, a nested pattern or a computed key is an error.
func (c *dslCtx) isVirtualUserName(decl *ast.Node) bool {
	if ast.IsObjectBindingPattern(decl.Name()) && decl.Initializer() != nil && c.isContextVirtualUsers(decl.Initializer()) {
		for _, el := range decl.Name().Elements() {
			b := el.AsBindingElement()
			prop := b.PropertyName
			if !ast.IsBindingElement(el) || b.DotDotDotToken != nil || el.Initializer() != nil || !ast.IsIdentifier(el.Name()) ||
				(prop != nil && !ast.IsIdentifier(prop) && !ast.IsStringLiteral(prop)) {
				c.addError("The destructuring '" + specText(decl) + "' of virtualUsers may only name virtual users: no defaults, rest, nested patterns or computed keys.")
				break
			}
		}
		return true
	}
	if ast.IsIdentifier(decl.Name()) && isConstList(decl.Parent) {
		if init := specStrip(decl.Initializer()); init != nil && (ast.IsPropertyAccessExpression(init) || ast.IsElementAccessExpression(init)) {
			_, ok := c.virtualUserNameOf(init)
			return ok
		}
	}
	return false
}

func (c *dslCtx) scenarioStringArg(call *ast.Node, i int, what string) (string, bool) {
	args := call.Arguments()
	if len(args) <= i {
		return "", false
	}
	v, ok := c.exactString(args[i])
	if !ok {
		c.addError("The " + what + " of '" + specText(call) + "' must be a string literal.")
		return "", false
	}
	return v, true
}

// extractScenarioExpect compiles expectError, expectService and expectScore.
func (c *dslCtx) extractScenarioExpect(call *ast.Node, outputVar any) *jsObj {
	c.consumed[call] = true
	method := isScenarioExpectStep(call)
	args := call.Arguments()
	opt := c.scenarioOptions(call, method)
	vu := c.virtualUserOption(opt)
	min := map[string]int{"expectError": 3, "expectService": 2, "expectScore": 3}[method]
	if len(args) < min {
		c.addError("The call '" + specText(call) + "' is missing arguments.")
		return nil
	}
	stepName, err := c.stringLiteral(args[0])
	if err != nil {
		c.addError("Failed to extract " + method + " step: " + errMessage(err))
		return nil
	}
	c.claimStepName(call, stepName)
	nameExpr := c.exprTree(args[0])
	step := newObj("type", method, "stepName", stepName, "virtualUser", vu)
	var wireArgs []any
	switch method {
	case "expectError":
		rpc, ok := c.scenarioStringArg(call, 1, "RPC name")
		if !ok {
			return nil
		}
		step.Set("rpcName", rpc)
		wireArgs = []any{nameExpr, rpc, c.exprTree(args[2])}
	case "expectService":
		sm, ok := c.scenarioStringArg(call, 1, "service method")
		if !ok {
			return nil
		}
		wireArgs = []any{nameExpr, sm}
	case "expectScore":
		scorer, ok := c.scenarioStringArg(call, 2, "scorer name")
		if !ok {
			return nil
		}
		wireArgs = []any{nameExpr, c.exprTree(args[1]), scorer}
	}
	if method != "expectService" {
		step.Set("outputVar", outputVar)
	}
	step.Set("wireCall", wireCall(method, wireArgs, c.scenarioOptionsTree(opt, vu)))
	return step
}

func (c *dslCtx) extractRunScheduledTask(call *ast.Node) *jsObj {
	c.consumed[call] = true
	args := call.Arguments()
	if len(args) != 1 {
		c.addError("scenario.runScheduledTask takes the name of the scheduled task.")
		return nil
	}
	return newObj("type", "runScheduledTask", "wireCall", wireCall("runScheduledTask", []any{c.exprTree(args[0])}, jsUndefined))
}

// extractScenarioContextWrite compiles `scenario.context.<path> = <expr>`.
func (c *dslCtx) extractScenarioContextWrite(expr *ast.Node) (*jsObj, bool) {
	if !c.scenario {
		return nil, false
	}
	expr = specStrip(expr)
	if !ast.IsBinaryExpression(expr) || expr.AsBinaryExpression().OperatorToken.Kind != ast.KindEqualsToken {
		return nil, false
	}
	be := expr.AsBinaryExpression()
	root, path, ok := assignTarget(be.Left)
	if !ok || root != "scenario" || len(path) < 2 || path[0] != "context" {
		return nil, false
	}
	c.consumed[expr] = true
	c.consumePath(be.Left)
	tree := []any{"arr"}
	tree = append(tree, path[1:]...)
	return newObj("type", "scenarioContext", "wireCall", wireCall("setContext", []any{tree, c.exprTree(be.Right)}, jsUndefined)), true
}
