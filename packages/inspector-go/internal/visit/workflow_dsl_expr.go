package visit

import (
	"strings"

	"github.com/microsoft/typescript-go/shim/ast"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// Compiles a TypeScript expression into the workflow expression tree format
// the core evaluator runs (packages/core/src/wirings/workflow/expr). A tree is
// a JSON value: a literal, or an array [op, ...args].

const (
	exprKindData  = "data"
	exprKindState = "state"
	exprKindStep  = "step"
	exprKindItem  = "item"
	exprKindWire  = "wire"
)

// exprEnv answers what a name stands for outside the lambdas of the
// expression itself.
type exprEnv interface {
	// nameKind is "data", "state", "step", "item" or "" for an unknown name.
	nameKind(name string) string
	// key is the variable key an identifier names (its text unless the body
	// declared more than one variable of that name).
	key(id *ast.Node) string
	// moduleConst is the tree of a module-level const with a literal value.
	moduleConst(id *ast.Node) (any, bool)
	// alias is the tree a destructured name reads.
	alias(id *ast.Node) (any, bool)
	// wireRead is true when obj.prop reads a value the run's wire carries.
	wireRead(obj *ast.Node, prop string) bool
}

type exprError struct{ expr, why string }

func (e exprError) Error() string {
	return "The expression '" + e.expr + "' cannot be represented in the workflow graph: it " + e.why + "."
}

type exprCompiler struct {
	env    exprEnv
	locals []string
}

// compileExpr returns the tree of n, or the reason it has none.
func compileExpr(env exprEnv, n *ast.Node) (tree any, err error) {
	defer func() {
		if r := recover(); r != nil {
			e, ok := r.(exprError)
			if !ok {
				panic(r)
			}
			tree, err = nil, e
		}
	}()
	c := &exprCompiler{env: env}
	return c.expr(n), nil
}

func (c *exprCompiler) fail(n *ast.Node, why string) {
	panic(exprError{expr: utf16Prefix(getSourceText(n), 60), why: why})
}

func (c *exprCompiler) isLocal(name string) bool {
	for i := len(c.locals) - 1; i >= 0; i-- {
		if c.locals[i] == name {
			return true
		}
	}
	return false
}

func (c *exprCompiler) isAlias(id *ast.Node) bool {
	_, ok := c.env.alias(id)
	return ok
}

var exprBinaryOps = map[ast.Kind]string{
	ast.KindPlusToken:                    "+",
	ast.KindMinusToken:                   "-",
	ast.KindAsteriskToken:                "*",
	ast.KindSlashToken:                   "/",
	ast.KindPercentToken:                 "%",
	ast.KindEqualsEqualsEqualsToken:      "===",
	ast.KindExclamationEqualsEqualsToken: "!==",
	ast.KindEqualsEqualsToken:            "==",
	ast.KindExclamationEqualsToken:       "!=",
	ast.KindLessThanToken:                "<",
	ast.KindLessThanEqualsToken:          "<=",
	ast.KindGreaterThanToken:             ">",
	ast.KindGreaterThanEqualsToken:       ">=",
	ast.KindAmpersandAmpersandToken:      "&&",
	ast.KindBarBarToken:                  "||",
	ast.KindQuestionQuestionToken:        "??",
}

var exprStringMethods = map[string]bool{
	"includes": true, "startsWith": true, "endsWith": true, "join": true, "slice": true,
	"split": true, "trim": true, "toLowerCase": true, "toUpperCase": true, "toFixed": true,
}

var exprArrayHelpers = map[string]bool{"map": true, "filter": true, "some": true, "every": true, "find": true}

var exprGlobalFns = map[string]bool{
	"Object.keys": true, "Object.values": true, "Object.entries": true, "JSON.stringify": true,
	"Math.min": true, "Math.max": true, "Math.round": true, "Math.floor": true, "Math.ceil": true, "Math.abs": true,
}

func (c *exprCompiler) expr(n *ast.Node) any {
	n = specStrip(n)
	if env, ok := c.env.(dslExprEnv); ok {
		env.c.consumed[n] = true
	}
	switch {
	case ast.IsStringLiteral(n), ast.IsNoSubstitutionTemplateLiteral(n):
		return n.Text()
	case ast.IsNumericLiteral(n):
		return jsNumber(n.Text())
	case n.Kind == ast.KindTrueKeyword:
		return true
	case n.Kind == ast.KindFalseKeyword:
		return false
	case n.Kind == ast.KindNullKeyword:
		return nil
	case ast.IsIdentifier(n):
		return c.ident(n)
	case ast.IsPropertyAccessExpression(n), ast.IsElementAccessExpression(n):
		return c.member(n)
	case ast.IsPrefixUnaryExpression(n):
		return c.prefixUnary(n)
	case ast.IsBinaryExpression(n):
		be := n.AsBinaryExpression()
		op, ok := exprBinaryOps[be.OperatorToken.Kind]
		if !ok {
			c.fail(n, "uses the operator '"+tsutil.NodeText(be.OperatorToken)+"', which the workflow expression format does not have")
		}
		return []any{op, c.expr(be.Left), c.expr(be.Right)}
	case ast.IsConditionalExpression(n):
		ce := n.AsConditionalExpression()
		return []any{"?:", c.expr(ce.Condition), c.expr(ce.WhenTrue), c.expr(ce.WhenFalse)}
	case ast.IsTemplateExpression(n):
		te := n.AsTemplateExpression()
		out := []any{"tpl", te.Head.Text()}
		for _, span := range te.TemplateSpans.Nodes {
			sp := span.AsTemplateSpan()
			out = append(out, c.expr(sp.Expression), sp.Literal.Text())
		}
		return out
	case ast.IsArrayLiteralExpression(n):
		out := []any{"arr"}
		for _, el := range n.Elements() {
			out = append(out, c.spreadable(el))
		}
		return out
	case ast.IsObjectLiteralExpression(n):
		return c.object(n)
	case ast.IsCallExpression(n):
		return c.call(n)
	}
	c.fail(n, "is not an expression the workflow expression format can hold")
	return nil
}

func (c *exprCompiler) spreadable(el *ast.Node) any {
	if ast.IsSpreadElement(el) {
		return []any{"...", c.expr(el.Expression())}
	}
	if ast.IsOmittedExpression(el) {
		c.fail(el, "has an empty array element")
	}
	return c.expr(el)
}

func (c *exprCompiler) ident(n *ast.Node) any {
	name := n.Text()
	if c.isLocal(name) {
		return []any{exprKindItem, name}
	}
	if t, ok := c.env.alias(n); ok {
		return t
	}
	key := c.env.key(n)
	switch c.env.nameKind(key) {
	case exprKindWire:
		// The scenario's `virtualUsers`: the run's wire carries it.
		return []any{exprKindWire, "virtualUsers"}
	case exprKindData:
		return []any{exprKindData}
	case exprKindState, exprKindStep, exprKindItem:
		return []any{c.env.nameKind(key), key}
	}
	if name == "undefined" {
		return []any{"undef"}
	}
	if v, ok := c.env.moduleConst(n); ok {
		return v
	}
	c.fail(n, "is not a workflow variable, step result, loop item, the input parameter or a literal constant")
	return nil
}

func isRefNode(t any) bool {
	arr, ok := t.([]any)
	if !ok || len(arr) == 0 {
		return false
	}
	op, _ := arr[0].(string)
	return op == exprKindData || op == exprKindState || op == exprKindStep || op == exprKindItem || op == exprKindWire
}

func (c *exprCompiler) member(n *ast.Node) any {
	var obj *ast.Node
	var key any
	static := false
	optional := false
	if ast.IsPropertyAccessExpression(n) {
		pa := n.AsPropertyAccessExpression()
		obj, key, static, optional = n.Expression(), n.Name().Text(), true, pa.QuestionDotToken != nil
		if wire := specStrip(obj); !optional && ast.IsIdentifier(wire) && !c.isLocal(wire.Text()) && c.env.wireRead(wire, n.Name().Text()) {
			if env, ok := c.env.(dslExprEnv); ok {
				env.c.consumed[wire] = true
			}
			return []any{exprKindWire, n.Name().Text()}
		}
	} else {
		ea := n.AsElementAccessExpression()
		obj, optional = n.Expression(), ea.QuestionDotToken != nil
		key = c.expr(ea.ArgumentExpression)
		switch key.(type) {
		case string, float64:
			static = true
		}
	}
	base := c.expr(obj)
	if !optional && static && isRefNode(base) {
		return append(append([]any{}, base.([]any)...), key)
	}
	op := "get"
	if optional {
		op = "get?"
	}
	return []any{op, base, key}
}

func (c *exprCompiler) prefixUnary(n *ast.Node) any {
	pu := n.AsPrefixUnaryExpression()
	switch pu.Operator {
	case ast.KindExclamationToken:
		return []any{"!", c.expr(pu.Operand)}
	case ast.KindMinusToken:
		if operand := specStrip(pu.Operand); ast.IsNumericLiteral(operand) {
			if env, ok := c.env.(dslExprEnv); ok {
				env.c.consumed[operand] = true
			}
			return -jsNumber(operand.Text())
		}
		return []any{"neg", c.expr(pu.Operand)}
	case ast.KindPlusToken:
		return []any{"pos", c.expr(pu.Operand)}
	}
	c.fail(n, "uses a unary operator the workflow expression format does not have")
	return nil
}

func (c *exprCompiler) object(n *ast.Node) any {
	out := []any{"obj"}
	for _, p := range n.Properties() {
		switch {
		case ast.IsSpreadAssignment(p):
			out = append(out, []any{"...", c.expr(p.Expression())})
		case ast.IsShorthandPropertyAssignment(p):
			out = append(out, []any{p.Name().Text(), c.expr(p.Name())})
		case ast.IsPropertyAssignment(p):
			name := p.Name()
			var key string
			switch {
			case ast.IsIdentifier(name), ast.IsStringLiteral(name), ast.IsNoSubstitutionTemplateLiteral(name):
				key = name.Text()
			case ast.IsNumericLiteral(name):
				key = tsutil.NodeText(name)
			default:
				c.fail(p, "has a computed object key")
			}
			out = append(out, []any{key, c.expr(p.Initializer())})
		default:
			c.fail(p, "is an object member other than 'key: value', shorthand or spread")
		}
	}
	return out
}

func (c *exprCompiler) call(n *ast.Node) any {
	ce := n.AsCallExpression()
	if ce.QuestionDotToken != nil {
		c.fail(n, "is an optional call, which the workflow expression format does not have")
	}
	callee := specStrip(n.Expression())
	args := n.Arguments()
	if ast.IsIdentifier(callee) {
		if name := callee.Text(); (name == "String" || name == "Number" || name == "Boolean") && c.env.nameKind(name) == "" && !c.isLocal(name) && !c.isAlias(callee) {
			return c.fnCall(n, name, args)
		}
		c.fail(n, "calls a function the workflow expression format does not have")
	}
	if !ast.IsPropertyAccessExpression(callee) {
		c.fail(n, "calls a function the workflow expression format does not have")
	}
	if callee.AsPropertyAccessExpression().QuestionDotToken != nil {
		c.fail(n, "is an optional method call, which the workflow expression format does not have")
	}
	method := callee.Name().Text()
	recv := specStrip(callee.Expression())
	if ast.IsIdentifier(recv) && (recv.Text() == "Math" || recv.Text() == "Object" || recv.Text() == "JSON") && !c.isLocal(recv.Text()) && c.env.nameKind(recv.Text()) == "" && !c.isAlias(recv) {
		full := recv.Text() + "." + method
		if !exprGlobalFns[full] {
			c.fail(n, "calls "+full+", which the workflow expression format does not have")
		}
		if full == "JSON.stringify" && len(args) != 1 {
			c.fail(n, "calls JSON.stringify with a replacer or spacing, which the workflow expression format does not have")
		}
		return c.fnCall(n, full, args)
	}
	switch {
	case exprArrayHelpers[method]:
		if len(args) != 1 {
			c.fail(n, "needs exactly one callback")
		}
		return []any{"call", method, c.expr(recv), c.lambda(args[0])}
	case method == "reduce":
		if len(args) != 2 {
			c.fail(n, "needs a callback and an initial value")
		}
		return []any{"call", method, c.expr(recv), c.lambda(args[0]), c.expr(args[1])}
	case exprStringMethods[method]:
		out := []any{"call", method, c.expr(recv)}
		for _, a := range args {
			out = append(out, c.expr(a))
		}
		return out
	}
	c.fail(n, "calls '"+method+"', which the workflow expression format does not have")
	return nil
}

func (c *exprCompiler) fnCall(n *ast.Node, name string, args []*ast.Node) any {
	out := []any{"fn", name}
	for _, a := range args {
		if ast.IsSpreadElement(a) {
			c.fail(n, "spreads call arguments")
		}
		out = append(out, c.expr(a))
	}
	return out
}

func (c *exprCompiler) lambda(arg *ast.Node) any {
	fn := specStrip(arg)
	if env, ok := c.env.(dslExprEnv); ok {
		env.c.consumed[fn] = true
	}
	if !ast.IsArrowFunction(fn) || ast.IsBlock(fn.Body()) {
		c.fail(arg, "needs an inline arrow function whose body is a single expression")
	}
	params := []any{}
	pushed := 0
	for _, p := range fn.Parameters() {
		if !ast.IsIdentifier(p.Name()) || p.Initializer() != nil {
			c.fail(p, "is a callback parameter other than a plain name")
		}
		params = append(params, p.Name().Text())
		c.locals = append(c.locals, p.Name().Text())
		pushed++
	}
	body := c.expr(fn.Body())
	c.locals = c.locals[:len(c.locals)-pushed]
	return []any{"lambda", params, body}
}

// lambdaTree compiles an inline single-expression arrow into a lambda tree.
func (c *dslCtx) lambdaTree(n *ast.Node) any {
	tree, err := compileLambda(dslExprEnv{c}, n)
	if err != nil {
		if c.strict {
			c.addDerivedError(err.Error())
		}
		return jsUndefined
	}
	return tree
}

func compileLambda(env exprEnv, n *ast.Node) (tree any, err error) {
	defer func() {
		if r := recover(); r != nil {
			e, ok := r.(exprError)
			if !ok {
				panic(r)
			}
			tree, err = nil, e
		}
	}()
	c := &exprCompiler{env: env}
	return c.lambda(n), nil
}

// literalTree turns a literal value as extractLiteralValue returns it into a
// tree.
func literalTree(v any) any {
	switch t := v.(type) {
	case []any:
		out := []any{"arr"}
		for _, e := range t {
			out = append(out, literalTree(e))
		}
		return out
	case *jsObj:
		out := []any{"obj"}
		for _, k := range t.rec.Keys() {
			out = append(out, []any{k, literalTree(t.rec.At(k))})
		}
		return out
	}
	return v
}

// moduleConstTree compiles the initializer of a module-level const, which may
// use no names but other literal constants.
func (c *dslCtx) moduleConstTree(id *ast.Node, depth int) (any, bool) {
	if depth > 8 {
		return nil, false
	}
	sym := c.s.Checker.GetSymbolAtLocation(id)
	if sym == nil {
		return nil, false
	}
	decl := sym.ValueDeclaration
	if decl == nil && len(sym.Declarations) > 0 {
		decl = sym.Declarations[0]
	}
	if decl == nil || !ast.IsVariableDeclaration(decl) || decl.Initializer() == nil {
		return nil, false
	}
	list := decl.Parent
	if list == nil || !ast.IsVariableDeclarationList(list) || list.Flags&ast.NodeFlagsConst == 0 {
		return nil, false
	}
	if stmt := list.Parent; stmt == nil || stmt.Parent == nil || !ast.IsSourceFile(stmt.Parent) {
		return nil, false
	}
	tree, err := compileExpr(&moduleConstEnv{ctx: c, depth: depth + 1}, decl.Initializer())
	return tree, err == nil
}

type moduleConstEnv struct {
	ctx   *dslCtx
	depth int
}

func (e *moduleConstEnv) nameKind(string) string          { return "" }
func (e *moduleConstEnv) key(id *ast.Node) string         { return id.Text() }
func (e *moduleConstEnv) alias(*ast.Node) (any, bool)     { return nil, false }
func (e *moduleConstEnv) wireRead(*ast.Node, string) bool { return false }
func (e *moduleConstEnv) moduleConst(id *ast.Node) (any, bool) {
	return e.ctx.moduleConstTree(id, e.depth)
}

// dslExprEnv resolves names inside a DSL workflow body, innermost first: loop
// items, step results, workflow variables, the input parameter.
type dslExprEnv struct{ c *dslCtx }

func (e dslExprEnv) nameKind(name string) string {
	switch {
	case e.c.scenario && name == "virtualUsers" && !e.c.loopVars[name] && !e.c.outputVars[name] && !e.c.isStateVar(name):
		return exprKindWire
	case e.c.loopVars[name]:
		return exprKindItem
	case e.c.outputVars[name]:
		return exprKindStep
	case e.c.isStateVar(name):
		return exprKindState
	case e.c.isInputParam(name):
		return exprKindData
	}
	return ""
}

func (e dslExprEnv) key(id *ast.Node) string { return e.c.keyOf(id) }

func (e dslExprEnv) alias(id *ast.Node) (any, bool) {
	a, ok := e.c.aliasOf(id)
	if !ok {
		return nil, false
	}
	return a.tree(), true
}

// wireReadProps are the values every run's wire carries.
var wireReadProps = map[string]bool{"runId": true, "name": true}

func (e dslExprEnv) wireRead(obj *ast.Node, prop string) bool {
	return wireReadProps[prop] && e.c.isContextWire(obj)
}

func (e dslExprEnv) moduleConst(id *ast.Node) (any, bool) { return e.c.moduleConstTree(id, 0) }

// exprTree compiles n. A failure is an error in a DSL workflow, where nothing
// may be left out of the graph, and an absent tree elsewhere.
func (c *dslCtx) exprTree(n *ast.Node) any {
	tree, err := compileExpr(dslExprEnv{c}, n)
	if err != nil {
		if c.strict {
			c.addDerivedError(err.Error())
		}
		return jsUndefined
	}
	return tree
}

func (c *dslCtx) isStateVar(name string) bool { return c.stateVars[name] }

// ---- statement-level rewrites ----

// assignTarget splits `x` or `x.a.b` into the variable and its property path.
func assignTarget(n *ast.Node) (root string, path []any, ok bool) {
	n = specStrip(n)
	if ast.IsIdentifier(n) {
		return n.Text(), nil, true
	}
	if ast.IsPropertyAccessExpression(n) {
		root, path, ok = assignTarget(n.Expression())
		if !ok {
			return "", nil, false
		}
		return root, append(path, n.Name().Text()), true
	}
	return "", nil, false
}

// setStep is `variable = value`, or an assoc rewrite when the target is a
// property path. read is the tree of the current value of the target.
func (c *dslCtx) setStep(root string, path []any, value any) *jsObj {
	var expr any = value
	if len(path) > 0 {
		expr = []any{"assoc", []any{exprKindState, root}, path, value}
	}
	return newObj("type", "set", "variable", root, "expr", expr)
}

func (c *dslCtx) stateTarget(stmt *ast.Node, target *ast.Node) (string, []any, bool) {
	root, path, ok := assignTarget(target)
	if !ok {
		return "", nil, false
	}
	n := specStrip(target)
	for !ast.IsIdentifier(n) {
		n = specStrip(n.Expression())
	}
	key := c.keyOf(n)
	if !c.isStateVar(key) || c.outputVars[key] || c.loopVars[root] {
		return "", nil, false
	}
	c.consumePath(target)
	return key, path, true
}

// extractStateUpdate handles `x = e`, `x += e`, `x -= e`, `x++`, `x--` and
// `arr.push(...)` on a workflow variable. It reports whether stmt was one.
func (c *dslCtx) extractStateUpdate(expr *ast.Node) (*jsObj, bool) {
	expr = specStrip(expr)
	if ast.IsBinaryExpression(expr) || ast.IsPrefixUnaryExpression(expr) || ast.IsPostfixUnaryExpression(expr) {
		c.consumed[expr] = true
	}
	switch {
	case ast.IsBinaryExpression(expr):
		be := expr.AsBinaryExpression()
		var op string
		switch be.OperatorToken.Kind {
		case ast.KindEqualsToken:
		case ast.KindPlusEqualsToken:
			op = "+"
		case ast.KindMinusEqualsToken:
			op = "-"
		default:
			return nil, false
		}
		root, path, ok := c.stateTarget(expr, be.Left)
		if !ok {
			return nil, false
		}
		if call := awaitedCall(specStrip(be.Right)); call != nil {
			return nil, false
		}
		rhs := c.exprTree(be.Right)
		if isUndefined(rhs) {
			return newObj("type", "set", "variable", root), true
		}
		value := rhs
		if op != "" {
			value = []any{op, c.exprTree(be.Left), rhs}
		}
		step := c.setStep(root, path, value)
		if op == "" && len(path) == 0 {
			if lit, ok := extractLiteralValue(be.Right); ok {
				step = newObj("type", "set", "variable", root, "value", lit, "expr", value)
			} else {
				step = newObj("type", "set", "variable", root, "expression", getSourceText(be.Right), "expr", value)
			}
		}
		return step, true
	case ast.IsPrefixUnaryExpression(expr), ast.IsPostfixUnaryExpression(expr):
		var operand *ast.Node
		var tok ast.Kind
		if ast.IsPrefixUnaryExpression(expr) {
			operand, tok = expr.AsPrefixUnaryExpression().Operand, expr.AsPrefixUnaryExpression().Operator
		} else {
			operand, tok = expr.AsPostfixUnaryExpression().Operand, expr.AsPostfixUnaryExpression().Operator
		}
		if tok != ast.KindPlusPlusToken && tok != ast.KindMinusMinusToken {
			return nil, false
		}
		root, path, ok := c.stateTarget(expr, operand)
		if !ok {
			return nil, false
		}
		op := "+"
		if tok == ast.KindMinusMinusToken {
			op = "-"
		}
		read := c.exprTree(operand)
		if isUndefined(read) {
			return newObj("type", "set", "variable", root), true
		}
		return c.setStep(root, path, []any{op, read, 1.0}), true
	case ast.IsCallExpression(expr):
		callee := specStrip(expr.Expression())
		if !ast.IsPropertyAccessExpression(callee) || callee.Name().Text() != "push" {
			return nil, false
		}
		root, path, ok := c.stateTarget(expr, callee.Expression())
		if !ok {
			return nil, false
		}
		c.consumed[expr] = true
		read := c.exprTree(callee.Expression())
		value := []any{"arr", []any{"...", read}}
		for _, a := range expr.Arguments() {
			if ast.IsSpreadElement(a) {
				value = append(value, []any{"...", c.exprTree(a.Expression())})
			} else {
				value = append(value, c.exprTree(a))
			}
		}
		if isUndefined(read) {
			return newObj("type", "set", "variable", root), true
		}
		return c.setStep(root, path, value), true
	}
	return nil, false
}

func containsAwait(n *ast.Node) bool {
	found := false
	var visit func(x *ast.Node)
	visit = func(x *ast.Node) {
		if found {
			return
		}
		if ast.IsAwaitExpression(x) {
			found = true
			return
		}
		x.ForEachChild(func(ch *ast.Node) bool { visit(ch); return false })
	}
	visit(n)
	return found
}

// extractStateDeclaration turns a top-level `const x = <expr>` or
// `let x = <expr>` that is neither a literal nor a step into a set step and
// registers x as a workflow variable.
func (c *dslCtx) extractStateDeclaration(name string, init *ast.Node) *jsObj {
	if containsAwait(init) {
		return nil
	}
	rhs := c.exprTree(init)
	c.stateVars[name] = true
	if isUndefined(rhs) {
		return newObj("type", "set", "variable", name)
	}
	return newObj("type", "set", "variable", name, "expression", getSourceText(init), "expr", rhs)
}

func describeStatement(stmt *ast.Node) string {
	return strings.TrimSpace(utf16Prefix(tsutil.NodeText(stmt), 60))
}
