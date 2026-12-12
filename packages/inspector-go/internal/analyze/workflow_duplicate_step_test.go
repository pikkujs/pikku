package analyze

import (
	"strings"
	"testing"
)

func TestDSLWorkflowDuplicateStepNames(t *testing.T) {
	res := runWorkflowProject(t, `
export const exclusiveArms = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.a) {
    await workflow.do('Leaf entries', 'stepA', {})
  } else {
    await workflow.do('Leaf entries', 'stepB', {})
  }
})
export const sequential = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('Twice', 'stepA', {})
  await workflow.do('Twice', 'stepA', {})
})
export const sleepVsDo = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('Pause', 'stepA', {})
  await workflow.sleep('Pause', '1m')
})
export const loopSite = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const id of data.ids) {
    await workflow.do('Per item', 'stepA', { id })
    await workflow.do(`+"`Item ${id}`"+`, 'stepB', { id })
  }
})
export const parallelMap = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.ids.map(async (id: string) => {
    await workflow.do('Fan out', 'stepA', { id })
  }))
})
`, false)
	got := diagnosticsText(res)
	for _, want := range []string{
		"PKU641 Workflow 'exclusiveArms' does not conform to DSL workflow rules:\n- step name 'Leaf entries' is used by more than one workflow.do (line 8 and line 10); step names must be unique",
		"PKU641 Workflow 'sequential' does not conform to DSL workflow rules:\n- step name 'Twice' is used by more than one workflow.do (line 14 and line 15); step names must be unique",
		"PKU641 Workflow 'sleepVsDo' does not conform to DSL workflow rules:\n- step name 'Pause' is used by more than one workflow.do (line 18 and line 19); step names must be unique",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing diagnostic %q in:\n%s", want, got)
		}
	}
	for _, name := range []string{"loopSite", "parallelMap"} {
		if strings.Contains(got, "Workflow '"+name+"'") {
			t.Errorf("%s runs one call site per item and must compile, got:\n%s", name, got)
		}
	}
}
