package visit

import (
	"github.com/microsoft/typescript-go/shim/ast"
)

// The scenario calls a compiled scenario body adds to the workflow DSL:
// expectError, expectService, expectScore, runScheduledTask, and the options
// `{ virtualUser }` every scenario call takes. They compile to step types of
// their own, which the interpreter runs through the scenario wire.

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
	allowed := map[string]bool{}
	for _, k := range scenarioOptionKeys[method] {
		allowed[k] = true
	}
	for _, p := range opt.Properties() {
		if !ast.IsPropertyAssignment(p) || !(ast.IsIdentifier(p.Name()) || ast.IsStringLiteral(p.Name())) || !allowed[p.Name().Text()] {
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

// optionExpr is the expression tree of one option of a scenario call.
func (c *dslCtx) optionExpr(opt *ast.Node, key string) any {
	if opt == nil {
		return jsUndefined
	}
	for _, p := range opt.Properties() {
		if ast.IsPropertyAssignment(p) && p.Name().Text() == key {
			return c.exprTree(p.Initializer())
		}
	}
	return jsUndefined
}

// virtualUserOption is the name of the virtual user a call runs as. In a
// scenario a `virtualUser` that is not `virtualUsers.x` or a name taken from
// it is an error: the call would otherwise run as nobody.
func (c *dslCtx) virtualUserOption(opt *ast.Node) any {
	vu := extractVirtualUserFromOptions(opt)
	if c.scenario && opt != nil && isUndefined(vu) {
		for _, p := range opt.Properties() {
			if ast.IsPropertyAssignment(p) && p.Name().Text() == "virtualUser" {
				c.addError("The virtualUser '" + specText(p.Initializer()) + "' is not a virtual user the graph can name. Write virtualUsers.<name>, or a name destructured from virtualUsers.")
			}
		}
	}
	return vu
}

func (c *dslCtx) scenarioStringArg(call *ast.Node, i int, what string) (string, bool) {
	args := call.Arguments()
	if len(args) <= i {
		return "", false
	}
	v, err := c.stringLiteral(args[i])
	if err != nil {
		c.addError("The " + what + " of '" + specText(call) + "' must be a string literal.")
		return "", false
	}
	return v, true
}

// extractScenarioExpect compiles expectError, expectService and expectScore.
func (c *dslCtx) extractScenarioExpect(call *ast.Node, outputVar any) *jsObj {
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
	step := newObj("type", method, "stepName", stepName, "stepNameExpr", c.exprTree(args[0]), "virtualUser", vu)
	switch method {
	case "expectError":
		rpc, ok := c.scenarioStringArg(call, 1, "RPC name")
		if !ok {
			return nil
		}
		step.Set("rpcName", rpc)
		if len(args) >= 3 {
			step.Set("inputs", c.extractInputSources(args[2]))
			step.Set("inputExpr", c.exprTree(args[2]))
		}
		step.Set("matchesExpr", c.optionExpr(opt, "matches"))
	case "expectService":
		sm, ok := c.scenarioStringArg(call, 1, "service method")
		if !ok {
			return nil
		}
		step.Set("serviceMethod", sm)
		step.Set("calledWithExpr", c.optionExpr(opt, "calledWith"))
		step.Set("timesExpr", c.optionExpr(opt, "times"))
	case "expectScore":
		scorer, ok := c.scenarioStringArg(call, 2, "scorer name")
		if !ok {
			return nil
		}
		step.Set("runIdExpr", c.exprTree(args[1]))
		step.Set("scorer", scorer)
		step.Set("atLeastExpr", c.optionExpr(opt, "atLeast"))
		step.Set("atMostExpr", c.optionExpr(opt, "atMost"))
		step.Set("referenceExpr", c.optionExpr(opt, "reference"))
		step.Set("outputVar", outputVar)
	}
	if method == "expectError" {
		step.Set("outputVar", outputVar)
	}
	return step
}

func (c *dslCtx) extractRunScheduledTask(call *ast.Node) *jsObj {
	args := call.Arguments()
	if len(args) != 1 {
		c.addError("scenario.runScheduledTask takes the name of the scheduled task.")
		return nil
	}
	return newObj("type", "runScheduledTask", "taskExpr", c.exprTree(args[0]))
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
	return newObj("type", "scenarioContext", "path", path[1:], "expr", c.exprTree(be.Right)), true
}

// virtualUserKeyOf is "x" for `virtualUsers.x`, `virtualUsers?.x` and
// `virtualUsers['x']`.
func virtualUserKeyOf(init *ast.Node) string {
	init = specStrip(init)
	switch {
	case init == nil:
		return ""
	case ast.IsPropertyAccessExpression(init) && namesVirtualUsers(init.Expression()) && ast.IsIdentifier(specStrip(init.Expression())):
		return init.Name().Text()
	case ast.IsElementAccessExpression(init) && ast.IsIdentifier(specStrip(init.Expression())) && specStrip(init.Expression()).Text() == "virtualUsers":
		if arg := init.AsElementAccessExpression().ArgumentExpression; arg != nil && ast.IsStringLiteral(arg) {
			return arg.Text()
		}
	}
	return ""
}

func isVirtualUsersDestructure(decl *ast.Node) bool {
	return ast.IsObjectBindingPattern(decl.Name()) && decl.Initializer() != nil &&
		ast.IsIdentifier(specStrip(decl.Initializer())) && specStrip(decl.Initializer()).Text() == "virtualUsers"
}
