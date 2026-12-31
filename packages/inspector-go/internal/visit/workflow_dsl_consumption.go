package visit

import "github.com/microsoft/typescript-go/shim/ast"

// Syntax owned by a translation has no independent run-time operation. Walk
// its children anyway: consuming a declaration never consumes its initializer.
func structuralSyntax(n *ast.Node) bool {
	switch n.Kind {
	case ast.KindBlock, ast.KindVariableDeclarationList, ast.KindVariableDeclaration,
		ast.KindObjectBindingPattern, ast.KindArrayBindingPattern, ast.KindBindingElement,
		ast.KindParameter, ast.KindCaseBlock, ast.KindCaseClause, ast.KindDefaultClause,
		ast.KindCatchClause, ast.KindBreakStatement, ast.KindAwaitExpression,
		ast.KindParenthesizedExpression, ast.KindAsExpression, ast.KindTypeAssertionExpression,
		ast.KindSatisfiesExpression, ast.KindNonNullExpression, ast.KindTemplateSpan,
		ast.KindSpreadElement, ast.KindSpreadAssignment, ast.KindPropertyAssignment, ast.KindShorthandPropertyAssignment,
		ast.KindEqualsGreaterThanToken, ast.KindQuestionToken, ast.KindColonToken,
		ast.KindTemplateHead, ast.KindTemplateMiddle, ast.KindTemplateTail:
		return true
	}
	p := n.Parent
	if p == nil {
		return false
	}
	switch p.Kind {
	case ast.KindPropertyAssignment, ast.KindParameter, ast.KindVariableDeclaration:
		return p.Name() == n
	case ast.KindBindingElement:
		return p.Name() == n || (p.AsBindingElement().PropertyName == n && (ast.IsIdentifier(n) || ast.IsStringLiteral(n)))
	case ast.KindBinaryExpression:
		return p.AsBinaryExpression().OperatorToken == n
	case ast.KindCaseClause:
		return p.AsCaseOrDefaultClause().Expression == n
	case ast.KindPropertyAccessExpression:
		return p.Name() == n || n.Kind == ast.KindQuestionDotToken || ast.IsIdentifier(n)
	case ast.KindElementAccessExpression:
		return n.Kind == ast.KindQuestionDotToken
	case ast.KindCallExpression, ast.KindNewExpression:
		return p.Expression() == n && (ast.IsIdentifier(n) || ast.IsPropertyAccessExpression(n))
	}
	return false
}

func (c *dslCtx) unconsumedSource() *ast.Node {
	for _, p := range c.arrow.Parameters() {
		if n := c.firstUnconsumed(p); n != nil {
			return n
		}
	}
	return c.firstUnconsumed(c.arrow.Body())
}

func (c *dslCtx) firstUnconsumed(n *ast.Node) *ast.Node {
	if ast.IsTypeNode(n) {
		return nil
	}
	if !c.consumed[n] && !structuralSyntax(n) {
		return n
	}
	var found *ast.Node
	n.ForEachChild(func(ch *ast.Node) bool {
		found = c.firstUnconsumed(ch)
		return found != nil
	})
	return found
}

// Mark literal defaults only after extractLiteralValue has decoded every member.
func (c *dslCtx) consumeLiteral(n *ast.Node) {
	c.consumed[n] = true
	if ast.IsArrayLiteralExpression(n) {
		for _, e := range n.Elements() {
			c.consumeLiteral(e)
		}
	} else if ast.IsObjectLiteralExpression(n) {
		for _, p := range n.Properties() {
			c.consumeLiteral(p.Initializer())
		}
	}
}

func (c *dslCtx) consumePath(n *ast.Node) {
	for n != nil {
		n = specStrip(n)
		c.consumed[n] = true
		if ast.IsElementAccessExpression(n) {
			c.consumed[specStrip(n.AsElementAccessExpression().ArgumentExpression)] = true
		} else if !ast.IsPropertyAccessExpression(n) {
			break
		}
		n = n.Expression()
	}
}
