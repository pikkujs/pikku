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
			"Add `gateways: { " + platform + ": { title, setup: [...] } }` to the definePlugin of the package that ships the adapter (its src/studio.ts), or of this app."
		if opts.StrictMeta {
			log.Critical(diag.GatewaySetupMissing, message)
		} else {
			log.Diagnostic(diag.Warn, diag.GatewaySetupMissing, message)
		}
	}
}
