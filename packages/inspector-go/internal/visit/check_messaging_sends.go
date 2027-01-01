package visit

import (
	"fmt"

	"github.com/microsoft/typescript-go/shim/ast"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

func init() {
	Register(Visitor{Name: "checkMessagingSends", Phase: PhaseRoutes, Order: OrderCheckMessagingSends, Visit: (*Context).checkMessagingSends})
}

// checkMessagingSends reports PKU959: `slack.send` read off the variable a
// `wireMessaging` call was assigned to, instead of off the messaging service.
// Such a send skips the host's messageDeliveryService and really goes out.
func (s *Context) checkMessagingSends(node *ast.Node) {
	if !ast.IsPropertyAccessExpression(node) || node.Name().Text() != "send" {
		return
	}
	sender := tsutil.UnwrapNonNullParens(node.Expression())
	if !ast.IsIdentifier(sender) {
		return
	}
	for _, d := range s.declsOf(sender) {
		if !ast.IsVariableDeclaration(d) || d.Initializer() == nil {
			continue
		}
		obj := wiringCall(d.Initializer(), "wireMessaging")
		if obj == nil {
			continue
		}
		name := tsutil.GetPropertyValue(obj, "name").AsString()
		if name == "" {
			name = "<name>"
		}
		s.Log.Diagnostic(diag.Error, diag.SentWithoutMessaging, fmt.Sprintf(
			"`%s` at %s sends around the messaging service, so a host that keeps the messages of an app that is being built cannot stop it. Take `messaging` from the function's services and use `messaging.%s.send`.",
			snippet(node), s.nodePosition(node), name))
		return
	}
}
