package visit

import (
	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/checker"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// memberKey is the name of an object member written as an identifier, a string
// or a number; ok is false for a computed key, which has no fixed name.
func memberKey(name *ast.Node) (string, bool) {
	if name != nil && (ast.IsIdentifier(name) || ast.IsStringLiteral(name) || ast.IsNumericLiteral(name) || ast.IsNoSubstitutionTemplateLiteral(name)) {
		return name.Text(), true
	}
	return "", false
}

// isPropKey: name is the fixed key want.
func isPropKey(name *ast.Node, want string) bool {
	k, ok := memberKey(name)
	return ok && k == want
}

// computedKeyMessage refuses an option written with a computed key.
func computedKeyMessage(what string, p *ast.Node, example string) string {
	return "The " + what + " '" + utf16Prefix(tsutil.NodeText(p), 60) + "' has a computed key, which the workflow graph cannot read. Write the option's name, as in " + example + "."
}

// inputDefaultMessage refuses a default on the input parameter.
func inputDefaultMessage(param *ast.Node) string {
	return "The input parameter '" + utf16Prefix(tsutil.NodeText(param.Name()), 60) + "' has a default value. A default applies only when the input is undefined, which the workflow graph has no exact expression for. Remove the default and handle a missing input where it is read (e.g. `data === undefined ? fallback : data.a`)."
}

// assignedStatement is the expression statement an assignment is, through
// parentheses, or nil when it is part of a larger expression.
func assignedStatement(assign *ast.Node) *ast.Node {
	p := assign.Parent
	for p != nil && ast.IsParenthesizedExpression(p) {
		p = p.Parent
	}
	if p != nil && ast.IsExpressionStatement(p) {
		return p
	}
	return nil
}

// validateInputAssignments refuses an assignment to the input parameter that
// is not a statement of its own at the top of the body. Whether a read of the
// parameter means the input or the step result assigned to it is decided once,
// in source order; only a top-level statement runs exactly once, in that order.
func (c *dslCtx) validateInputAssignments(body *ast.Node) {
	params := c.arrow.Parameters()
	if len(params) < 2 || !ast.IsIdentifier(params[1].Name()) {
		return
	}
	name := params[1].Name().Text()
	isInput := func(n *ast.Node) bool {
		n = specStrip(n)
		return n != nil && ast.IsIdentifier(n) && c.declOf(n) == params[1]
	}
	check := func(assign *ast.Node) {
		stmt := assignedStatement(assign)
		if stmt != nil && stmt.Parent == body {
			return
		}
		text := assign
		if stmt != nil {
			text = stmt
		}
		c.addError("The assignment '" + utf16Prefix(tsutil.NodeText(text), 60) + "' reassigns the input parameter '" + name + "' inside an if, a loop, a try or a callback. Whether a later read of '" + name + "' means the input or the new value is fixed when the workflow compiles, so the graph would read the new value even when this assignment did not run. Bind the new value to its own name (`const result = await workflow.do(...)`), or copy the input into a let first (`let current = " + name + "`) and reassign that.")
	}
	var visit func(n *ast.Node)
	visit = func(n *ast.Node) {
		switch {
		case ast.IsBinaryExpression(n) && specIsAssignmentOperator(n.AsBinaryExpression().OperatorToken.Kind) && isInput(n.AsBinaryExpression().Left):
			check(n)
		case ast.IsPrefixUnaryExpression(n) && isIncDec(n.AsPrefixUnaryExpression().Operator) && isInput(n.AsPrefixUnaryExpression().Operand):
			check(n)
		case ast.IsPostfixUnaryExpression(n) && isIncDec(n.AsPostfixUnaryExpression().Operator) && isInput(n.AsPostfixUnaryExpression().Operand):
			check(n)
		}
		n.ForEachChild(func(ch *ast.Node) bool { visit(ch); return false })
	}
	visit(body)
}

// objectPrototypeMembers are the members every value inherits from
// Object.prototype, other than the three validateDslSpec already refuses.
var objectPrototypeMembers = map[string]bool{
	"__defineGetter__": true, "__defineSetter__": true, "__lookupGetter__": true, "__lookupSetter__": true,
	"hasOwnProperty": true, "isPrototypeOf": true, "propertyIsEnumerable": true,
	"toLocaleString": true, "toString": true, "valueOf": true,
}

// builtinPrototypeMembers are the members a function, an array, a string, a number or a
// boolean inherits from its prototype, except length.
var builtinPrototypeMembers = map[string]bool{}

func init() {
	for _, n := range []string{"apply", "bind", "call", "anchor", "at", "big", "blink", "bold", "charAt", "charCodeAt", "codePointAt", "concat", "copyWithin",
		"endsWith", "entries", "every", "fill", "filter", "find", "findIndex", "findLast", "findLastIndex", "fixed", "flat", "flatMap",
		"fontcolor", "fontsize", "forEach", "includes", "indexOf", "isWellFormed", "italics", "join", "keys", "lastIndexOf", "link",
		"localeCompare", "map", "match", "matchAll", "normalize", "padEnd", "padStart", "pop", "push", "reduce", "reduceRight", "repeat",
		"replace", "replaceAll", "reverse", "search", "shift", "slice", "small", "some", "sort", "splice", "split", "startsWith", "strike",
		"sub", "substr", "substring", "sup", "toExponential", "toFixed", "toLocaleLowerCase", "toLocaleUpperCase", "toLowerCase",
		"toPrecision", "toReversed", "toSorted", "toSpliced", "toUpperCase", "toWellFormed", "trim", "trimEnd", "trimLeft", "trimRight",
		"trimStart", "unshift", "values", "with"} {
		builtinPrototypeMembers[n] = true
	}
}

// builtinInterfaces declare the prototypes of the values a workflow holds.
var builtinInterfaces = map[string]bool{"Function": true, "CallableFunction": true, "NewableFunction": true, "Object": true, "Array": true, "ReadonlyArray": true, "String": true, "Number": true, "Boolean": true}

// validateBuiltinMemberReads refuses a read, not a call, of a member a value
// inherits from its prototype: the graph reads only a value's own fields, so
// `r.toUpperCase` is undefined there and a function in the body.
func (c *dslCtx) validateBuiltinMemberReads(body *ast.Node) {
	refuse := func(n *ast.Node, name string) {
		c.addError("The read '" + utf16Prefix(tsutil.NodeText(n), 60) + "' reaches '" + name + "', a member the value inherits rather than one of its own fields, which the workflow graph does not read. Call a supported method (`s.toUpperCase()`), or read a field the value's type declares.")
	}
	isCallee := func(n *ast.Node) bool {
		return n.Parent != nil && ast.IsCallExpression(n.Parent) && n.Parent.Expression() == n
	}
	var visit func(n *ast.Node)
	visit = func(n *ast.Node) {
		switch {
		case ast.IsPropertyAccessExpression(n) && !isCallee(n):
			if name := n.Name().Text(); c.readsInheritedMember(c.s.Checker.GetTypeAtLocation(n.Expression()), name) {
				refuse(n, name)
			}
		case ast.IsElementAccessExpression(n) && !isCallee(n):
			if key, ok := c.resolveString(n.AsElementAccessExpression().ArgumentExpression); ok &&
				c.readsInheritedMember(c.s.Checker.GetTypeAtLocation(n.Expression()), key) {
				refuse(n, key)
			}
		case ast.IsBindingElement(n) && n.Parent != nil && ast.IsObjectBindingPattern(n.Parent):
			if key := patternKey(n); key != "" && c.readsInheritedMember(c.s.Checker.GetTypeAtLocation(n.Parent), key) {
				owner := n.Parent
				for owner.Parent != nil && (ast.IsBindingElement(owner.Parent) || ast.IsObjectBindingPattern(owner.Parent)) {
					owner = owner.Parent
				}
				if owner.Parent != nil && ast.IsVariableDeclaration(owner.Parent) && owner.Parent.Parent != nil {
					owner = owner.Parent.Parent
				}
				c.addError("The destructuring '" + utf16Prefix(tsutil.NodeText(owner), 60) + "' reads '" + key + "', a member the value inherits rather than one of its own fields, which the workflow graph does not read. Destructure fields the value's type declares, and call a supported method where it is needed (`s.toUpperCase()`).")
			}
		}
		n.ForEachChild(func(ch *ast.Node) bool { visit(ch); return false })
	}
	if params := c.arrow.Parameters(); len(params) >= 2 && ast.IsObjectBindingPattern(params[1].Name()) {
		visit(params[1].Name())
	}
	visit(body)
}

// readsInheritedMember: reading name off a value of type t may reach a member
// of a built-in prototype. Every value inherits Object.prototype; for the
// array, string, number and boolean members the type says whether the value
// can be one. Off a value typed any nothing but an Object.prototype member is
// refused: before a project's types are generated every step result is any,
// and real fields share these names (push, values, map). The evaluator fails a
// read that reaches an inherited member at run time instead.
func (c *dslCtx) readsInheritedMember(t *checker.Type, name string) bool {
	if objectPrototypeMembers[name] {
		return true
	}
	if !builtinPrototypeMembers[name] || t == nil {
		return false
	}
	members := []*checker.Type{t}
	if t.Flags()&checker.TypeFlagsUnion != 0 {
		members = t.Types()
	}
	for _, m := range members {
		if m.Flags()&(checker.TypeFlagsAny|checker.TypeFlagsUnknown) != 0 {
			continue
		}
		if prop := c.s.Checker.GetPropertyOfType(m, name); prop != nil {
			for _, d := range prop.Declarations {
				if p := d.Parent; p != nil && ast.IsInterfaceDeclaration(p) && builtinInterfaces[p.Name().Text()] &&
					ast.GetSourceFileOfNode(p).IsDeclarationFile {
					return true
				}
			}
		}
	}
	return false
}
