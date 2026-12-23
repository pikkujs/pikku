# Proving

A finding you ran is worth more than one you traced. Run it safely, and run it the way an attacker would.

**Set up first.** Work in a copy with a throwaway database, migrated, and never against a real stage or real data. Set the port and URL yourself, because a project's default can reach another local app. Start the API only, so a dev server does not bind a frontend to the network.

**Set limits.** Use a memory cap and a time limit before running anything an input can size. On macOS there is no `timeout`, and `ulimit -v` is not enforced, so run a watchdog that stops your process by its ID when memory or time runs over. On a shared machine, stop only your own processes.

**Stub what costs money.** For agent apps, point the model at a local stub so you can run real routes without spending. Do the same for payment providers.

**Use the real route for access findings.** A direct `func` call skips auth and permission gates, so it cannot prove who can reach something. Start the copy with `pikku dev`, in its own session if a tool shell kills it when backgrounded, and send the request over HTTP with no session, then with a second user's session. For a signed-in flow, a `pikkuScenario` drives the app as a virtual user over the real transport; see `pikku-scenario`.

**Use a direct call for logic.** It is fine for what happens inside a function, such as the second run or a crash between two writes. Say so in the finding.

**Check your run survived.** Record the target and process before and after the run. Rerun anything affected by an unexpected restart. For deliberate recovery tests follow the [scenario checks](scenarios.md).

**Keep startup failures visible.** Compare with the base revision in the same environment. Use the project's normal generation, migrations and fixtures. If you have to substitute metadata, auth, storage or startup to isolate a fault, document the substitution and limit the result to that diagnostic. The original boot failure and missing integration evidence stay in the report.

**A diff gets the same treatment.** Apply it in your copy and run its access findings over HTTP. If a finding cannot be run, say why rather than dropping to reading alone.

If you could not run something, mark it `read` and say why.
