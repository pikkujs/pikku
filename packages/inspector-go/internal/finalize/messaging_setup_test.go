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

const slackMessaging = `import { wireMessaging } from '#pikku/messaging'
declare const handler: any
declare const adapter: any
wireMessaging({ name: 'slack-in', type: 'webhook', route: '/slack', platform: 'slack', adapter, func: handler })
`

const messagingSetup = `    slack: {
      title: 'slack_messaging__title',
      setup: [
        { kind: 'keys', secret: 'SLACK_CREDENTIALS', text: 'slack_keys' },
        { kind: 'address', text: 'slack_address', values: { field: 'Request URL' } },
        { kind: 'check', expect: 'verified', text: 'slack_check' },
      ],
    },
`

func plugin(messaging string) string {
	return "import { definePlugin } from '#pikku/screens'\nexport default definePlugin({\n  title: 'slack__title',\n  screens: [],\n  messaging: {\n" + messaging + "  },\n})\n"
}

var catalog = `{"slack__title":"Slack","slack_messaging__title":"Slack","slack_keys":"k","slack_address":"a {field}","slack_check":"c"}`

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
	validateMessagingSetup(log, res.State, options)
	validateMessagingSecrets(log, res.State, options)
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

func TestDefinePluginMessagingReachTheMeta(t *testing.T) {
	res, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(messagingSetup),
		"messages/en.json": catalog,
		"src/messaging.ts": slackMessaging,
	}, false)
	if bad := append(withCode(all, diag.StudioMessageKeyMissing), withCode(all, diag.AddonScreensNotStatic)...); len(bad) != 0 {
		t.Fatalf("unexpected diagnostics: %+v", bad)
	}
	var studio struct {
		Messaging []struct {
			Platform string `json:"platform"`
			Title    string `json:"title"`
			Setup    []map[string]any
		} `json:"messaging"`
	}
	if err := json.Unmarshal(res.State.Studio, &studio); err != nil {
		t.Fatal(err)
	}
	if len(studio.Messaging) != 1 || studio.Messaging[0].Platform != "slack" || len(studio.Messaging[0].Setup) != 3 {
		t.Fatalf("messaging = %+v", studio.Messaging)
	}
	address := studio.Messaging[0].Setup[1]
	if address["kind"] != "address" || address["values"].(map[string]any)["field"] != "Request URL" {
		t.Errorf("address step = %+v", address)
	}
	if got := withCode(all, diag.MessagingSetupMissing); len(got) != 0 {
		t.Errorf("a platform with a messaging entry drew %+v", got)
	}
}

func TestDefinePluginMessagingRefusals(t *testing.T) {
	cases := map[string]string{
		"an unknown kind":               `slack: { title: 'slack_messaging__title', setup: [{ kind: 'pair', text: 'slack_keys' }] },`,
		"keys without a secret":         `slack: { title: 'slack_messaging__title', setup: [{ kind: 'keys', text: 'slack_keys' }] },`,
		"a secret on an address":        `slack: { title: 'slack_messaging__title', setup: [{ kind: 'address', secret: 'X', text: 'slack_keys' }] },`,
		"a check without expect":        `slack: { title: 'slack_messaging__title', setup: [{ kind: 'check', text: 'slack_check' }] },`,
		"an expect that is not allowed": `slack: { title: 'slack_messaging__title', setup: [{ kind: 'check', expect: 'soon', text: 'slack_check' }] },`,
		"a text that is not a literal":  `slack: { title: 'slack_messaging__title', setup: [{ kind: 'link', text: key }] },`,
		"values that are not strings":   `slack: { title: 'slack_messaging__title', setup: [{ kind: 'address', text: 'slack_address', values: { field: 1 } }] },`,
		"a setup that is not a literal": `slack: { title: 'slack_messaging__title', setup: steps },`,
		"no setup":                      `slack: { title: 'slack_messaging__title' },`,
		"an empty setup":                `slack: { title: 'slack_messaging__title', setup: [] },`,
		"an unknown step field":         `slack: { title: 'slack_messaging__title', setup: [{ kind: 'link', text: 'slack_keys', icon: 'x' }] },`,
		"an unknown messaging field":    `slack: { title: 'slack_messaging__title', setup: [{ kind: 'link', text: 'slack_keys' }], icon: 'x' },`,
		"a step that is not an object":  `slack: { title: 'slack_messaging__title', setup: [step] },`,
		"a title that is not a literal": `slack: { title: key, setup: [{ kind: 'link', text: 'slack_keys' }] },`,
	}
	for label, messaging := range cases {
		t.Run(label, func(t *testing.T) {
			_, all := inspect(t, map[string]string{
				"src/studio.ts":    "declare const key: string\ndeclare const steps: any\ndeclare const step: any\n" + plugin(messaging),
				"messages/en.json": catalog,
			}, false)
			if got := withCode(all, diag.AddonScreensNotStatic); len(got) == 0 {
				t.Fatalf("no PKU345 in %+v", all)
			}
		})
	}
}

func TestDefinePluginMessagingMessageKeyMissing(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(strings.Replace(messagingSetup, "slack_check", "slack_nope", 1)),
		"messages/en.json": catalog,
	}, false)
	got := withCode(all, diag.StudioMessageKeyMissing)
	if len(got) != 1 || !strings.Contains(got[0].Message, "'slack_nope'") {
		t.Fatalf("PKU358 = %+v", got)
	}
}

func TestSecondDefinePluginIsAnError(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(messagingSetup),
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

func TestMessagingWithoutSetupIsAWarningThenACriticalUnderStrictMeta(t *testing.T) {
	files := func() map[string]string {
		return map[string]string{
			"src/studio.ts":    plugin(strings.Replace(messagingSetup, "slack:", "discord:", 1)),
			"messages/en.json": catalog,
			"src/messaging.ts": slackMessaging,
		}
	}
	_, loose := inspect(t, files(), false)
	got := withCode(loose, diag.MessagingSetupMissing)
	if len(got) != 1 || got[0].Level != diag.Warn || !strings.Contains(got[0].Message, "'slack'") {
		t.Fatalf("non-strict = %+v", got)
	}
	_, strict := inspect(t, files(), true)
	got = withCode(strict, diag.MessagingSetupMissing)
	if len(got) != 1 || got[0].Level != diag.Critical {
		t.Fatalf("strict = %+v", got)
	}
}

func TestMessagingWithoutAPlatformNeedsNoSetup(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/messaging.ts": strings.Replace(slackMessaging, "platform: 'slack', ", "", 1),
	}, true)
	if got := withCode(all, diag.MessagingSetupMissing); len(got) != 0 {
		t.Fatalf("%+v", got)
	}
}

func TestSecondDefinePluginWithoutALiteralTitleIsStillADuplicate(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(messagingSetup),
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

func TestMessagingSetupMessageNamesWhereADefinePluginIsRead(t *testing.T) {
	_, all := inspect(t, map[string]string{"src/messaging.ts": slackMessaging}, false)
	got := withCode(all, diag.MessagingSetupMissing)
	if len(got) != 1 || !strings.Contains(got[0].Message, "wired with `ui: true`") || strings.Contains(got[0].Message, "src/studio.ts") {
		t.Fatalf("PKU372 = %+v", got)
	}
}

func TestKeysStepSecretMustBeDeclared(t *testing.T) {
	files := func() map[string]string {
		return map[string]string{"src/studio.ts": plugin(messagingSetup), "messages/en.json": catalog}
	}
	_, loose := inspect(t, files(), false)
	got := withCode(loose, diag.MessagingSecretNotDeclared)
	if len(got) != 1 || got[0].Level != diag.Warn || !strings.Contains(got[0].Message, "'SLACK_CREDENTIALS'") {
		t.Fatalf("non-strict = %+v", got)
	}
	_, strict := inspect(t, files(), true)
	got = withCode(strict, diag.MessagingSecretNotDeclared)
	if len(got) != 1 || got[0].Level != diag.Critical {
		t.Fatalf("strict = %+v", got)
	}
	_, declared := inspectDeclaring(t, files(), true, "SLACK_CREDENTIALS")
	if got := withCode(declared, diag.MessagingSecretNotDeclared); len(got) != 0 {
		t.Fatalf("a declared secret drew %+v", got)
	}
}
