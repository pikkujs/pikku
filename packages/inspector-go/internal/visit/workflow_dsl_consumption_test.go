package visit

import (
	"testing"

	"github.com/microsoft/typescript-go/shim/ast"
)

func TestConsumedParentDoesNotHideMissingTranslation(t *testing.T) {
	arrow := parseExpression(t, "async () => { await workflow.do('send', 'rpc', {}, { retries }) }")
	statement := arrow.Body().Statements()[0]
	call := statement.Expression().Expression()
	consumed := map[*ast.Node]bool{statement: true, call: true}
	for _, arg := range call.Arguments() {
		consumed[arg] = true
	}
	shorthand := call.Arguments()[3].Properties()[0].Name()
	ctx := dslCtx{arrow: arrow, consumed: consumed}
	if got := ctx.unconsumedSource(); got != shorthand {
		t.Fatalf("want unconsumed shorthand, got %v", got)
	}
	consumed[shorthand] = true
	if got := ctx.unconsumedSource(); got != nil {
		t.Fatalf("unconsumed after translating all arguments: %v", got)
	}
	delete(consumed, call)
	if got := ctx.unconsumedSource(); got != call {
		t.Fatalf("want unconsumed call, got %v", got)
	}
}
