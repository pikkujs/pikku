---
'@pikku/better-auth': patch
'@pikku/addon-admin': patch
'@pikku/code-edit': patch
---

Organization admin: decisions read every row instead of a capped page, hooks
and invitation mail run outside the per-organization queue, a failing
after-hook is logged instead of failing a saved change, a failed post-insert
check undoes its insert, `beforeAddMember` cannot move the row to another
person or organization, a direct add hands `membershipLimit` the person being
added, cascades detect real transactions, and deleting an organization or team
clears sessions kept in secondary storage. `variableSet` refuses an alias that
resolves to `PIKKU_SIGN_IN_POLICY`. The auth source editor no longer swallows a
bare side-effect import when it removes a template's import.
