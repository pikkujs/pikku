package analyze

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

func TestNamedServices(t *testing.T) {
	root, _ := filepath.Abs("../../testdata/named-services")
	res, err := Run(protocol.Request{RouteFiles: []string{filepath.Join(root, "src/functions.ts")}, Options: protocol.Options{RootDir: root, Tsconfig: filepath.Join(root, "tsconfig.json")}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, entry := range res.State.NamedServices {
		got = append(got, entry.FuncID+":"+entry.Service+"."+entry.Name)
	}
	slices.Sort(got)
	want := []string{":timeSeries.health", "anySeries:timeSeries.*", "direct:graph.infrastructure", "direct:messaging.slack", "direct:messaging.sms", "dynamic:graph.infrastructure", "dynamic:messaging.*", "readings:timeSeries.health", "whole:graph.social", "whole:messaging.email"}
	if !slices.Equal(got, want) {
		t.Errorf("named services = %v, want %v", got, want)
	}
	var messages []string
	for _, d := range res.Diagnostics {
		if d.Code == diag.DynamicNamedService {
			if d.Level != diag.Critical {
				t.Errorf("expected a critical diagnostic, got %v", d)
			}
			messages = append(messages, d.Message)
		}
	}
	for _, name := range []string{"computed", "escaped", "rest", "series"} {
		if !slices.ContainsFunc(messages, func(msg string) bool {
			return strings.Contains(msg, "'"+name+"'") && strings.Contains(msg, "dynamicServices")
		}) {
			t.Errorf("expected actionable refusal for %s, got %v", name, messages)
		}
	}
	if len(messages) != 4 {
		t.Fatalf("expected 4 dynamic access refusals, got %v", messages)
	}
}
