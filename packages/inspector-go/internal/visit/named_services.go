package visit

import (
	"fmt"
	"slices"

	"github.com/microsoft/typescript-go/shim/ast"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

func init() {
	Register(Visitor{Name: "addNamedServices", Phase: PhaseSetup, Order: OrderAddNamedServices, Visit: (*Context).addNamedServices})
}

func (s *Context) addNamedServices(node *ast.Node) {
	if s.Options.SetupOnly {
		s.addSetupMessaging(node)
	}
	if !ast.IsVariableDeclaration(node) {
		return
	}
	service := "graph"
	call, local := s.definerDeclaration(node, "defineGraph")
	if call == nil {
		service = "timeSeries"
		call, local = s.definerDeclaration(node, "defineTimeSeries")
	}
	if call == nil || len(call.Arguments()) == 0 {
		return
	}
	obj := call.Arguments()[0]
	if !ast.IsObjectLiteralExpression(obj) {
		return
	}
	variable, ok := s.moduleExportedName(node, local)
	if !ok {
		return
	}
	name, ok := literalStringProperty(obj, "name")
	if !ok || name == "" {
		s.Log.Critical(diag.NonLiteralWireName, fmt.Sprintf("Named service '%s' needs a literal name.", variable))
		return
	}
	s.State.NamedServices = append(s.State.NamedServices, state.NamedService{Service: service, Name: name, File: ast.GetSourceFileOfNode(node).FileName(), Variable: variable})
}

// addSetupMessaging names the messaging providers for a setup only pass, which
// writes the function and setup types and never gets to addMessaging.
func (s *Context) addSetupMessaging(node *ast.Node) {
	obj := wiringCall(node, "wireMessaging")
	if obj == nil || s.getCommonWireMetaData(obj).disabled {
		return
	}
	has := func(name string) bool { return s.getPropertyAssignmentInitializer(obj, name, true) != nil }
	name := tsutil.GetPropertyValue(obj, "name").AsString()
	if name != "" && (has("provider") || has("adapter") && !has("func")) {
		s.namedMessaging(node, name)
	}
}

func (s *Context) namedMessaging(node *ast.Node, name string) bool {
	decl := node.Parent
	if decl == nil || !ast.IsVariableDeclaration(decl) || !ast.IsIdentifier(decl.Name()) {
		return false
	}
	variable, ok := s.moduleExportedName(decl, decl.Name())
	if !ok {
		return false
	}
	s.State.NamedServices = append(s.State.NamedServices, state.NamedService{Service: "messaging", Name: name, File: ast.GetSourceFileOfNode(node).FileName(), Variable: variable})
	return true
}

func namedRegistry(name string) bool {
	return name == "graph" || name == "messaging" || name == "timeSeries"
}

// A binding carries either the services parameter (empty string), or a registry.
// Follow declaration identity so a local with the same spelling is unrelated.
func (s *Context) collectNamedServices(id string, fn, config *ast.Node, services *ServicesMeta) {
	p := tsutil.ParamAt(fn, 0)
	if p == nil || fn.Body() == nil {
		return
	}
	var dynamic []string
	if config != nil {
		dynamic, _ = tsutil.GetArrayPropertyValue(config, "dynamicServices")
	}
	seen := map[[2]string]bool{}
	record := func(service, name string) {
		if !slices.Contains(services.Services, service) {
			services.Services = append(services.Services, service)
		}
		if slices.Contains(dynamic, service) {
			name = "*"
		}
		k := [2]string{service, name}
		if seen[k] {
			return
		}
		seen[k] = true
		if name == "" || name == "*" && !slices.Contains(dynamic, service) {
			s.Log.Critical(diag.DynamicNamedService, fmt.Sprintf("Function '%s' uses '%s' dynamically. Select a literal provider or declare dynamicServices: ['%s'] on this function to include every provider.", id, service, service))
			return
		}
		s.State.NamedServices = append(s.State.NamedServices, state.NamedService{Service: service, Name: name, FuncID: id})
	}
	bindings := map[*ast.Node]string{}
	names := map[string]bool{}
	var bind func(*ast.Node, string)
	bind = func(decl *ast.Node, service string) {
		pattern := decl.Name()
		if ast.IsIdentifier(pattern) {
			bindings[decl] = service
			names[pattern.Text()] = true
			return
		}
		if !ast.IsObjectBindingPattern(pattern) {
			if service != "" {
				record(service, "")
			}
			return
		}
		for _, e := range pattern.Elements() {
			key := e.PropertyName()
			if key == nil {
				key = e.Name()
			}
			name := ""
			if e.AsBindingElement().DotDotDotToken == nil && (ast.IsIdentifier(key) || ast.IsStringLiteral(key)) {
				name = key.Text()
			}
			if service != "" {
				record(service, name)
			} else if namedRegistry(name) {
				bind(e, name)
			}
		}
	}
	bind(p, "")
	if len(bindings) == 0 {
		return
	}
	var read func(*ast.Node, string)
	read = func(n *ast.Node, service string) {
		parent := n.Parent
		for parent != nil && (ast.IsParenthesizedExpression(parent) || ast.IsNonNullExpression(parent) || ast.IsAsExpression(parent) || ast.IsSatisfiesExpression(parent)) {
			n = parent
			parent = n.Parent
		}
		if parent != nil && ast.IsVariableDeclaration(parent) && parent.Initializer() == n {
			bind(parent, service)
			return
		}
		name := ""
		if parent != nil && ast.IsPropertyAccessExpression(parent) && parent.Expression() == n {
			name = parent.Name().Text()
		} else if parent != nil && ast.IsElementAccessExpression(parent) && parent.Expression() == n {
			arg := parent.AsElementAccessExpression().ArgumentExpression
			if ast.IsStringLiteral(arg) || ast.IsNoSubstitutionTemplateLiteral(arg) {
				name = arg.Text()
			}
		}
		if service != "" {
			record(service, name)
		} else if namedRegistry(name) {
			read(parent, name)
		}
	}
	visit := func(n *ast.Node) {
		if !ast.IsIdentifier(n) || !names[n.Text()] {
			return
		}
		for _, d := range s.declsOf(n) {
			if service, ok := bindings[d]; ok && d.Name() != n {
				read(n, service)
				return
			}
		}
	}
	visit(fn.Body())
	tsutil.Walk(fn.Body(), visit)
}
