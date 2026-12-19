package visit

import (
	"fmt"

	"github.com/microsoft/typescript-go/shim/ast"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// pikkuHarness and pikkuHarnessGateAgent have no body and are read here.
// pikkuHarnessGate has one, so addFunctions reads it as a function and
// readHarnessGate adds its harness fields.

func init() {
	Register(Visitor{Name: "addHarness", Phase: PhaseRoutes, Order: OrderAddHarness, Visit: (*Context).addHarness})
}

const (
	harnessWrapper          = "pikkuHarness"
	harnessGateWrapper      = "pikkuHarnessGate"
	harnessGateAgentWrapper = "pikkuHarnessGateAgent"
)

var harnessSeverities = map[string]bool{"low": true, "medium": true, "high": true}

// defaultHarnessWrites is what a gate may change when it declares no `writes`.
var defaultHarnessWrites = []string{".pikku/**"}

type harnessGateConfig struct {
	failOn string
	writes []string
}

// readHarnessGate reads a pikkuHarnessGate's name, failOn and writes. It
// reports and returns nil when one of them is not readable from source.
func (s *Context) readHarnessGate(obj *ast.Node, name string) *harnessGateConfig {
	if !ast.IsObjectLiteralExpression(obj) {
		s.Log.Critical(diag.InvalidValue, "A harness gate is declared with a config that is not an inline object: `"+tsutil.NodeText(obj)+
			"`. Its name, failOn and writes have to be readable from source.")
		return nil
	}
	label := "Harness gate"
	if name != "" {
		label += " '" + name + "'"
	}
	if !s.wholeObject(obj, label) {
		return nil
	}
	if name == "" {
		s.Log.Critical(diag.MissingName, "Harness gate is missing the required 'name' property.")
		return nil
	}
	if !tsutil.GetPropertyValue(obj, "description").Truthy() {
		s.Log.Critical(diag.MissingDescription, fmt.Sprintf("Harness gate '%s' is missing the required 'description' property.", name))
		return nil
	}
	failOn, ok := s.harnessFailOn(obj, "Harness gate '"+name+"'")
	if !ok {
		return nil
	}
	writes := defaultHarnessWrites
	value, ok := s.harnessProperty(obj, "writes", label)
	if !ok {
		return nil
	}
	if value != nil {
		if writes, ok = literalStrings(value); !ok {
			s.Log.Critical(diag.InvalidValue, fmt.Sprintf("Harness gate '%s' has a writes that is not an inline array of path patterns: `%s`. "+
				"The engine checks every change the gate makes against it, so it has to be readable from source.", name, tsutil.NodeText(value)))
			return nil
		}
	}
	return &harnessGateConfig{failOn: failOn, writes: writes}
}

func (s *Context) harnessFailOn(obj *ast.Node, label string) (string, bool) {
	failOn := tsutil.GetPropertyValue(obj, "failOn").AsString()
	if !harnessSeverities[failOn] {
		s.Log.Critical(diag.InvalidValue, label+" has no failOn of 'low', 'medium' or 'high' readable from source. "+
			"It is the lowest finding severity that fails the gate.")
		return "", false
	}
	return failOn, true
}

// literalStrings is the elements of an inline array of string literals.
func literalStrings(n *ast.Node) ([]string, bool) {
	n = tsutil.UnwrapAs(n)
	if !ast.IsArrayLiteralExpression(n) {
		return nil, false
	}
	out := []string{}
	for _, e := range n.Elements() {
		if !ast.IsStringLiteral(e) {
			return nil, false
		}
		out = append(out, e.Text())
	}
	return out, true
}

func (s *Context) harnessState() *state.Harness {
	if s.State.Harness == nil {
		s.State.Harness = &state.Harness{}
	}
	return s.State.Harness
}

func (s *Context) addHarness(node *ast.Node) {
	if !ast.IsCallExpression(node) || !ast.IsIdentifier(node.Expression()) {
		return
	}
	callee := node.Expression().Text()
	if callee != harnessWrapper && callee != harnessGateAgentWrapper {
		return
	}
	args := node.Arguments()
	if len(args) == 0 || !ast.IsObjectLiteralExpression(args[0]) {
		return
	}
	obj := args[0]
	label := "Harness"
	if callee == harnessGateAgentWrapper {
		label = "Harness gate agent"
	}
	if !s.wholeObject(obj, label) {
		return
	}
	name := tsutil.GetPropertyValue(obj, "name").AsString()
	if name == "" {
		s.Log.Critical(diag.MissingName, label+" is missing the required 'name' property.")
		return
	}
	description := tsutil.GetPropertyValue(obj, "description")
	if !description.Truthy() {
		s.Log.Critical(diag.MissingDescription, fmt.Sprintf("%s '%s' is missing the required 'description' property.", label, name))
		return
	}
	exportedName := s.extractFunctionName(node).exportedName
	sourceFile := ast.GetSourceFileOfNode(node).FileName()

	if callee == harnessGateAgentWrapper {
		s.addHarnessGateAgent(obj, name, truthyString(description), sourceFile, exportedName)
		return
	}

	agent, ok := s.harnessAgent(objectProperty(obj, "agent"), name)
	if !ok {
		return
	}
	writes, ok := s.harnessStrings(obj, "writes", "Harness '"+name+"'")
	if !ok {
		return
	}
	var assets *state.HarnessAssets
	label = "Harness '" + name + "'"
	decl, ok := s.harnessObject(obj, "assets", label)
	if !ok {
		return
	}
	if decl != nil {
		at := label + " assets"
		if !s.wholeObject(decl, at) {
			return
		}
		assets = &state.HarnessAssets{}
		if assets.Accepts, ok = s.harnessStrings(decl, "accepts", at); !ok {
			return
		}
		if assets.Produces, ok = s.harnessStrings(decl, "produces", at); !ok {
			return
		}
	}
	gates, ok := s.resolveHarnessGates(obj, name)
	if !ok {
		return
	}
	s.harnessState().HarnessesMeta.Set(name, &state.HarnessMeta{
		Name: name, Description: truthyString(description), Harness: true,
		Agent: *agent, Gates: gates, Writes: writes, Assets: assets,
		SourceFile: sourceFile, ExportedName: exportedName,
	})
}

func (s *Context) addHarnessGateAgent(obj *ast.Node, name, description, sourceFile, exportedName string) {
	label := "Harness gate agent '" + name + "'"
	if gate := s.State.Functions.Meta.At(name); gate != nil && gate.Harness != nil {
		s.Log.Critical(diag.DuplicateFunctionName, fmt.Sprintf("%s has the name of the harness gate in '%s'. A harness names its gates, so the two must differ.", label, gate.SourceFile))
		return
	}
	model, ok := s.harnessModel(obj, label+" has no model")
	if !ok {
		return
	}
	goal := tsutil.GetPropertyValue(obj, "goal").AsString()
	if goal == "" {
		s.Log.Critical(diag.InvalidValue, label+" has no goal readable from source. The goal is what the reviewer is asked to check.")
		return
	}
	failOn, ok := s.harnessFailOn(obj, label)
	if !ok {
		return
	}
	s.harnessState().GateAgentsMeta.Set(name, &state.HarnessGateAgentMeta{
		Name: name, Description: description, Harness: true,
		Model: model, Goal: goal, FailOn: failOn,
		SourceFile: sourceFile, ExportedName: exportedName,
	})
}

// harnessAgent reads a harness's agent: its model and whatever else of the
// profile it declares, each of which has to be readable from source.
func (s *Context) harnessAgent(obj *ast.Node, harnessName string) (*state.HarnessAgentMeta, bool) {
	model, ok := s.harnessModel(obj, fmt.Sprintf("Harness '%s' has no agent model", harnessName))
	if !ok {
		return nil, false
	}
	label := "Harness '" + harnessName + "' agent"
	if !s.wholeObject(obj, label) {
		return nil, false
	}
	agent := &state.HarnessAgentMeta{Model: model}
	if agent.Prompt, ok = s.harnessString(obj, "prompt", label); !ok {
		return nil, false
	}
	if agent.Tools, ok = s.harnessString(obj, "tools", label); !ok {
		return nil, false
	}
	if agent.Skills, ok = s.harnessStrings(obj, "skills", label); !ok {
		return nil, false
	}
	if agent.Extensions, ok = s.harnessStrings(obj, "extensions", label); !ok {
		return nil, false
	}
	if agent.Env, ok = s.harnessStringMap(obj, "env", label); !ok {
		return nil, false
	}
	talk, ok := s.harnessObject(obj, "talk", label)
	if !ok {
		return nil, false
	}
	if talk != nil {
		if !s.wholeObject(talk, label+" talk") {
			return nil, false
		}
		agent.Talk = &state.HarnessTalkMeta{}
		if agent.Talk.Prompt, ok = s.harnessString(talk, "prompt", label+" talk"); !ok {
			return nil, false
		}
		if agent.Talk.Tools, ok = s.harnessString(talk, "tools", label+" talk"); !ok {
			return nil, false
		}
	}
	servers, ok := s.harnessObject(obj, "mcp", label)
	if !ok {
		return nil, false
	}
	if servers != nil {
		agent.MCP = map[string]*state.HarnessMCPMeta{}
		for _, property := range servers.AsObjectLiteralExpression().Properties.Nodes {
			server, name, ok := namedProperty(property)
			if !ok || !ast.IsObjectLiteralExpression(server) {
				s.notStatic(label+" mcp", property)
				return nil, false
			}
			at := label + " mcp server '" + name + "'"
			if !s.wholeObject(server, at) {
				return nil, false
			}
			meta := &state.HarnessMCPMeta{}
			if meta.Command, ok = s.harnessString(server, "command", at); !ok {
				return nil, false
			}
			if meta.URL, ok = s.harnessString(server, "url", at); !ok {
				return nil, false
			}
			if meta.Description, ok = s.harnessString(server, "description", at); !ok {
				return nil, false
			}
			if meta.Args, ok = s.harnessStrings(server, "args", at); !ok {
				return nil, false
			}
			if meta.Env, ok = s.harnessStringMap(server, "env", at); !ok {
				return nil, false
			}
			if (meta.Command == "") == (meta.URL == "") {
				s.Log.Critical(diag.InvalidValue, at+" needs either a command or a url.")
				return nil, false
			}
			agent.MCP[name] = meta
		}
	}
	return agent, true
}

func (s *Context) notStatic(label string, n *ast.Node) {
	s.Log.Critical(diag.InvalidValue, label+" is not readable from source: `"+tsutil.NodeText(n)+
		"`. Write it as a literal: whoever runs the harness reads it from the meta.")
}

// wholeObject refuses an object literal with a spread or a computed key: what
// either holds cannot be read, and leaving it out of the meta would drop it
// (a `writes` among them, which is what refuses changes).
func (s *Context) wholeObject(obj *ast.Node, label string) bool {
	for _, property := range obj.AsObjectLiteralExpression().Properties.Nodes {
		if n := property.Name(); ast.IsSpreadAssignment(property) || (n != nil && ast.IsComputedPropertyName(n)) {
			s.notStatic(label, property)
			return false
		}
	}
	return true
}

// namedProperty is the value and name of a `name: value` property.
func namedProperty(property *ast.Node) (*ast.Node, string, bool) {
	if !ast.IsPropertyAssignment(property) {
		return nil, "", false
	}
	name := property.Name()
	if !ast.IsIdentifier(name) && !ast.IsStringLiteral(name) {
		return nil, "", false
	}
	return tsutil.UnwrapAs(property.Initializer()), name.Text(), true
}

// harnessProperty is the value assigned to name: nil when the property is
// absent, and not ok when it is written in a way that cannot be read.
func (s *Context) harnessProperty(obj *ast.Node, name, label string) (*ast.Node, bool) {
	for _, property := range obj.AsObjectLiteralExpression().Properties.Nodes {
		if n := property.Name(); n == nil || (!ast.IsIdentifier(n) && !ast.IsStringLiteral(n)) || n.Text() != name {
			continue
		}
		value, _, ok := namedProperty(property)
		if !ok {
			s.notStatic(label+" "+name, property)
			return nil, false
		}
		return value, true
	}
	return nil, true
}

func (s *Context) harnessString(obj *ast.Node, name, label string) (string, bool) {
	value, ok := s.harnessProperty(obj, name, label)
	if !ok || value == nil {
		return "", ok
	}
	if !ast.IsStringLiteral(value) && !ast.IsNoSubstitutionTemplateLiteral(value) {
		s.notStatic(label+" "+name, value)
		return "", false
	}
	return value.Text(), true
}

func (s *Context) harnessStrings(obj *ast.Node, name, label string) (*[]string, bool) {
	value, ok := s.harnessProperty(obj, name, label)
	if !ok || value == nil {
		return nil, ok
	}
	list, ok := literalStrings(value)
	if !ok {
		s.notStatic(label+" "+name, value)
		return nil, false
	}
	return &list, true
}

func (s *Context) harnessObject(obj *ast.Node, name, label string) (*ast.Node, bool) {
	value, ok := s.harnessProperty(obj, name, label)
	if !ok || value == nil {
		return nil, ok
	}
	if !ast.IsObjectLiteralExpression(value) {
		s.notStatic(label+" "+name, value)
		return nil, false
	}
	return value, true
}

func (s *Context) harnessStringMap(obj *ast.Node, name, label string) (map[string]string, bool) {
	value, ok := s.harnessObject(obj, name, label)
	if !ok || value == nil {
		return nil, ok
	}
	out := map[string]string{}
	for _, property := range value.AsObjectLiteralExpression().Properties.Nodes {
		entry, key, ok := namedProperty(property)
		if !ok || !ast.IsStringLiteral(entry) {
			s.notStatic(label+" "+name, property)
			return nil, false
		}
		out[key] = entry.Text()
	}
	return out, true
}

// harnessModel reads the string literal `model` of obj.
func (s *Context) harnessModel(obj *ast.Node, missing string) (string, bool) {
	model := ""
	if obj != nil {
		model = tsutil.GetPropertyValue(obj, "model").AsString()
	}
	if model == "" {
		s.Log.Critical(diag.MissingModel, missing+" readable from source. Give `model` as a string literal.")
		return "", false
	}
	return model, true
}

// objectProperty is the inline object literal assigned to name, or nil.
func objectProperty(obj *ast.Node, name string) *ast.Node {
	p := tsutil.FindPropertyAssignment(obj, name)
	if p == nil {
		return nil
	}
	if init := tsutil.UnwrapAs(p.Initializer()); ast.IsObjectLiteralExpression(init) {
		return init
	}
	return nil
}

// resolveHarnessGates reads `gates`: gate names, references to declared gates
// and gate agents, `.with({ failOn })` on such a reference, and spreads of
// const arrays of these, followed to their declarations.
func (s *Context) resolveHarnessGates(obj *ast.Node, harnessName string) ([]state.HarnessGateEntry, bool) {
	p := tsutil.FindPropertyAssignment(obj, "gates")
	if p == nil {
		s.Log.Critical(diag.InvalidValue, fmt.Sprintf("Harness '%s' has no gates. List the gates that must pass, by name or by reference.", harnessName))
		return nil, false
	}
	gates := []state.HarnessGateEntry{}
	ok := s.collectHarnessGates(p.Initializer(), harnessName, &gates, map[*ast.Node]bool{})
	return gates, ok
}

// active holds the arrays being read, so a list that spreads itself is refused
// while one spread twice is not.
func (s *Context) collectHarnessGates(list *ast.Node, harnessName string, out *[]state.HarnessGateEntry, active map[*ast.Node]bool) bool {
	arr := s.constArrayLiteral(list)
	if arr == nil || active[arr] {
		s.notStaticGates(harnessName, list)
		return false
	}
	active[arr] = true
	defer delete(active, arr)
	for _, el := range arr.Elements() {
		if ast.IsSpreadElement(el) {
			if !s.collectHarnessGates(el.Expression(), harnessName, out, active) {
				return false
			}
			continue
		}
		entry, ok := s.harnessGateEntry(el)
		if !ok {
			s.notStaticGates(harnessName, el)
			return false
		}
		*out = append(*out, entry)
	}
	return true
}

func (s *Context) notStaticGates(harnessName string, n *ast.Node) {
	s.Log.Critical(diag.InvalidValue, fmt.Sprintf("Harness '%s' lists gates that are not readable from source: `%s`. "+
		"Use a gate name, a declared gate or gate agent (optionally `.with({ failOn })`), or a spread of a const array of these.",
		harnessName, tsutil.NodeText(n)))
}

// constArrayLiteral is n when it is an inline array, or the array a const
// identifier is initialised with.
func (s *Context) constArrayLiteral(n *ast.Node) *ast.Node {
	n = tsutil.UnwrapAs(tsutil.UnwrapNonNullParens(n))
	if ast.IsArrayLiteralExpression(n) {
		return n
	}
	init := s.constInitializer(n)
	if init == nil {
		return nil
	}
	init = tsutil.UnwrapAs(init)
	if ast.IsArrayLiteralExpression(init) {
		return init
	}
	return nil
}

// constInitializer is the initializer of the const an identifier refers to.
func (s *Context) constInitializer(n *ast.Node) *ast.Node {
	if !ast.IsIdentifier(n) {
		return nil
	}
	for _, decl := range s.declsOf(n) {
		if ast.IsVariableDeclaration(decl) && decl.Initializer() != nil && ast.IsVariableDeclarationList(decl.Parent) &&
			decl.Parent.Flags&ast.NodeFlagsConst != 0 {
			return decl.Initializer()
		}
	}
	return nil
}

func (s *Context) harnessGateEntry(el *ast.Node) (state.HarnessGateEntry, bool) {
	el = tsutil.UnwrapAs(el)
	if ast.IsStringLiteral(el) {
		return state.HarnessGateEntry{Name: el.Text()}, true
	}
	if ast.IsCallExpression(el) && ast.IsPropertyAccessExpression(el.Expression()) && el.Expression().Name().Text() == "with" {
		name, ok := s.harnessGateReference(el.Expression().Expression())
		args := el.Arguments()
		if !ok || len(args) != 1 || !ast.IsObjectLiteralExpression(args[0]) || hasSpread(args[0]) {
			return state.HarnessGateEntry{}, false
		}
		failOn := tsutil.GetPropertyValue(args[0], "failOn").AsString()
		if !harnessSeverities[failOn] {
			return state.HarnessGateEntry{}, false
		}
		return state.HarnessGateEntry{Name: name, FailOn: failOn}, true
	}
	name, ok := s.harnessGateReference(el)
	return state.HarnessGateEntry{Name: name}, ok
}

func hasSpread(obj *ast.Node) bool {
	for _, property := range obj.AsObjectLiteralExpression().Properties.Nodes {
		if ast.IsSpreadAssignment(property) {
			return true
		}
	}
	return false
}

// harnessGateReference is the name of the gate or gate agent an identifier
// refers to.
func (s *Context) harnessGateReference(n *ast.Node) (string, bool) {
	init := s.constInitializer(n)
	if init == nil || !ast.IsCallExpression(init) || !ast.IsIdentifier(init.Expression()) {
		return "", false
	}
	callee := init.Expression().Text()
	if callee != harnessGateWrapper && callee != harnessGateAgentWrapper {
		return "", false
	}
	args := init.Arguments()
	if len(args) == 0 || !ast.IsObjectLiteralExpression(args[0]) {
		return "", false
	}
	name := tsutil.GetPropertyValue(args[0], "name").AsString()
	return name, name != ""
}
