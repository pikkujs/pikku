package visit

import (
	"strings"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// Keep every child, including unsupported syntax, so the shared lowering pass
// can reject a body rather than accidentally compile only part of it.
type atomicNode struct {
	Kind     string       `json:"kind"`
	Text     string       `json:"text,omitempty"`
	Children []atomicNode `json:"children,omitempty"`
}

func atomicTree(n *ast.Node) atomicNode {
	node := atomicNode{Kind: strings.TrimPrefix(n.Kind.String(), "Kind")}
	if ast.IsIdentifier(n) || ast.IsStringLiteral(n) {
		node.Text = n.Text()
	}
	if ast.IsNumericLiteral(n) {
		node.Text = tsutil.NodeText(n)
	}
	if ast.IsVariableDeclarationList(n) && n.Flags&ast.NodeFlagsConst == 0 {
		node.Kind = "MutableDeclaration"
	}
	n.ForEachChild(func(child *ast.Node) bool {
		node.Children = append(node.Children, atomicTree(child))
		return false
	})
	return node
}

func (s *Context) visitAtomic(n *ast.Node) {
	args := n.Arguments()
	decl := n.Parent
	if len(args) != 1 || !ast.IsObjectLiteralExpression(args[0]) ||
		!ast.IsVariableDeclaration(decl) || !ast.IsIdentifier(decl.Name()) ||
		!ast.IsVariableDeclarationList(decl.Parent) || decl.Parent.Flags&ast.NodeFlagsConst == 0 ||
		!tsutil.HasExportModifier(decl.Parent.Parent) {
		s.Log.Critical(diag.InvalidValue, "Declare an atomic function as export const name = pikkuAtomicFunc({ ... }).")
		return
	}
	var def jsObject
	def.set("name", decl.Name().Text())
	def.set("sourceFile", ast.GetSourceFileOfNode(n).FileName())
	def.set("config", atomicTree(args[0]))
	s.State.AtomicFunctions = append(s.State.AtomicFunctions, def.raw())
}
