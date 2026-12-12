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
		"PKU641 Workflow 'exclusiveArms' does not conform to DSL workflow rules:\n- step name 'Leaf entries' is used by more than one step (line 8 and line 10); step names must be unique",
		"PKU641 Workflow 'sequential' does not conform to DSL workflow rules:\n- step name 'Twice' is used by more than one step (line 14 and line 15); step names must be unique",
		"PKU641 Workflow 'sleepVsDo' does not conform to DSL workflow rules:\n- step name 'Pause' is used by more than one step (line 18 and line 19); step names must be unique",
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

func TestDSLWorkflowSwitchShapesTheGraphCannotHold(t *testing.T) {
	res := runWorkflowProject(t, `
export const fallsThrough = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
      await workflow.do('A', 'stepA', {})
    case 'b':
      await workflow.do('B', 'stepB', {})
      break
  }
})
export const defaultInTheMiddle = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
    default:
      await workflow.do('D', 'stepA', {})
      break
    case 'b':
      await workflow.do('B', 'stepB', {})
  }
})
export const fine = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
    case 'b':
      await workflow.do('AB', 'stepA', {})
      break
    case 'c':
      break
    case 'd':
      return { d: true }
    default:
      await workflow.do('Other', 'stepB', {})
  }
})
`, false)
	got := diagnosticsText(res)
	for _, want := range []string{
		"Workflow 'fallsThrough' does not conform to DSL workflow rules:\n- The switch clause 'case 'a'' falls through into the next clause, which DSL workflows do not run. End it with break, return or throw, or stack the labels with no statements between them.",
		"Workflow 'defaultInTheMiddle' does not conform to DSL workflow rules:\n- The switch default clause must be the last clause of 'switch (data.k) {",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing diagnostic %q in:\n%s", want, got)
		}
	}
	if strings.Contains(got, "Workflow 'fine'") {
		t.Errorf("stacked labels, break-only, return and a trailing default are valid, got:\n%s", got)
	}
}

func TestDSLWorkflowStepNameLikeAGeneratedNodeId(t *testing.T) {
	res := runWorkflowProject(t, `
export const reserved = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('step_1', 'stepA', {})
  if (data.a) {
    await workflow.do('X', 'stepB', {})
  }
  await workflow.do('After', 'stepA', {})
})
export const nested = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('step_0_branch0_1', 'stepA', {})
})
export const named = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('step_one', 'stepA', {})
  await workflow.do('my step_1', 'stepA', {})
})
`, false)
	got := diagnosticsText(res)
	for _, name := range []string{"reserved", "nested"} {
		if !strings.Contains(got, "Workflow '"+name+"' does not conform to DSL workflow rules:\n- step name 'step_") {
			t.Errorf("%s must be refused, got:\n%s", name, got)
		}
	}
	if strings.Contains(got, "Workflow 'named'") {
		t.Errorf("names that only resemble the shape are fine, got:\n%s", got)
	}
}
