---
'@pikku/inspector-go': patch
'@pikku/cli': patch
'@pikku/skills': patch
---

The inspector records in each function's meta `throws`: every `new X(...)` of a `PikkuError` subclass in its own body, including one built in a factory such as `executeTakeFirstOrThrow(() => new X())`, with the status and message of its `addError` when the class is in the project. `errorsOfFunction` merges these with the declared `errors` and the 401 and 403 a session and permissions imply, so mocks can give one error example per class.
