//! Port of Go `visit/check_messaging_sends.go`: PKU959. `slack.send` read off
//! the variable a `wireMessaging` call was assigned to, instead of off the
//! messaging service. Such a send skips the host's messageDeliveryService and
//! really goes out.

use tsrs_ast::{self as ast, Node};
use tsrs_core::P;

use super::order;
use super::util_shared::wiring_call;
use super::{Context, Phase, Registry, Visitor};
use crate::diag::{Level, codes};
use crate::tsutil;

pub fn register(r: &mut Registry) {
    r.register(Visitor {
        name: "checkMessagingSends",
        phase: Phase::Routes,
        order: order::CHECK_MESSAGING_SENDS,
        visit: check_messaging_sends,
    });
}

fn check_messaging_sends(ctx: &mut Context<'_>, node: P<Node>) {
    if !ast::is_property_access_expression(node) || node.name().is_none_or(|n| n.text() != "send") {
        return;
    }
    let sender = tsutil::unwrap_non_null_parens(node.expression().unwrap());
    if !ast::is_identifier(sender) {
        return;
    }
    let sym = ctx.symbol_at(sender);
    let Some(sym) = ctx.resolve_alias(sym) else { return };
    let wired = sym.declarations().iter().copied().find_map(|d| {
        if ast::is_variable_declaration(d) { wiring_call(d.initializer()?, "wireMessaging") } else { None }
    });
    let Some(obj) = wired else { return };
    let mut name = tsutil::get_property_value(obj, "name").as_string();
    if name.is_empty() {
        name = "<name>".into();
    }
    let pos = ctx.node_position(node);
    ctx.log.diagnostic(
        Level::Error,
        codes::SENT_WITHOUT_MESSAGING,
        format!(
            "`{}` at {pos} sends around the messaging service, so a host that keeps the messages of an app that is being built cannot stop it. Take `messaging` from the function's services and use `messaging.{name}.send`.",
            super::check_platform_services::snippet(node),
        ),
    );
}
