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

type triggerMetaView struct {
	Description string `json:"description"`
}

type studioTriggersView struct {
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
	// described is the wired triggers whose wireTrigger has a description.
	described map[string]bool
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
		described:       map[string]bool{},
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
	st.Triggers.Meta.Each(func(name string, raw state.Raw) {
		w.triggers = append(w.triggers, name)
		w.wired[name] = true
		w.described[name] = strings.TrimSpace(decode[triggerMetaView](raw).Description) != ""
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
// or `<source>` alone for a source that dispatches without an event name. A
// source name may itself hold a colon (`acme:eu`, firing `acme:eu:ping`), as
// the runtime builds `${source}:${event}`, so the longest source name that
// prefixes the trigger wins.
func (w triggerWiring) sourceOf(trigger string) string {
	best := ""
	for name := range w.webhooks {
		if (name == trigger || strings.HasPrefix(trigger, name+":")) && len(name) > len(best) {
			best = name
		}
	}
	return best
}

// validateTriggerSources reports a wireTrigger no source can fire (PKU374, a
// critical under strictMeta) and a source no trigger listens to (PKU375, a
// warning). A disabled trigger counts as wired for the second: switching a
// trigger off is not a source nobody listens to. A webhook source an addon
// ships is not reported as unused: the addon's own build wires its triggers.
func validateTriggerSources(log *diag.Logger, st *state.State, opts Options) {
	w := collectTriggerWiring(st)
	for _, trigger := range w.triggers {
		// A wireTrigger in an addon is already refused (PKU344): one report is enough.
		if opts.IsAddon || w.listeners[trigger] || w.sourceOf(trigger) != "" {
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
		if w.sourceOf(name) == source {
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

// validateTriggerSetup reports a wired trigger with no `description` (PKU376)
// and a webhook source no definePlugin gives a `triggerSources` entry (PKU377),
// both critical under strictMeta, and a `keys` step of this app's own
// definePlugin naming a secret that is neither a defineSecret nor the
// credential the source verifies with (PKU378). A trigger of an addon's webhook
// source, or one named under an addon's namespace, is worded by the addon's own
// published meta, which this project cannot see, so it is not reported. A
// disabled trigger is not in the trigger meta and is not reported either. An
// addon's triggerSources entry is keyed by the source's own name, which the
// project knows under the namespace the addon is wired as.
func validateTriggerSetup(log *diag.Logger, st *state.State, opts Options) {
	w := collectTriggerWiring(st)
	own, addons := studioManifests(st)

	sourceDeclared := map[string]bool{}
	collect := func(ns string, v studioTriggersView) {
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
		if opts.IsAddon || w.described[trigger] || w.ownedByAddon(trigger) {
			continue
		}
		reportTriggerSetup(log, diag.TriggerSetupMissing, opts.StrictMeta,
			"Trigger '"+trigger+"' is wired with no `description`, so Studio has no words for what makes it fire. "+
				"Add `description: '...'` (one plain sentence saying when it fires) to its wireTrigger, and a `title` if the name is not enough on its own.")
	}
	for _, source := range w.webhookKeys {
		if w.webhooks[source].PackageName != "" || sourceDeclared[source] {
			continue
		}
		reportTriggerSetup(log, diag.TriggerSourceSetupMissing, opts.StrictMeta,
			"The webhook source '"+source+"' has no setup for Studio: no definePlugin declares triggerSources['"+source+"'], so Studio cannot say how to connect it. "+
				"Add `triggerSources: { "+objectKey(source)+": { title, setup: [...] } }` to the definePlugin of an addon wired with `ui: true` (a definePlugin in an addon is only read for a wireAddon with ui: true), or to this app's own definePlugin.")
	}

	// A `keys` step asks for a secret the deployment provisions: a defineSecret
	// of this app, or the credential the source verifies with. An addon's
	// secrets are its own, lent with secretGrants, and are not in this
	// project's list, so only the app's own definePlugin is checked.
	declaredSecrets := declaredSecretNames(st)
	reported := map[string]bool{}
	for _, src := range own.TriggerSources {
		meta, name, found := w.lookupWebhook("", src.Source)
		if !found {
			name = src.Source
		}
		for _, step := range src.Setup {
			if step.Kind != "keys" || step.Secret == "" || declaredSecrets[step.Secret] || (found && meta.Credential != "" && step.Secret == meta.Credential) {
				continue
			}
			if reported[name+"/"+step.Secret] {
				continue
			}
			reported[name+"/"+step.Secret] = true
			reportTriggerSetup(log, diag.TriggerSourceSecretMismatch, opts.StrictMeta,
				"The setup of the webhook source '"+name+"' asks for the secret '"+step.Secret+"', which no defineSecret declares and which is not the credential the source verifies with"+credentialDetail(meta, found)+". "+
					"Declare it with defineSecret so it is validated at deploy time and Studio can store what the person enters, or name the source's own credential.")
		}
	}
}

func credentialDetail(meta triggerSourceMetaView, found bool) string {
	if !found || meta.Credential == "" {
		return ""
	}
	return " ('" + meta.Credential + "')"
}

// ownedByAddon is whether an addon words the trigger: it fires from a webhook
// source an addon ships, or it is named under a wireAddon namespace.
func (w triggerWiring) ownedByAddon(trigger string) bool {
	if source := w.sourceOf(trigger); source != "" && w.webhooks[source].PackageName != "" {
		return true
	}
	colon := strings.Index(trigger, ":")
	return colon >= 0 && w.addonNamespaces[trigger[:colon]]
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
