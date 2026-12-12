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

func TestDSLStepResultInADefaultedNameIsAWorkflowVariable(t *testing.T) {
	res := runWorkflowProject(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let x: any = 0
  if (data.go) {
    x = await workflow.do('a', 'a', {})
  }
  x = x + 1
  await workflow.do('b', 'b', { x })
})
`, false)
	got := workflowMeta(t, res, "wf")
	for _, want := range []string{
		`"outputVar":"x"`,
		`{"type":"set","variable":"x","expression":"x + 1","expr":["+",["state","x"],1]}`,
		`"inputExpr":["obj",["x",["state","x"]]]`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in:\n%s", want, got)
		}
	}
	if strings.Contains(got, `["step","x"]`) {
		t.Errorf("a defaulted name must not read as a step result:\n%s", got)
	}
}

func TestDSLStepResultReassignmentWithoutADefaultIsRefused(t *testing.T) {
	res := runWorkflowProject(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let x = await workflow.do('a', 'a', {})
  x = x + 1
  await workflow.do('b', 'b', { x })
})
`, false)
	got := diagnosticsText(res)
	want := "PKU641 Workflow 'wf' does not conform to DSL workflow rules:\n- The assignment 'x = x + 1' reassigns 'x', which holds a step result"
	if !strings.Contains(got, want) {
		t.Errorf("missing %q in:\n%s", want, got)
	}
	if strings.Count(got, "x = x + 1") != 1 {
		t.Errorf("the reassignment should be reported once:\n%s", got)
	}
}
