package analyze

import (
	"strings"
	"testing"
)

func expectMeta(t *testing.T, src, name string, wants []string, unwanted ...string) {
	t.Helper()
	res := runWorkflowProject(t, src)
	if text := diagnosticsText(res); strings.Contains(text, "PKU641") {
		t.Fatalf("diagnostics:\n%s", text)
	}
	got := workflowMeta(t, res, name)
	for _, want := range wants {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in:\n%s", want, got)
		}
	}
	for _, u := range unwanted {
		if strings.Contains(got, u) {
			t.Errorf("unexpected %s in:\n%s", u, got)
		}
	}
}

func expectRefusal(t *testing.T, src, want string) {
	t.Helper()
	res := runWorkflowProject(t, src)
	got := diagnosticsText(res)
	if !strings.Contains(got, "PKU641") || !strings.Contains(got, want) {
		t.Errorf("missing PKU641 %q in:\n%s", want, got)
	}
}

func TestDSLDestructuredInputIsAnAlias(t *testing.T) {
	expectMeta(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, input: any, { workflow }: any) => {
  const { a, b: renamed, customer: { id, 'zip-code': zip } } = input
  await workflow.do('one', 'one', { a, renamed, id, zip, sum: a + renamed })
  return { a, id }
})
`, "wf", []string{
		`"inputExpr":["obj",["a",["data","a"]],["renamed",["data","b"]],["id",["data","customer","id"]],["zip",["data","customer","zip-code"]],["sum",["+",["data","a"],["data","b"]]]]`,
		`"inputs":{"a":{"from":"input","path":"a"},"renamed":{"from":"input","path":"b"}}`,
		`"outputExpr":["obj",["a",["data","a"]],["id",["data","customer","id"]]]`,
		`{"type":"branch","branches":[` +
			`{"condition":{"type":"simple","expression":"input == null"},"conditionExpr":["==",["data"],null],"steps":[{"type":"fail","errorName":"TypeError","messageExpr":["tpl","Cannot destructure property 'a' of 'input' as it is ",["data"],"."]}]},` +
			`{"condition":{"type":"simple","expression":"input.customer == null"},"conditionExpr":["==",["data","customer"],null],"steps":[{"type":"fail","errorName":"TypeError","messageExpr":["tpl","Cannot read properties of ",["data","customer"]," (reading 'id')"]}]}]}`,
	}, `"type":"set"`, `"context"`)
}

func TestDSLDestructuredInputParameterIsAnAlias(t *testing.T) {
	expectMeta(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, { a, nested: { b } }: any, { workflow }: any) => {
  await workflow.do('one', 'one', { a, b })
})
`, "wf", []string{
		`"steps":[{"type":"branch","branches":[{"condition":{"type":"simple","expression":"data == null"},"conditionExpr":["==",["data"],null],"steps":[{"type":"fail","errorName":"TypeError","messageExpr":["tpl","Cannot destructure property 'a' of '",["?:",["===",["data"],null],"object null","undefined"],"' as it is ",["data"],"."]}]}`,
		`"inputExpr":["obj",["a",["data","a"]],["b",["data","nested","b"]]]`,
	})
}

func TestDSLDestructuredStepResultBindsAFreshKey(t *testing.T) {
	expectMeta(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const result = await workflow.do('first', 'first', {})
  const { total, owner: { id } } = await workflow.do('get', 'get', {})
  await workflow.do('use', 'use', { total, id, r: result.x, n: data.items.map((i: any) => i.x + total) })
})
`, "wf", []string{
		`"outputVar":"result"`,
		`"rpcName":"get","outputVar":"result_2"`,
		`"conditionExpr":["==",["step","result_2"],null],"steps":[{"type":"fail","errorName":"TypeError","messageExpr":["tpl","Cannot destructure property 'total' of '(intermediate value)' as it is ",["step","result_2"],"."]}]}`,
		`"conditionExpr":["==",["step","result_2","owner"],null],"steps":[{"type":"fail","errorName":"TypeError","messageExpr":["tpl","Cannot read properties of ",["step","result_2","owner"]," (reading 'id')"]}]}`,
		`"inputExpr":["obj",["total",["step","result_2","total"]],["id",["step","result_2","owner","id"]],["r",["step","result","x"]],["n",["call","map",["data","items"],["lambda",["i"],["+",["item","i","x"],["step","result_2","total"]]]]]]`,
	})
}

func TestDSLDestructuredNamesFollowScopes(t *testing.T) {
	expectMeta(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { x } = data
  if (data.go) {
    const { x } = await workflow.do('inner', 'inner', {})
    await workflow.do('a', 'a', { v: x })
  } else {
    const x = await workflow.do('other', 'other', {})
    await workflow.do('b', 'b', { v: x })
  }
  for (const x of data.items) {
    await workflow.do('c', 'c', { v: x })
  }
  await workflow.do('d', 'd', { v: x })
})
`, "wf", []string{
		`"inputExpr":["obj",["v",["step","result","x"]]]`,
		`"inputExpr":["obj",["v",["step","x"]]]`,
		`"inputExpr":["obj",["v",["item","x"]]]`,
		`"stepName":"d","stepNameExpr":"d","rpcName":"d","inputs":{"v":{"from":"input","path":"x"}},"inputExpr":["obj",["v",["data","x"]]]`,
	})
}

func TestDSLWorkflowRunIdAndNameReadTheWire(t *testing.T) {
	expectMeta(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('one', 'one', { id: workflow.runId, name: workflow.name, short: workflow.runId.slice(0, 4) })
  return (workflow).runId
})
`, "wf", []string{
		`"inputExpr":["obj",["id",["wire","runId"]],["name",["wire","name"]],["short",["call","slice",["wire","runId"],0,4]]]`,
		`"outputExpr":["wire","runId"]`,
	})
}

func TestDSLDestructuringRefusals(t *testing.T) {
	head := "export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {\n"
	for _, tc := range []struct{ body, want string }{
		{"  const { a = 1 } = data\n  await workflow.do('x', 'x', { a })\n",
			"The destructuring 'const { a = 1 } = data' gives 'a' a default value."},
		{"  const { a, ...rest } = data\n  await workflow.do('x', 'x', { a, rest })\n",
			"The destructuring 'const { a, ...rest } = data' collects the remaining fields with '...rest'"},
		{"  const [first] = data.items\n  await workflow.do('x', 'x', { first })\n",
			"The destructuring 'const [first] = data.items' uses an array pattern"},
		{"  const { items: [first] } = data\n  await workflow.do('x', 'x', { first })\n",
			"nests an array pattern"},
		{"  let { a } = data\n  await workflow.do('x', 'x', { a })\n",
			"The destructuring 'let { a } = data' declares its names with let or var."},
		{"  const { a } = data.nested\n  await workflow.do('x', 'x', { a })\n",
			"The destructuring 'const { a } = data.nested' reads from 'data.nested'. A DSL workflow destructures only its input parameter"},
		{"  const { [data.k]: v } = data\n  await workflow.do('x', 'x', { v })\n",
			"uses the computed key '[data.k]'"},
		{"  const { runId } = workflow\n  await workflow.do('x', 'x', { runId })\n",
			"reads from 'workflow'"},
		{"  const { a } = await workflow.waitFor('w', { check: 'c', until: (r: any) => r.ok, every: '1s', timeout: '1m' })\n",
			"Destructuring a step result is not supported for workflow.waitFor(...)"},
		{"  const { a } = data\n  a = 2\n",
			""},
		{"  workflow.runId = 'x'\n", ""},
		{"  await workflow.do('x', 'x', { id: workflow.runId() })\n", "The call 'workflow.runId()' calls workflow.runId, which is a value, not a function. Read it without calling it: workflow.runId."},
		{"  await workflow.do('x', 'x', { id: workflow.getRun })\n", "cannot be represented in the workflow graph"},
		{"  await Promise.all(data.items.map(async (i: any) => {\n    const { ok } = await workflow.do(`x ${i}`, 'x', {})\n    return ok\n  }))\n",
			"destructures '{ ok } = await workflow.do(`x ${i}`, 'x', {})'. A parallel body binds its one step result to a name"},
	} {
		expectRefusal(t, head+tc.body+"})\n", tc.want)
	}
	expectRefusal(t, "export const wf = pikkuWorkflowFunc(async ({}: any, { a = 1 }: any, { workflow }: any) => {\n  await workflow.do('x', 'x', { a })\n})\n",
		"gives 'a' a default value")
	expectRefusal(t, "export const wf = pikkuWorkflowFunc(async ({}: any, { workflow }: any) => {\n  await workflow.do('x', 'x', {})\n})\n",
		"The destructuring '{ workflow }: any' binds 'workflow', the name a DSL body calls its steps on.")
	expectRefusal(t, head+"  if (data.go) {\n    const { workflow } = data\n    await workflow.do('x', 'x', {})\n  }\n})\n",
		"The destructuring 'const { workflow } = data' binds 'workflow'")
}

func TestDSLDestructuringReassignedInputAndPrototypeKeys(t *testing.T) {
	head := "export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {\n"
	reassigned := "The destructuring 'const { a } = data' reads the input parameter 'data', which this workflow also assigns to."
	for _, tc := range []struct{ body, want string }{
		{"  data = await workflow.do('s0', 'f', {})\n  const { a } = data\n  await workflow.do('s', 'f', { a })\n", reassigned},
		{"  if (data.go) {\n    data = await workflow.do('s0', 'f', {})\n  }\n  const { a } = data\n  await workflow.do('s', 'f', { a })\n", reassigned},
		{"  const { a } = data\n  await workflow.do('s', 'f', { a })\n  data = await workflow.do('s0', 'f', {})\n", reassigned},
		{"  const { constructor } = data\n  await workflow.do('s', 'f', { c: constructor })\n",
			"The destructuring 'const { constructor } = data' reads 'constructor', which reaches the prototype and is not allowed in DSL workflows."},
		{"  const { a: { __proto__: p } } = data\n  await workflow.do('s', 'f', { p })\n", "reads '__proto__', which reaches the prototype"},
		{"  const { prototype: q } = await workflow.do('s0', 'f', {})\n  await workflow.do('s', 'f', { q })\n", "reads 'prototype', which reaches the prototype"},
	} {
		expectRefusal(t, head+tc.body+"})\n", tc.want)
	}
	expectRefusal(t, "export const wf = pikkuWorkflowFunc(async ({}: any, { constructor: c }: any, { workflow }: any) => {\n  await workflow.do('s', 'f', { c })\n})\n",
		"reads 'constructor', which reaches the prototype")
	expectMeta(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, { "it's": a, 'line\nbreak': { b } }: any, { workflow }: any) => {
  await workflow.do('s', 'f', { a, b })
})
`, "wf", []string{
		`"expression":"data['line\\nbreak'] == null"`,
		`["data","line\nbreak","b"]`,
	})
	expectMeta(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, { o: { "it's": { c } } }: any, { workflow }: any) => {
  await workflow.do('s', 'f', { c })
})
`, "wf", []string{`"expression":"data.o['it\\'s'] == null"`})
}
