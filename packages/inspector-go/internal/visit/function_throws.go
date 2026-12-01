package visit

import (
	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/checker"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// thrownErrors lists the PikkuError subclasses a handler body constructs with
// `new X(...)`, wherever it sits: under `throw`, or in a factory handed to
// something that throws it, like `executeTakeFirstOrThrow(() => new X())`. One
// that is built and returned is listed too. A rethrow is skipped, and so is
// whatever the calls it makes may throw. Status and message come from the
// addError call beside the class when its source file is part of the program;
// a class declared in a package's .d.ts is left for the reader to look up.
func (s *Context) thrownErrors(handler *ast.Node) []state.ThrownError {
	var out []state.ThrownError
	seen := map[string]bool{}
	tsutil.Walk(handler, func(n *ast.Node) {
		if !ast.IsNewExpression(n) || !ast.IsIdentifier(n.Expression()) {
			return
		}
		expr := n
		t := s.Checker.GetTypeAtLocation(expr)
		if t == nil || !s.typeExtendsCore(t, map[*checker.Type]bool{}, "PikkuError") {
			return
		}
		name := expr.Expression().Text()
		if seen[name] {
			return
		}
		seen[name] = true
		thrown := state.ThrownError{Name: name}
		if sym := t.Symbol(); sym != nil && len(sym.Declarations) > 0 {
			readRegisteredError(ast.GetSourceFileOfNode(sym.Declarations[0]), name, &thrown)
		}
		out = append(out, thrown)
	})
	return out
}

// readRegisteredError fills status and message from a top-level
// `addError(name, { status, message })` in sf.
func readRegisteredError(sf *ast.SourceFile, name string, into *state.ThrownError) {
	if sf == nil || sf.IsDeclarationFile {
		return
	}
	for _, statement := range sf.Statements.Nodes {
		if !ast.IsExpressionStatement(statement) {
			continue
		}
		call := statement.Expression()
		if !ast.IsCallExpression(call) || !ast.IsIdentifier(call.Expression()) || call.Expression().Text() != "addError" {
			continue
		}
		args := call.Arguments()
		if len(args) < 2 || !ast.IsIdentifier(args[0]) || args[0].Text() != name || !ast.IsObjectLiteralExpression(args[1]) {
			continue
		}
		if status := tsutil.GetPropertyValue(args[1], "status"); status.Num != nil {
			into.Status = status.Num
		}
		if message := tsutil.GetPropertyValue(args[1], "message").AsString(); message != "" {
			into.Message = message
		}
		return
	}
}
