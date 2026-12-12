package visit

import (
	"strconv"
	"strings"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/scanner"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// validateDslSpec checks a pikkuWorkflowFunc body against the closed whitelist
// of the workflow DSL. It reports what the other validators and the extractor
// do not already refuse: an unknown name, a call outside the allowed set, an
// operator, statement or object member the graph cannot hold.
func validateDslSpec(fn *ast.Node, scenario bool) []dslValidationError {
	sf := ast.GetSourceFileOfNode(fn)
	names, literals := specModuleNames(sf)
	sc := &specChecker{moduleNames: names, literalConsts: literals, scenario: scenario}
	sc.push()
	for i, p := range fn.Parameters() {
		switch {
		case i == 0:
			if scenario && ast.IsObjectBindingPattern(p.Name()) && len(p.Name().Elements()) > 0 {
				sc.add("The services parameter '" + specText(p.Name()) + "' cannot be used in a scenario body: a scenario takes no services. Logging and any other effect belong in a pikkuScenarioStep, or the scenario reads a step's result instead.")
			} else if ast.IsObjectBindingPattern(p.Name()) && len(p.Name().Elements()) > 0 {
				sc.add("The services parameter '" + specText(p.Name()) + "' cannot be used in a DSL workflow body. Call the service from a step function instead.")
			}
		default:
			sc.declare(p.Name())
		}
	}
	body := fn.Body()
	if ast.IsBlock(body) {
		sc.block(body.Statements())
	} else {
		sc.expr(body)
	}
	return sc.errs
}

func specText(n *ast.Node) string { return utf16Prefix(tsutil.NodeText(n), 60) }

type specChecker struct {
	errs          []dslValidationError
	scopes        []map[string]bool
	moduleNames   map[string]bool
	literalConsts map[string]bool
	scenario      bool
	// defaults maps each workflow variable declared with a literal default at
	// the top of the body to its line: the names the graph keeps in state.
	defaults map[string]int
}

func (sc *specChecker) add(msg string) { sc.errs = append(sc.errs, dslValidationError{message: msg}) }
func (sc *specChecker) push()          { sc.scopes = append(sc.scopes, map[string]bool{}) }
func (sc *specChecker) pop()           { sc.scopes = sc.scopes[:len(sc.scopes)-1] }

func (sc *specChecker) known(name string) bool {
	for _, s := range sc.scopes {
		if s[name] {
			return true
		}
	}
	return false
}

func (sc *specChecker) declare(name *ast.Node) {
	if name == nil {
		return
	}
	if ast.IsIdentifier(name) {
		if line, ok := sc.defaults[name.Text()]; ok && len(sc.scopes) > 2 {
			sc.add("'" + name.Text() + "' shadows the workflow variable '" + name.Text() + "' declared at line " + strconv.Itoa(line) + "; use a different name")
		}
		sc.scopes[len(sc.scopes)-1][name.Text()] = true
		return
	}
	if ast.IsObjectBindingPattern(name) || ast.IsArrayBindingPattern(name) {
		for _, el := range name.Elements() {
			if ast.IsBindingElement(el) {
				sc.declare(el.Name())
			}
		}
	}
}

func specStrip(e *ast.Node) *ast.Node {
	for e != nil && (ast.IsParenthesizedExpression(e) || ast.IsAsExpression(e) || ast.IsNonNullExpression(e) ||
		ast.IsSatisfiesExpression(e) || ast.IsTypeAssertion(e)) {
		e = e.Expression()
	}
	return e
}

func specIsLiteralValue(x *ast.Node) bool {
	x = specStrip(x)
	switch {
	case ast.IsStringLiteral(x), ast.IsNumericLiteral(x), ast.IsNoSubstitutionTemplateLiteral(x),
		x.Kind == ast.KindTrueKeyword, x.Kind == ast.KindFalseKeyword, x.Kind == ast.KindNullKeyword:
		return true
	case ast.IsPrefixUnaryExpression(x):
		return specIsLiteralValue(x.AsPrefixUnaryExpression().Operand)
	case ast.IsArrayLiteralExpression(x):
		for _, el := range x.Elements() {
			if !specIsLiteralValue(el) {
				return false
			}
		}
		return true
	case ast.IsObjectLiteralExpression(x):
		for _, p := range x.Properties() {
			if !ast.IsPropertyAssignment(p) || !specIsLiteralValue(p.Initializer()) {
				return false
			}
		}
		return true
	}
	return false
}

// specModuleNames collects the names a module declares or imports, and which
// of them are consts with a literal value.
func specModuleNames(sf *ast.SourceFile) (names, literals map[string]bool) {
	names, literals = map[string]bool{}, map[string]bool{}
	for _, s := range sf.Statements.Nodes {
		switch {
		case ast.IsImportDeclaration(s):
			clause := s.AsImportDeclaration().ImportClause
			if clause == nil {
				continue
			}
			ic := clause.AsImportClause()
			if ic.Name() != nil {
				names[ic.Name().Text()] = true
			}
			if nb := ic.NamedBindings; nb != nil {
				if ast.IsNamedImports(nb) {
					for _, el := range nb.Elements() {
						names[el.Name().Text()] = true
					}
				} else if ast.IsNamespaceImport(nb) {
					names[nb.Name().Text()] = true
				}
			}
		case ast.IsVariableStatement(s):
			list, decls := declarations(s)
			for _, d := range decls {
				if !ast.IsIdentifier(d.Name()) {
					continue
				}
				names[d.Name().Text()] = true
				if d.Initializer() != nil && list.Flags&ast.NodeFlagsConst != 0 && specIsLiteralValue(d.Initializer()) {
					literals[d.Name().Text()] = true
				}
			}
		case ast.IsFunctionDeclaration(s):
			if s.Name() != nil {
				names[s.Name().Text()] = true
			}
		}
	}
	return
}

func (sc *specChecker) block(stmts []*ast.Node) {
	sc.push()
	for i, s := range stmts {
		sc.stmt(s, i == len(stmts)-1)
	}
	sc.pop()
}

var specWorkflowMethods = map[string]bool{"do": true, "sleep": true, "suspend": true, "milestone": true, "approval": true, "waitFor": true}
var specScenarioMethods = map[string]bool{"do": true, "runScheduledTask": true, "given": true, "when": true, "then": true, "expectService": true, "expectError": true, "expectEventually": true, "expectScore": true}
var specArrayHelpers = map[string]bool{"map": true, "filter": true, "some": true, "every": true, "find": true, "reduce": true}
var specPureMethods = map[string]bool{"includes": true, "startsWith": true, "endsWith": true, "join": true, "slice": true, "split": true, "trim": true, "toLowerCase": true, "toUpperCase": true, "toFixed": true}
var specMathFns = map[string]bool{"min": true, "max": true, "round": true, "floor": true, "ceil": true, "abs": true}

// specStepCall returns the workflow or scenario method of a step call (through
// await and parentheses), "unknown:<m>" for a method outside the DSL, or "".
func specStepCall(e *ast.Node) string {
	e = specStrip(e)
	if ast.IsAwaitExpression(e) {
		e = specStrip(e.Expression())
	}
	if !ast.IsCallExpression(e) {
		return ""
	}
	c := e.Expression()
	if !ast.IsPropertyAccessExpression(c) || !ast.IsIdentifier(c.Expression()) {
		return ""
	}
	obj, m := c.Expression().Text(), c.Name().Text()
	switch {
	case obj == "workflow":
		if specWorkflowMethods[m] {
			return m
		}
		return "unknown:" + m
	case obj == "scenario" && specScenarioMethods[m]:
		return m
	}
	return ""
}

func specIsPromiseAllShape(e *ast.Node) bool {
	e = specStrip(e)
	if ast.IsAwaitExpression(e) {
		e = specStrip(e.Expression())
	}
	return ast.IsCallExpression(e) && isPromiseAll(e)
}

func specUnwrapCall(e *ast.Node) *ast.Node {
	e = specStrip(e)
	if ast.IsAwaitExpression(e) {
		e = specStrip(e.Expression())
	}
	return e
}

func (sc *specChecker) stepCall(e *ast.Node) {
	call := specUnwrapCall(e)
	m := specStepCall(e)
	if strings.HasPrefix(m, "unknown:") {
		sc.add("The call '" + specText(call) + "' is not a workflow step: workflow." + m[len("unknown:"):] + " is not part of the DSL (do, sleep, suspend, milestone, approval, waitFor).")
	}
	if m == "waitFor" {
		sc.waitFor(call)
		return
	}
	if m == "expectEventually" && len(call.Arguments()) > 3 {
		sc.predicate("expectEventually", call.Arguments()[3])
	}
	for _, a := range call.Arguments() {
		if tsutil.IsFunctionLike(a) {
			continue
		}
		if m == "approval" && ast.IsObjectLiteralExpression(a) {
			for _, p := range a.Properties() {
				switch {
				case ast.IsPropertyAssignment(p) && !(ast.IsIdentifier(p.Name()) && p.Name().Text() == "schema"):
					sc.expr(p.Initializer())
				case ast.IsShorthandPropertyAssignment(p) && p.Name().Text() != "schema":
					sc.name(p.Name())
				}
			}
			continue
		}
		sc.expr(a)
	}
}

// waitFor checks workflow.waitFor(name, { check, input, until, every, timeout }).
// The until arrow is allowed here and nowhere else outside an array helper.
func (sc *specChecker) waitFor(call *ast.Node) {
	args := call.Arguments()
	if len(args) != 2 || !ast.IsObjectLiteralExpression(specStrip(args[1])) {
		sc.add("The call '" + specText(call) + "' is not a valid waitFor: it takes a step name and an options object, as in workflow.waitFor('Wait for host', { check: 'checkHost', until: (r) => r.ready, every: '15s', timeout: '20m' }).")
		for _, a := range args {
			if !tsutil.IsFunctionLike(a) {
				sc.expr(a)
			}
		}
		return
	}
	sc.expr(args[0])
	seen := map[string]bool{}
	for _, p := range specStrip(args[1]).Properties() {
		if !ast.IsPropertyAssignment(p) && !ast.IsShorthandPropertyAssignment(p) {
			sc.add("The waitFor option '" + specText(p) + "' is not part of the DSL. Use check, input, until, every or timeout.")
			continue
		}
		nameNode := p.Name()
		key := nameNode.Text()
		if !ast.IsIdentifier(nameNode) && !ast.IsStringLiteral(nameNode) {
			key = tsutil.NodeText(nameNode)
		}
		if !waitForOptionKeys[key] {
			sc.add("The waitFor option '" + key + "' is not part of the DSL. Use check, input, until, every or timeout.")
			continue
		}
		seen[key] = true
		if ast.IsShorthandPropertyAssignment(p) {
			sc.name(nameNode)
			continue
		}
		init := p.Initializer()
		switch key {
		case "check":
			if !ast.IsStringLiteral(specStrip(init)) {
				sc.add("The waitFor check '" + specText(init) + "' is not a string literal. Name the RPC to poll as a literal, for example check: 'checkHost'.")
			}
		case "until":
			sc.waitForUntil(init)
		default:
			sc.expr(init)
		}
	}
	for _, key := range []string{"check", "until", "every", "timeout"} {
		if !seen[key] {
			sc.add("The waitFor option '" + key + "' is missing. waitFor needs check, until, every and timeout.")
		}
	}
}

// predicate checks the arrow an expectEventually polls with: a single
// expression over the call's result, like a waitFor until.
func (sc *specChecker) predicate(what string, init *ast.Node) {
	fn := specStrip(init)
	if !ast.IsArrowFunction(fn) || ast.IsBlock(fn.Body()) {
		sc.add("The " + what + " predicate '" + specText(init) + "' must be an inline arrow function with a single expression body, such as (out) => out.ready.")
		return
	}
	if len(fn.Parameters()) > 1 {
		sc.add("The " + what + " predicate '" + specText(init) + "' takes the call's result as its one parameter, such as (out) => out.ready.")
		return
	}
	sc.push()
	for _, p := range fn.Parameters() {
		sc.declare(p.Name())
	}
	sc.expr(fn.Body())
	sc.pop()
}

func (sc *specChecker) waitForUntil(init *ast.Node) {
	fn := specStrip(init)
	if !ast.IsArrowFunction(fn) {
		sc.add("The waitFor until '" + specText(init) + "' must be an inline arrow function over the check result, such as (r) => r.ready.")
		return
	}
	body := fn.Body()
	if ast.IsBlock(body) {
		sc.add("The waitFor until '" + specText(fn) + "' needs a body that is a single expression, such as (r) => r.ready, not a block.")
		return
	}
	if len(fn.Parameters()) > 1 {
		sc.add("The waitFor until '" + specText(fn) + "' takes the check result as its one parameter, such as (r) => r.ready.")
		return
	}
	sc.push()
	for _, p := range fn.Parameters() {
		sc.declare(p.Name())
	}
	sc.expr(body)
	sc.pop()
}

func specIsAssignmentOperator(k ast.Kind) bool {
	return k >= ast.KindFirstAssignment && k <= ast.KindLastAssignment
}

// specCovered: a statement kind validateNoDisallowedPatterns already refuses,
// which it does for the statements of a block.
func specCovered(s *ast.Node) bool {
	return s.Parent != nil && ast.IsBlock(s.Parent) && !isDslAllowedStatement(s)
}

func (sc *specChecker) stmt(s *ast.Node, last bool) {
	if specCovered(s) {
		return
	}
	switch {
	case ast.IsBlock(s):
		sc.block(s.Statements())
	case ast.IsVariableStatement(s):
		_, decls := declarations(s)
		for _, d := range decls {
			if init := d.Initializer(); init != nil {
				switch {
				case specStepCall(init) != "":
					sc.stepCall(init)
				case specIsPromiseAllShape(init):
					sc.promiseAll(init)
				default:
					sc.expr(init)
				}
			}
			if len(sc.scopes) == 2 && ast.IsIdentifier(d.Name()) && d.Initializer() != nil {
				if _, ok := extractLiteralValue(d.Initializer()); ok {
					if sc.defaults == nil {
						sc.defaults = map[string]int{}
					}
					sc.defaults[d.Name().Text()] = scanner.GetECMALineOfPosition(ast.GetSourceFileOfNode(d), tsutil.NodeStart(d.Name())) + 1
				}
			}
			sc.declare(d.Name())
		}
	case ast.IsExpressionStatement(s):
		sc.expressionStatement(s)
	case ast.IsIfStatement(s):
		is := s.AsIfStatement()
		sc.expr(is.Expression)
		sc.stmt(is.ThenStatement, last)
		if is.ElseStatement != nil {
			sc.stmt(is.ElseStatement, last)
		}
	case ast.IsSwitchStatement(s):
		ss := s.AsSwitchStatement()
		sc.expr(ss.Expression)
		clauses := ss.CaseBlock.AsCaseBlock().Clauses.Nodes
		for i, clause := range clauses {
			cl := clause.AsCaseOrDefaultClause()
			if clause.Kind == ast.KindDefaultClause && i < len(clauses)-1 {
				sc.add("The switch default clause must be the last clause of '" + specText(s) + "'. Move it to the end.")
			}
			if n := len(cl.Statements.Nodes); n > 0 && i < len(clauses)-1 {
				last := cl.Statements.Nodes[n-1]
				if !ast.IsBreakStatement(last) && !ast.IsReturnStatement(last) && !ast.IsThrowStatement(last) {
					label := "default"
					if clause.Kind == ast.KindCaseClause {
						label = "case " + specText(cl.Expression)
					}
					sc.add("The switch clause '" + label + "' falls through into the next clause, which DSL workflows do not run. End it with break, return or throw, or stack the labels with no statements between them.")
				}
			}
			if clause.Kind == ast.KindCaseClause {
				if _, ok := literalScalar(specStrip(cl.Expression)); !ok && !ast.IsNoSubstitutionTemplateLiteral(specStrip(cl.Expression)) {
					sc.add("The switch case '" + specText(cl.Expression) + "' is not a literal: DSL switch cases must be string, number or boolean literals. Compare against a literal, or use if/else.")
				}
			}
			stmts := cl.Statements.Nodes
			if n := len(stmts); n > 0 && ast.IsBreakStatement(stmts[n-1]) {
				stmts = stmts[:n-1]
			}
			sc.block(stmts)
		}
	case ast.IsTryStatement(s):
		ts := s.AsTryStatement()
		if ts.FinallyBlock != nil {
			sc.add("try/finally is not supported in DSL workflows. Put the cleanup in both the try and the catch, or in a step function.")
		}
		sc.block(ts.TryBlock.Statements())
		if ts.CatchClause != nil {
			cc := ts.CatchClause.AsCatchClause()
			sc.push()
			if decl := cc.VariableDeclaration; decl != nil {
				if !ast.IsIdentifier(decl.Name()) {
					sc.add("The catch binding '" + specText(decl.Name()) + "' is not allowed in DSL workflows. Bind the error to one name, as in 'catch (e)', and read its fields from that.")
				}
				sc.declare(decl.Name())
			}
			sc.block(cc.Block.Statements())
			sc.pop()
		}
	case ast.IsForOfStatement(s):
		fs := s.AsForInOrOfStatement()
		if fs.AwaitModifier != nil {
			sc.add("The for await loop '" + specText(s) + "' is not allowed in DSL workflows. Loop over a data array with for..of, or move the stream into a step function.")
		}
		sc.expr(fs.Expression)
		sc.push()
		if ast.IsVariableDeclarationList(fs.Initializer) {
			for _, d := range fs.Initializer.AsVariableDeclarationList().Declarations.Nodes {
				sc.declare(d.Name())
			}
		} else if !containsWorkflowCall(fs.Statement) {
			sc.add("The for-of loop '" + specText(s) + "' must declare its item, as in 'for (const item of items)'.")
		}
		sc.stmt(fs.Statement, false)
		sc.pop()
	case ast.IsReturnStatement(s):
		if e := s.Expression(); e != nil {
			if specStepCall(e) != "" {
				sc.stepCall(e)
			} else {
				sc.expr(e)
			}
		}
	case ast.IsThrowStatement(s):
		sc.throwExpr(s)
	case ast.IsBreakStatement(s), ast.IsContinueStatement(s):
		sc.add("The statement '" + specText(s) + "' is not allowed in DSL workflows: break and continue are only allowed at the end of a switch case. Filter the array first, or use if/else.")
	case ast.IsWhileStatement(s), ast.IsDoStatement(s), ast.IsForStatement(s), ast.IsForInStatement(s):
	case ast.IsEmptyStatement(s):
	default:
		sc.add("The statement '" + specText(s) + "' is not allowed in DSL workflows. Move it into a step function.")
	}
}

func (sc *specChecker) throwExpr(s *ast.Node) {
	e := specStrip(s.Expression())
	if e != nil && ast.IsNewExpression(e) {
		name := ""
		if ast.IsIdentifier(e.Expression()) {
			name = e.Expression().Text()
		}
		if !strings.Contains(name, "Error") && !strings.Contains(name, "Exception") {
			sc.add("The throw '" + specText(s) + "' is not allowed in DSL workflows: throw an error such as 'new Error(...)' or 'new WorkflowCancelledException(...)'.")
		}
		for _, a := range e.Arguments() {
			sc.expr(a)
		}
		return
	}
	if e != nil {
		sc.expr(e)
	}
}

func (sc *specChecker) expressionStatement(s *ast.Node) {
	e := specStrip(s.Expression())
	if sc.scenario && isLoggerCall(e) {
		sc.add("The statement '" + specText(s) + "' logs from a scenario body, which is not part of the graph. Logging belongs in a pikkuScenarioStep, or the scenario reads a step's result instead.")
		return
	}
	switch {
	case specStepCall(e) != "":
		sc.stepCall(e)
		return
	case specIsPromiseAllShape(e):
		sc.promiseAll(e)
		return
	case ast.IsBinaryExpression(e) && specIsAssignmentOperator(e.AsBinaryExpression().OperatorToken.Kind):
		be := e.AsBinaryExpression()
		if k := be.OperatorToken.Kind; k != ast.KindEqualsToken && k != ast.KindPlusEqualsToken && k != ast.KindMinusEqualsToken {
			sc.add("The assignment '" + specText(e) + "' uses '" + specText(be.OperatorToken) + "': only =, += and -= are allowed in DSL workflows. Write it out, for example 'n = n * 2'.")
		}
		root := specStrip(be.Left)
		for ast.IsPropertyAccessExpression(root) {
			root = specStrip(root.Expression())
		}
		switch {
		case !ast.IsIdentifier(root):
			sc.add("The assignment '" + specText(e) + "' writes to an element or computed target, which is not allowed in DSL workflows. Assign to a variable or a property path ('obj.a.b = ...') instead.")
		case !sc.known(root.Text()):
			sc.add("The assignment '" + specText(e) + "' writes to a name that is not declared in this workflow. Declare it with let first.")
		}
		if specStepCall(be.Right) != "" {
			sc.stepCall(be.Right)
		} else {
			sc.expr(be.Right)
		}
		return
	case (ast.IsPrefixUnaryExpression(e) && isIncDec(e.AsPrefixUnaryExpression().Operator)) ||
		(ast.IsPostfixUnaryExpression(e) && isIncDec(e.AsPostfixUnaryExpression().Operator)):
		var operand *ast.Node
		if ast.IsPrefixUnaryExpression(e) {
			operand = e.AsPrefixUnaryExpression().Operand
		} else {
			operand = e.AsPostfixUnaryExpression().Operand
		}
		if !ast.IsIdentifier(specStrip(operand)) {
			sc.add("The statement '" + specText(e) + "' increments or decrements a property, which is not allowed in DSL workflows. Write 'obj.a = obj.a + 1' instead.")
		}
		return
	case ast.IsCallExpression(e) && ast.IsPropertyAccessExpression(e.Expression()) &&
		e.Expression().Name().Text() == "push" && ast.IsIdentifier(specStrip(e.Expression().Expression())):
		for _, a := range e.Arguments() {
			sc.expr(a)
		}
		return
	}
	if ast.IsAwaitExpression(e) {
		if awaitedNonWorkflowMessage(e) != "" {
			return
		}
	} else if ast.IsCallExpression(e) && (strictCallMessage(e) != "" || nondeterministicMessage(e) != "") {
		return
	}
	sc.add("The statement '" + specText(s) + "' is not a workflow step, an assignment, ++/--, push or Promise.all, so it is not part of the graph. Move it into a step function.")
}

func isIncDec(k ast.Kind) bool { return k == ast.KindPlusPlusToken || k == ast.KindMinusMinusToken }

func (sc *specChecker) promiseAll(e *ast.Node) {
	call := specUnwrapCall(e)
	args := call.Arguments()
	if !isParallelFanout(call) && !isParallelGroup(call) {
		sc.add("The Promise.all call '" + specText(call) + "' is not allowed in DSL workflows: its argument must be a list of steps or array.map(...) over a data array.")
		return
	}
	arg := specStrip(args[0])
	if ast.IsArrayLiteralExpression(arg) {
		for _, el := range arg.Elements() {
			if specStepCall(el) != "" {
				sc.stepCall(el)
			} else {
				sc.add("The Promise.all element '" + specText(el) + "' is not a workflow step. Use only workflow.do(...) calls in the list.")
			}
		}
		return
	}
	sc.expr(arg.Expression().Expression())
	margs := arg.Arguments()
	if len(margs) == 0 || !tsutil.IsFunctionLike(margs[0]) {
		return
	}
	fn := margs[0]
	sc.push()
	for _, p := range fn.Parameters() {
		sc.declare(p.Name())
	}
	body := fn.Body()
	switch {
	case ast.IsBlock(body):
		sc.block(body.Statements())
	case specStepCall(body) != "":
		sc.stepCall(body)
	default:
		sc.add("The parallel fanout body '" + specText(body) + "' is not a workflow step. Use workflow.do(...) as the body.")
	}
	sc.pop()
}

func (sc *specChecker) name(id *ast.Node) {
	n := id.Text()
	switch n {
	case "undefined", "NaN", "Infinity", "Object", "workflow", "scenario", "virtualUsers":
		return
	}
	if sc.known(n) || sc.literalConsts[n] {
		return
	}
	if sc.moduleNames[n] {
		sc.add("The module-level value '" + n + "' is not a literal const, so the workflow graph cannot read it. Use a const with a literal value, or compute it inside a step function and pass the result on.")
		return
	}
	sc.add("The name '" + n + "' is not defined in this DSL workflow: it would be read as an input field of the same name. Declare it in the workflow with const/let, or read it from the input or a step result.")
}

func (sc *specChecker) forbidden(e *ast.Node, op string) {
	sc.add("The expression '" + specText(e) + "' uses '" + op + "', which is not allowed in DSL workflows. Compute the value inside a step function.")
}

func (sc *specChecker) expr(e *ast.Node) {
	e = specStrip(e)
	if e == nil {
		return
	}
	switch e.Kind {
	case ast.KindStringLiteral, ast.KindNumericLiteral, ast.KindNoSubstitutionTemplateLiteral,
		ast.KindTrueKeyword, ast.KindFalseKeyword, ast.KindNullKeyword:
		return
	case ast.KindRegularExpressionLiteral:
		sc.add("The regular expression '" + specText(e) + "' is not allowed in DSL workflows. Move the matching into a step function.")
		return
	case ast.KindBigIntLiteral:
		sc.add("The bigint literal '" + specText(e) + "' is not allowed in DSL workflows. Use a number.")
		return
	}
	switch {
	case ast.IsIdentifier(e):
		sc.name(e)
	case ast.IsTemplateExpression(e):
		for _, span := range e.AsTemplateExpression().TemplateSpans.Nodes {
			sc.expr(span.Expression())
		}
	case ast.IsArrayLiteralExpression(e):
		for _, el := range e.Elements() {
			sc.expr(el)
		}
	case ast.IsObjectLiteralExpression(e):
		sc.objectLiteral(e)
	case ast.IsPropertyAccessExpression(e):
		obj := e.Expression()
		if ast.IsIdentifier(obj) && obj.Text() == "Math" {
			sc.add("The value '" + specText(e) + "' is not allowed in DSL workflows: only Math.min, max, round, floor, ceil and abs can be used. Compute it inside a step function.")
			return
		}
		switch e.Name().Text() {
		case "__proto__", "constructor", "prototype":
			sc.add("The property access '" + specText(e) + "' reaches the prototype, which is not allowed in DSL workflows.")
		}
		sc.expr(obj)
	case ast.IsElementAccessExpression(e):
		sc.expr(e.Expression())
		sc.expr(e.AsElementAccessExpression().ArgumentExpression)
	case ast.IsConditionalExpression(e):
		ce := e.AsConditionalExpression()
		sc.expr(ce.Condition)
		sc.expr(ce.WhenTrue)
		sc.expr(ce.WhenFalse)
	case ast.IsPrefixUnaryExpression(e):
		pu := e.AsPrefixUnaryExpression()
		switch pu.Operator {
		case ast.KindExclamationToken, ast.KindMinusToken, ast.KindPlusToken:
		case ast.KindPlusPlusToken, ast.KindMinusMinusToken:
			sc.add("The expression '" + specText(e) + "' increments or decrements inside another expression, which is not allowed in DSL workflows. Use a statement of its own ('n++' or 'n += 1').")
		default:
			sc.forbidden(e, "~")
		}
		sc.expr(pu.Operand)
	case ast.IsPostfixUnaryExpression(e):
		sc.add("The expression '" + specText(e) + "' increments or decrements inside another expression, which is not allowed in DSL workflows. Use a statement of its own ('n++' or 'n += 1').")
	case ast.IsBinaryExpression(e):
		be := e.AsBinaryExpression()
		k := be.OperatorToken.Kind
		switch {
		case specIsAssignmentOperator(k):
			sc.add("The assignment '" + specText(e) + "' is inside another expression, which is not allowed in DSL workflows. Make it a statement of its own.")
		case !specAllowedBinary(k):
			sc.forbidden(e, specText(be.OperatorToken))
		}
		sc.expr(be.Left)
		sc.expr(be.Right)
	case ast.IsTypeOfExpression(e):
		sc.forbidden(e, "typeof")
		sc.expr(e.Expression())
	case e.Kind == ast.KindDeleteExpression:
		sc.forbidden(e, "delete")
		sc.expr(e.Expression())
	case e.Kind == ast.KindVoidExpression:
		sc.forbidden(e, "void")
		sc.expr(e.Expression())
	case ast.IsAwaitExpression(e):
		if awaitedNonWorkflowMessage(e) != "" {
			return
		}
		sc.add("The await '" + specText(e) + "' inside an expression is not allowed in DSL workflows. Await steps in a statement of their own.")
	case ast.IsNewExpression(e):
		if nondeterministicMessage(e) != "" {
			return
		}
		sc.add("The expression '" + specText(e) + "' is not allowed in DSL workflows: objects cannot be created in the workflow body. Create the value inside a step function.")
	case ast.IsArrowFunction(e), ast.IsFunctionExpression(e):
		sc.add("The function '" + specText(e) + "' is not allowed in DSL workflows outside an array helper. Move it into a step function.")
	case ast.IsCallExpression(e):
		sc.call(e)
	case ast.IsSpreadElement(e):
		sc.expr(e.Expression())
	case ast.IsTaggedTemplateExpression(e):
		sc.add("The tagged template '" + specText(e) + "' is not allowed in DSL workflows. Use a plain template string, or a step function.")
	default:
		sc.add("The expression '" + specText(e) + "' (" + syntaxKindName(e.Kind) + ") is not allowed in DSL workflows. Move it into a step function.")
	}
}

func specAllowedBinary(k ast.Kind) bool {
	switch k {
	case ast.KindPlusToken, ast.KindMinusToken, ast.KindAsteriskToken, ast.KindSlashToken, ast.KindPercentToken,
		ast.KindEqualsEqualsEqualsToken, ast.KindExclamationEqualsEqualsToken, ast.KindEqualsEqualsToken, ast.KindExclamationEqualsToken,
		ast.KindLessThanToken, ast.KindLessThanEqualsToken, ast.KindGreaterThanToken, ast.KindGreaterThanEqualsToken,
		ast.KindAmpersandAmpersandToken, ast.KindBarBarToken, ast.KindQuestionQuestionToken:
		return true
	}
	return false
}

func (sc *specChecker) objectLiteral(e *ast.Node) {
	for _, p := range e.Properties() {
		switch {
		case ast.IsPropertyAssignment(p):
			if ast.IsComputedPropertyName(p.Name()) {
				sc.add("The computed object key '" + specText(p.Name()) + "' is not allowed in DSL workflows. Use a fixed key.")
			}
			sc.expr(p.Initializer())
		case ast.IsShorthandPropertyAssignment(p):
			sc.name(p.Name())
		case ast.IsSpreadAssignment(p):
			sc.expr(p.Expression())
		default:
			sc.add("The object member '" + specText(p) + "' is not allowed in DSL workflows: only 'key: value', shorthand and spread members. Move the function into a step function.")
		}
	}
}

func (sc *specChecker) callMessage(e *ast.Node) {
	sc.add("The call '" + specText(e) + "' is not allowed in DSL workflows: only workflow steps, array helpers with an inline arrow and a fixed set of pure methods can be called. Move it into a step function.")
}

func (sc *specChecker) args(e *ast.Node) {
	for _, a := range e.Arguments() {
		sc.expr(a)
	}
}

func (sc *specChecker) call(e *ast.Node) {
	c := specStrip(e.Expression())
	if specStepCall(e) != "" {
		sc.add("The step call '" + specText(e) + "' inside an expression is not allowed in DSL workflows. Assign it to a variable first ('const x = await workflow.do(...)') and use the variable.")
		return
	}
	if strictCallMessage(e) != "" || nondeterministicMessage(e) != "" {
		return
	}
	report := func() { sc.callMessage(e) }
	if ast.IsPropertyAccessExpression(c) {
		m := c.Name().Text()
		obj := specStrip(c.Expression())
		if ast.IsIdentifier(obj) {
			switch obj.Text() {
			case "Math":
				if !specMathFns[m] {
					report()
				}
				sc.args(e)
				return
			case "Date":
				report()
				sc.args(e)
				return
			case "Object":
				if m != "keys" && m != "values" && m != "entries" {
					report()
				}
				sc.args(e)
				return
			case "JSON":
				if m != "stringify" || len(e.Arguments()) != 1 {
					report()
				}
				sc.args(e)
				return
			case "Array", "Number", "String", "Boolean", "Promise", "console":
				report()
				sc.args(e)
				return
			}
		}
		if specArrayHelpers[m] {
			sc.expr(obj)
			fn := firstArg(e)
			if fn == nil || !tsutil.IsFunctionLike(fn) {
				report()
				sc.args(e)
				return
			}
			var body *ast.Node
			if b := fn.Body(); ast.IsBlock(b) {
				if st := b.Statements(); len(st) == 1 && ast.IsReturnStatement(st[0]) && st[0].Expression() != nil {
					body = st[0].Expression()
				}
			} else {
				body = b
			}
			if body == nil {
				sc.add("The array call '" + specText(e) + "' is not allowed in DSL workflows: it needs an inline arrow function whose body is a single expression. Compute it inside a step function.")
				return
			}
			sc.push()
			for _, p := range fn.Parameters() {
				sc.declare(p.Name())
			}
			sc.expr(body)
			sc.pop()
			for _, a := range e.Arguments()[1:] {
				sc.expr(a)
			}
			return
		}
		if !specPureMethods[m] {
			report()
		}
		sc.expr(obj)
		sc.args(e)
		return
	}
	if ast.IsIdentifier(c) {
		if n := c.Text(); n != "String" && n != "Number" && n != "Boolean" {
			report()
		}
		sc.args(e)
		return
	}
	report()
}

func firstArg(call *ast.Node) *ast.Node {
	if a := call.Arguments(); len(a) > 0 {
		return a[0]
	}
	return nil
}

// isLoggerCall: `logger.<m>(...)`, the one effect a scenario body used to be
// able to take from its services.
func isLoggerCall(e *ast.Node) bool {
	if !ast.IsCallExpression(e) {
		return false
	}
	c := specStrip(e.Expression())
	return ast.IsPropertyAccessExpression(c) && ast.IsIdentifier(specStrip(c.Expression())) && specStrip(c.Expression()).Text() == "logger"
}

// scenarioReason words the refusals of a scenario body for a scenario author:
// the DSL messages point a workflow author at pikkuWorkflowComplexFunc or a
// step function, and a scenario's step function is a pikkuScenarioStep.
func scenarioReason(reason string) string {
	for _, r := range [][2]string{
		{"Inline workflow.do with function argument is not allowed in DSL workflows. Use pikkuWorkflowComplexFunc instead.",
			"An inline scenario.do closure is not allowed in a scenario. Move it into a pikkuScenarioStep and call it with scenario.given/when/then."},
		{"Use pikkuWorkflowComplexFunc for a control-flow/counting loop, or iterate over a real input array.",
			"Iterate over a real input array."},
		{"Use pikkuWorkflowComplexFunc for work that is not a flat list of steps.", "Move other work into a pikkuScenarioStep."},
		{replayHint, " Move it into a pikkuScenarioStep and call it with scenario.given/when/then."},
	} {
		reason = strings.ReplaceAll(reason, r[0], r[1])
	}
	return reason
}
