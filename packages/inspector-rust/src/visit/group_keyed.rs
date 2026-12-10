//! Port of Go `visit/group_keyed.go`: add-keyed-wiring.ts (defineSecret,
//! defineVariable) and add-credential.ts.

use regex::Regex;
use serde_json::Value;
use tsrs_ast::{self as ast, Node};
use tsrs_core::P;

use super::group_scope::or_undefined;
use super::util_schema::symbol_decl;
use super::util_shared::{JsObject, definition_call, strs_value};
use super::{Context, Phase, Registry, Visitor, order};
use crate::diag::codes;
use crate::state::{Record, SchemaRef};
use crate::tsutil::{self, file_name_of, node_text, source_file_of};

/// add-keyed-wiring.ts `KeyedWiringConfig`; the target is where it records.
#[derive(Clone, Copy)]
struct KeyedWiring {
    function_name: &'static str,
    id_field: &'static str,
    label: &'static str,
    schema_prefix: &'static str,
    flag_field: &'static str,
    secrets: bool,
}

const SECRET_WIRING: KeyedWiring = KeyedWiring {
    function_name: "defineSecret",
    id_field: "secretId",
    label: "Secret",
    schema_prefix: "SecretSchema",
    flag_field: "optional",
    secrets: true,
};
const VARIABLE_WIRING: KeyedWiring = KeyedWiring {
    function_name: "defineVariable",
    id_field: "variableId",
    label: "Variable",
    schema_prefix: "VariableSchema",
    flag_field: "optional",
    secrets: false,
};

pub fn register(r: &mut Registry) {
    r.register(Visitor {
        name: "addSecret",
        phase: Phase::Routes,
        order: order::ADD_SECRET,
        visit: |c, n| c.visit_keyed_wiring(n, SECRET_WIRING),
    });
    r.register(Visitor {
        name: "addCredential",
        phase: Phase::Routes,
        order: order::ADD_CREDENTIAL,
        visit: |c, n| c.visit_credential(n),
    });
    r.register(Visitor {
        name: "addVariable",
        phase: Phase::Routes,
        order: order::ADD_VARIABLE,
        visit: |c, n| c.visit_keyed_wiring(n, VARIABLE_WIRING),
    });
    r.register(Visitor {
        name: "addKeyPair",
        phase: Phase::Routes,
        order: order::ADD_KEY_PAIR,
        visit: |c, n| c.visit_key_pair(n),
    });
    r.register(Visitor {
        name: "addCache",
        phase: Phase::Routes,
        order: order::ADD_CACHE,
        visit: |c, n| c.visit_cache(n),
    });
}

/// Go `keyPairFields`: the properties of defineKeyPair that reach the state, in
/// the order written. Values are passed through as read; validation is the
/// build's (`validateAndBuildKeyPairDefinitionsMeta`). `rotationMode` and
/// `signedFormat` are read only so validation can refuse them by name.
const KEY_PAIR_FIELDS: &[&str] = &[
    "name", "displayName", "description", "algorithm", "purpose", "rotationPeriod",
    "verifyGrace", "signedLifetime", "scope", "custody", "public", "docsUrl",
    "rotationMode", "signedFormat",
];

/// durationRe plus the literal `never`, which the validator tells users to write.
fn valid_duration(v: &str) -> bool {
    v == "never" || duration_re().is_match(v)
}

fn duration_re() -> Regex {
    Regex::new(r"^([0-9]+)(ms|milliseconds?|s|sec|seconds?|m|min|minutes?|h|hour|hours?|d|day|days?|w|week|weeks?|y|year|years?)$")
        .unwrap()
}

fn cache_prefix_re() -> Regex {
    Regex::new(r"^[A-Za-z0-9._-]+$").unwrap()
}

/// Go `cacheMinTTLSeconds`: CACHE_MIN_TTL_SECONDS in @pikku/core/cache.
const CACHE_MIN_TTL_SECONDS: i64 = 60;

/// Go `maxSafeInteger`: Number.MAX_SAFE_INTEGER.
const MAX_SAFE_INTEGER: i64 = 9007199254740991;

/// Go `durationUnitSeconds`: parseDurationString's units in seconds; 0 marks milliseconds.
fn duration_unit_seconds(unit: &str) -> i64 {
    match unit {
        "ms" | "millisecond" | "milliseconds" => 0,
        "s" | "sec" | "second" | "seconds" => 1,
        "m" | "min" | "minute" | "minutes" => 60,
        "h" | "hour" | "hours" => 60 * 60,
        "d" | "day" | "days" => 60 * 60 * 24,
        "w" | "week" | "weeks" => 60 * 60 * 24 * 7,
        _ => 31557600,
    }
}

/// Go `durationSeconds`: a duration string in whole seconds; `None` when it is
/// not one, is not a whole number of seconds or does not fit.
fn duration_seconds(v: &str) -> Option<i64> {
    let caps = duration_re().captures(v)?;
    let n: i64 = caps[1].parse().ok()?;
    let unit = duration_unit_seconds(&caps[2]);
    if unit == 0 {
        return if n % 1000 == 0 { Some(n / 1000) } else { None };
    }
    if n > MAX_SAFE_INTEGER / unit {
        return None;
    }
    Some(n * unit)
}

impl Context<'_> {
    /// `schemaProperty` finds `schema: <identifier>` and the file declaring it
    /// (through an import); the file is "" when it cannot be resolved.
    fn schema_property(&mut self, obj: P<Node>) -> (Option<P<Node>>, String) {
        for p in obj.properties() {
            if !ast::is_property_assignment(*p) || !p.name().is_some_and(|n| ast::is_identifier(n) && n.text() == "schema") {
                continue;
            }
            let init = p.initializer().unwrap();
            if !ast::is_identifier(init) {
                return (None, String::new());
            }
            let Some(sym) = self.symbol_at(init) else { return (Some(init), String::new()) };
            let mut decl = symbol_decl(sym);
            if decl.is_some_and(ast::is_import_specifier) {
                let aliased = self.checker.get_aliased_symbol(sym);
                decl = symbol_decl(aliased);
            }
            let Some(decl) = decl else { return (Some(init), String::new()) };
            return (Some(init), source_file_of(decl).file_name().to_string());
        }
        (None, String::new())
    }

    /// `visitKeyedWiring` ports createAddKeyedWiring.
    fn visit_keyed_wiring(&mut self, node: P<Node>, cfg: KeyedWiring) {
        let Some(obj) = definition_call(node, cfg.function_name) else { return };
        self.assert_string_literal_property(obj, "name", cfg.label);
        self.assert_string_literal_property(obj, cfg.id_field, cfg.label);

        let name = tsutil::get_property_value(obj, "name");
        let display_name = tsutil::get_property_value(obj, "displayName");
        let description = tsutil::get_property_value(obj, "description");
        let rotation = tsutil::get_property_value(obj, "rotationPeriod");
        let docs_url = tsutil::get_property_value(obj, "docsUrl");
        let allowed_hosts = tsutil::get_array_property_value(obj, "allowedHosts");
        let id = tsutil::get_property_value(obj, cfg.id_field);
        let flag = tsutil::get_property_value(obj, cfg.flag_field);
        let host_provided = tsutil::get_property_value(obj, "hostProvided");
        let (schema_ident, schema_file) = self.schema_property(obj);

        let name_value = name.as_string();
        let label = cfg.label;
        if !name.truthy() {
            self.log.critical(codes::MISSING_NAME, format!("{label} is missing the required 'name' property."));
            return;
        }
        if !display_name.truthy() {
            self.log.critical(codes::MISSING_NAME, format!("{label} '{name_value}' is missing the required 'displayName' property."));
            return;
        }
        if !id.truthy() {
            self.log.critical(codes::MISSING_NAME, format!("{label} '{name_value}' is missing the required '{}' property.", cfg.id_field));
            return;
        }
        let Some(schema_ident) = schema_ident.filter(|_| !schema_file.is_empty()) else {
            self.log.critical(codes::MISSING_NAME, format!("{label} '{name_value}' is missing the required 'schema' property or schema is not a variable reference."));
            return;
        };
        if rotation.truthy() && !valid_duration(&rotation.as_string()) {
            self.log.critical(codes::INVALID_VALUE, format!("{label} '{name_value}' has an invalid 'rotationPeriod': '{}'. Use a duration like '1d', '30day', or '1w'.", rotation.as_string()));
            return;
        }

        let source_file = file_name_of(node).to_string();
        if cfg.secrets {
            self.state.secrets.files.add(source_file.clone());
        } else {
            self.state.variables.files.add(source_file.clone());
        }

        let vendor = self.detect_schema_vendor_or_error(schema_ident, &format!("{label} '{name_value}'"), &schema_file);
        if vendor.is_empty() {
            return;
        }
        let lookup_name = format!("{}_{}", cfg.schema_prefix, name_value);
        self.state.schema_lookup.set(
            lookup_name.clone(),
            SchemaRef { variable_name: schema_ident.text().to_string(), source_file: schema_file, vendor, role: String::new(), open_objects: Vec::new() },
        );

        let mut o = JsObject::new();
        o.set("name", or_undefined(&name));
        o.set("displayName", or_undefined(&display_name));
        o.set("description", or_undefined(&description));
        o.set("rotationPeriod", or_undefined(&rotation));
        o.set("docsUrl", or_undefined(&docs_url));
        if let Some(h) = &allowed_hosts {
            o.set("allowedHosts", Some(strs_value(h)));
        }
        o.set(cfg.id_field, or_undefined(&id));
        if cfg.secrets {
            if let Some(g) = generate_option(obj) {
                o.set("generate", Some(g));
            }
        }
        if flag.bool == Some(true) {
            o.set(cfg.flag_field, Some(Value::Bool(true)));
        }
        // An explicit `hostProvided: false` is kept, as the TypeScript inspector keeps it.
        if let Some(on) = host_provided.bool {
            o.set("hostProvided", Some(Value::Bool(on)));
        }
        o.set_str("schema", &lookup_name);
        o.set_str("sourceFile", &source_file);
        let defs = if cfg.secrets { &mut self.state.secrets.definitions } else { &mut self.state.variables.definitions };
        defs.push(o.raw());
    }

    /// `visitKeyPair` records `defineKeyPair({...})`; never reads key material.
    fn visit_key_pair(&mut self, node: P<Node>) {
        let Some(obj) = definition_call(node, "defineKeyPair") else { return };
        self.assert_string_literal_property(obj, "name", "Key pair");
        let name = tsutil::get_property_value(obj, "name");
        if !name.truthy() {
            self.log.critical(codes::MISSING_NAME, "Key pair is missing the required 'name' property.".to_string());
            return;
        }
        let source_file = file_name_of(node).to_string();
        self.state.key_pairs.files.add(source_file.clone());
        let mut o = JsObject::new();
        for f in KEY_PAIR_FIELDS {
            o.set(f, or_undefined(&tsutil::get_property_value(obj, f)));
        }
        o.set_str("sourceFile", &source_file);
        self.state.key_pairs.definitions.push(o.raw());
    }

    /// Go `visitCache`: `defineCache({...})` with its ttl normalised to seconds.
    fn visit_cache(&mut self, node: P<Node>) {
        let Some(obj) = definition_call(node, "defineCache") else { return };
        if let Some(p) = tsutil::find_property_assignment(obj, "prefix") {
            let init = p.initializer().unwrap();
            if !ast::is_string_literal(init) && !ast::is_no_substitution_template_literal(init) {
                self.log.critical(
                    codes::NON_LITERAL_WIRE_NAME,
                    format!(
                        "Cache has a non-literal 'prefix': `{}`. The inspector reads it statically from source, so inline the literal instead, e.g. prefix: 'categories'.",
                        node_text(init)
                    ),
                );
                return;
            }
        }
        let prefix = tsutil::get_property_value(obj, "prefix");
        if !prefix.truthy() {
            self.log.critical(codes::MISSING_NAME, "Cache is missing the required 'prefix' property.".to_string());
            return;
        }
        let prefix_value = prefix.as_string();
        let label = format!("Cache '{prefix_value}'");
        if !cache_prefix_re().is_match(&prefix_value) {
            self.log.critical(codes::INVALID_VALUE, format!("{label} has an invalid 'prefix': it may only hold letters, digits, '.', '_' and '-'."));
            return;
        }
        let (schema_ident, schema_file) = self.schema_property(obj);
        let Some(schema_ident) = schema_ident.filter(|_| !schema_file.is_empty()) else {
            self.log.critical(codes::MISSING_NAME, format!("{label} is missing the required 'schema' property or schema is not a variable reference."));
            return;
        };
        let Some(ttl) = self.cache_ttl(obj, &label) else { return };

        let source_file = file_name_of(node).to_string();
        self.state.caches.files.add(source_file.clone());

        let vendor = self.detect_schema_vendor_or_error(schema_ident, &label, &schema_file);
        if vendor.is_empty() {
            return;
        }
        let lookup_name = format!("CacheSchema_{prefix_value}");
        if let Some(prev) = self.state.schema_lookup.get(&lookup_name) {
            if prev.variable_name != schema_ident.text() || prev.source_file != schema_file {
                let msg = format!(
                    "{label} is declared with different schemas: '{}' in {} and '{}' in {}. Caches sharing a prefix must use the same schema.",
                    prev.variable_name,
                    prev.source_file,
                    schema_ident.text(),
                    schema_file
                );
                self.log.critical(codes::INVALID_VALUE, msg);
                return;
            }
        }
        self.state.schema_lookup.set(
            lookup_name.clone(),
            SchemaRef { variable_name: schema_ident.text().to_string(), source_file: schema_file, vendor, role: String::new(), open_objects: Vec::new() },
        );

        let mut o = JsObject::new();
        o.set_str("prefix", &prefix_value);
        o.set("ttl", Some(Value::from(ttl)));
        o.set_str("schema", &lookup_name);
        o.set("description", or_undefined(&tsutil::get_property_value(obj, "description")));
        o.set_str("sourceFile", &source_file);
        self.state.caches.definitions.push(o.raw());
    }

    /// Go `cacheTTL`: `ttl`, a duration literal or a whole number of seconds,
    /// as seconds of at least CACHE_MIN_TTL_SECONDS.
    fn cache_ttl(&mut self, obj: P<Node>, label: &str) -> Option<i64> {
        let Some(p) = tsutil::find_property_assignment(obj, "ttl") else {
            self.log.critical(codes::MISSING_NAME, format!("{label} is missing the required 'ttl' property."));
            return None;
        };
        let init = p.initializer().unwrap();
        let seconds = if ast::is_string_literal(init) || ast::is_no_substitution_template_literal(init) {
            let Some(v) = duration_seconds(init.text()) else {
                self.log.critical(codes::INVALID_VALUE, format!("{label} has an invalid 'ttl': '{}'. Use a duration like '5min' or '1hour', or a whole number of seconds.", init.text()));
                return None;
            };
            v
        } else if ast::is_numeric_literal(init) {
            let f = tsutil::get_property_value(obj, "ttl").num;
            match f {
                Some(f) if f == f.trunc() && f <= MAX_SAFE_INTEGER as f64 => f as i64,
                _ => {
                    self.log.critical(codes::INVALID_VALUE, format!("{label} has an invalid 'ttl': {}. A number is a whole number of seconds.", init.text()));
                    return None;
                }
            }
        } else {
            self.log.critical(codes::INVALID_VALUE, format!("{label} has a non-literal 'ttl': `{}`. Inline a duration like '5min' or a whole number of seconds.", node_text(init)));
            return None;
        };
        if seconds < CACHE_MIN_TTL_SECONDS {
            self.log.critical(codes::INVALID_VALUE, format!("{label} has a 'ttl' of {seconds} seconds. The shortest a cache entry may live is {CACHE_MIN_TTL_SECONDS} seconds."));
            return None;
        }
        Some(seconds)
    }

    /// `visitCredential` ports add-credential.ts.
    fn visit_credential(&mut self, node: P<Node>) {
        let Some(obj) = definition_call(node, "defineCredential") else { return };
        self.assert_string_literal_property(obj, "name", "Credential");
        let name = tsutil::get_property_value(obj, "name");
        let display_name = tsutil::get_property_value(obj, "displayName");
        let description = tsutil::get_property_value(obj, "description");
        let typ = tsutil::get_property_value(obj, "type");
        let docs_url = tsutil::get_property_value(obj, "docsUrl");

        let name_value = name.as_string();
        if !name.truthy() {
            self.log.critical(codes::MISSING_NAME, "Credential is missing the required 'name' property.");
            return;
        }
        if !display_name.truthy() {
            self.log.critical(codes::MISSING_NAME, format!("Credential '{name_value}' is missing the required 'displayName' property."));
            return;
        }
        let t = typ.as_string();
        if t != "singleton" && t != "wire" {
            self.log.critical(codes::MISSING_NAME, format!("Credential '{name_value}' is missing or has invalid 'type' property. Must be 'singleton' or 'wire'."));
            return;
        }
        let (schema_ident, schema_file) = self.schema_property(obj);

        let mut oauth2: Option<Value> = None;
        if let Some(p) = tsutil::find_property_assignment(obj, "oauth2") {
            let o2 = p.initializer().unwrap();
            if ast::is_object_literal_expression(o2) {
                let app_secret = tsutil::get_property_value(o2, "appCredentialSecretId");
                let auth_url = tsutil::get_property_value(o2, "authorizationUrl");
                let token_url = tsutil::get_property_value(o2, "tokenUrl");
                let scopes = tsutil::get_array_property_value(o2, "scopes");
                if app_secret.truthy() && auth_url.truthy() && token_url.truthy() && scopes.is_some() {
                    let mut o = JsObject::new();
                    o.set("appCredentialSecretId", or_undefined(&app_secret));
                    o.set("tokenSecretId", or_undefined(&tsutil::get_property_value(o2, "tokenSecretId")));
                    o.set("authorizationUrl", or_undefined(&auth_url));
                    o.set("tokenUrl", or_undefined(&token_url));
                    o.set("scopes", Some(strs_value(&scopes.unwrap())));
                    o.set("scopeSeparator", or_undefined(&tsutil::get_property_value(o2, "scopeSeparator")));
                    o.set("pkce", or_undefined(&tsutil::get_property_value(o2, "pkce")));
                    if let Some(rec) = record_property_value(o2, "additionalParams") {
                        o.set("additionalParams", Some(serde_json::to_value(&rec).expect("record serialises")));
                    }
                    oauth2 = Some(o.into_value());
                }
            }
        }

        let source_file = file_name_of(node).to_string();
        self.state.credentials.files.add(source_file.clone());

        let mut lookup_name: Option<String> = None;
        if let Some(ident) = schema_ident.filter(|_| !schema_file.is_empty()) {
            let vendor = self.detect_schema_vendor_or_error(ident, &format!("Credential '{name_value}'"), &schema_file);
            if !vendor.is_empty() {
                let n = format!("CredentialSchema_{name_value}");
                self.state.schema_lookup.set(
                    n.clone(),
                    SchemaRef { variable_name: ident.text().to_string(), source_file: schema_file, vendor, role: String::new(), open_objects: Vec::new() },
                );
                lookup_name = Some(n);
            }
        }

        let mut o = JsObject::new();
        o.set("name", or_undefined(&name));
        o.set("displayName", or_undefined(&display_name));
        o.set("description", or_undefined(&description));
        o.set_str("type", &t);
        o.set("docsUrl", or_undefined(&docs_url));
        o.set("schema", lookup_name.map(Value::from));
        o.set("oauth2", oauth2);
        o.set_str("sourceFile", &source_file);
        self.state.credentials.definitions.push(o.raw());
    }
}

/// `recordPropertyValue` is getRecordPropertyValue: the string-valued entries
/// of an object-literal property, or `None` when there are none.
fn record_property_value(obj: P<Node>, name: &str) -> Option<Record<String>> {
    let p = tsutil::find_property_assignment(obj, name)?;
    let init = p.initializer().unwrap();
    if !ast::is_object_literal_expression(init) {
        return None;
    }
    let mut rec = Record::new();
    for prop in init.properties() {
        if !ast::is_property_assignment(*prop) {
            continue;
        }
        let key = prop.name().unwrap();
        if !ast::is_identifier(key) && !ast::is_string_literal(key) {
            continue;
        }
        let v = prop.initializer().unwrap();
        if ast::is_string_literal(v) || ast::is_no_substitution_template_literal(v) {
            rec.set(key.text().to_string(), v.text().to_string());
        }
    }
    if rec.is_empty() { None } else { Some(rec) }
}

/// Go `generateOption`: defineSecret's `generate: { size: <number> }`.
fn generate_option(obj: P<Node>) -> Option<Value> {
    let p = tsutil::find_property_assignment(obj, "generate")?;
    let init = p.initializer()?;
    if !ast::is_object_literal_expression(init) {
        return None;
    }
    let size = tsutil::get_property_value(init, "size").num?;
    Some(serde_json::json!({ "size": size }))
}
