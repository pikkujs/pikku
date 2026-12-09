#!/bin/bash
# The loader's tests. The Rust crate's own tests are `cargo test`.
exec bun test --timeout 120000 test
