package analyze

import (
	"strings"
	"testing"
)

func TestDSLWorkflowTryCatch(t *testing.T) {
	res := runWorkflowProject(t, `
export const bound = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  try {
    await workflow.do('Charge', 'charge', { id: data.id })
  } catch (e) {
    await workflow.do('Notify', 'notify', { reason: e.message, code: e.code.name })
  }
  await workflow.do('After', 'after', {})
})
export const unbound = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  try {
    await workflow.do('Charge', 'charge', {})
  } catch {
    await workflow.do('Fallback', 'fallback', {})
  }
})
export const inLoop = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let failed: string[] = []
  for (const item of data.items) {
    try {
      await workflow.do('Charge ' + item.id, 'charge', { id: item.id })
    } catch (e) {
      await workflow.do('Notify', 'notify', { id: item.id, reason: e.message })
      failed.push(item.id)
    }
  }
  return { failed }
})
export const inBranch = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.go) {
    try {
      await workflow.do('Charge', 'charge', {})
    } catch (err) {
      await workflow.do('Notify', 'notify', { reason: err.message })
    }
  }
})
export const nested = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  try {
    try {
      await workflow.do('Inner', 'inner', {})
    } catch (inner) {
      await workflow.do('InnerCatch', 'innerCatch', { m: inner.message })
    }
  } catch (outer) {
    await workflow.do('OuterCatch', 'outerCatch', { m: outer.message })
  }
})
export const emptyTry = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  try {
  } catch (e) {
    await workflow.do('Notify', 'notify', {})
  }
})
`, false)
	if text := diagnosticsText(res); text != "" {
		t.Fatalf("diagnostics:\n%s", text)
	}
	wantAll(t, workflowMeta(t, res, "bound"),
		`"type":"try"`, `"errorVar":"e"`, `"trySteps":[{"type":"rpc","stepName":"Charge"`,
		`"catchSteps":[{"type":"rpc","stepName":"Notify"`,
		`["item","e","message"]`, `["item","e","code","name"]`)
	wantAll(t, workflowMeta(t, res, "unbound"), `"type":"try"`, `"catchSteps"`)
	if strings.Contains(workflowMeta(t, res, "unbound"), `"errorVar":"`) {
		t.Errorf("a catch without a binding has no errorVar:\n%s", workflowMeta(t, res, "unbound"))
	}
	wantAll(t, workflowMeta(t, res, "inLoop"), `"type":"fanout"`, `"type":"try"`, `["item","e","message"]`, `["item","item","id"]`)
	wantAll(t, workflowMeta(t, res, "inBranch"), `"type":"branch"`, `"type":"try"`, `["item","err","message"]`)
	nested := workflowMeta(t, res, "nested")
	if strings.Count(nested, `"type":"try"`) != 2 {
		t.Errorf("want two try steps:\n%s", nested)
	}
	wantAll(t, nested, `["item","inner","message"]`, `["item","outer","message"]`)
	wantAll(t, workflowMeta(t, res, "emptyTry"), `"trySteps":[]`, `"catchSteps":[{`)
}
