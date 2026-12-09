//! A function the inspector can only read from its wiring is given the MCP
//! response type, which then needs a schema, as Go's
//! `internal/analyze/mcp_response_schema_test.go` says.

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request, SchemaConfig};

const FILES: [(&str, &str); 3] = [
    ("wirings.ts", r#"import { wireMCPPrompt, wireMCPResource } from './mcp.js'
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
"#),
    ("mcp.ts", r#"import type { MCPPromptResponse, MCPResourceResponse } from './types.js'

export const wireMCPResource = (_wiring: { uri: string; title: string; description: string; func: { func: () => Promise<MCPResourceResponse> } }) => {}
export const wireMCPPrompt = (_wiring: { name: string; description: string; func: { func: () => Promise<MCPPromptResponse> } }) => {}
"#),
    ("types.ts", r#"export type MCPResourceResponse = Array<{ uri: string; text: string }>
export type MCPPromptResponse = Array<{ role: string }>
"#),
];

#[test]
fn inline_mcp_func_gets_a_response_schema() {
    let dir = std::env::temp_dir().join(format!("pikku-mcp-response-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("src")).unwrap();
    for (name, source) in FILES {
        std::fs::write(dir.join("src").join(name), source).unwrap();
    }
    let root = dir.canonicalize().unwrap();
    let req = Request {
        route_files: FILES.iter().map(|(name, _)| root.join("src").join(name).to_string_lossy().into_owned()).collect(),
        options: Options {
            root_dir: root.to_string_lossy().into_owned(),
            tsconfig: root.join("tsconfig.json").to_string_lossy().into_owned(),
            schema_config: Some(SchemaConfig {
                tsconfig: root.join("tsconfig.json").to_string_lossy().into_owned(),
                ..Default::default()
            }),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap_or_else(|e| panic!("{e}"));
    let state = serde_json::to_value(res.state.as_ref().unwrap()).unwrap();
    for name in ["MCPResourceResponse", "MCPPromptResponse"] {
        assert!(state["schemas"][name].is_object(), "no schema for {name}: {:?}", res.diagnostics);
    }
}
