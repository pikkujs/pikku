package analyze

import (
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// An attention func is checked like any function and is invoked by name, with a
// contract the inspector declares and no exposure. The Rust inspector asserts the same in tests/attention_func.rs.
const attentionSource = `import { pikkuAttentionFunc, pikkuFunc } from './core.js'

export const healthAttention = pikkuAttentionFunc({
  widget: 'health.verdict',
  every: '1m',
  func: async ({ logger }, { projectKey }: { projectKey: string }, { rpc }) => {
    logger.info(projectKey)
    await rpc.invoke('ordinary')
    return { score: 0.5 }
  },
})

export const ordinary = pikkuFunc<void, void>({
  func: async () => {},
})
`

func TestAttentionFuncMeta(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "src", "attention.ts"), []byte(attentionSource), 0o644); err != nil {
		t.Fatal(err)
	}
	root, files := classificationRequest(t, dir)
	res, err := Run(protocol.Request{RouteFiles: files, Options: protocol.Options{
		RootDir: root, Tsconfig: root + "/tsconfig.json",
		SchemaConfig: &protocol.SchemaConfig{Tsconfig: root + "/tsconfig.json"},
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range res.Diagnostics {
		if d.Code == diag.GeneratedSchemaHasUnknown {
			t.Errorf("a score-only attention func passes: %s", d.Message)
		}
	}
	m := res.State.Functions.Meta.At("healthAttention")
	if m == nil {
		t.Fatal("no meta for healthAttention")
	}
	if m.InputSchemaName == nil || *m.InputSchemaName != "HealthAttentionInput" || m.OutputSchemaName == nil {
		t.Errorf("an attention func has a declared contract, got input %v output %v", m.InputSchemaName, m.OutputSchemaName)
	}
	if res.State.RPC.InternalMeta.At("healthAttention") == "" {
		t.Errorf("healthAttention cannot be invoked by name")
	}
	if res.State.RPC.RemoteMeta.At("healthAttention") == "" {
		t.Errorf("a split deploy cannot call healthAttention")
	}
	if res.State.RPC.ExposedMeta.At("healthAttention") != "" {
		t.Errorf("healthAttention is exposed")
	}
	if !slices.Contains(m.Services.Services, "logger") || !slices.Contains(m.Invokes, "ordinary") {
		t.Errorf("the body is no longer read: services %v, invokes %v", m.Services.Services, m.Invokes)
	}
	if res.State.RPC.InternalMeta.At("ordinary") == "" {
		t.Errorf("an ordinary pikkuFunc stays an RPC")
	}
}
