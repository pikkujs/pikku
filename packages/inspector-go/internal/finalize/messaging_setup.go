package finalize

import (
	"strings"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

type messagingWiringView struct {
	Platform string `json:"platform"`
}

type studioMessagingView struct {
	Messaging []struct {
		Platform string `json:"platform"`
		Setup    []struct {
			Kind   string `json:"kind"`
			Secret string `json:"secret"`
		} `json:"setup"`
	} `json:"messaging"`
}

// validateMessagingSetup warns for a messaging wiring whose platform has no
// `messaging` entry in the project's own definePlugin or in an addon wired
// with ui: true, so Studio has no setup steps to show for it; under
// strictMeta it is a critical.
func validateMessagingSetup(log *diag.Logger, st *state.State, opts Options) {
	declared := map[string]bool{}
	collect := func(raw state.Raw) {
		if len(raw) == 0 || string(raw) == "null" {
			return
		}
		view := decode[studioMessagingView](raw)
		for _, g := range view.Messaging {
			declared[g.Platform] = true
		}
	}
	collect(st.Studio)
	addons := decodeObject(st.AddonStudio)
	addons.Each(func(_ string, raw state.Raw) { collect(raw) })

	var order []string
	byPlatform := map[string][]string{}
	st.Messaging.Meta.Each(func(name string, raw state.Raw) {
		platform := decode[messagingWiringView](raw).Platform
		if platform == "" || declared[platform] {
			return
		}
		if _, seen := byPlatform[platform]; !seen {
			order = append(order, platform)
		}
		byPlatform[platform] = append(byPlatform[platform], "'"+name+"'")
	})
	for _, platform := range order {
		names := strings.Join(byPlatform[platform], ", ")
		message := "Messaging wiring " + names + " uses platform '" + platform + "', but no definePlugin declares messaging['" + platform + "'], so Studio has no steps to connect it. " +
			"Add `messaging: { " + platform + ": { title, setup: [...] } }` to the definePlugin of an addon wired with `ui: true` (a definePlugin in an addon is only read for a wireAddon with ui: true), or to this app's own definePlugin."
		if opts.StrictMeta {
			log.Critical(diag.MessagingSetupMissing, message)
		} else {
			log.Diagnostic(diag.Warn, diag.MessagingSetupMissing, message)
		}
	}
}

// validateMessagingSecrets warns for a `keys` step of this app's own
// definePlugin whose secret no defineSecret declares, so Studio would ask for
// a secret the deployment never provisions; under strictMeta it is a
// critical. An addon's definePlugin is not checked: its secrets are its own,
// lent by the app with secretGrants, and are not in this project's list.
func validateMessagingSecrets(log *diag.Logger, st *state.State, opts Options) {
	if len(st.Studio) == 0 || string(st.Studio) == "null" {
		return
	}
	declared := declaredSecretNames(st)
	reported := map[string]bool{}
	for _, g := range decode[studioMessagingView](st.Studio).Messaging {
		for _, step := range g.Setup {
			if step.Kind != "keys" || step.Secret == "" || declared[step.Secret] || reported[g.Platform+"/"+step.Secret] {
				continue
			}
			reported[g.Platform+"/"+step.Secret] = true
			message := "The messaging setup for '" + g.Platform + "' asks for the secret '" + step.Secret + "', which no defineSecret declares. " +
				"Declare it so it is validated at deploy time and Studio can store what the person enters."
			if opts.StrictMeta {
				log.Critical(diag.MessagingSecretNotDeclared, message)
			} else {
				log.Diagnostic(diag.Warn, diag.MessagingSecretNotDeclared, message)
			}
		}
	}
}
