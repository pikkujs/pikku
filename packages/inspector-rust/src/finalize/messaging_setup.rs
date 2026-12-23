//! Port of Go `finalize/messaging_setup.go`: a messaging wiring whose platform has
//! no `messaging` entry in a definePlugin.

use super::secrets::declared_secret_names;
use super::Options;
use crate::diag::{codes, Level, Logger};
use crate::state::State;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

fn declared_platforms(studio: Option<&Value>, out: &mut HashSet<String>) {
    for g in studio.and_then(|s| s.get("messaging")).and_then(Value::as_array).into_iter().flatten() {
        if let Some(platform) = g.get("platform").and_then(Value::as_str) {
            out.insert(platform.to_string());
        }
    }
}

/// A warning, or a critical under strictMeta, for a messaging wiring whose
/// platform no definePlugin of the project or of an addon wired with
/// `ui: true` sets up.
pub fn validate_messaging_setup(log: &mut Logger, st: &State, opts: &Options) {
    let mut declared: HashSet<String> = HashSet::new();
    declared_platforms(st.studio.value(), &mut declared);
    if let Some(Value::Object(addons)) = st.addon_studio.value() {
        for manifest in addons.values() {
            declared_platforms(Some(manifest), &mut declared);
        }
    }
    let mut order: Vec<String> = Vec::new();
    let mut by_platform: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (name, raw) in st.messaging.meta.iter() {
        let Some(platform) = raw.value().and_then(|v| v.get("platform")).and_then(Value::as_str).filter(|p| !p.is_empty()) else {
            continue;
        };
        if declared.contains(platform) {
            continue;
        }
        if !by_platform.contains_key(platform) {
            order.push(platform.to_string());
        }
        by_platform.entry(platform.to_string()).or_default().push(format!("'{name}'"));
    }
    for platform in order {
        let names = by_platform[&platform].join(", ");
        let message = format!(
            "Messaging wiring {names} uses platform '{platform}', but no definePlugin declares messaging['{platform}'], so Studio has no steps to connect it. Add `messaging: {{ {platform}: {{ title, setup: [...] }} }}` to the definePlugin of an addon wired with `ui: true` (a definePlugin in an addon is only read for a wireAddon with ui: true), or to this app's own definePlugin."
        );
        if opts.strict_meta {
            log.critical(codes::MESSAGING_SETUP_MISSING, message);
        } else {
            log.diagnostic(Level::Warn, codes::MESSAGING_SETUP_MISSING, message);
        }
    }
}

/// A warning, or a critical under strictMeta, for a `keys` step of this app's
/// own definePlugin whose secret no defineSecret declares. An addon's
/// definePlugin is not checked: its secrets are its own, lent by the app with
/// secretGrants, and are not in this project's list.
pub fn validate_messaging_secrets(log: &mut Logger, st: &State, opts: &Options) {
    let Some(studio) = st.studio.value().filter(|v| !v.is_null()) else {
        return;
    };
    let declared = declared_secret_names(st);
    let mut reported: HashSet<String> = HashSet::new();
    for g in studio.get("messaging").and_then(Value::as_array).into_iter().flatten() {
        let platform = g.get("platform").and_then(Value::as_str).unwrap_or("");
        for step in g.get("setup").and_then(Value::as_array).into_iter().flatten() {
            if step.get("kind").and_then(Value::as_str) != Some("keys") {
                continue;
            }
            let Some(secret) = step.get("secret").and_then(Value::as_str).filter(|s| !s.is_empty()) else {
                continue;
            };
            if declared.contains(secret) || !reported.insert(format!("{platform}/{secret}")) {
                continue;
            }
            let message = format!(
                "The messaging setup for '{platform}' asks for the secret '{secret}', which no defineSecret declares. Declare it so it is validated at deploy time and Studio can store what the person enters."
            );
            if opts.strict_meta {
                log.critical(codes::MESSAGING_SECRET_NOT_DECLARED, message);
            } else {
                log.diagnostic(Level::Warn, codes::MESSAGING_SECRET_NOT_DECLARED, message);
            }
        }
    }
}
