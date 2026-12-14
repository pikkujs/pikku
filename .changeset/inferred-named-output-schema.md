---
'@pikku/inspector-go': patch
'@pikku/inspector-rs': patch
---

Fix a function whose output is inferred from a returned object literal that holds a named type (`return { events: [{ data: event }] }` with `event: StripeEvent`): the type was never imported into the schema program, so the schema failed with PKU456 "unknown node <nil>" and PKU463. The references of an inferred output now include named types reached through object literals, and a type that contains itself (`type Tree = { children: Tree[] }`) no longer overflows the stack while they are collected. The Rust inspector also stops printing a `thread 'main' panicked` banner for a caught schema error, and reports any other panic inside the schema generator as a PKU456 diagnostic instead of aborting.
