package analyze

import "testing"

func TestDSLInputReassignedAtTheTopIsTheStepResult(t *testing.T) {
	expectMeta(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('before', 'one', { a: data.a })
  data = await workflow.do('replace', 'two', {})
  let current = data
  if (current.x) {
    current = await workflow.do('again', 'two', {})
  }
  await workflow.do('after', 'one', { a: data.a, c: current.a })
})
`, "wf", []string{
		`"inputExpr":["obj",["a",["data","a"]]]`,
		`"rpcName":"two","outputVar":"data"`,
		`"outputState":"current"`,
		`"inputExpr":["obj",["a",["step","data","a"]],["c",["state","current","a"]]]`,
	})
}

func TestDSLInputReassignedInABlockIsRefused(t *testing.T) {
	const msg = "reassigns the input parameter 'data' inside an if, a loop, a try or a callback"
	for _, body := range []string{
		`if (data.x) { data = await workflow.do('s0', 'f', {}) }
  await workflow.do('s', 'f', { a: data.a })`,
		`for (const x of data.items) {
    await workflow.do('s', 'f', { a: data.a, x })
    data = await workflow.do('s0', 'f', {})
  }`,
		`try { data = await workflow.do('s0', 'f', {}) } catch (e) { await workflow.do('c', 'f', {}) }
  await workflow.do('s', 'f', { a: data.a })`,
	} {
		expectRefusal(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  `+body+`
})
`, msg)
	}
}

func TestDSLSleepDurationIsItsValue(t *testing.T) {
	expectMeta(t, `
const FIXED = '5s'
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const wait = `+"`${data.a}s`"+`
  let pause = '1s'
  if (data.b) { pause = '2s' }
  await workflow.sleep('t', `+"`${data.a}s`"+`)
  await workflow.sleep('w', wait)
  await workflow.sleep('p', pause)
  await workflow.sleep('c', '1' + data.a)
  await workflow.sleep('f', FIXED)
})
`, "wf", []string{
		`"stepName":"t","duration":"","expression":"` + "`${data.a}s`" + `","durationExpr":["tpl","",["data","a"],"s"]`,
		`"stepName":"w","duration":"","expression":"wait","durationExpr":["state","wait"]`,
		`"stepName":"p","duration":"","expression":"pause","durationExpr":["state","pause"]`,
		`"stepName":"c","duration":"","expression":"'1' + data.a","durationExpr":["+","1",["data","a"]]`,
		`"stepName":"f","duration":"5s"`,
	}, `"duration":"${data.a}s"`, `"duration":"1s"`)
}

func TestDSLFunctionNameMustBeFixed(t *testing.T) {
	const msg = "is not a string literal, so the graph would call the function named by its text rather than by its value"
	expectRefusal(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('s', `+"`rpc${data.kind}`"+`, {})
})
`, "The function name '`rpc${data.kind}`' of step 's' "+msg)
	expectRefusal(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let rpc = 'a'
  if (data.b) { rpc = 'b' }
  await workflow.do('s', rpc, {})
})
`, "The function name 'rpc' of step 's' "+msg)
	expectMeta(t, `
const RPC = 'fixed'
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('s', RPC, {})
  await workflow.sleep('z', '1s')
})
`, "wf", []string{`"rpcName":"fixed"`})
}

func TestDSLStepOptionsMustBeFixed(t *testing.T) {
	expectMeta(t, `
const RETRIES = 4
const DELAY = '2s'
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('s', 'f', {}, { retries: RETRIES, retryDelay: DELAY, description: 'd', compensate: false })
  await workflow.sleep('z', '1s')
})
`, "wf", []string{`"options":{"retries":4,"retryDelay":"2s","description":"d","compensate":false}`})
	for want, opts := range map[string]string{
		"The step option 'retries: data.n' is not a number literal":                    `{ retries: data.n }`,
		"The step option 'retryDelay: `${data.d}s`' is not a string or number literal": "{ retryDelay: `${data.d}s` }",
		"The step option 'description: `d${data.e}`' is not a string literal":          "{ description: `d${data.e}` }",
		"The step option 'retries' is not a 'key: value' member":                       `{ retries }`,
		"The step option '...data.o' is not a 'key: value' member":                     `{ ...data.o }`,
		"The step option 'timeout: 5' is not a step option":                            `{ timeout: 5 }`,
		"The step options 'data.opts' of step 's' are not an object literal":           `data.opts`,
	} {
		expectRefusal(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const retries = 3
  await workflow.do('s', 'f', {}, `+opts+`)
  await workflow.sleep('z', '1s')
})
`, want)
	}
}

func TestDSLApprovalShorthandOptionsAreRead(t *testing.T) {
	expectMeta(t, `
export const Decision = { '~standard': { version: 1, vendor: 'x', validate: (v: unknown) => ({ value: v }) } }
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const approvers = data.who
  const r = await workflow.approval('ok', { schema: Decision, approvers })
  return r
})
`, "wf", []string{`"approversExpr":["state","approvers"]`})
	expectRefusal(t, `
export const Decision = { '~standard': { version: 1, vendor: 'x', validate: (v: unknown) => ({ value: v }) } }
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const r = await workflow.approval('ok', { schema: Decision, approvers: 'any', ...data.o })
  return r
})
`, "The approval option '...data.o' is not a 'key: value' or shorthand member")
}

func TestDSLInheritedMemberReadsAreRefused(t *testing.T) {
	const msg = "a member the value inherits rather than one of its own fields"
	for _, read := range []string{"r.toUpperCase", "data.toString", "data.s.trim", "r['valueOf']", "data.n.toFixed"} {
		expectRefusal(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const r = await workflow.do('s', 'f', {})
  await workflow.do('t', 'g', { u: `+read+` })
})
`, "The read '"+read+"' reaches")
	}
	expectRefusal(t, `
export const wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { length, toUpperCase } = await workflow.do('s', 'f', {})
  await workflow.do('t', 'g', { length, toUpperCase })
})
`, "reads 'toUpperCase', "+msg)
	expectRefusal(t, `
type In = { name: string; values: number[] }
export const wf = pikkuWorkflowFunc(async ({}: any, data: In, { workflow }: any) => {
  await workflow.do('t', 'g', { f: data.values.filter, big: data.name.big })
})
`, "The read 'data.name.big' reaches 'big', "+msg)
}

func TestDSLDeclaredFieldsNamedLikeMethodsAreRead(t *testing.T) {
	expectMeta(t, `
type In = { filter: string; values: number[]; name: string; items: { id: string }[] }
export const wf = pikkuWorkflowFunc(async ({}: any, data: In, { workflow }: any) => {
  const { filter, values } = data
  const r = await workflow.do('s', 'f', {})
  await workflow.do('t', 'g', { filter, values, n: data.values.length, u: data.name.toUpperCase(), ids: data.items.map((x) => x.id), big: r.big })
})
`, "wf", []string{
		`["filter",["data","filter"]],["values",["data","values"]],["n",["data","values","length"]]`,
		`["big",["step","r","big"]]`,
	})
}
