//! Port of Go `finalize/gateway_setup.go`: a wired gateway whose platform has
//! no `gateways` entry in a definePlugin.

use super::Options;
use crate::diag::{codes, Level, Logger};
use crate::state::State;
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

fn declared_platforms(studio: Option<&Value>, out: &mut HashSet<String>) {
    for g in studio.and_then(|s| s.get("gateways")).and_then(Value::as_array).into_iter().flatten() {
        if let Some(platform) = g.get("platform").and_then(Value::as_str) {
            out.insert(platform.to_string());
        }
    }
}

/// A warning, or a critical under strictMeta, for a wired gateway whose
/// platform no definePlugin of the project or of an addon wired with
/// `ui: true` sets up.
pub fn validate_gateway_setup(log: &mut Logger, st: &State, opts: &Options) {
    let mut declared: HashSet<String> = HashSet::new();
    declared_platforms(st.studio.value(), &mut declared);
    if let Some(Value::Object(addons)) = st.addon_studio.value() {
        for manifest in addons.values() {
            declared_platforms(Some(manifest), &mut declared);
        }
    }
    let mut order: Vec<String> = Vec::new();
    let mut by_platform: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (name, raw) in st.gateways.meta.iter() {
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
            "Gateway {names} is wired for the platform '{platform}', but no definePlugin declares gateways['{platform}'], so Studio has no steps to connect it. Add `gateways: {{ {platform}: {{ title, setup: [...] }} }}` to the definePlugin of the package that ships the adapter (its src/studio.ts), or of this app."
        );
        if opts.strict_meta {
            log.critical(codes::GATEWAY_SETUP_MISSING, message);
        } else {
            log.diagnostic(Level::Warn, codes::GATEWAY_SETUP_MISSING, message);
        }
    }
}
