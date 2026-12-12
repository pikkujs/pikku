package analyze

import (
	"strings"
	"testing"
)

func TestDSLConstLiteralContextType(t *testing.T) {
	res := runWorkflowProject(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const previousRole = 'member'
  const limit = 5
  const on = true
  let n = 5
  await workflow.do('a', 'a', { previousRole, limit, on, n })
})
`, false)
	got := workflowMeta(t, res, "wf")
	for _, want := range []string{
		`"previousRole":{"type":"string","default":"member"}`,
		`"limit":{"type":"number","default":5}`,
		`"on":{"type":"boolean","default":true}`,
		`"n":{"type":"number","default":5}`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in:\n%s", want, got)
		}
	}
}

func TestDSLVirtualUserOnPlainStepIsRefused(t *testing.T) {
	res := runWorkflowProject(t, `
declare const virtualUsers: any
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('x', 'rpc', {}, { virtualUser: virtualUsers.bob })
})
`, false)
	got := diagnosticsText(res)
	want := "PKU641 Workflow 'wf' does not conform to DSL workflow rules:\n- The step option 'virtualUser' can't be expressed in a DSL workflow"
	if !strings.Contains(got, want) {
		t.Errorf("missing %q in:\n%s", want, got)
	}
}

func TestDSLStepResultInALetIsAWorkflowVariable(t *testing.T) {
	res := runWorkflowProject(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let x: any = 0
  if (data.go) {
    x = await workflow.do('a', 'a', {})
  }
  x = x + 1
  let n = await workflow.do('c', 'c', {})
  n += 1
  await workflow.do('b', 'b', { x, n })
})
`, false)
	got := workflowMeta(t, res, "wf")
	for _, want := range []string{
		`"rpcName":"a","inputExpr":["obj"],"outputState":"x"`,
		`"rpcName":"c","inputExpr":["obj"],"outputState":"n"`,
		`{"type":"set","variable":"x","expression":"x + 1","expr":["+",["state","x"],1]}`,
		`"inputExpr":["obj",["x",["state","x"]],["n",["state","n"]]]`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in:\n%s", want, got)
		}
	}
	if strings.Contains(got, `"outputVar"`) || strings.Contains(got, `["step",`) {
		t.Errorf("a let holds its step result in state, not in a step output:\n%s", got)
	}
}

func TestDSLReassigningAStepOutputIsRefused(t *testing.T) {
	res := runWorkflowProject(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let kept = data.items.filter((i: any) => i.on)
  kept = data.items
  await workflow.do('b', 'b', { kept })
})
`, false)
	got := diagnosticsText(res)
	want := "PKU641 Workflow 'wf' does not conform to DSL workflow rules:\n- The assignment 'kept = data.items' reassigns 'kept', which holds a step result"
	if !strings.Contains(got, want) {
		t.Errorf("missing %q in:\n%s", want, got)
	}
}

func TestDSLSameNameInOverlappingScopesGetsItsOwnKey(t *testing.T) {
	res := runWorkflowProject(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.go) {
    const y = await workflow.do('a', 'a', {})
    await workflow.do('b', 'b', { to: y })
  }
  let y: any = 0
  await workflow.do('c', 'c', { to: y })
})
`, false)
	if text := diagnosticsText(res); strings.Contains(text, "PKU641") {
		t.Fatalf("diagnostics:\n%s", text)
	}
	got := workflowMeta(t, res, "wf")
	for _, want := range []string{`"outputVar":"y"`, `"context":{"y#2":{"type":"object","default":0}}`, `"inputExpr":["obj",["to",["state","y#2"]]]`, `"inputExpr":["obj",["to",["step","y"]]]`} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in:\n%s", want, got)
		}
	}
}
