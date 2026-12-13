package finalize

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

const bankSource = `import { wireTrigger, wireTriggerSource, wireTriggerWebhookSource } from '@pikku/core/trigger'
declare const receive: any
declare const onPayment: any
declare const poll: any
wireTriggerWebhookSource({ name: 'bank', events: { 'payment.received': {} }, receive, verify: async () => true })
wireTrigger({ name: 'bank:payment.received', func: onPayment })
wireTriggerSource({ name: 'ticker', func: poll })
wireTrigger({ name: 'ticker', func: onPayment })
`

const triggersPlugin = `import { definePlugin } from '#pikku/screens'
export default definePlugin({
  title: 'bank__title',
  screens: [],
  triggers: {
    'bank:payment.received': { title: 'bank_payment__title', description: 'bank_payment__description' },
    ticker: { title: 'ticker__title', description: 'ticker__description' },
  },
  triggerSources: {
    bank: {
      title: 'bank_source__title',
      setup: [
        { kind: 'keys', secret: 'bankWebhookSecret', text: 'bank_keys' },
        { kind: 'address', text: 'bank_address', values: { field: 'Webhook URL' } },
        { kind: 'manual', text: 'bank_manual', values: { menu: 'Developers' } },
        { kind: 'check', expect: 'message', text: 'bank_check' },
      ],
    },
  },
})
`

var triggersCatalog = `{"bank__title":"Bank","bank_payment__title":"t","bank_payment__description":"d","ticker__title":"t","ticker__description":"d","bank_source__title":"Bank","bank_keys":"k","bank_address":"a {field}","bank_manual":"m {menu}","bank_check":"c"}`

func triggerFiles() map[string]string {
	return map[string]string{
		"src/triggers.ts":  bankSource,
		"src/studio.ts":    triggersPlugin,
		"messages/en.json": triggersCatalog,
	}
}

func TestDefinePluginTriggersReachTheMeta(t *testing.T) {
	res, all := inspect(t, triggerFiles(), true)
	for _, code := range []diag.Code{diag.StudioMessageKeyMissing, diag.AddonScreensNotStatic, diag.TriggerSourceMissing, diag.TriggerSourceUnused, diag.TriggerSetupMissing, diag.TriggerSourceSetupMissing, diag.TriggerSourceSecretMismatch} {
		if got := withCode(all, code); len(got) != 0 {
			t.Fatalf("unexpected %s: %+v", code, got)
		}
	}
	var studio struct {
		Triggers []struct {
			Name, Title, Description string
		} `json:"triggers"`
		TriggerSources []struct {
			Source string
			Title  string
			Setup  []map[string]any
		} `json:"triggerSources"`
	}
	if err := json.Unmarshal(res.State.Studio, &studio); err != nil {
		t.Fatal(err)
	}
	if len(studio.Triggers) != 2 || studio.Triggers[0].Name != "bank:payment.received" || studio.Triggers[0].Description != "bank_payment__description" {
		t.Fatalf("triggers = %+v", studio.Triggers)
	}
	if len(studio.TriggerSources) != 1 || studio.TriggerSources[0].Source != "bank" || len(studio.TriggerSources[0].Setup) != 4 {
		t.Fatalf("triggerSources = %+v", studio.TriggerSources)
	}
	manual := studio.TriggerSources[0].Setup[2]
	if manual["kind"] != "manual" || manual["values"].(map[string]any)["menu"] != "Developers" {
		t.Errorf("manual step = %+v", manual)
	}
}

func TestDefinePluginTriggerRefusals(t *testing.T) {
	cases := map[string]string{
		"a trigger field that does not exist":  `triggers: { a: { title: 't', description: 'd', icon: 'x' } },`,
		"a trigger without a description":      `triggers: { a: { title: 't' } },`,
		"a trigger title that is not literal":  `triggers: { a: { title: key, description: 'd' } },`,
		"a trigger that is not an object":      `triggers: { a: step },`,
		"triggers that are not an object":      `triggers: steps,`,
		"a source without a setup":             `triggerSources: { a: { title: 't' } },`,
		"a source with an empty setup":         `triggerSources: { a: { title: 't', setup: [] } },`,
		"a link step, which a webhook has not": `triggerSources: { a: { title: 't', setup: [{ kind: 'link', text: 'x' }] } },`,
		"an unknown step kind":                 `triggerSources: { a: { title: 't', setup: [{ kind: 'pair', text: 'x' }] } },`,
		"keys without a secret":                `triggerSources: { a: { title: 't', setup: [{ kind: 'keys', text: 'x' }] } },`,
		"a secret on a manual step":            `triggerSources: { a: { title: 't', setup: [{ kind: 'manual', secret: 'S', text: 'x' }] } },`,
		"an expect on a manual step":           `triggerSources: { a: { title: 't', setup: [{ kind: 'manual', expect: 'message', text: 'x' }] } },`,
		"a check without expect":               `triggerSources: { a: { title: 't', setup: [{ kind: 'check', text: 'x' }] } },`,
		"values that are not strings":          `triggerSources: { a: { title: 't', setup: [{ kind: 'manual', text: 'x', values: { a: 1 } }] } },`,
		"a source field that does not exist":   `triggerSources: { a: { title: 't', setup: [{ kind: 'manual', text: 'x' }], icon: 'x' } },`,
	}
	for label, fields := range cases {
		t.Run(label, func(t *testing.T) {
			_, all := inspect(t, map[string]string{
				"src/studio.ts":    "declare const key: string\ndeclare const steps: any\ndeclare const step: any\nimport { definePlugin } from '#pikku/screens'\nexport default definePlugin({ title: 'bank__title', screens: [], " + fields + " })\n",
				"messages/en.json": triggersCatalog,
			}, false)
			if got := withCode(all, diag.AddonScreensNotStatic); len(got) == 0 {
				t.Fatalf("no PKU345 in %+v", all)
			}
		})
	}
}

func TestManualStepIsAGatewayStepToo(t *testing.T) {
	_, all := inspect(t, map[string]string{
		"src/studio.ts":    plugin(`slack: { title: 'slack_gateway__title', setup: [{ kind: 'manual', text: 'slack_keys', values: { menu: 'Apps' } }] },`),
		"messages/en.json": catalog,
	}, false)
	if got := withCode(all, diag.AddonScreensNotStatic); len(got) != 0 {
		t.Fatalf("%+v", got)
	}
}

func TestTriggerMessageKeysAreChecked(t *testing.T) {
	files := triggerFiles()
	files["messages/en.json"] = strings.Replace(triggersCatalog, `"bank_payment__description":"d",`, "", 1)
	files["src/studio.ts"] = strings.Replace(files["src/studio.ts"], "bank_manual", "bank_nope", 1)
	_, all := inspect(t, files, false)
	got := withCode(all, diag.StudioMessageKeyMissing)
	if len(got) != 2 {
		t.Fatalf("PKU358 = %+v", got)
	}
}

func TestWiredTriggerWithNoSourceIsFlagged(t *testing.T) {
	files := func() map[string]string {
		f := triggerFiles()
		f["src/triggers.ts"] += "wireTrigger({ name: 'ghost:event', func: onPayment })\nwireTrigger({ name: 'alone', func: onPayment })\n"
		f["src/studio.ts"] = strings.Replace(f["src/studio.ts"], "  triggerSources", "    'ghost:event': { title: 'ticker__title', description: 'ticker__description' }, alone: { title: 'ticker__title', description: 'ticker__description' },\n  triggerSources", 1)
		return f
	}
	_, loose := inspect(t, files(), false)
	got := withCode(loose, diag.TriggerSourceMissing)
	if len(got) != 2 || got[0].Level != diag.Warn || !strings.Contains(got[0].Message, "'ghost:event'") || !strings.Contains(got[1].Message, "'alone'") {
		t.Fatalf("non-strict = %+v", got)
	}
	_, strict := inspect(t, files(), true)
	if got := withCode(strict, diag.TriggerSourceMissing); len(got) != 2 || got[0].Level != diag.Critical {
		t.Fatalf("strict = %+v", got)
	}
}

func TestTriggerNamedForAWebhookSourceWithoutAnEventIsFired(t *testing.T) {
	f := triggerFiles()
	f["src/triggers.ts"] += "wireTrigger({ name: 'bank', func: onPayment })\n"
	f["src/studio.ts"] = strings.Replace(f["src/studio.ts"], "  triggerSources", "    bank: { title: 'ticker__title', description: 'ticker__description' },\n  triggerSources", 1)
	_, all := inspect(t, f, true)
	if got := withCode(all, diag.TriggerSourceMissing); len(got) != 0 {
		t.Fatalf("%+v", got)
	}
}

func TestSourceWithNoTriggerIsAPlainWarning(t *testing.T) {
	f := triggerFiles()
	f["src/triggers.ts"] += "wireTriggerSource({ name: 'idle', func: async () => {} })\nwireTriggerWebhookSource({ name: 'quiet', receive })\n"
	for _, strict := range []bool{false, true} {
		_, all := inspect(t, f, strict)
		got := withCode(all, diag.TriggerSourceUnused)
		if len(got) != 2 || got[0].Level != diag.Warn || got[1].Level != diag.Warn {
			t.Fatalf("strict=%v: %+v", strict, got)
		}
		if !strings.Contains(got[0].Message, "'idle'") || !strings.Contains(got[1].Message, "'quiet'") {
			t.Errorf("messages = %+v", got)
		}
	}
}

func TestDisabledTriggerKeepsItsSourceUsed(t *testing.T) {
	f := triggerFiles()
	f["src/triggers.ts"] += "wireTriggerSource({ name: 'paused', func: poll })\nwireTrigger({ name: 'paused', func: onPayment, disabled: true })\nwireTrigger({ name: 'ghost:off', func: onPayment, disabled: true })\n"
	_, all := inspect(t, f, true)
	for _, code := range []diag.Code{diag.TriggerSourceUnused, diag.TriggerSourceMissing, diag.TriggerSetupMissing} {
		if got := withCode(all, code); len(got) != 0 {
			t.Fatalf("a disabled trigger drew %s: %+v", code, got)
		}
	}
}

func TestWiredTriggerWithNoEntryIsFlagged(t *testing.T) {
	files := func() map[string]string {
		f := triggerFiles()
		f["src/studio.ts"] = strings.Replace(f["src/studio.ts"], "    ticker: {", "    tick: {", 1)
		return f
	}
	_, loose := inspect(t, files(), false)
	got := withCode(loose, diag.TriggerSetupMissing)
	if len(got) != 1 || got[0].Level != diag.Warn || !strings.Contains(got[0].Message, "triggers['ticker']") {
		t.Fatalf("non-strict = %+v", got)
	}
	_, strict := inspect(t, files(), true)
	if got := withCode(strict, diag.TriggerSetupMissing); len(got) != 1 || got[0].Level != diag.Critical {
		t.Fatalf("strict = %+v", got)
	}
}

func TestWebhookSourceWithNoSetupIsFlagged(t *testing.T) {
	files := func() map[string]string {
		f := triggerFiles()
		f["src/studio.ts"] = strings.Replace(f["src/studio.ts"], "    bank: {", "    bunk: {", 1)
		return f
	}
	_, loose := inspect(t, files(), false)
	got := withCode(loose, diag.TriggerSourceSetupMissing)
	if len(got) != 1 || got[0].Level != diag.Warn || !strings.Contains(got[0].Message, "triggerSources['bank']") {
		t.Fatalf("non-strict = %+v", got)
	}
	_, strict := inspect(t, files(), true)
	if got := withCode(strict, diag.TriggerSourceSetupMissing); len(got) != 1 || got[0].Level != diag.Critical {
		t.Fatalf("strict = %+v", got)
	}
}

func TestKeysStepMustNameTheSourcesCredential(t *testing.T) {
	files := func() map[string]string {
		f := triggerFiles()
		f["src/studio.ts"] = strings.Replace(f["src/studio.ts"], "secret: 'bankWebhookSecret'", "secret: 'BANK_SECRET'", 1)
		return f
	}
	_, loose := inspect(t, files(), false)
	got := withCode(loose, diag.TriggerSourceSecretMismatch)
	if len(got) != 1 || got[0].Level != diag.Warn || !strings.Contains(got[0].Message, "'BANK_SECRET'") || !strings.Contains(got[0].Message, "'bankWebhookSecret'") {
		t.Fatalf("non-strict = %+v", got)
	}
	_, strict := inspect(t, files(), true)
	if got := withCode(strict, diag.TriggerSourceSecretMismatch); len(got) != 1 || got[0].Level != diag.Critical {
		t.Fatalf("strict = %+v", got)
	}
	f := files()
	f["src/triggers.ts"] = strings.Replace(f["src/triggers.ts"], ", verify: async () => true", "", 1)
	_, noVerify := inspect(t, f, false)
	if got := withCode(noVerify, diag.TriggerSourceSecretMismatch); len(got) != 1 || !strings.Contains(got[0].Message, "no `verify`") {
		t.Fatalf("a source with no verify = %+v", got)
	}
}

// An addon ships the source and the app wires the trigger: neither side is
// reported for what the other half holds.
func TestAddonShippedSourcesAreNotReportedUnusedOrUnset(t *testing.T) {
	f := map[string]string{
		"src/triggers.ts": "import { wireTrigger } from '@pikku/core/trigger'\ndeclare const onPing: any\nwireTrigger({ name: 'pinger:ping', func: onPing })\nwireTrigger({ name: 'other:thing', func: onPing })\n",
	}
	mutate := func(st *state.State) {
		st.Triggers.WebhookSourceMeta.Set("pinger", state.Raw(`{"name":"pinger","events":["ping"],"packageName":"@acme/pinger"}`))
		st.Triggers.WebhookSourceMeta.Set("idle", state.Raw(`{"name":"idle","events":[],"packageName":"@acme/pinger"}`))
		st.AddonFunctions.Set("other", state.NewRecord[*state.FunctionMeta]())
		st.AddonStudio = state.Raw(`{"pinger":{"title":"p","triggers":[{"name":"pinger:ping","title":"t","description":"d"}],"triggerSources":[{"source":"pinger","title":"t","setup":[{"kind":"manual","text":"x"}]}]}}`)
	}
	_, all := inspectWith(t, f, true, mutate)
	for _, code := range []diag.Code{diag.TriggerSourceMissing, diag.TriggerSourceUnused, diag.TriggerSourceSetupMissing} {
		if got := withCode(all, code); len(got) != 0 {
			t.Errorf("%s: %+v", code, got)
		}
	}
	got := withCode(all, diag.TriggerSetupMissing)
	if len(got) != 1 || !strings.Contains(got[0].Message, "'other:thing'") {
		t.Fatalf("PKU376 = %+v", got)
	}
}
