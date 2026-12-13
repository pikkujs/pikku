package finalize

import (
	"regexp"
	"strings"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

type triggerSourceMetaView struct {
	PackageName string `json:"packageName"`
	Credential  string `json:"credential"`
}

type studioTriggersView struct {
	Triggers []struct {
		Name string `json:"name"`
	} `json:"triggers"`
	TriggerSources []struct {
		Source string `json:"source"`
		Setup  []struct {
			Kind   string `json:"kind"`
			Secret string `json:"secret"`
		} `json:"setup"`
	} `json:"triggerSources"`
}

var identifierRe = regexp.MustCompile(`^[A-Za-z_$][A-Za-z0-9_$]*$`)

// objectKey is a name as the key of an object literal: bare when it is an
// identifier, quoted otherwise.
func objectKey(name string) string {
	if identifierRe.MatchString(name) {
		return name
	}
	return "'" + name + "'"
}

// reportTriggerSetup is a warning, or a critical when strict is set and the check is one
// strictMeta promotes.
func reportTriggerSetup(log *diag.Logger, code diag.Code, strict bool, message string) {
	if strict {
		log.Critical(code, message)
	} else {
		log.Diagnostic(diag.Warn, code, message)
	}
}

// triggerWiring is what finalize knows of the triggers and the sources that
// fire them.
type triggerWiring struct {
	listeners   map[string]bool
	webhooks    map[string]triggerSourceMetaView
	webhookKeys []string
	triggers    []string
	// wired is every trigger name, the disabled ones too.
	wired map[string]bool
	// addonNamespaces are the wireAddon namespaces: a trigger named under one
	// may belong to a source the addon ships and this project cannot see.
	addonNamespaces map[string]bool
}

func collectTriggerWiring(st *state.State) triggerWiring {
	w := triggerWiring{
		listeners:       map[string]bool{},
		webhooks:        map[string]triggerSourceMetaView{},
		wired:           map[string]bool{},
		addonNamespaces: map[string]bool{},
	}
	st.Triggers.SourceMeta.Each(func(name string, _ state.Raw) { w.listeners[name] = true })
	if st.Triggers.ListenerSources != nil {
		for _, name := range st.Triggers.ListenerSources.Values() {
			w.listeners[name] = true
		}
	}
	if st.Triggers.WebhookSourceMeta != nil {
		st.Triggers.WebhookSourceMeta.Each(func(name string, raw state.Raw) {
			w.webhooks[name] = decode[triggerSourceMetaView](raw)
			w.webhookKeys = append(w.webhookKeys, name)
		})
	}
	st.Triggers.Meta.Each(func(name string, _ state.Raw) {
		w.triggers = append(w.triggers, name)
		w.wired[name] = true
	})
	if st.Triggers.DisabledTriggers != nil {
		for _, name := range st.Triggers.DisabledTriggers.Values() {
			w.wired[name] = true
		}
	}
	for _, ns := range st.AddonFunctions.Keys() {
		w.addonNamespaces[ns] = true
	}
	return w
}

// sourceOf is the webhook source a trigger name addresses: `<source>:<event>`,
// or `<source>` alone for a source that dispatches without an event name.
func (w triggerWiring) sourceOf(trigger string) string {
	if _, ok := w.webhooks[trigger]; ok {
		return trigger
	}
	if colon := strings.Index(trigger, ":"); colon >= 0 {
		if _, ok := w.webhooks[trigger[:colon]]; ok {
			return trigger[:colon]
		}
	}
	return ""
}

// validateTriggerSources reports a wireTrigger no source can fire (PKU374, a
// critical under strictMeta) and a source no trigger listens to (PKU375, a
// warning). A disabled trigger counts as wired for the second: switching a
// trigger off is not a source nobody listens to. A webhook source an addon
// ships is not reported as unused: the addon's own build wires its triggers.
func validateTriggerSources(log *diag.Logger, st *state.State, opts Options) {
	w := collectTriggerWiring(st)
	for _, trigger := range w.triggers {
		if w.listeners[trigger] || w.sourceOf(trigger) != "" {
			continue
		}
		if colon := strings.Index(trigger, ":"); colon >= 0 && w.addonNamespaces[trigger[:colon]] {
			continue
		}
		reportTriggerSetup(log, diag.TriggerSourceMissing, opts.StrictMeta,
			"Trigger '"+trigger+"' is wired, but no source fires it: no wireTriggerSource is named '"+trigger+"' and no webhook source is named '"+strings.SplitN(trigger, ":", 2)[0]+"'. "+
				"A trigger is fired by the source whose name it carries: a wireTriggerSource with the same name, or a webhook source named before the colon of `<source>:<event>`.")
	}
	listeners := []string{}
	if st.Triggers.ListenerSources != nil {
		listeners = st.Triggers.ListenerSources.Values()
	}
	for _, name := range listeners {
		if w.wired[name] {
			continue
		}
		reportTriggerSetup(log, diag.TriggerSourceUnused, false,
			"The trigger source '"+name+"' fires a trigger nobody wired: no wireTrigger is named '"+name+"'. Wire the trigger, or remove the source.")
	}
	for _, name := range w.webhookKeys {
		if w.webhooks[name].PackageName != "" || webhookSourceHasTrigger(w, name) {
			continue
		}
		reportTriggerSetup(log, diag.TriggerSourceUnused, false,
			"The webhook source '"+name+"' delivers events no trigger listens to: no wireTrigger is named '"+name+":<event>'. Wire a trigger for the events it declares, or remove the source.")
	}
}

func webhookSourceHasTrigger(w triggerWiring, source string) bool {
	for name := range w.wired {
		if name == source || strings.HasPrefix(name, source+":") {
			return true
		}
	}
	return false
}

// studioManifests is the app's own definePlugin and every addon's, the way
// PKU372 reads them: an addon contributes only when wired with ui: true.
func studioManifests(st *state.State) (own studioTriggersView, addons []addonManifest) {
	if len(st.Studio) > 0 && string(st.Studio) != "null" {
		own = decode[studioTriggersView](st.Studio)
	}
	decodeObject(st.AddonStudio).Each(func(ns string, raw state.Raw) {
		if len(raw) > 0 && string(raw) != "null" {
			addons = append(addons, addonManifest{ns, decode[studioTriggersView](raw)})
		}
	})
	return
}

type addonManifest struct {
	ns   string
	view studioTriggersView
}

// validateTriggerSetup reports a wired trigger no definePlugin gives a
// `triggers` entry (PKU376) and a webhook source no definePlugin gives a
// `triggerSources` entry (PKU377), both critical under strictMeta, and a
// `keys` step naming a secret other than the credential the source reads
// (PKU378). An addon's triggerSources entry is keyed by the source's own name,
// which the project knows under the namespace the addon is wired as.
func validateTriggerSetup(log *diag.Logger, st *state.State, opts Options) {
	w := collectTriggerWiring(st)
	own, addons := studioManifests(st)

	triggerDeclared := map[string]bool{}
	sourceDeclared := map[string]bool{}
	collect := func(ns string, v studioTriggersView) {
		for _, t := range v.Triggers {
			triggerDeclared[t.Name] = true
			if ns != "" {
				triggerDeclared[ns+":"+t.Name] = true
			}
		}
		for _, src := range v.TriggerSources {
			sourceDeclared[src.Source] = true
			if ns != "" {
				sourceDeclared[ns] = true
				sourceDeclared[ns+"-"+src.Source] = true
			}
		}
	}
	collect("", own)
	for _, a := range addons {
		collect(a.ns, a.view)
	}

	for _, trigger := range w.triggers {
		if triggerDeclared[trigger] {
			continue
		}
		reportTriggerSetup(log, diag.TriggerSetupMissing, opts.StrictMeta,
			"Trigger '"+trigger+"' is wired, but no definePlugin declares triggers['"+trigger+"'], so Studio has no words for it. "+
				"Add `triggers: { '"+trigger+"': { title, description } }` to the definePlugin of an addon wired with `ui: true` (a definePlugin in an addon is only read for a wireAddon with ui: true), or to this app's own definePlugin.")
	}
	for _, source := range w.webhookKeys {
		if w.webhooks[source].PackageName != "" || sourceDeclared[source] {
			continue
		}
		reportTriggerSetup(log, diag.TriggerSourceSetupMissing, opts.StrictMeta,
			"The webhook source '"+source+"' has no setup for Studio: no definePlugin declares triggerSources['"+source+"'], so Studio cannot say how to connect it. "+
				"Add `triggerSources: { "+objectKey(source)+": { title, setup: [...] } }` to the definePlugin of an addon wired with `ui: true` (a definePlugin in an addon is only read for a wireAddon with ui: true), or to this app's own definePlugin.")
	}

	check := func(ns string, v studioTriggersView) {
		for _, src := range v.TriggerSources {
			meta, name, found := w.lookupWebhook(ns, src.Source)
			if !found {
				continue
			}
			for _, step := range src.Setup {
				if step.Kind != "keys" || step.Secret == "" || step.Secret == meta.Credential {
					continue
				}
				detail := "which is the credential '" + meta.Credential + "'"
				if meta.Credential == "" {
					detail = "which declares no credential, since it has no `verify`"
				}
				reportTriggerSetup(log, diag.TriggerSourceSecretMismatch, opts.StrictMeta,
					"The setup of the webhook source '"+name+"' asks for the secret '"+step.Secret+"', but the source reads its signing secret from another: "+detail+". "+
						"Name the credential the source declares, so what the person enters is what the source verifies against.")
			}
		}
	}
	check("", own)
	for _, a := range addons {
		check(a.ns, a.view)
	}
}

// lookupWebhook finds the source a triggerSources key names: by its own name in
// the app, or under the namespace an addon is wired as.
func (w triggerWiring) lookupWebhook(ns, key string) (triggerSourceMetaView, string, bool) {
	candidates := []string{key}
	if ns != "" {
		candidates = []string{ns + "-" + key, ns}
	}
	for _, name := range candidates {
		if meta, ok := w.webhooks[name]; ok {
			return meta, name, true
		}
	}
	return triggerSourceMetaView{}, "", false
}
