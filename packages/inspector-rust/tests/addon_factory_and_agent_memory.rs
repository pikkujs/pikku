//! Port of Go `analyze/hidden_factory_test.go`: TestFactoryNeedsAreKeptApart
//! and TestAgentMemoryIsRecorded.

use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request};
use serde_json::{Value, json};

fn inspect(case: &str, source: &str) -> Value {
    let dir = std::env::temp_dir().join(format!("pikku-inspect-rs-memory-{}-{case}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("tsconfig.json"),
        r#"{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext"},"include":["*.ts"]}"#,
    )
    .unwrap();
    std::fs::write(dir.join("source.ts"), source).unwrap();
    let dir = dir.canonicalize().unwrap();
    let req = Request {
        route_files: vec![dir.join("source.ts").to_string_lossy().to_string()],
        options: Options {
            tsconfig: dir.join("tsconfig.json").to_string_lossy().to_string(),
            root_dir: dir.to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    serde_json::to_value(&res.state).unwrap()
}

#[test]
fn factory_needs_are_kept_apart() {
    let state = inspect(
        "factory",
        "import { pikkuAddonServices } from '#pikku'
export const createSingletonServices = pikkuAddonServices(
  async (config, { agentRunner }) => ({ writer: { agentRunner } })
)",
    );
    assert_eq!(state["addonFactoryServices"], json!(["agentRunner"]));
}

#[test]
fn agent_memory_is_recorded() {
    let state = inspect(
        "agents",
        "import { pikkuAgent } from '#pikku'
declare const kept: { storage: string }
declare const Notes: any
export const none = pikkuAgent({ name: 'none', description: 'd', goal: 'g', model: 'openai/gpt-5' })
export const some = pikkuAgent({ name: 'some', description: 'd', goal: 'g', model: 'openai/gpt-5', memory: { storage: 'agentStorage', lastMessages: 5, workingMemory: Notes } })
export const computed = pikkuAgent({ name: 'computed', description: 'd', goal: 'g', model: 'openai/gpt-5', memory: kept })
const shared = { memory: { lastMessages: 5 } }
export const spread = pikkuAgent({ name: 'spread', description: 'd', goal: 'g', model: 'openai/gpt-5', ...shared })
export const quoted = pikkuAgent({ name: 'quoted', description: 'd', goal: 'g', model: 'openai/gpt-5', ['memory']: kept })
const plain = { temperature: 1 }
export const other = pikkuAgent({ name: 'other', description: 'd', goal: 'g', model: 'openai/gpt-5', ...plain })",
    );
    for (name, want) in [
        ("none", None),
        ("some", Some(json!({ "storage": "agentStorage", "lastMessages": 5 }))),
        ("computed", Some(json!({}))),
        ("spread", Some(json!({}))),
        ("quoted", Some(json!({}))),
        ("other", None),
    ] {
        let meta = &state["agents"]["agentsMeta"][name];
        assert!(meta.is_object(), "{name} was not inspected");
        assert_eq!(meta.get("memory"), want.as_ref(), "{name}");
    }
}
