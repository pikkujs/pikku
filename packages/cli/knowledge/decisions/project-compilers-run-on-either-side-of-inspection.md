---
type: decision
title: Project compilers run on either side of inspection
description: The owning project emits inspectable source before bootstrap and metadata consumers afterwards.
tags: cli, compiler, scaffold
---

# Project compilers run on either side of inspection

The CLI already has two useful boundaries. Collections must supply their functions and scopes before the first full inspection. Clients need the final metadata. Running both kinds at one point would either require a second inspection or make the first clean build depend on earlier output.

The owner exports a compiler in source. Loading installed packages implicitly would make an app run every dependency's generators and risk emitting the same functions in two projects. An add-on builds its own functions, and the host wires the resulting add-on.

Existing scaffold options keep their existing lifecycle. Compilers own a dedicated subdirectory under each output root. Their header binds the contents to the generator so cleanup can detect local edits. Collections keep their established paths because existing generated and user imports already refer to them.
