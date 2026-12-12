package analyze

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

const workflowPrelude = `declare const pikkuScenario: any; declare const pikkuWorkflowFunc: any
declare const pikkuWorkflowComplexFunc: any
declare const pikkuWorkflowGraph: any
declare class WorkflowCancelledException { constructor(reason: string) }
`

func runWorkflowProject(t *testing.T, src string) *protocol.Response {
	t.Helper()
	dir := t.TempDir()
	files := map[string]string{
		"tsconfig.json": `{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext"},"include":["*.ts"]}`,
		"wf.ts":         workflowPrelude + src,
	}
	for name, text := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	opts := protocol.Options{Tsconfig: filepath.Join(dir, "tsconfig.json"), RootDir: dir}
	res, err := Run(protocol.Request{RouteFiles: []string{filepath.Join(dir, "wf.ts")}, Options: opts}, nil)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func workflowMeta(t *testing.T, res *protocol.Response, name string) string {
	t.Helper()
	raw, ok := res.State.Workflows.Meta.Get(name)
	if !ok {
		t.Fatalf("no workflow meta for %s; diagnostics: %+v", name, res.Diagnostics)
	}
	return string(raw)
}

func TestDSLWorkflowSteps(t *testing.T) {
	res := runWorkflowProject(t, `
const RESOURCE = 'r1'
export const onboard = pikkuWorkflowFunc({
  title: 'Onboard',
  func: async ({}: any, data: any, { workflow }: any) => {
    let attempts = 0
    const user = await workflow.do('create user', 'createUser', { email: data.email, res: RESOURCE })
    if (user.active && data.notify) {
      await workflow.do('notify', 'sendEmail', { to: user.email }, { retries: 3 })
    } else {
      await workflow.sleep('wait', '1h')
    }
    const [a, b] = await Promise.all([
      workflow.do('a', 'stepA', data),
      workflow.do('b', 'stepB', { msg: `+"`hi ${data.name}`"+` }),
    ])
    for (const id of data.ids) {
      await workflow.do('per id', 'handleId', { id })
      await workflow.sleep('gap', 500)
    }
    attempts = 2
    return { user, a }
  },
})
`)
	got := workflowMeta(t, res, "onboard")
	want := `{"pikkuFuncId":"onboard","name":"onboard","steps":[` +
		`{"type":"rpc","stepName":"create user","stepNameExpr":"create user","rpcName":"createUser","outputVar":"user","inputs":{"email":{"from":"input","path":"email"},"res":{"from":"literal","value":"r1"}},"inputExpr":["obj",["email",["data","email"]],["res","r1"]]},` +
		`{"type":"branch","branches":[{"condition":{"type":"and","conditions":[{"type":"simple","expression":"user.active"},{"type":"simple","expression":"data.notify"}]},"conditionExpr":["&&",["step","user","active"],["data","notify"]],"steps":[{"type":"rpc","stepName":"notify","stepNameExpr":"notify","rpcName":"sendEmail","inputs":{"to":{"from":"outputVar","name":"user","path":"email"}},"inputExpr":["obj",["to",["step","user","email"]]],"options":{"retries":3}}]}],"elseSteps":[{"type":"sleep","stepName":"wait","duration":"1h","stepNameExpr":"wait"}]},` +
		`{"type":"parallel","children":[{"type":"rpc","stepName":"a","stepNameExpr":"a","rpcName":"stepA","outputVar":"a","inputs":"passthrough","inputExpr":["data"]},{"type":"rpc","stepName":"b","stepNameExpr":"b","rpcName":"stepB","outputVar":"b","inputs":{"msg":{"from":"template","parts":["hi ",""],"expressions":[{"from":"input","path":"name"}]}},"inputExpr":["obj",["msg",["tpl","hi ",["data","name"],""]]]}]},` +
		`{"type":"fanout","sourceVar":"data.ids","itemVar":"id","mode":"sequential","body":[{"type":"rpc","stepName":"per id","stepNameExpr":"per id","rpcName":"handleId","inputs":{"id":{"from":"item","path":"id"}},"inputExpr":["obj",["id",["item","id"]]]},{"type":"sleep","stepName":"gap","duration":500,"stepNameExpr":"gap"}],"timeBetween":"500ms","sourceExpr":["data","ids"]},` +
		`{"type":"set","variable":"attempts","value":2,"expr":2},` +
		`{"type":"return","outputs":{"user":{"from":"outputVar","name":"user"},"a":{"from":"outputVar","name":"a"}},"outputExpr":["obj",["user",["step","user"]],["a",["step","a"]]]}` +
		`],"context":{"attempts":{"type":"number","default":0}},"title":"Onboard","expose":null,"auth":null}`
	if got != want {
		t.Errorf("meta mismatch\n got: %s\nwant: %s", got, want)
	}
	for _, rpc := range []string{"createUser", "sendEmail", "stepA", "stepB", "handleId"} {
		if !res.State.RPC.InvokedFunctions.Has(rpc) {
			t.Errorf("%s not recorded as invoked", rpc)
		}
	}
}

func diagnosticsText(res *protocol.Response) string {
	var b strings.Builder
	for _, d := range res.Diagnostics {
		b.WriteString(string(d.Code) + " " + d.Message + "\n")
	}
	return b.String()
}

func TestDSLWorkflowRejections(t *testing.T) {
	res := runWorkflowProject(t, `
export const loops = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  while (data.x) {}
  workflow.do('x', 'y', data)
})
export const inline = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('x', async () => 1)
})
export const complex = pikkuWorkflowComplexFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('x', 'y', data)
})
`)
	got := diagnosticsText(res)
	for _, want := range []string{
		"PKU641 Workflow 'loops' does not conform to DSL workflow rules:\n- Statement type 'WhileStatement' is not allowed in DSL workflows. Allowed: const/let, if/else, switch/case, for..of, return, throw, and workflow calls. If this should be supported, please report the node type: WhileStatement\n",
		"PKU641 Workflow 'inline' does not conform to DSL workflow rules:\n- Inline workflow.do with function argument is not allowed in DSL workflows. Move the function into a pikku function and call it by name.",
		"PKU643 'pikkuWorkflowComplexFunc' has been removed: a workflow runs only from its compiled graph",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing diagnostic %q in:\n%s", want, got)
		}
	}
	if !res.State.RPC.InvokedFunctions.Has("y") {
		t.Error("an invalid DSL workflow still records the functions it invokes")
	}
}

func TestDSLWorkflowStrictConstructs(t *testing.T) {
	res := runWorkflowProject(t, `
export const forEachWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  data.items.forEach(async (i: any) => { await workflow.do('a', 'stepA', i) })
})
export const reduceWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const total = await data.items.reduce(async (acc: any, i: any) => { await workflow.do('a', 'stepA', i); return acc }, 0)
})
export const mapWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const ps = data.items.map((i: any) => workflow.do('a', 'stepA', i))
  await Promise.all(ps)
})
export const ternaryWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'stepA', { to: data.vip ? 'vip' : 'std' })
})
export const fanoutWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.filter((i: any) => i.ok).map((i: any) => workflow.do('a', 'stepA', i)))
})
export const emptyFanoutWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await Promise.all(data.items.map(async (i: any) => { console.log(i) }))
})
export const okWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const i of data.items) {
    await workflow.do('seq', 'stepA', i)
  }
  await Promise.all(data.items.map((i: any) => workflow.do('par', 'stepB', i)))
  const ids = data.items.map((i: any) => i.id)
})
`)
	got := diagnosticsText(res)
	for _, want := range []string{
		"Workflow 'forEachWf' does not conform to DSL workflow rules:\n- The forEach call",
		"Workflow 'reduceWf' does not conform to DSL workflow rules:\n- The reduce call",
		"Workflow 'mapWf' does not conform to DSL workflow rules:\n- The map call",
		"Workflow 'fanoutWf' does not conform to DSL workflow rules:\n- The parallel fanout",
		"not a computed expression",
		"Workflow 'emptyFanoutWf' does not conform to DSL workflow rules:\n- The parallel fanout",
		"contains no 'workflow.do' call",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing diagnostic %q in:\n%s", want, got)
		}
	}
	if strings.Contains(got, "Workflow 'okWf'") {
		t.Errorf("for-of, Promise.all(map) and a pure map must stay valid:\n%s", got)
	}
	if strings.Contains(got, "Workflow 'ternaryWf'") {
		t.Errorf("a ternary is an expression tree, not a refusal:\n%s", got)
	}
	if m := workflowMeta(t, res, "ternaryWf"); !strings.Contains(m, `["?:",["data","vip"],"vip","std"]`) {
		t.Errorf("ternary not compiled to a ?: tree: %s", m)
	}
}

func TestDSLWorkflowReplayUnsafeCalls(t *testing.T) {
	res := runWorkflowProject(t, `
declare const crypto: { randomUUID(): string }
declare function helper(): Promise<number>
export const nowWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'stepA', { id: `+"`x-${Date.now()}`"+` })
})
export const newDateWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'stepA', { at: new Date().toISOString() })
})
export const randomWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('a', 'stepA', { r: Math.random(), u: crypto.randomUUID() })
})
export const awaitWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await helper()
  await workflow.do('a', 'stepA', data)
})
export const okWf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const r = await workflow.do('a', 'stepA', data)
  await workflow.sleep('nap', '1h')
  await Promise.all([workflow.do('b', 'stepB', r), workflow.do('c', 'stepC', r)])
})
`)
	got := diagnosticsText(res)
	for _, want := range []string{
		"Workflow 'nowWf' does not conform to DSL workflow rules:\n- Date.now() is not allowed",
		"Workflow 'newDateWf' does not conform to DSL workflow rules:\n- new Date() is not allowed",
		"Math.random() is not allowed",
		"crypto.randomUUID() is not allowed",
		"Workflow 'awaitWf' does not conform to DSL workflow rules:\n- The awaited call 'helper()' is not a workflow step",
		"runs again on every replay",
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing diagnostic %q in:\n%s", want, got)
		}
	}
	for _, name := range []string{"okWf"} {
		if strings.Contains(got, "Workflow '"+name+"'") {
			t.Errorf("%s must stay valid:\n%s", name, got)
		}
	}
}

func TestDSLWorkflowSpecRefusals(t *testing.T) {
	prelude := `
declare function helper(x?: any): any
declare const Decision: any
class Thing { constructor(m: string) {} }
const computed = Math.max(1, 2)
let counter = 1
`
	cases := []struct{ name, body, want string }{
		{"unknownName", `await workflow.do('a', 'rpcA', { amount: refundAmount })`, "The name 'refundAmount' is not defined in this DSL workflow: it would be read as an input field of the same name. Declare it in the workflow with const/let, or read it from the input or a step result."},
		{"nonLiteralConst", `await workflow.do('a', 'rpcA', { amount: computed })`, "The module-level value 'computed' is not a literal const, so the workflow graph cannot read it. Use a const with a literal value, or compute it inside a step function and pass the result on."},
		{"moduleLet", `await workflow.do('a', 'rpcA', { n: counter })`, "The module-level value 'counter' is not a literal const"},
		{"helperCall", `const x = helper(data.id)`, "The call 'helper(data.id)' is not allowed in DSL workflows: only workflow steps, array helpers with an inline arrow and a fixed set of pure methods can be called. Move it into a step function."},
		{"json", `const s = JSON.parse(data.text)`, "The call 'JSON.parse(data.text)' is not allowed in DSL workflows"},
		{"jsonReplacer", `const s = JSON.stringify(data, null, 2)`, "The call 'JSON.stringify(data, null, 2)' is not allowed in DSL workflows"},
		{"method", `const s = data.name.padStart(3)`, "The call 'data.name.padStart(3)' is not allowed in DSL workflows"},
		{"newExpression", `const s = new Set(data.ids)`, "The expression 'new Set(data.ids)' is not allowed in DSL workflows: objects cannot be created in the workflow body. Create the value inside a step function."},
		{"throwPlain", `if (data.bad) { throw new Other('x') }`, "The throw 'throw new Other('x')' is not allowed in DSL workflows: throw an error such as 'new Error(...)' or 'new WorkflowCancelledException(...)'."},
		{"expressionStatement", `console.log(data.id)`, "The statement 'console.log(data.id)' is not a workflow step, an assignment, ++/--, push or Promise.all, so it is not part of the graph. Move it into a step function."},
		{"breakMidCase", `switch (data.k) { case 'a': break; await workflow.do('a', 'rpcA', {}) }`, "The statement 'break;' is not allowed in DSL workflows: break and continue are only allowed at the end of a switch case. Filter the array first, or use if/else."},
		{"continueBare", `for (const i of data.items) continue`, "The statement 'continue' is not allowed in DSL workflows"},
		{"caseNotLiteral", `switch (data.k) { case data.other: await workflow.do('a', 'rpcA', {}); break }`, "The switch case 'data.other' is not a literal: DSL switch cases must be string, number or boolean literals. Compare against a literal, or use if/else."},
		{"caseTry", `switch (data.k) { case 'a': try { await workflow.do('a', 'rpcA', {}) } finally { } break }`, "try/finally is not supported in DSL workflows. Put the cleanup in both the try and the catch, or in a step function."},
		{"tryFinally", `try { await workflow.do('a', 'rpcA', {}) } catch (e) { await workflow.do('b', 'rpcB', {}) } finally { await workflow.do('c', 'rpcC', {}) }`, "try/finally is not supported in DSL workflows. Put the cleanup in both the try and the catch, or in a step function."},
		{"tryDestructured", `try { await workflow.do('a', 'rpcA', {}) } catch ({ message }) { await workflow.do('b', 'rpcB', { m: message }) }`, "The catch binding '{ message }' is not allowed in DSL workflows."},
		{"catchVarOutside", `try { await workflow.do('a', 'rpcA', {}) } catch (e) { await workflow.do('b', 'rpcB', {}) }
  await workflow.do('c', 'rpcC', { m: e.message })`, "The name 'e' is not defined in this DSL workflow"},
		{"forAwait", `for await (const i of data.stream) { await workflow.do('a', 'rpcA', i) }`, "The for await loop 'for await (const i of data.stream) { await workflow.do('a', ' is not allowed in DSL workflows"},
		{"typeof", `await workflow.do('a', 'rpcA', { t: typeof data.x })`, "The expression 'typeof data.x' uses 'typeof', which is not allowed in DSL workflows. Compute the value inside a step function."},
		{"in", `const h = 'k' in data.o`, "uses 'in', which is not allowed in DSL workflows"},
		{"instanceof", `const h = data.o instanceof Array`, "uses 'instanceof', which is not allowed in DSL workflows"},
		{"delete", `let o = { a: 1 }
  const d = delete o.a`, "uses 'delete', which is not allowed in DSL workflows"},
		{"void", `const v = void 0`, "uses 'void', which is not allowed in DSL workflows"},
		{"bitwise", `const b = data.a | data.b`, "The expression 'data.a | data.b' uses '|', which is not allowed in DSL workflows"},
		{"power", `const p = data.a ** 2`, "uses '**', which is not allowed in DSL workflows"},
		{"assignOp", `let n = 1
  n *= 2`, "The assignment 'n *= 2' uses '*=': only =, += and -= are allowed in DSL workflows. Write it out, for example 'n = n * 2'."},
		{"incrementInExpression", `let n = 1
  const m = n++`, "The expression 'n++' increments or decrements inside another expression, which is not allowed in DSL workflows. Use a statement of its own ('n++' or 'n += 1')."},
		{"assignmentInExpression", `let n = 1
  const m = (n = 2)`, "The assignment 'n = 2' is inside another expression, which is not allowed in DSL workflows. Make it a statement of its own."},
		{"elementAssignment", `let arr = [1, 2]
  arr[0] = 5`, "The assignment 'arr[0] = 5' writes to an element or computed target, which is not allowed in DSL workflows. Assign to a variable or a property path ('obj.a.b = ...') instead."},
		{"undeclaredAssignment", `ghost = 5`, "The assignment 'ghost = 5' writes to a name that is not declared in this workflow. Declare it with let first."},
		{"regex", `const r = /ab+c/`, "The regular expression '/ab+c/' is not allowed in DSL workflows. Move the matching into a step function."},
		{"taggedTemplate", "const t = data.tag`x${data.y}`", "is not allowed in DSL workflows. Use a plain template string, or a step function."},
		{"computedKey", `const o = { [data.k]: 1 }`, "The computed object key '[data.k]' is not allowed in DSL workflows. Use a fixed key."},
		{"objectMethod", `const o = { f() { return 1 } }`, "is not allowed in DSL workflows: only 'key: value', shorthand and spread members. Move the function into a step function."},
		{"blockArrow", `const ids = data.items.map((i: any) => { const x = i.id; return x })`, "The array call 'data.items.map((i: any) => { const x = i.id; return x })' is not allowed in DSL workflows: it needs an inline arrow function whose body is a single expression. Compute it inside a step function."},
		{"functionValue", `const f = (x: any) => x`, "The function '(x: any) => x' is not allowed in DSL workflows outside an array helper. Move it into a step function."},
		{"unknownWorkflowMethod", `await workflow.poll('a', {})`, "The call 'workflow.poll('a', {})' is not a workflow step: workflow.poll is not part of the DSL (do, sleep, suspend, milestone, approval, waitFor)."},
		{"stepInExpression", `const id = (await workflow.do('a', 'rpcA', {})).id`, "inside an expression is not allowed in DSL workflows. Await steps in a statement of their own."},
		{"promiseAllOther", `await Promise.all(data.promises)`, "The Promise.all call 'Promise.all(data.promises)' is not allowed in DSL workflows: its argument must be a list of steps or array.map(...) over a data array."},
		{"mathValue", `const f = Math.PI`, "The value 'Math.PI' is not allowed in DSL workflows: only Math.min, max, round, floor, ceil and abs can be used. Compute it inside a step function."},
	}
	var src strings.Builder
	src.WriteString(prelude)
	for _, c := range cases {
		src.WriteString("export const " + c.name + "Wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {\n  " + c.body + "\n})\n")
	}
	src.WriteString("export const services = pikkuWorkflowFunc(async ({ logger }: any, data: any, { workflow }: any) => {\n  await workflow.do('a', 'rpcA', {})\n})\n")
	res := runWorkflowProject(t, src.String())
	got := diagnosticsText(res)
	for _, c := range cases {
		header := "Workflow '" + c.name + "Wf' does not conform to DSL workflow rules:\n"
		i := strings.Index(got, header)
		if i < 0 {
			t.Errorf("%s: no PKU641 diagnostic in:\n%s", c.name, got)
			continue
		}
		end := strings.Index(got[i+len(header):], "\nPKU")
		block := got[i:]
		if end >= 0 {
			block = got[i : i+len(header)+end]
		}
		if !strings.Contains(block, c.want) {
			t.Errorf("%s: want %q in:\n%s", c.name, c.want, block)
		}
	}
	if want := "Workflow 'services' does not conform to DSL workflow rules:\n- The services parameter '{ logger }' cannot be used in a DSL workflow body. Call the service from a step function instead."; !strings.Contains(got, want) {
		t.Errorf("services: want %q in:\n%s", want, got)
	}
}

func TestDSLWorkflowSpecAllowed(t *testing.T) {
	res := runWorkflowProject(t, `
export const Decision: any = {}
const POLL = 'p'
const LABELS = { a: 'x', b: ['y', 1, null, true] }
export const everything = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let total = 0
  let names: string[] = []
  let cfg = { a: { b: 1 } }
  const first = await workflow.do('first', 'rpcFirst', { id: data.id, label: LABELS.a, poll: POLL })
  total = first.count + 1
  total += 2
  total -= 1
  total++
  names.push(first.name)
  cfg.a.b = total
  const ids = data.items.map((i: any) => i.id)
  const live = data.items.filter((i: any) => i.active && !i.gone)
  const label = `+"`${first.name.trim().toLowerCase()}-${String(total)}-${Number(data.n)}`"+`
  const keys = Object.keys(data.map)
  const rounded = Math.round(Math.min(Math.max(total, 1), 5) / 2)
  const fallback = data.x ?? 'none'
  const asText = JSON.stringify(first)
  const present = Boolean(data.x)
  const merged = { ...first, extra: [...names, 'z'], label }
  if (data.vip && first.ok) {
    await workflow.do('vip', 'rpcVip', { rounded, fallback, merged, keys, ids, live, asText, present })
  } else {
    await workflow.suspend('wait')
  }
  switch (data.kind) {
    case 'a':
      await workflow.do('sa', 'rpcA', {})
      break
    default:
      await workflow.do('sd', 'rpcD', {})
  }
  for (const item of data.items) {
    await workflow.do('seq', 'rpcSeq', { item, n: item.n + 1 })
  }
  await Promise.all(data.items.map(async (it: any) => { await workflow.do('par', 'rpcPar', { id: it.id }) }))
  const gate = await workflow.approval('ok?', { approvers: 'admin', schema: Decision })
  return { total, gate, undef: undefined }
})
export const caught = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  if (data.bad) {
    throw new WorkflowCancelledException('stop')
  }
})
`)
	got := diagnosticsText(res)
	for _, name := range []string{"everything", "caught"} {
		if strings.Contains(got, "Workflow '"+name+"'") {
			t.Errorf("%s must stay valid:\n%s", name, got)
		}
	}
}

func TestWorkflowApprovalMustDeclareApprovers(t *testing.T) {
	cases := []struct {
		name, options string
		refused       bool
	}{
		{"no options", ``, true},
		{"options without approvers", `, { schema: Decision }`, true},
		{"options that cannot be read", `, gateOptions`, true},
		{"a spread", `, { ...gateOptions }`, true},
		{"explicit any", `, { approvers: 'any' }`, false},
		{"owner", `, { approvers: 'owner' }`, false},
		{"shorthand", `, { approvers }`, false},
		{"approvers undefined", `, { approvers: undefined }`, true},
		{"approvers null", `, { approvers: null }`, true},
		{"later spread overrides", `, { approvers: 'owner', ...gateOptions }`, true},
		{"earlier spread", `, { ...gateOptions, approvers: 'owner' }`, false},
		{"quoted key", `, { 'approvers': 'owner' }`, false},
	}
	for _, wrapper := range []string{"pikkuWorkflowFunc"} {
		for _, c := range cases {
			t.Run(wrapper+" "+c.name, func(t *testing.T) {
				res := runWorkflowProject(t, `
declare const Decision: any, gateOptions: any, approvers: any
export const gated = `+wrapper+`({
  func: async (_s: any, data: any, { workflow }: any) => {
    await workflow.approval('release'`+c.options+`)
  },
})
`)
				refused := false
				for _, d := range res.Diagnostics {
					refused = refused || d.Code == diag.WorkflowApprovalMissingApprovers
				}
				if refused != c.refused {
					t.Errorf("refused = %v, want %v; diagnostics: %s", refused, c.refused, diagnosticsText(res))
				}
			})
		}
	}
}

func TestWorkflowApprovalIgnoresShadowedWire(t *testing.T) {
	res := runWorkflowProject(t, `
declare const app: any
export const gated = pikkuWorkflowFunc({
  func: async (_s: any, data: any, { workflow }: any) => {
    await workflow.approval('release', { approvers: 'owner' })
    await app.run(async (workflow: any) => {
      await workflow.approval('not-the-dsl')
    })
  },
})
`)
	for _, d := range res.Diagnostics {
		if d.Code == diag.WorkflowApprovalMissingApprovers {
			t.Errorf("a shadowed workflow parameter is not the DSL wire: %s", diagnosticsText(res))
		}
	}
}

func TestWorkflowDeclarationDecidesAuth(t *testing.T) {
	res := runWorkflowProject(t, `
export const opened = pikkuWorkflowFunc({
  expose: true,
  auth: false,
  func: async (_s: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'stepA', data)
    await workflow.do('b', 'stepB', data)
  },
})
export const signedIn = pikkuWorkflowFunc({
  expose: true,
  func: async (_s: any, data: any, { workflow }: any) => {
    await workflow.do('a', 'stepA', data)
    await workflow.do('b', 'stepB', data)
  },
})
`)
	meta := workflowMeta(t, res, "opened")
	if !strings.Contains(meta, `"expose":true,"auth":false`) {
		t.Errorf("workflow meta lost its declaration: %s", meta)
	}
	if e := res.State.Functions.Meta.At("opened").Expose; e == nil || !*e {
		t.Error("expose on a workflow should reach its function meta, as on any function")
	}
	if s := res.State.Functions.Meta.At("opened").Sessionless; s == nil || !*s {
		t.Error("auth: false on a workflow should be sessionless")
	}
	if s := res.State.Functions.Meta.At("signedIn").Sessionless; s != nil && *s {
		t.Error("auth unset on a workflow must need a session, as on any function")
	}
}

func TestDSLWorkflowBoundApproval(t *testing.T) {
	res := runWorkflowProject(t, `
export const Decision: any = {}
export const gated = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const decision = await workflow.approval('Manager sign-off', { schema: Decision, approvers: 'not-initiator', approverScope: 'tests:approve' })
  if (decision.status === 'expired') {
    return { outcome: 'expired' }
  }
  await workflow.do('record', 'recordDecision', { status: decision.status })
})
export const reassigned = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let decision = null
  decision = await workflow.approval('Second sign-off', { schema: Decision })
})
export const destructured = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const { status } = await workflow.approval('Third sign-off', { schema: Decision })
})
`)
	got := workflowMeta(t, res, "gated")
	for _, want := range []string{
		`{"type":"approval","reason":"Manager sign-off","outputVar":"decision","schemaKey":"wf#Decision","schemaImport":{"file":"wf.ts","name":"Decision"},"approvers":"not-initiator","approverScope":"tests:approve","stepNameExpr":"Manager sign-off","approversExpr":"not-initiator","approverScopeExpr":"tests:approve"}`,
		`"type":"branch"`,
		`{"from":"outputVar","name":"decision","path":"status"}`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in:\n%s", want, got)
		}
	}
	if got := workflowMeta(t, res, "reassigned"); !strings.Contains(got, `"reason":"Second sign-off"`) || !strings.Contains(got, `"outputState":"decision"`) || strings.Contains(got, `"outputVar"`) {
		t.Errorf("reassigned gate lost: %s", got)
	}
	if text := diagnosticsText(res); !strings.Contains(text, "Destructuring a step result is not supported") {
		t.Errorf("destructured gate was not refused:\n%s", text)
	}
}

// pikkuWorkflowComplexFunc is gone: a call is refused (PKU643) and registers
// neither a workflow nor a function.
func TestRemovedComplexWorkflowIsRefused(t *testing.T) {
	res := runWorkflowProject(t, `
export const complex = pikkuWorkflowComplexFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.do('inline', async () => 1, { description: 'compute' })
  await workflow.do('poll', 'pollIt', data)
})
`)
	got := diagnosticsText(res)
	if !strings.Contains(got, "PKU643 'pikkuWorkflowComplexFunc' has been removed") {
		t.Errorf("missing PKU643 in:\n%s", got)
	}
	if res.State.Workflows.Meta.At("complex") != nil {
		t.Error("a removed complex workflow must not register workflow meta")
	}
	if res.State.Functions.Meta.At("complex") != nil {
		t.Error("a removed complex workflow must not register a function")
	}
	if res.State.RPC.InvokedFunctions.Has("pollIt") {
		t.Error("a removed complex workflow must not record the functions it invokes")
	}
}

func TestWorkflowGraph(t *testing.T) {
	res := runWorkflowProject(t, `
export const review = pikkuWorkflowGraph({
  description: 'Review',
  nodes: { fetch: 'fetchRows', notify: 'sendNote', audit: 'writeAudit' },
  config: {
    fetch: { next: ['notify', 'audit'], retries: 2 },
    notify: {
      input: (ref: any, template: any) => ({ rows: ref('fetch', 'rows'), text: template('n=$0', [ref('fetch', 'count')]), limit: -5 }),
      forEach: (ref: any) => ref('fetch', 'rows'),
    },
  },
})
`)
	raw, ok := res.State.Workflows.GraphMeta.Get("review")
	if !ok {
		t.Fatalf("no graph meta: %s", diagnosticsText(res))
	}
	want := `{"name":"review","pikkuFuncId":"review","source":"graph","description":"Review","nodes":{` +
		`"fetch":{"nodeId":"fetch","rpcName":"fetchRows","input":{},"next":["notify","audit"],"retries":2},` +
		`"notify":{"nodeId":"notify","rpcName":"sendNote","input":{"rows":{"$ref":"fetch","path":"rows"},"text":{"$template":{"parts":["n=",""],"expressions":[{"$ref":"fetch","path":"count"}]}},"limit":-5},"forEach":{"$ref":"fetch","path":"rows"}},` +
		`"audit":{"nodeId":"audit","rpcName":"writeAudit","input":{}}},"entryNodeIds":["fetch"]}`
	if string(raw) != want {
		t.Errorf("graph meta mismatch\n got: %s\nwant: %s", raw, want)
	}
	if f, ok := res.State.Workflows.GraphFiles.Get("review"); !ok || f.ExportedName != "review" {
		t.Errorf("graph file %+v", f)
	}
	if !res.State.RPC.InvokedFunctions.Has("writeAudit") {
		t.Error("graph nodes are invoked functions")
	}
}

func TestWorkflowGraphComputedStringKeys(t *testing.T) {
	res := runWorkflowProject(t, `
export const onboard = pikkuWorkflowGraph({
  nodes: { entry: 'userCreate', ['send welcome']: 'emailSend' },
  config: {
    entry: { next: 'send welcome' },
    ['send welcome']: { retries: 2 },
  },
})
`)
	raw, ok := res.State.Workflows.GraphMeta.Get("onboard")
	if !ok {
		t.Fatalf("no graph meta: %s", diagnosticsText(res))
	}
	want := `{"name":"onboard","pikkuFuncId":"onboard","source":"graph","nodes":{` +
		`"entry":{"nodeId":"entry","rpcName":"userCreate","input":{},"next":"send welcome"},` +
		`"send welcome":{"nodeId":"send welcome","rpcName":"emailSend","input":{},"retries":2}},"entryNodeIds":["entry"]}`
	if string(raw) != want {
		t.Errorf("graph meta mismatch\n got: %s\nwant: %s", raw, want)
	}
}

func TestWorkflowGraphRecoverAndCompensate(t *testing.T) {
	res := runWorkflowProject(t, `
export const recovering = pikkuWorkflowGraph({
  nodes: { a: 'ra', b: 'rb', fallback: 'rf', c: 'rc', d: 'rd', x: 'rx', y: 'ry', legacy: 'rl', dead: 'rdead' },
  config: {
    a: { next: 'b', recover: 'fallback' },
    b: { next: 'c', recover: 'ignore' },
    c: { next: 'd', recover: ['x', 'y'], compensate: false },
    d: {},
  },
})
`)
	raw, ok := res.State.Workflows.GraphMeta.Get("recovering")
	if !ok {
		t.Fatalf("no graph meta: %s", diagnosticsText(res))
	}
	got := string(raw)
	for _, want := range []string{
		`"a":{"nodeId":"a","rpcName":"ra","input":{},"next":"b","recover":"fallback"}`,
		`"b":{"nodeId":"b","rpcName":"rb","input":{},"next":"c","recover":"ignore"}`,
		`"c":{"nodeId":"c","rpcName":"rc","input":{},"next":"d","recover":["x","y"],"compensate":false}`,
		`"d":{"nodeId":"d","rpcName":"rd","input":{}}`,
		// recover targets are reached by recovery, not entries.
		`"entryNodeIds":["a","legacy","dead"]`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in:\n%s", want, got)
		}
	}
	if strings.Contains(got, "onError") {
		t.Errorf("onError leaked into meta: %s", got)
	}
}

func TestDSLWorkflowApprovalSchema(t *testing.T) {
	dir := t.TempDir()
	files := map[string]string{
		"tsconfig.json": `{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext"},"include":["*.ts"]}`,
		"schemas.ts": `export const Decision: any = {}
const Hidden: any = {}
export { Hidden as Renamed }
export let Mutable: any = {}
`,
		"wf.ts": workflowPrelude + `
import { Decision as Imported, Renamed } from './schemas.js'
export const Local: any = {}
const Private: any = {}
let Loose: any = {}
const gate = (schema: string) => schema
export const okLocal = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Local })
})
export const okImported = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Imported })
})
export const okRenamed = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Renamed })
})
export const notExported = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Private })
})
export const inline = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: { parse: (x: any) => x } })
})
export const letSchema = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', schema: Loose })
})
export const unknownOption = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', timeout: 5 })
})
export const policy = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner', approverScope: data.scope, schema: Local })
})
export const noSchema = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.approval('a', { approvers: 'owner' })
})
`,
	}
	for name, text := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	res, err := Run(protocol.Request{RouteFiles: []string{filepath.Join(dir, "wf.ts")}, Options: protocol.Options{Tsconfig: filepath.Join(dir, "tsconfig.json"), RootDir: dir}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	got := diagnosticsText(res)
	for name, want := range map[string]string{
		"okLocal":    `"schemaKey":"wf#Local","schemaImport":{"file":"wf.ts","name":"Local"}`,
		"okImported": `"schemaKey":"schemas#Decision","schemaImport":{"file":"schemas.ts","name":"Decision"}`,
		"okRenamed":  `"schemaKey":"schemas#Renamed","schemaImport":{"file":"schemas.ts","name":"Renamed"}`,
		"policy":     `"approverScopeExpr":["data","scope"]`,
	} {
		if strings.Contains(got, "Workflow '"+name+"' does not conform") {
			t.Errorf("%s was refused:\n%s", name, got)
			continue
		}
		if m := workflowMeta(t, res, name); !strings.Contains(m, want) {
			t.Errorf("%s: want %s in %s", name, want, m)
		}
	}
	for name, schema := range map[string]string{
		"notExported": "Private", "inline": "{ parse: (x: any) => x }", "letSchema": "Loose",
	} {
		want := "Workflow '" + name + "' does not conform to DSL workflow rules:\n- The approval schema '" + schema + "' must be an exported module-level const so the compiled workflow can import it, e.g. `export const Decision = z.object({...})`."
		if !strings.Contains(got, want) {
			t.Errorf("%s: want %q in:\n%s", name, want, got)
		}
	}
	if !strings.Contains(got, "Workflow 'noSchema' does not conform to DSL workflow rules:\n- The approval 'a' has no schema.") {
		t.Errorf("approval without schema not refused:\n%s", got)
	}
	if !strings.Contains(got, "The approval option 'timeout' is not part of the DSL") {
		t.Errorf("unknown option not refused:\n%s", got)
	}
}

func TestWorkflowGraphRefusals(t *testing.T) {
	cases := []struct{ name, graph, want string }{
		{"spread node", `nodes: { ...others, a: 'ra' }`, "- key 'nodes': an entry is a spread, shorthand or method"},
		{"shorthand node", `nodes: { a }`, "- key 'nodes': an entry is a spread, shorthand or method"},
		{"computed node key", `nodes: { [dyn]: 'ra' }`, "- key 'nodes': a key is not an identifier"},
		{"non literal function", `nodes: { a: fn }`, "- node 'a': the function name is not a string literal"},
		{"nodes not literal", `nodes: shared`, "- key 'nodes': nodes must be an object literal"},
		{"config not literal", `nodes: { a: 'ra' }, config: shared`, "- key 'config': config must be an object literal"},
		{"unknown config node", `nodes: { a: 'ra' }, config: { ghost: { next: 'a' } }`, "- node 'ghost', key 'config': config for a node that is not in nodes"},
		{"config not object", `nodes: { a: 'ra' }, config: { a: opts }`, "- node 'a', key 'config': the config must be an object literal"},
		{"config key not identifier", `nodes: { a: 'ra' }, config: { a: { ['next']: 'a' } }`, "- node 'a': an option key is not a plain identifier"},
		{"onError", `nodes: { a: 'ra', b: 'rb' }, config: { a: { onError: 'b' } }`, "- node 'a', key 'onError': onError was removed; use recover instead"},
		{"unknown option", `nodes: { a: 'ra' }, config: { a: { timeout: 5 } }`, "- node 'a', key 'timeout': unknown option 'timeout'"},
		{"compensate true", `nodes: { a: 'ra' }, config: { a: { compensate: true } }`, "- node 'a', key 'compensate': compensate only accepts the literal false"},
		{"retries", `nodes: { a: 'ra' }, config: { a: { retries: n } }`, "- node 'a', key 'retries': retries must be a number literal"},
		{"retryDelay", `nodes: { a: 'ra' }, config: { a: { retryDelay: d } }`, "- node 'a', key 'retryDelay': retryDelay must be a number or string literal"},
		{"mode", `nodes: { a: 'ra' }, config: { a: { mode: m } }`, "- node 'a', key 'mode': mode must be a string literal"},
		{"notes", `nodes: { a: 'ra' }, config: { a: { notes: m } }`, "- node 'a', key 'notes': notes must be a string literal"},
		{"next shape", `nodes: { a: 'ra' }, config: { a: { next: target } }`, "- node 'a', key 'next': the value must be a node id string"},
		{"next array entry", `nodes: { a: 'ra' }, config: { a: { next: ['a', x] } }`, "- node 'a', key 'next': every entry of a node id list"},
		{"next branch value", `nodes: { a: 'ra' }, config: { a: { next: { ok: x } } }`, "- node 'a', key 'next': the target for 'ok'"},
		{"recover shape", `nodes: { a: 'ra' }, config: { a: { recover: handler } }`, "- node 'a', key 'recover': the value must be a node id string"},
		{"input not arrow", `nodes: { a: 'ra' }, config: { a: { input: mapping } }`, "- node 'a', key 'input': input must be an arrow function"},
		{"input not object", `nodes: { a: 'ra' }, config: { a: { input: (ref: any) => mapping } }`, "- node 'a', key 'input': the input arrow function must return an object literal"},
		{"input value", `nodes: { a: 'ra' }, config: { a: { input: (ref: any) => ({ id: other.id }) } }`, "- node 'a', key 'input.id': the value is not a literal"},
		{"input spread", `nodes: { a: 'ra' }, config: { a: { input: (ref: any) => ({ ...rest }) } }`, "- node 'a', key 'input': an entry is a spread"},
		{"input nested", `nodes: { a: 'ra' }, config: { a: { input: (ref: any) => ({ ids: [1, other] }) } }`, "- node 'a', key 'input.ids[1]': the value is not a literal"},
		{"next unknown", `nodes: { a: 'ra' }, config: { a: { next: 'ghost' } }`, "- node 'a', key 'next': 'ghost' is not a node in this graph"},
		{"next array unknown", `nodes: { a: 'ra' }, config: { a: { next: ['a', 'ghost'] } }`, "- node 'a', key 'next': 'ghost' is not a node in this graph"},
		{"next branch unknown", `nodes: { a: 'ra' }, config: { a: { next: { ok: ['ghost'] } } }`, "- node 'a', key 'next': 'ghost' is not a node in this graph"},
		{"recover unknown", `nodes: { a: 'ra' }, config: { a: { recover: 'ghost' } }`, "- node 'a', key 'recover': 'ghost' is not a node in this graph"},
		{"template index", `nodes: { a: 'ra' }, config: { a: { input: (ref: any, template: any) => ({ t: template('$0-$1', [ref('a', 'x')]) }) } }`, "- node 'a', key 'input.t': the template placeholder $1 has no matching argument"},
		{"unknown top level key", `nodes: { a: 'ra' }, title: 'x'`, "- graph: unknown key 'title'; the keys are name, description, tags, notes, expose, auth, disabled, nodes, config"},
		{"non literal name", `name: fn, nodes: { a: 'ra' }`, "- graph: name must be a string literal"},
		{"forEach", `nodes: { a: 'ra' }, config: { a: { forEach: items } }`, "- node 'a', key 'forEach': forEach must be a node id string or an arrow function"},
		{"forEach not ref", `nodes: { a: 'ra' }, config: { a: { forEach: (ref: any) => [1, 2] } }`, "- node 'a', key 'forEach': forEach must return a ref(...)"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			res := runWorkflowProject(t, "declare const others: any, dyn: string, fn: string, shared: any, opts: any, n: number, d: string, m: string, target: string, x: string, mapping: any, other: any, rest: any, items: any, handler: string\nexport const g = pikkuWorkflowGraph({ "+c.graph+" })\n")
			if _, ok := res.State.Workflows.GraphMeta.Get("g"); ok {
				t.Errorf("a refused graph must not be compiled")
			}
			var found bool
			for _, d := range res.Diagnostics {
				if d.Code == diag.InvalidGraphWorkflow {
					found = true
					if !strings.HasPrefix(d.Message, "Workflow graph 'g' does not conform to graph rules:\n- ") || !strings.Contains(d.Message, c.want) {
						t.Errorf("message %q lacks %q", d.Message, c.want)
					}
					if d.Level != diag.Critical {
						t.Errorf("level %q", d.Level)
					}
				}
			}
			if !found {
				t.Errorf("no PKU646 in:\n%s", diagnosticsText(res))
			}
		})
	}
}

func TestWorkflowGraphWithoutProblemsIsAccepted(t *testing.T) {
	res := runWorkflowProject(t, `
export const ok = pikkuWorkflowGraph({
  nodes: { a: 'ra', b: 'rb', c: 'rc' },
  config: {
    a: { next: { yes: 'b', no: ['c'] }, recover: 'ignore', compensate: false, mode: 'sequential', retries: 2, retryDelay: '1s', notes: 'n',
         input: (ref: any, template: any) => ({ id: ref('a', 'id'), t: template('x$0', [ref('a', 'y')]), n: -1, l: [1, 'a', null, true], o: { k: 'v' } }),
         forEach: (ref: any) => ref('a', 'items') },
    b: { retryDelay: 100, forEach: 'a' },
  },
})
`)
	if _, ok := res.State.Workflows.GraphMeta.Get("ok"); !ok {
		t.Fatalf("a valid graph was refused:\n%s", diagnosticsText(res))
	}
	for _, d := range res.Diagnostics {
		if d.Code == diag.InvalidGraphWorkflow {
			t.Errorf("unexpected %s", d.Message)
		}
	}
}

func scenarioFunc(body string) string {
	return "pikkuScenario({ title: 't', func: async (_services: any, data: any, { scenario, virtualUsers }: any) => {\n" + body + "\n} })"
}

func TestScenarioCompilesToAGraph(t *testing.T) {
	res := runWorkflowProject(t, `
export const ladder = `+scenarioFunc(`
  if (!virtualUsers?.shopper) {
    throw new Error('needs shopper')
  }
  const shopper = virtualUsers.shopper
  const { admin } = virtualUsers
  const order = await scenario.do('places an order', 'placeOrder', { sku: data.sku }, { virtualUser: shopper })
  const settled = await scenario.expectEventually('order settles', 'getOrder', { id: order.id }, (o: any) => o.status === 'paid', { virtualUser: admin, within: '5s', interval: 50 })
  const message = await scenario.expectError('refuses a bad sku', 'placeOrder', { sku: '' }, { virtualUser: shopper })
  await scenario.expectService('sends the email', 'email.send', { virtualUser: admin, calledWith: { to: 'a@b.c' }, times: 1 })
  const grade = await scenario.expectScore('answers well', order.runId, 'brevity', { atLeast: 0.8, virtualUser: admin })
  await scenario.runScheduledTask('sweep')
  scenario.context.orderId = order.id
  await scenario.then('order is paid', 'seesOrderPaid', { id: order.id }, { virtualUser: shopper })
  const virtualUser = virtualUsers.admin
  await scenario.do('as admin', 'rpcAdmin', {}, { virtualUser })
  return { id: order.id, status: settled.status, message, score: grade.score }
`)+`
`)
	if got := diagnosticsText(res); strings.Contains(got, "PKU") {
		t.Fatalf("scenario must compile:\n%s", got)
	}
	g := workflowMeta(t, res, "ladder")
	for _, want := range []string{
		`"scenario":true`,
		`"wireMethods":["do","expectError","expectEventually","expectScore","expectService","runScheduledTask","setContext","then"]`,
		`"wireCall":{"method":"do","args":["places an order","placeOrder",["obj",["sku",["data","sku"]]]],"options":["obj",["virtualUser","shopper"]]}`,
		`"wireCall":{"method":"expectError","args":["refuses a bad sku","placeOrder",["obj",["sku",""]]],"options":["obj",["virtualUser","shopper"]]}`,
		`"wireCall":{"method":"expectService","args":["sends the email","email.send"],"options":["obj",["virtualUser","admin"],["calledWith",["obj",["to","a@b.c"]]],["times",1]]}`,
		`"wireCall":{"method":"expectScore","args":["answers well",["step","order","runId"],"brevity"],"options":["obj",["atLeast",0.8],["virtualUser","admin"]]}`,
		`"wireCall":{"method":"runScheduledTask","args":["sweep"]}`,
		`"wireCall":{"method":"setContext","args":[["arr","orderId"],["step","order","id"]]}`,
		`"wireCall":{"method":"expectEventually","args":["order settles","getOrder",["obj",["id",["step","order","id"]]],["lambda",["o"],["===",["item","o","status"],"paid"]]],"options":["obj",["virtualUser","admin"],["within","5s"],["interval",50]]}`,
		`"wireCall":{"method":"then","args":["order is paid","seesOrderPaid",["obj",["id",["step","order","id"]]]],"options":["obj",["virtualUser","shopper"]]}`,
		`"wireCall":{"method":"do","args":["as admin","rpcAdmin",["obj"]],"options":["obj",["virtualUser","admin"]]}`,
		`["get?",["wire","virtualUsers"],"shopper"]`,
	} {
		if !strings.Contains(g, want) {
			t.Errorf("steps lack %s:\n%s", want, g)
		}
	}
}

func TestScenarioRefusals(t *testing.T) {
	cases := []struct{ name, body, want string }{
		{"logger", `logger.debug('starting')`, "logs from a scenario body"},
		{"inlineClosure", `await scenario.do('probe', async () => ({ status: 1 }))`, "An inline scenario.do closure is not allowed in a scenario. Move it into a pikkuScenarioStep"},
		{"bareInvoke", `await virtualUsers.shopper.invoke('getJob', { id: data.id })`, "Move it into a pikkuScenarioStep and call it with scenario.given/when/then."},
		{"converse", `await virtualUsers.shopper.converse({ task: 'x' })`, "Move it into a pikkuScenarioStep"},
		{"dateNow", `const stamp = Date.now()`, "Date.now() is not allowed"},
		{"jsonParse", `const parsed = JSON.parse(data.text)`, "'JSON.parse(data.text)' is not allowed in DSL workflows"},
		{"unknownOption", `await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.shopper, timeout: 5 })`, "The option 'timeout: 5' of 'do' is not part of the scenario DSL"},
		{"unnamedVirtualUser", `const [first] = Object.values(virtualUsers)
  await scenario.do('a', 'rpcA', {}, { virtualUser: first })`, "The virtualUser 'first' is not a virtual user the graph can name"},
		{"expectEventuallyBlock", `await scenario.expectEventually('a', 'rpcA', {}, (o: any) => { return o.ok }, { virtualUser: virtualUsers.shopper })`, "The expectEventually predicate"},
		{"vuFromData", `await scenario.do('a', 'rpcA', {}, { virtualUser: data.alice })`, "The virtualUser 'data.alice' is not a virtual user the graph can name"},
		{"vuFromStepOutput", `const r = await scenario.do('a', 'rpcA', {})
  await scenario.do('b', 'rpcB', {}, { virtualUser: r.alice })`, "The virtualUser 'r.alice' is not a virtual user the graph can name"},
		{"vuLookalike", `const virtualUsers2: any = { alice: 1 }
  await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers2.alice })`, "The virtualUser 'virtualUsers2.alice' is not a virtual user the graph can name"},
		{"vuNested", `await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.alice.friend })`, "The virtualUser 'virtualUsers.alice.friend' is not a virtual user the graph can name"},
		{"vuShadowed", `const who = virtualUsers.alice
  for (const who of data.list) {
    await scenario.do('a', 'rpcA', {}, { virtualUser: who })
  }`, "The virtualUser 'who' is not a virtual user the graph can name"},
		{"vuDestructureDefault", `const { admin = virtualUsers.shopper } = virtualUsers
  await scenario.do('a', 'rpcA', {}, { virtualUser: admin })`, "may only name virtual users: no defaults, rest, nested patterns or computed keys"},
		{"vuShorthandUnknown", `const virtualUser = data.who
  await scenario.do('a', 'rpcA', {}, { virtualUser })`, "The virtualUser 'virtualUser' is not a virtual user the graph can name"},
		{"predicateTwoParams", `await scenario.expectEventually('a', 'rpcA', {}, (o: any, extra: any) => o.ok && extra, { virtualUser: virtualUsers.shopper })`, "takes the call's result as its one parameter"},
		{"expectErrorRegex", `await scenario.expectError('a', 'rpcA', {}, { matches: /bad/ })`, "regular expression"},
	}
	var src strings.Builder
	for _, c := range cases {
		src.WriteString("export const " + c.name + "Sc = " + scenarioFunc(c.body) + "\n")
	}
	src.WriteString("export const servicesSc = pikkuScenario({ title: 't', func: async ({ logger }: any, data: any, { scenario, virtualUsers }: any) => {\n  await scenario.do('a', 'rpcA', {}, { virtualUser: virtualUsers.shopper })\n} })\n")
	res := runWorkflowProject(t, src.String())
	got := diagnosticsText(res)
	for _, c := range cases {
		header := "Scenario '" + c.name + "Sc' could not be compiled to a graph, so it cannot run:\n"
		i := strings.Index(got, header)
		if i < 0 {
			t.Errorf("%s: no PKU679 diagnostic in:\n%s", c.name, got)
			continue
		}
		block := got[i:]
		if end := strings.Index(block[len(header):], "\nPKU"); end >= 0 {
			block = block[:len(header)+end]
		}
		if !strings.Contains(block, c.want) {
			t.Errorf("%s: want %q in:\n%s", c.name, c.want, block)
		}
	}
	if want := "The services parameter '{ logger }' cannot be used in a scenario body: a scenario takes no services."; !strings.Contains(got, want) {
		t.Errorf("services: want %q in:\n%s", want, got)
	}
}

func TestDSLCatchBindingReadsStatus(t *testing.T) {
	res := runWorkflowProject(t, `
export const refused = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let status = 0
  try {
    await workflow.do('call', 'rpcCall', {})
  } catch (e) {
    status = e.status ?? 0
  }
  return { status }
})
`)
	if got := diagnosticsText(res); strings.Contains(got, "PKU") {
		t.Fatalf("a catch binding's status must read:\n%s", got)
	}
	if raw := workflowMeta(t, res, "refused"); !strings.Contains(raw, `["??",["item","e","status"],0]`) {
		t.Errorf("the catch binding's status is not read from the error:\n%s", raw)
	}
}

// A harness workflow has no body: it compiles to one wireCall to runHarness
// that names the harness, and registers a function with no session unless it
// says auth: false.
func TestHarnessWorkflowCompilesToOneRunHarnessCall(t *testing.T) {
	res := runWorkflowProject(t, `
declare const pikkuHarnessWorkflowFunc: any
export const buildRun = pikkuHarnessWorkflowFunc({ harness: 'build', title: 'Build', auth: false })
export const unnamed = pikkuHarnessWorkflowFunc({ title: 'Build' })
`)
	got := workflowMeta(t, res, "buildRun")
	want := `{"pikkuFuncId":"buildRun","name":"buildRun","steps":[{"type":"harnessRun","stepName":"Run the harness","returns":true,"wireCall":{"method":"runHarness","args":["build",["data"]]}}],"title":"Build","expose":null,"auth":false,"wireMethods":["runHarness"]}`
	if got != want {
		t.Errorf("meta mismatch\n got: %s\nwant: %s", got, want)
	}
	if fn := res.State.Functions.Meta.At("buildRun"); fn == nil || fn.Sessionless == nil || !*fn.Sessionless {
		t.Errorf("auth: false must make the harness workflow sessionless: %+v", fn)
	}
	if _, ok := res.State.Workflows.Meta.Get("unnamed"); ok {
		t.Error("a harness workflow that names no harness must not register")
	}
	if text := diagnosticsText(res); !strings.Contains(text, "Harness workflow 'unnamed' does not say which harness it runs") {
		t.Errorf("missing refusal in:\n%s", text)
	}
	for _, d := range res.Diagnostics {
		if d.Code == diag.InvalidDslWorkflow {
			t.Errorf("a harness workflow is not held to the DSL rules: %s", d.Message)
		}
	}
}
