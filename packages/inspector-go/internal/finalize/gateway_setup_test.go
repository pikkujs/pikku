package finalize

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/analyze"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

const slackGateway = `import { wireMessaging } from '#pikku/messaging'
declare const handler: any
declare const adapter: any
wireMessaging({ name: 'slack-in', type: 'webhook', route: '/slack', platform: 'slack', adapter, func: handler })
`

const gatewaySetup = `    slack: {
      title: 'slack_gateway__title',
      setup: [
        { kind: 'keys', secret: 'SLACK_CREDENTIALS', text: 'slack_keys' },
        { kind: 'address', text: 'slack_address', values: { field: 'Request URL' } },
        { kind: 'check', expect: 'verified', text: 'slack_check' },
      ],
    },
`

func plugin(gateways string) string {
	return "import { definePlugin } from '#pikku/screens'\nexport default definePlugin({\n  title: 'slack__title',\n  screens: [],\n  gateways: {\n" + gateways + "  },\n})\n"
}

var catalog = `{"slack__title":"Slack","slack_gateway__title":"Slack","slack_keys":"k","slack_address":"a {field}","slack_check":"c"}`

// inspect runs analysis and finalize over a project of the given files and
// returns every diagnostic with its code.
func inspect(t *testing.T, files map[string]string, strictMeta bool) (*protocol.Response, []diag.Diagnostic) {
	t.Helper()
	return inspectDeclaring(t, files, strictMeta)
}

// inspectDeclaring is inspect with the given secret ids declared, as a
// defineSecret would.
func inspectDeclaring(t *testing.T, files map[string]string, strictMeta bool, secretIds ...string) (*protocol.Response, []diag.Diagnostic) {
	t.Helper()
	return inspectWith(t, files, strictMeta, nil, secretIds...)
}

// inspectWith is inspectDeclaring that lets the test change the analysed
// state before the finalize checks run, to stand in for what an addon loads.
func inspectWith(t *testing.T, files map[string]string, strictMeta bool, mutate func(*state.State), secretIds ...string) (*protocol.Response, []diag.Diagnostic) {
	t.Helper()
	root := t.TempDir()
	files["package.json"] = `{"name":"app"}`
	var routes []string
	for name, content := range files {
		path := filepath.Join(root, name)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		if strings.HasSuffix(name, ".ts") {
			routes = append(routes, path)
		}
	}
	sort.Strings(routes)
	options := protocol.Options{RootDir: root, StrictMeta: strictMeta}
	res, err := analyze.Run(protocol.Request{RouteFiles: routes, Options: options}, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, id := range secretIds {
		res.State.Secrets.Definitions = append(res.State.Secrets.Definitions, state.Raw(`{"secretId":"`+id+`"}`))
	}
	if mutate != nil {
		mutate(res.State)
	}
	log := &diag.Logger{}
	validateGatewaySetup(log, res.State, options)
	validateGatewaySecrets(log, res.State, options)
	validateTriggerSources(log, res.State, options)
	validateTriggerSetup(log, res.State, options)
	return res, append(res.Diagnostics, log.Entries()...)
}

func withCode(all []diag.Diagnostic, code diag.Code) []diag.Diagnostic {
	var out []diag.Diagnostic
	for _, d := range all {
		if d.Code == code {
			out = append(out, d)
		}
	}
	return out
}

func TestDefinePluginGatewaysReachTheMeta(t *testing.T) {
	res, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(gatewaySetup),
		"messages/en.json": catalog,
		"src/gateway.ts":   slackGateway,
	}, false)
	if bad := append(withCode(all, diag.StudioMessageKeyMissing), withCode(all, diag.AddonScreensNotStatic)...); len(bad) != 0 {
		t.Fatalf("unexpected diagnostics: %+v", bad)
	}
	var studio struct {
		Gateways []struct {
			Platform string `json:"platform"`
			Title    string `json:"title"`
			Setup    []map[string]any
		} `json:"gateways"`
	}
	if err := json.Unmarshal(res.State.Studio, &studio); err != nil {
		t.Fatal(err)
	}
	if len(studio.Gateways) != 1 || studio.Gateways[0].Platform != "slack" || len(studio.Gateways[0].Setup) != 3 {
		t.Fatalf("gateways = %+v", studio.Gateways)
	}
	address := studio.Gateways[0].Setup[1]
	if address["kind"] != "address" || address["values"].(map[string]any)["field"] != "Request URL" {
		t.Errorf("address step = %+v", address)
	}
	if got := withCode(all, diag.GatewaySetupMissing); len(got) != 0 {
		t.Errorf("a platform with a gateways entry drew %+v", got)
	}
}

func TestDefinePluginGatewayRefusals(t *testing.T) {
	cases := map[string]string{
		"an unknown kind":               `slack: { title: 'slack_gateway__title', setup: [{ kind: 'pair', text: 'slack_keys' }] },`,
		"keys without a secret":         `slack: { title: 'slack_gateway__title', setup: [{ kind: 'keys', text: 'slack_keys' }] },`,
		"a secret on an address":        `slack: { title: 'slack_gateway__title', setup: [{ kind: 'address', secret: 'X', text: 'slack_keys' }] },`,
		"a check without expect":        `slack: { title: 'slack_gateway__title', setup: [{ kind: 'check', text: 'slack_check' }] },`,
		"an expect that is not allowed": `slack: { title: 'slack_gateway__title', setup: [{ kind: 'check', expect: 'soon', text: 'slack_check' }] },`,
		"a text that is not a literal":  `slack: { title: 'slack_gateway__title', setup: [{ kind: 'link', text: key }] },`,
		"values that are not strings":   `slack: { title: 'slack_gateway__title', setup: [{ kind: 'address', text: 'slack_address', values: { field: 1 } }] },`,
		"a setup that is not a literal": `slack: { title: 'slack_gateway__title', setup: steps },`,
		"no setup":                      `slack: { title: 'slack_gateway__title' },`,
		"an empty setup":                `slack: { title: 'slack_gateway__title', setup: [] },`,
		"an unknown step field":         `slack: { title: 'slack_gateway__title', setup: [{ kind: 'link', text: 'slack_keys', icon: 'x' }] },`,
		"an unknown gateway field":      `slack: { title: 'slack_gateway__title', setup: [{ kind: 'link', text: 'slack_keys' }], icon: 'x' },`,
		"a step that is not an object":  `slack: { title: 'slack_gateway__title', setup: [step] },`,
		"a title that is not a literal": `slack: { title: key, setup: [{ kind: 'link', text: 'slack_keys' }] },`,
	}
	for label, gateways := range cases {
		t.Run(label, func(t *testing.T) {
			_, all := inspect(t, map[string]string{
				"src/studio.ts":    "declare const key: string\ndeclare const steps: any\ndeclare const step: any\n" + plugin(gateways),
				"messages/en.json": catalog,
			}, false)
			if got := withCode(all, diag.AddonScreensNotStatic); len(got) == 0 {
				t.Fatalf("no PKU345 in %+v", all)
			}
		})
	}
}

func TestDefinePluginGatewayMessageKeyMissing(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(strings.Replace(gatewaySetup, "slack_check", "slack_nope", 1)),
		"messages/en.json": catalog,
	}, false)
	got := withCode(all, diag.StudioMessageKeyMissing)
	if len(got) != 1 || !strings.Contains(got[0].Message, "'slack_nope'") {
		t.Fatalf("PKU358 = %+v", got)
	}
}

func TestSecondDefinePluginIsAnError(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(gatewaySetup),
		"src/more.ts":      plugin(""),
		"messages/en.json": catalog,
	}, false)
	got := withCode(all, diag.StudioPluginDuplicate)
	if len(got) != 1 || got[0].Level != diag.Critical {
		t.Fatalf("PKU371 = %+v", got)
	}
	if !strings.Contains(got[0].Message, "studio.ts") || !strings.Contains(got[0].Message, "more.ts") {
		t.Errorf("the message names neither file: %s", got[0].Message)
	}
}

func TestGatewayWithoutSetupIsAWarningThenACriticalUnderStrictMeta(t *testing.T) {
	files := func() map[string]string {
		return map[string]string{
			"src/studio.ts":    plugin(strings.Replace(gatewaySetup, "slack:", "discord:", 1)),
			"messages/en.json": catalog,
			"src/gateway.ts":   slackGateway,
		}
	}
	_, loose := inspect(t, files(), false)
	got := withCode(loose, diag.GatewaySetupMissing)
	if len(got) != 1 || got[0].Level != diag.Warn || !strings.Contains(got[0].Message, "'slack'") {
		t.Fatalf("non-strict = %+v", got)
	}
	_, strict := inspect(t, files(), true)
	got = withCode(strict, diag.GatewaySetupMissing)
	if len(got) != 1 || got[0].Level != diag.Critical {
		t.Fatalf("strict = %+v", got)
	}
}

func TestGatewayWithoutAPlatformNeedsNoSetup(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/gateway.ts": strings.Replace(slackGateway, "platform: 'slack', ", "", 1),
	}, true)
	if got := withCode(all, diag.GatewaySetupMissing); len(got) != 0 {
		t.Fatalf("%+v", got)
	}
}

func TestSecondDefinePluginWithoutALiteralTitleIsStillADuplicate(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(gatewaySetup),
		"src/z_more.ts":    "declare const title: string\nimport { definePlugin } from '#pikku/screens'\nexport default definePlugin({ title, screens: [] })\n",
		"messages/en.json": catalog,
	}, false)
	if got := withCode(all, diag.StudioPluginDuplicate); len(got) != 1 || !strings.Contains(got[0].Message, "z_more.ts") {
		t.Fatalf("PKU371 = %+v", got)
	}
	if got := withCode(all, diag.AddonScreensNotStatic); len(got) == 0 {
		t.Errorf("the title is still refused: %+v", got)
	}
}

func TestGatewaySetupMessageNamesWhereADefinePluginIsRead(t *testing.T) {
	_, all := inspect(t, map[string]string{"src/gateway.ts": slackGateway}, false)
	got := withCode(all, diag.GatewaySetupMissing)
	if len(got) != 1 || !strings.Contains(got[0].Message, "wired with `ui: true`") || strings.Contains(got[0].Message, "src/studio.ts") {
		t.Fatalf("PKU372 = %+v", got)
	}
}

func TestKeysStepSecretMustBeDeclared(t *testing.T) {
	files := func() map[string]string {
		return map[string]string{"src/studio.ts": plugin(gatewaySetup), "messages/en.json": catalog}
	}
	_, loose := inspect(t, files(), false)
	got := withCode(loose, diag.GatewaySecretNotDeclared)
	if len(got) != 1 || got[0].Level != diag.Warn || !strings.Contains(got[0].Message, "'SLACK_CREDENTIALS'") {
		t.Fatalf("non-strict = %+v", got)
	}
	_, strict := inspect(t, files(), true)
	got = withCode(strict, diag.GatewaySecretNotDeclared)
	if len(got) != 1 || got[0].Level != diag.Critical {
		t.Fatalf("strict = %+v", got)
	}
	_, declared := inspectDeclaring(t, files(), true, "SLACK_CREDENTIALS")
	if got := withCode(declared, diag.GatewaySecretNotDeclared); len(got) != 0 {
		t.Fatalf("a declared secret drew %+v", got)
	}
}
