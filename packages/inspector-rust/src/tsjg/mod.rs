//! Port of Go `internal/tsjg`: the vendored ts-json-schema-generator (vega's
//! typescript-go port, MIT) on the tsrs checker and AST.
//!
//! Error convention (as in Go): parsers and formatters report failures by
//! unwinding with a [`Failure`] payload (the TypeScript throws); the generator
//! boundary catches it with [`catch`] and returns the message.

pub mod config;
pub mod factory;
pub mod formatter;
pub mod generator;
pub mod parser;
pub mod schema;
pub mod tsutils;
pub mod typenode;
pub mod types;

/// The panic payload for a generator error (Go: `panic(err)`).
#[derive(Debug)]
pub struct Failure(pub String);

/// Go `panic(fmt.Errorf(..))`. Unwinds with `resume_unwind`, which does not run
/// the panic hook: a generator error is an ordinary diagnostic that [`catch`]
/// turns into PKU456, so it must not print a `thread 'main' panicked` banner
/// that reads like a crash.
pub fn fail(msg: &str) -> ! {
    std::panic::resume_unwind(Box::new(Failure(msg.to_string())))
}

/// Runs `f`, turning an unwind into `Err(message)`: a [`Failure`] is a schema
/// diagnostic, anything else is a bug in the generator (Go's `runtime.Error`,
/// which `SchemaGenerator.CreateSchema` also returns as an "internal error").
/// Either way the caller logs PKU456 for the one schema and carries on; a
/// panic must not abort the whole inspection.
pub fn catch<T>(f: impl FnOnce() -> T) -> Result<T, String> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(v) => Ok(v),
        Err(payload) => match payload.downcast::<Failure>() {
            Ok(f) => Err(f.0),
            Err(other) => {
                let text = match other.downcast::<String>() {
                    Ok(s) => *s,
                    Err(other) => match other.downcast::<&'static str>() {
                        Ok(s) => (*s).to_string(),
                        Err(_) => "unknown panic".to_string(),
                    },
                };
                Err(format!("internal error: {text}"))
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failure_is_its_message() {
        assert_eq!(catch(|| -> u8 { fail("unknown node <nil>") }), Err("unknown node <nil>".to_string()));
    }

    #[test]
    fn any_other_panic_is_an_internal_error_not_an_abort() {
        let got = catch(|| -> u8 { panic!("index out of bounds") });
        assert_eq!(got, Err("internal error: index out of bounds".to_string()));
        let got = catch(|| -> u8 { Option::<u8>::None.expect("a node") });
        assert_eq!(got, Err("internal error: a node".to_string()));
    }
}
