package finalize

import (
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

func TestAuditedFunctionKeepsItsWireServices(t *testing.T) {
	st := state.New(".")
	kysely := state.ServicesMeta{Optimized: true, Services: []string{"kysely"}}
	st.Functions.Meta.Set("audited", &state.FunctionMeta{Services: kysely, Audit: &state.AuditMeta{Durability: "best-effort"}})
	st.Functions.Meta.Set("plain", &state.FunctionMeta{Services: kysely})

	markSingletonServicesOnly(st, map[string]bool{})

	if audited, _ := st.Functions.Meta.Get("audited"); audited.SingletonServicesOnly != nil {
		t.Fatal("audited function marked singletonServicesOnly")
	}
	if plain, _ := st.Functions.Meta.Get("plain"); plain.SingletonServicesOnly == nil {
		t.Fatal("plain function not marked singletonServicesOnly")
	}
}
