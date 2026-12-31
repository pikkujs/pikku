//! Discover exported registries and follow first-level reads by binding identity.
use super::{Context, Phase, Registry, Visitor, order};
use crate::diag::codes;
use crate::state::{NamedService, ServicesMeta};
use crate::tsutil::{self, file_name_of};
use tsrs_ast::{self as ast, Node};
use tsrs_core::P;

pub fn register(r: &mut Registry) {
    r.register(Visitor {
        name: "addNamedServices",
        phase: Phase::Setup,
        order: order::ADD_NAMED_SERVICES,
        visit: |c, n| c.add_named_services(n),
    });
}

fn registry(name: &str) -> bool {
    matches!(name, "graph" | "messaging" | "timeSeries")
}

#[derive(Default)]
struct Reads {
    bindings: Vec<(P<Node>, String)>,
    keys: Vec<(String, String)>,
}

impl Reads {
    fn bind(&mut self, decl: P<Node>, service: &str) {
        let Some(pattern) = decl.name() else { return };
        if ast::is_identifier(pattern) {
            self.bindings.push((decl, service.into()));
        } else if ast::is_object_binding_pattern(pattern) {
            for &e in pattern.elements() {
                let key = e.property_name().or_else(|| e.name());
                let name = key
                    .filter(|n| {
                        e.as_binding_element().dot_dot_dot_token().is_none()
                            && (ast::is_identifier(*n) || ast::is_string_literal(*n))
                    })
                    .map(|k| k.text().to_string())
                    .unwrap_or_default();
                if !service.is_empty() {
                    self.keys.push((service.into(), name));
                } else if registry(&name) {
                    self.bind(e, &name);
                }
            }
        } else if !service.is_empty() {
            self.keys.push((service.into(), String::new()));
        }
    }

    fn read(&mut self, mut n: P<Node>, service: &str) {
        while let Some(p) = n.parent() {
            if !(ast::is_parenthesized_expression(p)
                || ast::is_non_null_expression(p)
                || tsutil::is_as_expression(p)
                || ast::is_satisfies_expression(p))
            {
                break;
            }
            n = p;
        }
        let Some(p) = n.parent() else { return };
        if ast::is_variable_declaration(p) && p.initializer() == Some(n) {
            self.bind(p, service);
            return;
        }
        let name = if ast::is_property_access_expression(p) && p.expression() == Some(n) {
            p.name().unwrap().text().to_string()
        } else if ast::is_element_access_expression(p) && p.expression() == Some(n) {
            let arg = p.as_element_access_expression().argument_expression();
            if ast::is_string_literal(arg) || ast::is_no_substitution_template_literal(arg) {
                arg.text().to_string()
            } else {
                String::new()
            }
        } else {
            String::new()
        };
        if !service.is_empty() {
            self.keys.push((service.into(), name));
        } else if registry(&name) {
            self.read(p, &name);
        }
    }
}

impl Context<'_> {
    fn add_named_services(&mut self, node: P<Node>) {
        if self.options.setup_only {
            self.add_setup_messaging(node);
        }
        if !ast::is_variable_declaration(node) {
            return;
        }
        let (service, found) = match self.definer_declaration(node, "defineGraph") {
            Some(found) => ("graph", Some(found)),
            None => (
                "timeSeries",
                self.definer_declaration(node, "defineTimeSeries"),
            ),
        };
        let Some((call, local)) = found else {
            return;
        };
        let Some(&obj) = call.arguments().first() else {
            return;
        };
        if !ast::is_object_literal_expression(obj) {
            return;
        }
        let Some(variable) = self.module_exported_name(node, local) else {
            return;
        };
        let name = super::util_shared::literal_named_property(obj, "name")
            .and_then(|p| p.initializer())
            .filter(|n| ast::is_string_literal(*n) || ast::is_no_substitution_template_literal(*n))
            .map(|n| n.text().to_string())
            .unwrap_or_default();
        if name.is_empty() {
            self.log.critical(
                codes::NON_LITERAL_WIRE_NAME,
                format!("Named service '{variable}' needs a literal name."),
            );
            return;
        }
        self.state.named_services.push(NamedService {
            service: service.into(),
            name,
            file: file_name_of(node).into(),
            variable,
            ..Default::default()
        });
    }

    /// Names the messaging providers for a setup only pass, which writes the
    /// function and setup types and never gets to `add_messaging`.
    fn add_setup_messaging(&mut self, node: P<Node>) {
        let Some(obj) = super::util_shared::wiring_call(node, "wireMessaging") else {
            return;
        };
        if self.get_common_wire_meta_data(obj).disabled {
            return;
        }
        let mut has = |name: &str| self.get_property_assignment_initializer(obj, name, true).is_some();
        let sends = has("provider") || has("adapter") && !has("func");
        let name = tsutil::get_property_value(obj, "name").as_string();
        if sends && !name.is_empty() {
            self.named_messaging(node, &name);
        }
    }

    pub(super) fn named_messaging(&mut self, node: P<Node>, name: &str) -> bool {
        let Some(decl) = node.parent().filter(|n| ast::is_variable_declaration(*n)) else {
            return false;
        };
        let Some(local) = decl.name().filter(|n| ast::is_identifier(*n)) else {
            return false;
        };
        let Some(variable) = self.module_exported_name(decl, local) else {
            return false;
        };
        self.state.named_services.push(NamedService {
            service: "messaging".into(),
            name: name.into(),
            file: file_name_of(node).into(),
            variable,
            ..Default::default()
        });
        true
    }

    pub(super) fn collect_named_services(
        &mut self,
        id: &str,
        handler: P<Node>,
        config: Option<P<Node>>,
        services: &mut ServicesMeta,
    ) {
        let (Some(p), Some(body)) = (tsutil::param_at(handler, 0), handler.body()) else {
            return;
        };
        let dynamic = config
            .and_then(|c| tsutil::get_array_property_value(c, "dynamicServices"))
            .unwrap_or_default();
        let mut reads = Reads::default();
        reads.bind(p, "");
        if !reads.bindings.is_empty() {
            tsutil::walk_self(body, &mut |n| {
                if !ast::is_identifier(n)
                    || !reads
                        .bindings
                        .iter()
                        .any(|(d, _)| d.name().unwrap().text() == n.text())
                {
                    return;
                }
                let symbol = match n.parent() {
                    Some(p) if ast::is_shorthand_property_assignment(p) && p.name() == Some(n) => {
                        self.checker.get_shorthand_assignment_value_symbol(Some(p))
                    }
                    _ => self.symbol_at(n),
                };
                let Some(symbol) = self.resolve_alias(symbol) else {
                    return;
                };
                if let Some((_, service)) = reads
                    .bindings
                    .iter()
                    .find(|(d, _)| d.name() != Some(n) && symbol.declarations().contains(d))
                {
                    reads.read(n, &service.clone());
                }
            });
        }
        let mut seen = std::collections::BTreeSet::new();
        for (service, mut name) in reads.keys {
            if !services.services.contains(&service) {
                services.services.push(service.clone());
            }
            if dynamic.contains(&service) {
                name = "*".into();
            }
            if !seen.insert((service.clone(), name.clone())) {
                continue;
            }
            if name.is_empty() || name == "*" && !dynamic.contains(&service) {
                self.log.critical(
                    codes::DYNAMIC_NAMED_SERVICE,
                    format!("Function '{id}' uses '{service}' dynamically. Select a literal provider or declare dynamicServices: ['{service}'] on this function to include every provider."),
                );
                continue;
            }
            self.state.named_services.push(NamedService {
                service,
                name,
                func_id: id.into(),
                ..Default::default()
            });
        }
    }
}
