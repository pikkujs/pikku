use super::workflow_dsl::Dsl;
use super::workflow_dsl_spec::strip;
use tsrs_ast::{self as ast, Kind, Node};
use tsrs_core::P;

// Go structuralSyntax. A structural node never claims its children.
fn structural_syntax(n: P<Node>) -> bool {
    if matches!(
        n.kind(),
        Kind::Block
            | Kind::VariableDeclarationList
            | Kind::VariableDeclaration
            | Kind::ObjectBindingPattern
            | Kind::ArrayBindingPattern
            | Kind::BindingElement
            | Kind::Parameter
            | Kind::CaseBlock
            | Kind::CaseClause
            | Kind::DefaultClause
            | Kind::CatchClause
            | Kind::BreakStatement
            | Kind::AwaitExpression
            | Kind::ParenthesizedExpression
            | Kind::AsExpression
            | Kind::TypeAssertionExpression
            | Kind::SatisfiesExpression
            | Kind::NonNullExpression
            | Kind::TemplateSpan
            | Kind::SpreadElement
            | Kind::SpreadAssignment
            | Kind::PropertyAssignment
            | Kind::ShorthandPropertyAssignment
            | Kind::EqualsGreaterThanToken
            | Kind::QuestionToken
            | Kind::ColonToken
            | Kind::TemplateHead
            | Kind::TemplateMiddle
            | Kind::TemplateTail
    ) {
        return true;
    }
    let Some(p) = n.parent() else { return false };
    match p.kind() {
        Kind::PropertyAssignment | Kind::Parameter | Kind::VariableDeclaration => p.name() == Some(n),
        Kind::BindingElement => {
            p.name() == Some(n)
                || (p.as_binding_element().property_name() == Some(n)
                    && (ast::is_identifier(n) || ast::is_string_literal(n)))
        }
        Kind::BinaryExpression => p.as_binary_expression().operator_token() == n,
        Kind::CaseClause => p.as_case_or_default_clause().expression() == Some(n),
        Kind::PropertyAccessExpression => {
            p.name() == Some(n) || n.kind() == Kind::QuestionDotToken || ast::is_identifier(n)
        }
        Kind::ElementAccessExpression => n.kind() == Kind::QuestionDotToken,
        Kind::CallExpression | Kind::NewExpression => {
            p.expression() == Some(n) && (ast::is_identifier(n) || ast::is_property_access_expression(n))
        }
        _ => false,
    }
}

impl Dsl<'_, '_> {
    pub(super) fn unconsumed_source(&self) -> Option<P<Node>> {
        self.arrow
            .parameters()
            .iter()
            .find_map(|p| self.first_unconsumed(*p))
            .or_else(|| self.first_unconsumed(self.arrow.body().unwrap()))
    }

    fn first_unconsumed(&self, n: P<Node>) -> Option<P<Node>> {
        if ast::is_type_node(n) {
            return None;
        }
        if !self.consumed.contains(&n) && !structural_syntax(n) {
            return Some(n);
        }
        let mut found = None;
        n.for_each_child(&mut |ch| {
            found = self.first_unconsumed(ch);
            found.is_some()
        });
        found
    }

    pub(super) fn consume_literal(&mut self, n: P<Node>) {
        self.consumed.insert(n);
        if ast::is_array_literal_expression(n) {
            for e in n.elements() {
                self.consume_literal(*e);
            }
        } else if ast::is_object_literal_expression(n) {
            for p in n.properties() {
                self.consume_literal(p.initializer().unwrap());
            }
        }
    }

    pub(super) fn consume_path(&mut self, mut n: P<Node>) {
        loop {
            n = strip(n);
            self.consumed.insert(n);
            if ast::is_element_access_expression(n) {
                self.consumed
                    .insert(strip(n.as_element_access_expression().argument_expression()));
            } else if !ast::is_property_access_expression(n) {
                break;
            }
            n = n.expression().unwrap();
        }
    }
}
