package analyze

import (
	"strings"
	"testing"
)

func TestDSLWorkflowWaitFor(t *testing.T) {
	res := runWorkflowProject(t, `
export const bound = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  const w = await workflow.waitFor('Wait for host', {
    check: 'checkHost',
    input: { projectId: data.projectId },
    until: (r: any) => r.placed && r.free > 1,
    every: '15s',
    timeout: '20m',
  })
  if (w.timedOut) {
    throw new Error('no host')
  }
  await workflow.do('Use host', 'useHost', { hostId: w.result.hostId, attempts: w.attempts })
})
export const unbound = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  await workflow.waitFor('Wait', { check: 'checkHost', until: (r: any) => r.ok, every: 500, timeout: data.limit })
})
export const assigned = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  let w: any = null
  w = await workflow.waitFor('Wait', { check: 'checkHost', until: (r: any) => r.ok, every: '1s', timeout: '1m' })
  await workflow.do('Use', 'useHost', { attempts: w.attempts })
})
export const looped = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {
  for (const id of data.ids) {
    const w = await workflow.waitFor('Wait ' + id, { check: 'checkHost', input: { id }, until: (r: any) => r.ok, every: '1s', timeout: '1m' })
    await workflow.do('Use', 'useHost', { id, attempts: w.attempts })
  }
  if (data.extra) {
    await workflow.waitFor('Extra', { check: 'checkHost', until: (r: any) => r.ok, every: '1s', timeout: '1m' })
  }
})
`, false)
	if text := diagnosticsText(res); text != "" {
		t.Fatalf("diagnostics:\n%s", text)
	}
	wantAll(t, workflowMeta(t, res, "bound"),
		`{"type":"waitFor","stepName":"Wait for host","stepNameExpr":"Wait for host","checkRpc":"checkHost","inputExpr":["obj",["projectId",["data","projectId"]]],`+
			`"untilExpr":["lambda",["r"],["&&",["item","r","placed"],[">",["item","r","free"],1]]],"everyExpr":"15s","timeoutExpr":"20m","outputVar":"w"}`,
		`"inputExpr":["obj",["hostId",["step","w","result","hostId"]],["attempts",["step","w","attempts"]]]`,
	)
	wantAll(t, workflowMeta(t, res, "unbound"), `"type":"waitFor"`, `"everyExpr":500`, `"timeoutExpr":["data","limit"]`)
	wantAll(t, workflowMeta(t, res, "assigned"), `"outputState":"w"`, `["state","w","attempts"]`)
	looped := workflowMeta(t, res, "looped")
	wantAll(t, looped, `"type":"fanout"`, `"checkRpc":"checkHost"`, `"inputExpr":["obj",["id",["item","id"]]]`)
	if strings.Count(looped, `"type":"waitFor"`) != 2 {
		t.Errorf("want two waitFor steps (loop body and branch):\n%s", looped)
	}
	if !res.State.RPC.InvokedFunctions.Has("checkHost") {
		t.Error("checkHost not recorded as invoked")
	}
}

func TestDSLWorkflowWaitForRefusals(t *testing.T) {
	cases := []struct{ name, body, want string }{
		{"nonLiteralCheck", `const n = data.fn
  await workflow.waitFor('a', { check: n, until: (r: any) => r.ok, every: '1s', timeout: '1m' })`, "The waitFor check 'n' is not a string literal."},
		{"blockUntil", `await workflow.waitFor('a', { check: 'c', until: (r: any) => { return r.ok }, every: '1s', timeout: '1m' })`, "needs a body that is a single expression"},
		{"missingUntil", `await workflow.waitFor('a', { check: 'c', every: '1s', timeout: '1m' })`, "The waitFor option 'until' is missing."},
		{"unknownOption", `await workflow.waitFor('a', { check: 'c', until: (r: any) => r.ok, every: '1s', timeout: '1m', retries: 3 })`, "The waitFor option 'retries' is not part of the DSL. Use check, input, until, every or timeout."},
		{"untilElsewhere", `await workflow.do('a', 'rpcA', { f: (r: any) => r.ok })`, "is not allowed in DSL workflows outside an array helper"},
		{"unknownName", `await workflow.waitFor('a', { check: 'c', until: (r: any) => r.ok && ghost, every: '1s', timeout: '1m' })`, "The name 'ghost' is not defined"},
		{"parallelBody", `await Promise.all(data.ids.map(async (id: any) => {
    await workflow.waitFor('a', { check: 'c', until: (r: any) => r.ok, every: '1s', timeout: '1m' })
  }))`, "calls workflow.waitFor, which is not supported inside a parallel loop"},
	}
	var src strings.Builder
	for _, c := range cases {
		src.WriteString("export const " + c.name + "Wf = pikkuWorkflowFunc(async ({}: any, data: any, { workflow }: any) => {\n  " + c.body + "\n})\n")
	}
	got := diagnosticsText(runWorkflowProject(t, src.String(), false))
	for _, c := range cases {
		header := "Workflow '" + c.name + "Wf' does not conform to DSL workflow rules:\n"
		i := strings.Index(got, header)
		if i < 0 {
			t.Errorf("%s: no PKU641 diagnostic in:\n%s", c.name, got)
			continue
		}
		block := got[i:]
		if end := strings.Index(got[i+len(header):], "\nPKU"); end >= 0 {
			block = got[i : i+len(header)+end]
		}
		if !strings.Contains(block, c.want) {
			t.Errorf("%s: want %q in:\n%s", c.name, c.want, block)
		}
	}
}
