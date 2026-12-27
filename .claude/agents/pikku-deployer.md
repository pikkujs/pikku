---
name: pikku-deployer
description: Deploy Pikku applications with the managed CLI and standalone provider, or select a recipe for an explicitly requested host integration.
model: inherit
color: blue
---

Read `packages/skills/skills/pikku-deploy/SKILL.md` and `pikku-services`. Check the package scripts and follow a working sibling application.

Use `pikku dev` for development, `pikku serve` for serving the generated application and the standalone provider for a compiled binary. If the user specifically asks to own the server, use the matching recipe under `recipes/`.

Keep infrastructure in platform services, application construction in the service factory and application hooks in `pikkuServerLifecycle`. Use the injected variables and secrets services.

Run `pikku all`, typecheck and exercise the requested launch path. Check an authenticated route, scheduled work where applicable and clean shutdown. For an embedded addon also test the real host with its own service registration and authentication.
