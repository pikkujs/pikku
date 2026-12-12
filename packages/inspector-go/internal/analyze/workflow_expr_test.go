package analyze

import (
	"strings"
	"testing"
)

func wantAll(t *testing.T, got string, wants ...string) {
	t.Helper()
	for _, w := range wants {
		if !strings.Contains(got, w) {
			t.Errorf("missing %s in:\n%s", w, got)
		}
	}
}

func TestDSLWorkflowStateUpdates(t *testing.T) {
	res := runWorkflowProject(t, `
export const updates = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let total = 0
  let names: string[] = []
  let cfg = { a: { b: 1 } }
  const first = await workflow.do('first', 'rpcFirst', { id: data.id })
  total = first.count + 1
  total += 2
  total -= 1
  total++
  total--
  names.push(first.name, 'z')
  cfg.a.b = total
  const doubled = total * 2
  await workflow.do('use', 'rpcUse', { total, doubled, id: data.id })
})
`, false)
	if text := diagnosticsText(res); text != "" {
		t.Fatalf("diagnostics:\n%s", text)
	}
	got := workflowMeta(t, res, "updates")
	wantAll(t, got,
		`{"type":"set","variable":"total","expression":"first.count + 1","expr":["+",["step","first","count"],1]}`,
		`{"type":"set","variable":"total","expr":["+",["state","total"],2]}`,
		`{"type":"set","variable":"total","expr":["-",["state","total"],1]}`,
		`{"type":"set","variable":"total","expr":["+",["state","total"],1]}`,
		`{"type":"set","variable":"total","expr":["-",["state","total"],1]}`,
		`{"type":"set","variable":"names","expr":["arr",["...",["state","names"]],["step","first","name"],"z"]}`,
		`{"type":"set","variable":"cfg","expr":["assoc",["state","cfg"],["a","b"],["state","total"]]}`,
		`{"type":"set","variable":"doubled","expression":"total * 2","expr":["*",["state","total"],2]}`,
		`"inputs":{"total":{"from":"stateVar","name":"total"},"doubled":{"from":"stateVar","name":"doubled"},"id":{"from":"input","path":"id"}}`,
		`"inputExpr":["obj",["total",["state","total"]],["doubled",["state","doubled"]],["id",["data","id"]]]`,
	)
}

func TestDSLWorkflowNameKinds(t *testing.T) {
	res := runWorkflowProject(t, `
const LIMIT = 5
const TAGS = ['a', 'b']
export const kinds = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let seen = 0
  const order = await workflow.do('order', 'orderGet', {})
  for (const item of order.items) {
    await workflow.do('line', 'lineAdd', { item, seen, order, first: data.first, limit: LIMIT, tags: TAGS, price: item.price })
  }
})
`, false)
	if text := diagnosticsText(res); text != "" {
		t.Fatalf("diagnostics:\n%s", text)
	}
	wantAll(t, workflowMeta(t, res, "kinds"),
		`"inputExpr":["obj",["item",["item","item"]],["seen",["state","seen"]],["order",["step","order"]],["first",["data","first"]],["limit",5],["tags",["arr","a","b"]],["price",["item","item","price"]]]`,
		`"sourceExpr":["step","order","items"]`,
	)
}

func TestDSLWorkflowLoopBodyKeepsEveryStatement(t *testing.T) {
	res := runWorkflowProject(t, `
export const loop = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const ids: string[] = []
  let refund = 0
  for (const item of data.items) {
    refund += item.price * item.quantity
    ids.push(item.id)
    if (item.restock) {
      await workflow.do('Release ' + item.id, 'release', {})
    } else {
      refund -= 1
    }
    for (const unit of item.units) {
      refund -= unit.fee
    }
  }
  await workflow.do('refund', 'pay', { amount: refund })
})
`, false)
	got := workflowMeta(t, res, "loop")
	if strings.Contains(got, "PKU") {
		t.Fatalf("unexpected: %s", got)
	}
	wantAll(t, got,
		`"body":[{"type":"set","variable":"refund","expr":["+",["state","refund"],["*",["item","item","price"],["item","item","quantity"]]]}`,
		`{"type":"set","variable":"ids","expr":["arr",["...",["state","ids"]],["item","item","id"]]}`,
		`"conditionExpr":["item","item","restock"]`,
		`"elseSteps":[{"type":"set","variable":"refund","expr":["-",["state","refund"],1]}]`,
		`{"type":"fanout","sourceVar":"item.units","itemVar":"unit","mode":"sequential","body":[{"type":"set","variable":"refund","expr":["-",["state","refund"],["item","unit","fee"]]}]`,
		`"sourceExpr":["item","item","units"]`,
		`"inputExpr":["obj",["amount",["state","refund"]]]`,
	)
}

func TestDSLWorkflowTemplatedStepNameInLoop(t *testing.T) {
	res := runWorkflowProject(t, "export const named = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {\n"+
		"  for (const item of data.items) {\n"+
		"    await workflow.do(`Release ${item.productId}`, 'release', {})\n"+
		"    await workflow.sleep(`Pause ${item.productId}`, data.pause)\n"+
		"  }\n"+
		"  await workflow.suspend(`wait ${data.id}`)\n"+
		"  await workflow.milestone('done')\n"+
		"})\n", false)
	if text := diagnosticsText(res); text != "" {
		t.Fatalf("diagnostics:\n%s", text)
	}
	wantAll(t, workflowMeta(t, res, "named"),
		`"stepNameExpr":["tpl","Release ",["item","item","productId"],""]`,
		`"stepNameExpr":["tpl","Pause ",["item","item","productId"],""]`,
		`"durationExpr":["data","pause"]`,
		`"stepNameExpr":["tpl","wait ",["data","id"],""]`,
		`{"type":"milestone","name":"done","stepNameExpr":"done"}`,
	)
}

func TestDSLWorkflowApprovalExpressions(t *testing.T) {
	res := runWorkflowProject(t, `
export const Decision = { '~standard': { version: 1, vendor: 'x', validate: (v: unknown) => ({ value: v }) } }
export const gate = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('ok?', { approvers: data.who, expiry: '1d', schema: Decision })
})
`, false)
	wantAll(t, workflowMeta(t, res, "gate"),
		`"stepNameExpr":"ok?"`, `"approversExpr":["data","who"]`, `"expiryExpr":"1d"`)
}

func TestDSLWorkflowReturnAndSwitchExpressions(t *testing.T) {
	res := runWorkflowProject(t, `
export const out = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  switch (data.kind) {
    case 'a':
      await workflow.do('sa', 'rpcA', {})
      break
    case 1:
      await workflow.do('sb', 'rpcB', {})
      break
  }
  return data.total + 1
})
`, false)
	wantAll(t, workflowMeta(t, res, "out"),
		`"expr":["data","kind"]`,
		`{"type":"return","outputs":{},"outputExpr":["+",["data","total"],1]}`,
	)
}

func TestDSLWorkflowNoSilentDrops(t *testing.T) {
	res := runWorkflowProject(t, `
export const lost = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let n = 0
  await workflow.do('a', 'rpcA', {})
  console.log(n)
})
export const lostReturn = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'rpcA', {})
  return
})
`, false)
	got := diagnosticsText(res)
	wantAll(t, got,
		"Workflow 'lost' does not conform to DSL workflow rules:",
		"The statement 'console.log(n)' is not a workflow step",
		"The statement 'return' is not represented in the workflow graph",
	)
}

func TestDSLWorkflowParallelBodyIsOneStep(t *testing.T) {
	res := runWorkflowProject(t, `
export const twoSteps = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (it: any) => {
    await workflow.do('a', 'rpcA', { id: it.id })
    await workflow.do('b', 'rpcB', { id: it.id })
  }))
})
export const stepAndSet = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let n = 0
  await Promise.all(data.items.map(async (it: any) => {
    n += 1
    await workflow.do('a', 'rpcA', { id: it.id })
  }))
})
export const oneStep = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (it: any) => {
    const r = await workflow.do('a', 'rpcA', { id: it.id })
    return r
  }))
})
export const arrowStep = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map((it: any) => workflow.do('a', 'rpcA', { id: it.id })))
})
`, false)
	got := diagnosticsText(res)
	for _, name := range []string{"twoSteps", "stepAndSet"} {
		wantAll(t, got, "Workflow '"+name+"' does not conform to DSL workflow rules:")
	}
	wantAll(t, got, "has more than one step: a parallel body may run one step per item. Move the body into a child workflow and call it once per item.")
	for _, name := range []string{"oneStep", "arrowStep"} {
		if strings.Contains(got, "Workflow '"+name+"'") {
			t.Errorf("%s was refused:\n%s", name, got)
		}
		wantAll(t, workflowMeta(t, res, name), `"sourceExpr":["data","items"]`)
	}
}

func TestDSLWorkflowParallelIndexParameter(t *testing.T) {
	res := runWorkflowProject(t, "export const indexed = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {\n"+
		"  await Promise.all(data.items.map(async (it: any, index: number) => {\n"+
		"    await workflow.do(`Create ${index + 1}`, 'rpcA', { id: it.id, at: index })\n"+
		"  }))\n"+
		"})\n", false)
	if text := diagnosticsText(res); text != "" {
		t.Fatalf("diagnostics:\n%s", text)
	}
	wantAll(t, workflowMeta(t, res, "indexed"),
		`"indexVar":"index"`,
		`"stepNameExpr":["tpl","Create ",["+",["item","index"],1],""]`,
		`"inputExpr":["obj",["id",["item","it","id"]],["at",["item","index"]]]`,
	)
}

func TestDSLWorkflowParallelBodyAfterSets(t *testing.T) {
	res := runWorkflowProject(t, `
export const collect = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const ids: string[] = []
  let count = 0
  await Promise.all(data.items.map(async (it: any) => {
    const task = await workflow.do('create', 'taskCreate', { title: it.title })
    ids.push(task.id)
    count++
    return task
  }))
})
export const branchy = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (it: any) => {
    await workflow.do('a', 'rpcA', {})
    if (it.x) { await workflow.do('b', 'rpcB', {}) }
  }))
})
`, false)
	wantAll(t, workflowMeta(t, res, "collect"),
		`"resultVar":"task"`,
		`"after":[{"type":"set","variable":"ids","expr":["arr",["...",["state","ids"]],["step","task","id"]]},{"type":"set","variable":"count","expr":["+",["state","count"],1]}]`,
	)
	wantAll(t, diagnosticsText(res), "Workflow 'branchy' does not conform", "has more than one step")
}

func TestDSLWorkflowFailStep(t *testing.T) {
	res := runWorkflowProject(t, "export const fails = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {\n"+
		"  if (data.late) {\n"+
		"    throw new Error(`timed out after ${data.n}`)\n"+
		"  }\n"+
		"  if (data.stop) {\n"+
		"    throw new WorkflowCancelledException('stop')\n"+
		"  }\n"+
		"  if (data.bare) {\n"+
		"    throw new TypeError()\n"+
		"  }\n"+
		"})\n"+
		"export const cancelCall = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {\n"+
		"  await workflow.cancel('no')\n"+
		"})\n", false)
	got := diagnosticsText(res)
	wantAll(t, got, "The call 'workflow.cancel('no')' is not a workflow step")
	wantAll(t, workflowMeta(t, res, "fails"),
		`{"type":"fail","errorName":"Error","messageExpr":["tpl","timed out after ",["data","n"],""]}`,
		`{"type":"cancel","reason":"stop"}`,
		`{"type":"fail","errorName":"TypeError"}`,
	)
}

func TestDSLWorkflowBoundParallelResults(t *testing.T) {
	res := runWorkflowProject(t, `
export const bound = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const results = await Promise.all(data.items.map(async (it: any) => {
    const r = await workflow.do('a', 'rpcA', { id: it.id })
    return r.value + 1
  }))
  const all = await Promise.all([workflow.do('x', 'rpcX', {}), workflow.do('y', 'rpcY', {})])
  await workflow.do('use', 'rpcUse', { results, all })
})
`, false)
	if text := diagnosticsText(res); text != "" {
		t.Fatalf("diagnostics:\n%s", text)
	}
	wantAll(t, workflowMeta(t, res, "bound"),
		`"outputVar":"results"`,
		`"itemResultExpr":["+",["step","r","value"],1]`,
		`"outputVar":"all"`,
		`"inputExpr":["obj",["results",["step","results"]],["all",["step","all"]]]`,
	)
}

func TestDSLWorkflowReturnedStepKeepsItsResult(t *testing.T) {
	res := runWorkflowProject(t, `
export const passOn = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('first', 'rpcA', data)
  return await workflow.do('last', 'rpcB', data)
})
`, false)
	wantAll(t, workflowMeta(t, res, "passOn"), `"stepName":"last"`, `"returns":true`)
}
