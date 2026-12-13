//! Port of Go `finalize/trigger_setup.go`: the triggers and trigger sources a
//! project wires, against the sources that fire them and the `triggers` and
//! `triggerSources` of its definePlugins.

use super::Options;
use crate::diag::{codes, Level, Logger};
use crate::state::State;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// A warning, or a critical when `strict` is set and the check is one
/// strictMeta promotes.
fn report(log: &mut Logger, code: &'static str, strict: bool, message: String) {
    if strict {
        log.critical(code, message);
    } else {
        log.diagnostic(Level::Warn, code, message);
    }
}

#[derive(Default)]
struct SourceView {
    package_name: String,
    credential: String,
}

/// What finalize knows of the triggers and the sources that fire them.
struct Wiring {
    listeners: HashSet<String>,
    webhooks: HashMap<String, SourceView>,
    webhook_keys: Vec<String>,
    triggers: Vec<String>,
    /// Every trigger name, the disabled ones too.
    wired: HashSet<String>,
    /// The wireAddon namespaces: a trigger named under one may belong to a
    /// source the addon ships and this project cannot see.
    addon_namespaces: HashSet<String>,
}

fn collect(st: &State) -> Wiring {
    let mut w = Wiring {
        listeners: HashSet::new(),
        webhooks: HashMap::new(),
        webhook_keys: Vec::new(),
        triggers: Vec::new(),
        wired: HashSet::new(),
        addon_namespaces: HashSet::new(),
    };
    for (name, _) in st.triggers.source_meta.iter() {
        w.listeners.insert(name.to_string());
    }
    if let Some(set) = &st.triggers.listener_sources {
        for name in set.values() {
            w.listeners.insert(name.to_string());
        }
    }
    if let Some(sources) = &st.triggers.webhook_source_meta {
        for (name, raw) in sources.iter() {
            let get = |key: &str| raw.value().and_then(|v| v.get(key)).and_then(Value::as_str).unwrap_or("").to_string();
            w.webhooks.insert(name.to_string(), SourceView { package_name: get("packageName"), credential: get("credential") });
            w.webhook_keys.push(name.to_string());
        }
    }
    for (name, _) in st.triggers.meta.iter() {
        w.triggers.push(name.to_string());
        w.wired.insert(name.to_string());
    }
    if let Some(set) = &st.triggers.disabled_triggers {
        for name in set.values() {
            w.wired.insert(name.to_string());
        }
    }
    for ns in st.addon_functions.keys() {
        w.addon_namespaces.insert(ns.to_string());
    }
    w
}

impl Wiring {
    /// The webhook source a trigger name addresses: `<source>:<event>`, or
    /// `<source>` alone for a source that dispatches without an event name.
    fn source_of(&self, trigger: &str) -> Option<&str> {
        if let Some((name, _)) = self.webhooks.get_key_value(trigger) {
            return Some(name.as_str());
        }
        let (prefix, _) = trigger.split_once(':')?;
        self.webhooks.get_key_value(prefix).map(|(name, _)| name.as_str())
    }

    fn webhook_source_has_trigger(&self, source: &str) -> bool {
        let prefix = format!("{source}:");
        self.wired.iter().any(|name| name == source || name.starts_with(&prefix))
    }

    /// The source a triggerSources key names: by its own name in the app, or
    /// under the namespace an addon is wired as.
    fn lookup_webhook(&self, ns: &str, key: &str) -> Option<(&SourceView, String)> {
        let candidates = if ns.is_empty() { vec![key.to_string()] } else { vec![format!("{ns}-{key}"), ns.to_string()] };
        candidates.into_iter().find_map(|name| self.webhooks.get(&name).map(|meta| (meta, name)))
    }
}

/// A name as the key of an object literal: bare when it is an identifier,
/// quoted otherwise.
fn object_key(name: &str) -> String {
    let mut chars = name.chars();
    let identifier = chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_' || c == '$')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$');
    if identifier { name.to_string() } else { format!("'{name}'") }
}

/// PKU374 for a wireTrigger no source can fire (a critical under strictMeta)
/// and PKU375 for a source no trigger listens to (a warning). A disabled
/// trigger counts as wired for the second. A webhook source an addon ships is
/// not reported as unused: the addon's own build wires its triggers.
pub fn validate_trigger_sources(log: &mut Logger, st: &State, opts: &Options) {
    let w = collect(st);
    for trigger in &w.triggers {
        if w.listeners.contains(trigger) || w.source_of(trigger).is_some() {
            continue;
        }
        if trigger.split_once(':').is_some_and(|(prefix, _)| w.addon_namespaces.contains(prefix)) {
            continue;
        }
        let prefix = trigger.split(':').next().unwrap_or("");
        report(
            log,
            codes::TRIGGER_SOURCE_MISSING,
            opts.strict_meta,
            format!(
                "Trigger '{trigger}' is wired, but no source fires it: no wireTriggerSource is named '{trigger}' and no webhook source is named '{prefix}'. A trigger is fired by the source whose name it carries: a wireTriggerSource with the same name, or a webhook source named before the colon of `<source>:<event>`."
            ),
        );
    }
    if let Some(listeners) = &st.triggers.listener_sources {
        for name in listeners.values() {
            if w.wired.contains(name) {
                continue;
            }
            report(
                log,
                codes::TRIGGER_SOURCE_UNUSED,
                false,
                format!("The trigger source '{name}' fires a trigger nobody wired: no wireTrigger is named '{name}'. Wire the trigger, or remove the source."),
            );
        }
    }
    for name in &w.webhook_keys {
        if !w.webhooks[name].package_name.is_empty() || w.webhook_source_has_trigger(name) {
            continue;
        }
        report(
            log,
            codes::TRIGGER_SOURCE_UNUSED,
            false,
            format!("The webhook source '{name}' delivers events no trigger listens to: no wireTrigger is named '{name}:<event>'. Wire a trigger for the events it declares, or remove the source."),
        );
    }
}

/// The app's own definePlugin, then every addon's wired with `ui: true`, each
/// with the namespace it is wired as (empty for the app).
fn manifests(st: &State) -> Vec<(String, &Value)> {
    let mut out: Vec<(String, &Value)> = Vec::new();
    if let Some(own) = st.studio.value().filter(|v| !v.is_null()) {
        out.push((String::new(), own));
    }
    if let Some(Value::Object(addons)) = st.addon_studio.value() {
        for (ns, manifest) in addons {
            if !manifest.is_null() {
                out.push((ns.clone(), manifest));
            }
        }
    }
    out
}

fn array<'a>(v: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    v.get(key).and_then(Value::as_array).into_iter().flatten()
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}

/// PKU376 for a wired trigger no definePlugin gives a `triggers` entry,
/// PKU377 for a webhook source no definePlugin gives a `triggerSources` entry
/// (both critical under strictMeta) and PKU378 for a `keys` step naming a
/// secret other than the credential the source reads. An addon's
/// triggerSources entry is keyed by the source's own name, which the project
/// knows under the namespace the addon is wired as.
pub fn validate_trigger_setup(log: &mut Logger, st: &State, opts: &Options) {
    let w = collect(st);
    let manifests = manifests(st);

    let mut trigger_declared: HashSet<String> = HashSet::new();
    let mut source_declared: HashSet<String> = HashSet::new();
    for (ns, m) in &manifests {
        for t in array(m, "triggers") {
            let name = text(t, "name");
            trigger_declared.insert(name.to_string());
            if !ns.is_empty() {
                trigger_declared.insert(format!("{ns}:{name}"));
            }
        }
        for src in array(m, "triggerSources") {
            let source = text(src, "source");
            source_declared.insert(source.to_string());
            if !ns.is_empty() {
                source_declared.insert(ns.clone());
                source_declared.insert(format!("{ns}-{source}"));
            }
        }
    }

    for trigger in &w.triggers {
        if trigger_declared.contains(trigger) {
            continue;
        }
        report(
            log,
            codes::TRIGGER_SETUP_MISSING,
            opts.strict_meta,
            format!(
                "Trigger '{trigger}' is wired, but no definePlugin declares triggers['{trigger}'], so Studio has no words for it. Add `triggers: {{ '{trigger}': {{ title, description }} }}` to the definePlugin of an addon wired with `ui: true` (a definePlugin in an addon is only read for a wireAddon with ui: true), or to this app's own definePlugin."
            ),
        );
    }
    for source in &w.webhook_keys {
        if !w.webhooks[source].package_name.is_empty() || source_declared.contains(source) {
            continue;
        }
        let key = object_key(source);
        report(
            log,
            codes::TRIGGER_SOURCE_SETUP_MISSING,
            opts.strict_meta,
            format!(
                "The webhook source '{source}' has no setup for Studio: no definePlugin declares triggerSources['{source}'], so Studio cannot say how to connect it. Add `triggerSources: {{ {key}: {{ title, setup: [...] }} }}` to the definePlugin of an addon wired with `ui: true` (a definePlugin in an addon is only read for a wireAddon with ui: true), or to this app's own definePlugin."
            ),
        );
    }

    for (ns, m) in &manifests {
        for src in array(m, "triggerSources") {
            let Some((meta, name)) = w.lookup_webhook(ns, text(src, "source")) else { continue };
            for step in array(src, "setup") {
                let secret = text(step, "secret");
                if text(step, "kind") != "keys" || secret.is_empty() || secret == meta.credential {
                    continue;
                }
                let detail = if meta.credential.is_empty() {
                    "which declares no credential, since it has no `verify`".to_string()
                } else {
                    format!("which is the credential '{}'", meta.credential)
                };
                report(
                    log,
                    codes::TRIGGER_SOURCE_SECRET_MISMATCH,
                    opts.strict_meta,
                    format!(
                        "The setup of the webhook source '{name}' asks for the secret '{secret}', but the source reads its signing secret from another: {detail}. Name the credential the source declares, so what the person enters is what the source verifies against."
                    ),
                );
            }
        }
    }
}
