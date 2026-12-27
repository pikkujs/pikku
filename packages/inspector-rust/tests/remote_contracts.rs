use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request};

#[test]
fn remote_contracts_keep_client_schema_and_hosted_exports() {
    let dir = std::env::temp_dir().join(format!("pikku-remote-contracts-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("node_modules/zod")).unwrap();
    let dir = dir.canonicalize().unwrap();
    std::fs::write(
        dir.join("tsconfig.json"),
        r#"{"compilerOptions":{"strict":true,"noEmit":true}}"#,
    )
    .unwrap();
    std::fs::write(
        dir.join("node_modules/zod/index.d.ts"),
        "export interface Schema { parse(value: unknown): unknown }",
    )
    .unwrap();
    std::fs::write(
        dir.join("room.ts"),
        r#"
        import type { Schema } from './node_modules/zod/index.js'
        declare function pikkuRemoteChannelFunc(options: unknown): unknown
        export declare const Revision: Schema
        export const roomRevision = pikkuRemoteChannelFunc({ output: Revision })
        declare function wireRemoteAddon(options: unknown): void
        wireRemoteAddon({ name: 'directory', package: '@project/directory', expose: ['roles'] })
    "#,
    )
    .unwrap();
    let req = Request {
        route_files: vec![dir.join("room.ts").to_string_lossy().to_string()],
        options: Options {
            tsconfig: dir.join("tsconfig.json").to_string_lossy().to_string(),
            root_dir: dir.to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    std::fs::remove_dir_all(&dir).unwrap();
    let st = res.state.as_ref().unwrap();
    let key = "roomRevision";
    let meta = st
        .functions
        .meta
        .get(key)
        .expect("missing channel client contract");
    assert_eq!(meta.function_type, "remote");
    assert_eq!(
        meta.output_schema_name.as_deref(),
        Some("RoomRevisionOutput")
    );
    assert_eq!(st.rpc.internal_meta.get(key).unwrap(), key);
    assert!(st.rpc.exposed_meta.get(key).is_none());
    assert!(st.rpc.remote_meta.get(key).is_none());
    let addon = st.rpc.wire_addon_declarations.get("directory").unwrap();
    assert_eq!(
        serde_json::to_value(addon).unwrap()["expose"],
        serde_json::json!(["roles"])
    );
}
