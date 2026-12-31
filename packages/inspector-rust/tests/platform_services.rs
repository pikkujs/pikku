//! Port of Go `analyze/platform_services_test.go`: PKU726.

use pikku_inspect::analyze;
use pikku_inspect::diag::Level;
use pikku_inspect::protocol::{Options, Request};

const TYPES: &str = "import { pikkuServices, pikkuAddonServices } from '#pikku'
interface CoreSingletonServices {
  config: any
  logger: any
  variables: any
  secrets: any
  schema?: any
  jwt?: any
  content?: any
  queueService?: any
  cache?: any
  emailService?: any; messaging?: any; messagingHost?: any
}
export interface SingletonServices extends CoreSingletonServices {
  todoStore: any
}
declare class LocalVariablesService {}
declare class S3Content { constructor(...args: any[]) }
declare class TypedCacheService { constructor(backend: any) }
declare class InMemoryCacheService {}
declare class WrappedEmailService { constructor(options: { delegate: any }) }
declare class TodoStore {}
";

fn pku726(case: &str, factory: &str) -> Vec<String> {
    let dir = std::env::temp_dir().join(format!("pikku-inspect-rs-pku726-{}-{case}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("tsconfig.json"),
        r#"{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext"},"include":["*.ts"]}"#,
    )
    .unwrap();
    std::fs::write(dir.join("services.ts"), format!("{TYPES}\n{factory}")).unwrap();
    let dir = dir.canonicalize().unwrap();
    let req = Request {
        route_files: vec![dir.join("services.ts").to_string_lossy().to_string()],
        options: Options {
            tsconfig: dir.join("tsconfig.json").to_string_lossy().to_string(),
            root_dir: dir.to_string_lossy().to_string(),
            ..Default::default()
        },
        changed_files: vec![],
    };
    let res = analyze::run(&req, None).unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    res.diagnostics
        .iter()
        .filter(|d| d.code.as_deref() == Some("PKU726"))
        .map(|d| {
            assert_eq!(d.level, Level::Error, "PKU726 is an error");
            d.message.clone()
        })
        .collect()
}

#[test]
fn platform_services_flagged() {
    let cases = [
        (
            "constructed",
            "export const createSingletonServices = pikkuServices(async (config) => ({
  config,
  content: new S3Content({ bucket: 'b' }),
}))",
            "content",
        ),
        (
            "through_a_local",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const content = new S3Content()
  return { config, content }
})",
            "content",
        ),
        (
            "fallback",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const queueService = existingServices?.queueService ?? new S3Content()
  return { config, queueService }
})",
            "queueService",
        ),
        (
            "fallback_inline",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  content: existingServices?.content || new S3Content(),
}))",
            "content",
        ),
        (
            "spread",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  ...existingServices,
  ...(existingServices?.queueService ? { content: new S3Content(existingServices.queueService) } : {}),
}))",
            "content",
        ),
        (
            "reassigned",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  let queueService = existingServices?.queueService
  if (!queueService) queueService = new S3Content()
  return { queueService }
})",
            "queueService",
        ),
        (
            "wrapper_over_a_fallback",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  cache: new TypedCacheService(existingServices?.cache ?? new InMemoryCacheService()),
}))",
            "cache",
        ),
        (
            "wrapper_of_another_service",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  content: new S3Content(existingServices.logger),
}))",
            "content",
        ),
        (
            "module_level",
            "const content = { read() {} }
export const createSingletonServices = pikkuServices(async (config) => ({ content }))",
            "content",
        ),
        (
            "a_logger",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  logger: { info() {} },
}))",
            "logger",
        ),
        (
            "variables_over_a_fallback",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const variables = existingServices?.variables ?? new LocalVariablesService()
  return { variables }
})",
            "variables",
        ),
        (
            "secrets_over_the_variables",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  secrets: new S3Content(existingServices.variables),
}))",
            "secrets",
        ),
        (
            "a_schema",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  schema: new S3Content(existingServices.logger),
}))",
            "schema",
        ),
        (
            "messaging_without_the_hosts",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { send() {} },
}))",
            "messaging",
        ),
        (
            "a_class_spread",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  cache: { ...existingServices.cache, get() {} },
}))",
            "cache",
        ),
        (
            "messaging_over_a_wrapper_of_another_service",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...(config.on ? existingServices.messaging : new TypedCacheService(existingServices.cache)) },
}))",
            "messaging",
        ),
        (
            "messaging_over_an_empty_object",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...{}, send() {} },
}))",
            "messaging",
        ),
        (
            "messaging_spreading_another_service",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...existingServices.cache, send() {} },
}))",
            "messaging",
        ),
    ];
    for (name, factory, key) in cases {
        let got = pku726(name, factory);
        assert_eq!(got.len(), 1, "{name}: want one PKU726, got {got:?}");
        assert!(
            got[0].contains(&format!("returns '{key}'")) && got[0].contains("pikkuPlatformServices"),
            "{name}: message = {}",
            got[0]
        );
    }
}

#[test]
fn platform_services_message_matches_go() {
    let got = pku726(
        "message",
        "export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const queueService = existingServices?.queueService ?? new S3Content()
  return { config, queueService }
})",
    );
    assert_eq!(
        got,
        ["'createSingletonServices' at services.ts:26 returns 'queueService' as `existingServices?.queueService ?? new S3Content()`, which the app builds. 'queueService' is a CoreSingletonServices interface, so it comes from the platform layer (a pikkuPlatformServices module the host passes), never from pikkuServices, and that holds for a fallback (`existingServices.queueService ?? new ...`) too. Return the host's own (`queueService: existingServices.queueService`), or wrap it (`new Wrapper(existingServices.queueService)`), and move the construction into a platform services module."]
    );
}

/// Go `TestPlatformServicesConfig`: config is the factory's own first
/// parameter, so anything else returned under it replaces the runtime's.
#[test]
fn platform_services_config() {
    let got = pku726(
        "config",
        "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  config: { ...config, extra: 1 },
}))",
    );
    assert_eq!(
        got,
        ["'createSingletonServices' at services.ts:25 returns 'config' as `{ ...config, extra: 1 }`, which the app builds. The runtime built the config with createConfig and passes it as the factory's first parameter: return that parameter (`config`), and put anything else in createConfig."]
    );
}

#[test]
fn platform_services_allowed() {
    let cases = [
        (
            "own_services_only",
            "export const createSingletonServices = pikkuServices(async (config) => ({
  config,
  todoStore: new TodoStore(),
}))",
        ),
        (
            "pass_through",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  config,
  content: existingServices.content,
  queueService: existingServices?.queueService,
  logger: existingServices!.logger,
  secrets: existingServices['secrets'],
}))",
        ),
        (
            "destructured",
            "export const createSingletonServices = pikkuServices(async (config, { content, variables: vars }) => ({
  content,
  variables: vars,
}))",
        ),
        (
            "destructured_in_the_body",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const { content } = existingServices ?? {}
  const variables = existingServices?.variables
  return { content, variables, ...existingServices }
})",
        ),
        (
            "wrapper_of_the_same_service",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  cache: new TypedCacheService(existingServices.cache),
  emailService: new WrappedEmailService({ delegate: existingServices?.emailService }),
}))",
        ),
        (
            "nothing",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  content: undefined,
  queueService: existingServices?.queueService ? existingServices.queueService : undefined,
}))",
        ),
        (
            "the_hosts_core_services_wrapped",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  config,
  variables: new TypedCacheService(existingServices.variables),
  secrets: new TypedCacheService(existingServices.secrets),
  logger: existingServices.logger,
  schema: existingServices.schema,
}))",
        ),
        (
            "a_jwt_the_app_builds",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  jwt: new S3Content(existingServices.secrets),
}))",
        ),
        (
            "messages_added_to_the_hosts",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => {
  const registry = { send() {} }
  const messaging = { ...existingServices.messaging, ...registry }
  return { config, messaging }
})",
        ),
        (
            "messages_added_to_what_the_host_may_pass",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...(existingServices.messaging ?? {}), send() {} },
}))",
        ),
        (
            "messages_added_on_a_condition",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messaging: { ...(config.on ? existingServices.messaging : {}), send() {} },
}))",
        ),
        (
            "a_messaging_host_the_app_builds",
            "export const createSingletonServices = pikkuServices(async (config, existingServices) => ({
  messagingHost: new S3Content(existingServices.kysely),
}))",
        ),
        (
            "addon_factory",
            "export const createSingletonServices = pikkuAddonServices(async (config, existingServices) => ({
  content: new S3Content(),
  variables: existingServices?.variables ?? new LocalVariablesService(),
}))",
        ),
    ];
    for (name, factory) in cases {
        let got = pku726(name, factory);
        assert!(got.is_empty(), "{name}: want no PKU726, got {got:?}");
    }
}
