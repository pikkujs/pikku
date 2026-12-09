use pikku_inspect::analyze;
use pikku_inspect::protocol::{Options, Request};

const SRC: &str = "declare const pikkuFunc: any
declare const flag: boolean
const AUDIT = true
const audit = true
export const literal = pikkuFunc({ audit: true, func: async () => {} })
export const durable = pikkuFunc({ audit: { durability: 'transactional' }, func: async () => {} })
export const constant = pikkuFunc({ audit: AUDIT, func: async () => {} })
export const shorthand = pikkuFunc({ audit, func: async () => {} })
export const casted = pikkuFunc({ audit: true as const, func: async () => {} })
export const conditional = pikkuFunc({ audit: flag ? true : false, func: async () => {} })
export const off = pikkuFunc({ audit: false, func: async () => {} })
export const unset = pikkuFunc({ audit: undefined, func: async () => {} })
export const plain = pikkuFunc({ func: async () => {} })
const shared = { audit: true }
const unrelated = { expose: true }
const sharedOff = { audit: false as const }
export const spread = pikkuFunc({ ...shared, func: async () => {} })
export const spreadUnrelated = pikkuFunc({ ...unrelated, func: async () => {} })
export const spreadOff = pikkuFunc({ ...sharedOff, func: async () => {} })
export const spreadOverridden = pikkuFunc({ ...shared, audit: false, func: async () => {} })
declare const loose: any
export const spreadAny = pikkuFunc({ ...loose, func: async () => {} })
export const onThenOff = pikkuFunc({ ...shared, ...sharedOff, func: async () => {} })
declare const either: { audit: true } | { expose: true }
export const spreadUnion = pikkuFunc({ ...either, func: async () => {} })
const durableShared = { audit: { durability: 'transactional' as const } }
export const spreadDurable = pikkuFunc({ ...durableShared, func: async () => {} })
export const durableThenOn = pikkuFunc({ ...durableShared, ...shared, func: async () => {} })
declare const maybe: { audit?: { durability: 'transactional' } }
export const onThenMaybeDurable = pikkuFunc({ audit: true, ...maybe, func: async () => {} })
export const maybeDurable = pikkuFunc({ ...maybe, func: async () => {} })
";

#[test]
fn function_audit_reaches_meta() {
    let dir = std::env::temp_dir().join(format!("pikku-inspect-rs-audit-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("tsconfig.json"),
        r#"{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext"},"include":["*.ts"]}"#,
    )
    .unwrap();
    std::fs::write(dir.join("fns.ts"), SRC).unwrap();
    let dir = dir.canonicalize().unwrap();
    let req = Request {
        route_files: vec![dir.join("fns.ts").to_string_lossy().to_string()],
        options: Options {
            tsconfig: dir.join("tsconfig.json").to_string_lossy().to_string(),
            root_dir: dir.to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    let state = res.state.as_ref().unwrap();
    let best_effort = r#"{"durability":"best-effort"}"#;
    let want = [
        ("literal", best_effort),
        ("durable", r#"{"durability":"transactional"}"#),
        ("constant", best_effort),
        ("shorthand", best_effort),
        ("casted", best_effort),
        ("conditional", best_effort),
        ("off", "null"),
        ("unset", "null"),
        ("plain", "null"),
        ("spread", best_effort),
        ("spreadUnrelated", "null"),
        ("spreadOff", "null"),
        ("spreadOverridden", "null"),
        ("spreadAny", best_effort),
        ("onThenOff", "null"),
        ("spreadUnion", best_effort),
        ("spreadDurable", r#"{"durability":"transactional"}"#),
        ("durableThenOn", best_effort),
        ("onThenMaybeDurable", best_effort),
        ("maybeDurable", r#"{"durability":"transactional"}"#),
    ];
    for (name, expected) in want {
        let meta = state.functions.meta.get(name).unwrap_or_else(|| {
            panic!("no function meta for {name}; diagnostics: {:?}", res.diagnostics)
        });
        let got = serde_json::to_string(&meta.audit).unwrap();
        assert_eq!(got, expected, "{name}");
    }
}
