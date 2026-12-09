package analyze

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

// A function the inspector can only read from its wiring is given the MCP
// response type, which then needs a schema like any other contract. The Rust
// inspector asserts the same in tests/mcp_response_schema.rs.
func TestInlineMCPFuncGetsResponseSchema(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "src"), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, source := range map[string]string{
		"wirings.ts": `import { wireMCPPrompt, wireMCPResource } from './mcp.js'
import type { MCPPromptResponse, MCPResourceResponse } from './types.js'

const resource = async (): Promise<MCPResourceResponse> => []

wireMCPResource({
  uri: 'a-resource',
  title: 'A resource',
  description: 'A resource',
  func: { func: resource },
})

wireMCPPrompt({
  name: 'a-prompt',
  description: 'A prompt',
  func: { func: async (): Promise<MCPPromptResponse> => [] },
})
`,
		"mcp.ts": `import type { MCPPromptResponse, MCPResourceResponse } from './types.js'

export const wireMCPResource = (_wiring: { uri: string; title: string; description: string; func: { func: () => Promise<MCPResourceResponse> } }) => {}
export const wireMCPPrompt = (_wiring: { name: string; description: string; func: { func: () => Promise<MCPPromptResponse> } }) => {}
`,
		"types.ts": `export type MCPResourceResponse = Array<{ uri: string; text: string }>
export type MCPPromptResponse = Array<{ role: string }>
`,
	} {
		if err := os.WriteFile(filepath.Join(dir, "src", name), []byte(source), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	root, files := classificationRequest(t, dir)
	res, err := Run(protocol.Request{RouteFiles: files, Options: protocol.Options{
		RootDir: root, Tsconfig: root + "/tsconfig.json",
		SchemaConfig: &protocol.SchemaConfig{Tsconfig: root + "/tsconfig.json"},
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"MCPResourceResponse", "MCPPromptResponse"} {
		if _, ok := res.State.Schemas.Get(name); !ok {
			t.Errorf("no schema for %s: %v", name, res.Diagnostics)
		}
	}
}
