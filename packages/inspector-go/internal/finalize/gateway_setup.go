package finalize

import (
	"strings"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

type gatewayWiringView struct {
	Platform string `json:"platform"`
}

type studioGatewaysView struct {
	Gateways []struct {
		Platform string `json:"platform"`
		Setup    []struct {
			Kind   string `json:"kind"`
			Secret string `json:"secret"`
		} `json:"setup"`
	} `json:"gateways"`
}

// validateGatewaySetup warns for a wired gateway whose platform has no
// `gateways` entry in the project's own definePlugin or in an addon wired
// with ui: true, so Studio has no setup steps to show for it; under
// strictMeta it is a critical.
func validateGatewaySetup(log *diag.Logger, st *state.State, opts Options) {
	declared := map[string]bool{}
	collect := func(raw state.Raw) {
		if len(raw) == 0 || string(raw) == "null" {
			return
		}
		view := decode[studioGatewaysView](raw)
		for _, g := range view.Gateways {
			declared[g.Platform] = true
		}
	}
	collect(st.Studio)
	addons := decodeObject(st.AddonStudio)
	addons.Each(func(_ string, raw state.Raw) { collect(raw) })

	var order []string
	byPlatform := map[string][]string{}
	st.Gateways.Meta.Each(func(name string, raw state.Raw) {
		platform := decode[gatewayWiringView](raw).Platform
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
		message := "Gateway " + names + " is wired for the platform '" + platform + "', but no definePlugin declares gateways['" + platform + "'], so Studio has no steps to connect it. " +
			"Add `gateways: { " + platform + ": { title, setup: [...] } }` to the definePlugin of an addon wired with `ui: true` (a definePlugin in an addon is only read for a wireAddon with ui: true), or to this app's own definePlugin."
		if opts.StrictMeta {
			log.Critical(diag.GatewaySetupMissing, message)
		} else {
			log.Diagnostic(diag.Warn, diag.GatewaySetupMissing, message)
		}
	}
}

// validateGatewaySecrets warns for a `keys` step of this app's own
// definePlugin whose secret no defineSecret declares, so Studio would ask for
// a secret the deployment never provisions; under strictMeta it is a
// critical. An addon's definePlugin is not checked: its secrets are its own,
// lent by the app with secretGrants, and are not in this project's list.
func validateGatewaySecrets(log *diag.Logger, st *state.State, opts Options) {
	if len(st.Studio) == 0 || string(st.Studio) == "null" {
		return
	}
	declared := declaredSecretNames(st)
	reported := map[string]bool{}
	for _, g := range decode[studioGatewaysView](st.Studio).Gateways {
		for _, step := range g.Setup {
			if step.Kind != "keys" || step.Secret == "" || declared[step.Secret] || reported[g.Platform+"/"+step.Secret] {
				continue
			}
			reported[g.Platform+"/"+step.Secret] = true
			message := "The setup of the gateway '" + g.Platform + "' asks for the secret '" + step.Secret + "', which no defineSecret declares. " +
				"Declare it so it is validated at deploy time and Studio can store what the person enters."
			if opts.StrictMeta {
				log.Critical(diag.GatewaySecretNotDeclared, message)
			} else {
				log.Diagnostic(diag.Warn, diag.GatewaySecretNotDeclared, message)
			}
		}
	}
}
