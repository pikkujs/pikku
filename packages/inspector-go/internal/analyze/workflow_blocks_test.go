package analyze

import (
	"strings"
	"testing"
)

func TestDSLWorkflowBlockDeclarations(t *testing.T) {
	res := runWorkflowProject(t, `
export const inIf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.go) {
    const r = await workflow.do('a', 'rpcA', { id: data.id })
    await workflow.do('b', 'rpcB', { v: r.v })
  }
})
export const inLoop = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const it of data.items) {
    const r = await workflow.do('a', 'rpcA', { id: it.id })
    const label = r.name + '!'
    let tries = 0
    await workflow.do('b', 'rpcB', { label, tries })
  }
})
export const inTry = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  try {
    const r = await workflow.do('a', 'rpcA', {})
    await workflow.do('b', 'rpcB', { v: r.v })
  } catch (e: any) {
    const fallback = await workflow.do('c', 'rpcC', { m: e.message })
    await workflow.do('d', 'rpcD', { v: fallback.v })
  }
})
export const inSwitch = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.k) {
    case 'a':
      const r = await workflow.do('a', 'rpcA', {})
      await workflow.do('b', 'rpcB', { v: r.v })
      break
    default:
      const d = await workflow.do('c', 'rpcC', {})
      await workflow.do('d', 'rpcD', { v: d.v })
  }
})
export const siblings = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.a) {
    const x = await workflow.do('a', 'rpcA', {})
    await workflow.do('b', 'rpcB', { v: x.v })
  } else {
    const x = await workflow.do('c', 'rpcC', {})
    await workflow.do('d', 'rpcD', { v: x.v })
  }
})
`, false)
	if text := diagnosticsText(res); text != "" {
		t.Fatalf("diagnostics:\n%s", text)
	}
	wantAll(t, workflowMeta(t, res, "inIf"), `"outputVar":"r"`, `["step","r","v"]`)
	loop := workflowMeta(t, res, "inLoop")
	wantAll(t, loop,
		`"type":"set","variable":"label","expression":"r.name + '!'"`,
		`"type":"set","variable":"tries","value":0`,
	)
	if strings.Contains(loop, `"context"`) {
		t.Errorf("a block let must not become a context default:\n%s", loop)
	}
	wantAll(t, workflowMeta(t, res, "inTry"), `"outputVar":"r"`, `"outputVar":"fallback"`)
	wantAll(t, workflowMeta(t, res, "inSwitch"), `"outputVar":"r"`, `"outputVar":"d"`)
	wantAll(t, workflowMeta(t, res, "siblings"), `"outputVar":"x"`)
}

func TestDSLWorkflowParallelBodyArms(t *testing.T) {
	res := runWorkflowProject(t, `
export const switchBound = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.channels.map(async (ch: string) => {
    switch (ch) {
      case 'email':
        const sent = await workflow.do('email', 'sendEmail', { to: data.to })
        break
      case 'sms':
        await workflow.do('sms', 'sendSms', { to: data.to })
        break
      default:
        break
    }
  }))
})
export const ifElse = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (it: any) => {
    if (it.big) {
      await workflow.do('big', 'rpcBig', { id: it.id })
    } else if (it.small) {
      await workflow.do('small', 'rpcSmall', { id: it.id })
    } else {
      await workflow.do('other', 'rpcOther', { id: it.id })
    }
  }))
})
export const sameName = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (it: any) => {
    if (it.big) {
      const r = await workflow.do('big', 'rpcBig', { id: it.id })
    } else {
      const r = await workflow.do('small', 'rpcSmall', { id: it.id })
    }
  }))
})
export const twoInArm = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (it: any) => {
    if (it.big) {
      await workflow.do('a', 'rpcA', {})
      await workflow.do('b', 'rpcB', {})
    } else {
      await workflow.do('c', 'rpcC', {})
    }
  }))
})
export const loopInArm = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (it: any) => {
    if (it.big) {
      for (const x of it.xs) { await workflow.do('a', 'rpcA', { x }) }
    }
  }))
})
export const otherNames = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (it: any) => {
    if (it.big) {
      const a = await workflow.do('a', 'rpcA', {})
    } else {
      const b = await workflow.do('b', 'rpcB', {})
    }
  }))
})
`, false)
	got := diagnosticsText(res)
	for _, name := range []string{"twoInArm", "loopInArm", "otherNames"} {
		wantAll(t, got, "Workflow '"+name+"' does not conform")
	}
	for _, name := range []string{"switchBound", "ifElse", "sameName"} {
		if strings.Contains(got, "Workflow '"+name+"'") {
			t.Errorf("%s was refused:\n%s", name, got)
		}
	}
	wantAll(t, got, "has more than one step: a parallel body may run one step per item.", "binds the step result to 'a' in one arm and 'b' in another")
	wantAll(t, workflowMeta(t, res, "switchBound"), `"type":"fanout"`, `"resultVar":"sent"`, `"type":"switch"`)
	wantAll(t, workflowMeta(t, res, "ifElse"), `"type":"branch"`)
}
