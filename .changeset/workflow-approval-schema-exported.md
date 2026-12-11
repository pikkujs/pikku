---
'@pikku/core': patch
'@pikku/cli': patch
'@pikku/inspector-go': patch
---

An approval gate's schema in a `pikkuWorkflowFunc` must now be an exported module-level const (`export const Decision = z.object({...})`); anything else fails the build with PKU641. Generated code imports it and registers it with the new `addWorkflowApprovalSchema` (`@pikku/core/workflow`), so workflows with an approval gate also run from their compiled graph and still validate the decision with the real schema.
