package visit

import (
	"fmt"
	"slices"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/checker"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// Ports of add/add-file-extends-core-type.ts and add/add-file-with-factory.ts.

func init() {
	core := func(order int, typeName string, pick func(*state.State) *state.PathToNameAndType) {
		Register(Visitor{Name: "addFileExtendsCoreType " + typeName, Phase: PhaseSetup, Order: order,
			Visit: func(c *Context, n *ast.Node) { c.addFileExtendsCoreType(n, pick(c.State), typeName) }})
	}
	core(OrderCoreSingletonServices, "CoreSingletonServices", func(s *state.State) *state.PathToNameAndType { return &s.SingletonServicesTypeImportMap })
	core(OrderCoreServices, "CoreServices", func(s *state.State) *state.PathToNameAndType { return &s.WireServicesTypeImportMap })
	core(OrderCoreUserSession, "CoreUserSession", func(s *state.State) *state.PathToNameAndType { return &s.UserSessionTypeImportMap })
	core(OrderCoreConfig, "CoreConfig", func(s *state.State) *state.PathToNameAndType { return &s.ConfigTypeImportMap })

	factory := func(order int, typeName string, withState bool, pick func(*state.State) *state.PathToNameAndType) {
		Register(Visitor{Name: "addFileWithFactory " + typeName, Phase: PhaseSetup, Order: order,
			Visit: func(c *Context, n *ast.Node) { c.addFileWithFactory(n, pick(c.State), typeName, withState) }})
	}
	factory(OrderCreateSingletonServices, "CreateSingletonServices", true, func(s *state.State) *state.PathToNameAndType { return &s.SingletonServicesFactories })
	factory(OrderCreateWireServices, "CreateWireServices", true, func(s *state.State) *state.PathToNameAndType { return &s.WireServicesFactories })
	factory(OrderCreateConfig, "CreateConfig", false, func(s *state.State) *state.PathToNameAndType { return &s.ConfigFactories })
	factory(OrderServerLifecycle, "ServerLifecycle", false, func(s *state.State) *state.PathToNameAndType { return &s.ServerLifecycleFactories })
	Register(Visitor{Name: "checkHiddenFactory", Phase: PhaseSetup, Order: OrderCheckHiddenFactory, Visit: (*Context).checkHiddenFactory})
}

func appendNameAndType(m *state.PathToNameAndType, file string, e state.NameAndType) {
	vars, _ := m.Get(file)
	m.Set(file, append(vars, e))
}

func declarationPath(sym *ast.Symbol) *string {
	if d := tsutil.FirstDecl(sym); d != nil {
		return tsutil.StrPtr(ast.GetSourceFileOfNode(d).FileName())
	}
	return nil
}

func (s *Context) addFileExtendsCoreType(node *ast.Node, methods *state.PathToNameAndType, expected string) {
	if !ast.IsClassDeclaration(node) && !ast.IsInterfaceDeclaration(node) {
		return
	}
	fileName := ast.GetSourceFileOfNode(node).FileName()
	typeName := ""
	if node.Name() != nil {
		typeName = tsutil.NodeText(node.Name())
	}
	for _, t := range ast.GetExtendsHeritageClauseElements(node) {
		expr := t.Expression()
		if tsutil.NodeText(expr) != expected {
			continue
		}
		// Like the TS checker, the symbol of an imported name is the import
		// alias, so typePath is the file holding the import declaration.
		typePath := declarationPath(s.Checker.GetSymbolAtLocation(expr))
		if typeName == "" {
			kind := "interface"
			if ast.IsClassDeclaration(node) {
				kind = "class"
			}
			// TS throws here, which aborts inspection.
			s.Log.Error(fmt.Sprintf("Found anonymous %s extending %s in %s. Classes and interfaces that extend core types must have a name.", kind, expected, fileName))
			return
		}
		appendNameAndType(methods, fileName, state.NameAndType{Variable: typeName, Type: tsutil.StrPtr(typeName), TypePath: typePath})
		if sym := s.Checker.GetSymbolAtLocation(node.Name()); sym != nil {
			s.recordCoreTypeProperties(typeName, sym)
		}
	}
}

// recordCoreTypeProperties stands in for `typesLookup.set(typeName,
// [declaredType])`. Only the symbol is kept here: resolving the type's members
// during the sweep would create types earlier than TS does and change union
// and property order elsewhere. FinishCoreTypeProperties reads them at the end.
func (s *Context) recordCoreTypeProperties(typeName string, sym *ast.Symbol) {
	for i, e := range s.coreTypes {
		if e.name == typeName {
			s.coreTypes[i].sym = sym
			return
		}
	}
	s.coreTypes = append(s.coreTypes, coreType{typeName, sym})
}

type coreType struct {
	name string
	sym  *ast.Symbol
}

// FinishCoreTypeProperties fills state.coreTypeProperties: each core
// interface's property names, sorted — everything later readers take from
// those typesLookup entries (they test membership only). Sorted because
// typescript-go lists inherited members before own ones, TS the reverse.
func (s *Context) FinishCoreTypeProperties() {
	for _, ct := range s.coreTypes {
		props := state.Strings{}
		for _, p := range s.Checker.GetPropertiesOfType(s.Checker.GetDeclaredTypeOfSymbol(ct.sym)) {
			props = append(props, p.Name)
		}
		slices.Sort(props)
		if s.State.CoreTypeProperties == nil {
			s.State.CoreTypeProperties = state.NewRecord[state.Strings]()
		}
		s.State.CoreTypeProperties.Set(ct.name, props)
	}
}

var wrapperFactoryTypes = map[string]string{
	"pikkuConfig":            "CreateConfig",
	"pikkuAddonConfig":       "CreateConfig",
	"pikkuServices":          "CreateSingletonServices",
	"pikkuAddonServices":     "CreateSingletonServices",
	"pikkuWireServices":      "CreateWireServices",
	"pikkuAddonWireServices": "CreateWireServices",
	"pikkuServerLifecycle":   "ServerLifecycle",
}

// describeFactoryCast is how a cast around a factory call reads in PKU564:
// the form, and what to remove. ok is false for anything but a cast.
func describeFactoryCast(n *ast.Node) (form, remove string, ok bool) {
	switch {
	case ast.IsAsExpression(n):
		return "an `as` cast", "the cast", true
	case ast.IsTypeAssertion(n):
		return "a `<T>` cast", "the cast", true
	case ast.IsNonNullExpression(n):
		return "a non-null assertion (`!`)", "the `!`", true
	}
	return "", "", false
}

// isTransparentWrapper: `satisfies` and parentheses leave the value's type as
// written, so a factory inside them is read as a direct call.
func isTransparentWrapper(n *ast.Node) bool {
	return n != nil && (ast.IsSatisfiesExpression(n) || ast.IsParenthesizedExpression(n))
}

func unwrapTransparent(n *ast.Node) *ast.Node {
	for isTransparentWrapper(n) {
		n = n.Expression()
	}
	return n
}

// checkHiddenFactory ports add-file-with-factory.ts checkHiddenFactory: a
// factory call inside a cast (`as`, `<T>`, `!`) fails the build rather than
// being seen through, since the cast hides a mismatch the factory should fix.
func (s *Context) checkHiddenFactory(node *ast.Node) {
	if !ast.IsVariableDeclaration(node) || node.Initializer() == nil {
		return
	}
	inner := node.Initializer()
	form, remove, cast := "", "", false
	for inner != nil {
		if f, r, ok := describeFactoryCast(inner); ok {
			if !cast {
				form, remove, cast = f, r, true
			}
			inner = inner.Expression()
		} else if isTransparentWrapper(inner) {
			inner = inner.Expression()
		} else {
			break
		}
	}
	if !cast || inner == nil || !ast.IsCallExpression(inner) || !ast.IsIdentifier(inner.Expression()) {
		return
	}
	wrapper := inner.Expression().Text()
	if _, known := wrapperFactoryTypes[wrapper]; !known {
		return
	}
	s.Log.Critical(diag.FactoryNotADirectCall, fmt.Sprintf(
		"'%s' at %s wraps %s(...) in %s. "+
			"The inspector reads a factory only from a direct %s(...) call, so this one would not be registered and nothing it provides would exist at runtime. "+
			"Remove %s, and fix the type mismatch it hides in the factory itself.",
		tsutil.NodeText(node.Name()), s.nodePosition(node), wrapper, form, wrapper, remove))
}

func functionNodeOf(n *ast.Node) *ast.Node {
	if n != nil && (ast.IsArrowFunction(n) || ast.IsFunctionExpression(n)) {
		return n
	}
	return nil
}

// extractServicesFromFunction ports utils/extract-services.ts (services only).
func extractServicesFromFunction(fn *ast.Node) []string {
	services := []string{}
	if p := tsutil.ParamAt(fn, 0); p != nil && ast.IsObjectBindingPattern(p.Name()) {
		services = append(services, tsutil.BindingNames(p)...)
	}
	return services
}

// anyService stands for a factory whose returned keys cannot be read: any
// singleton may be replaced.
const anyService = "*"

// returnedServiceNames: every key a factory can return. Each return is read on
// its own, because the combined return type drops keys that only some branches
// add, and a declared return type can omit them.
func (s *Context) returnedServiceNames(fn *ast.Node) []string {
	if fn == nil {
		return []string{anyService}
	}
	var names []string
	var read func(expr *ast.Node)
	read = func(expr *ast.Node) {
		switch {
		case ast.IsParenthesizedExpression(expr), ast.IsAwaitExpression(expr):
			read(expr.Expression())
			return
		case ast.IsConditionalExpression(expr):
			read(expr.AsConditionalExpression().WhenTrue)
			read(expr.AsConditionalExpression().WhenFalse)
			return
		}
		t := s.unwrapPromise(s.Checker.GetTypeAtLocation(expr))
		members := []*checker.Type{t}
		if t.IsUnion() {
			members = t.Types()
		}
		for _, member := range members {
			if member.Flags()&(checker.TypeFlagsAny|checker.TypeFlagsUnknown) != 0 ||
				len(s.Checker.GetIndexInfosOfType(member)) > 0 {
				names = append(names, anyService)
				continue
			}
			for _, prop := range s.Checker.GetPropertiesOfType(member) {
				names = append(names, prop.Name)
			}
		}
	}
	body := fn.Body()
	if body == nil {
		return []string{anyService}
	}
	if !ast.IsBlock(body) {
		read(body)
		return names
	}
	var visit func(n *ast.Node) bool
	visit = func(n *ast.Node) bool {
		if ast.IsFunctionLike(n) {
			return false
		}
		if ast.IsReturnStatement(n) && n.Expression() != nil {
			read(n.Expression())
		}
		n.ForEachChild(visit)
		return false
	}
	body.ForEachChild(visit)
	return names
}

// projectServicesRead: the top-level names a pikkuServices factory destructures
// from its second parameter (`existingServices`), sorted and unique. A
// parameter that is not a destructuring pattern, or a name that is not a plain
// key, contributes nothing.
func projectServicesRead(fn *ast.Node) []string {
	names := []string{}
	param := tsutil.ParamAt(fn, 1)
	if param == nil || !ast.IsObjectBindingPattern(param.Name()) {
		return names
	}
	for _, e := range param.Name().Elements() {
		if e.AsBindingElement().DotDotDotToken != nil {
			continue
		}
		key := e.PropertyName()
		if key == nil {
			key = e.Name()
		}
		if name, ok := literalKeyName(key); ok && !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	slices.Sort(names)
	return names
}

func (s *Context) addFileWithFactory(node *ast.Node, methods *state.PathToNameAndType, expected string, withState bool) {
	if !ast.IsVariableDeclaration(node) {
		return
	}
	fileName := ast.GetSourceFileOfNode(node).FileName()
	variableName := tsutil.NodeText(node.Name())
	init := unwrapTransparent(node.Initializer())

	if init != nil && ast.IsCallExpression(init) && ast.IsIdentifier(init.Expression()) {
		wrapper := init.Expression().Text()
		if wrapperFactoryTypes[wrapper] == expected {
			appendNameAndType(methods, fileName, state.NameAndType{
				Variable: variableName, Type: tsutil.StrPtr(expected),
				TypePath: declarationPath(s.Checker.GetSymbolAtLocation(init.Expression())),
			})
			if withState && len(init.Arguments()) > 0 {
				fn := functionNodeOf(init.Arguments()[0])
				if expected == "CreateWireServices" && fn == nil {
					s.State.WireServicesReturned = append(s.State.WireServicesReturned, anyService)
				}
				if wrapper == "pikkuServices" && fn != nil {
					s.State.ProjectServicesRead = projectServicesRead(fn)
				}
				if expected == "CreateWireServices" && fn != nil {
					s.State.WireServicesMeta.Set(variableName, extractServicesFromFunction(fn))
					s.State.WireServicesReturned = append(s.State.WireServicesReturned, s.returnedServiceNames(fn)...)
				}
				if (wrapper == "pikkuAddonServices" || wrapper == "pikkuAddonWireServices") && fn != nil {
					s.State.AddonServicesFactorySeen = true
					idx := 1
					if wrapper == "pikkuAddonWireServices" {
						idx = 0
					}
					forwarded := tsutil.Dedupe(extractForwardedServices(fn, idx))
					s.State.AddonRequiredParentServices = append(s.State.AddonRequiredParentServices, forwarded...)
					isForwarded := map[string]bool{}
					for _, f := range forwarded {
						isForwarded[f] = true
					}
					for _, name := range extractReturnedServices(fn) {
						if !isForwarded[name] {
							s.State.AddonCreatedServices = append(s.State.AddonCreatedServices, name)
						}
					}
				}
			}
			return
		}
	}

	typeNode := node.Type()
	if typeNode == nil || !ast.IsTypeReferenceNode(typeNode) {
		return
	}
	typeName := typeNode.AsTypeReferenceNode().TypeName
	var ident *ast.Node
	switch {
	case ast.IsIdentifier(typeName) && typeName.Text() == expected:
		ident = typeName
	case ast.IsQualifiedName(typeName) && typeName.AsQualifiedName().Right.Text() == expected:
		ident = typeName.AsQualifiedName().Right
	default:
		return
	}
	appendNameAndType(methods, fileName, state.NameAndType{
		Variable: variableName, Type: tsutil.StrPtr(tsutil.NodeText(typeName)),
		TypePath: declarationPath(s.Checker.GetSymbolAtLocation(ident)),
	})
	if expected == "CreateWireServices" && withState {
		fn := functionNodeOf(node.Initializer())
		if fn != nil {
			s.State.WireServicesMeta.Set(variableName, extractServicesFromFunction(fn))
		}
		if node.Initializer() != nil {
			s.State.WireServicesReturned = append(s.State.WireServicesReturned, s.returnedServiceNames(fn)...)
		}
	}
}

// extractForwardedServices: the names an addon factory destructures off the
// parent's services parameter, in the parameter list or from a
// `const { … } = <param>` in the body (not descending into callbacks that
// shadow the parameter).
func extractForwardedServices(fn *ast.Node, paramIndex int) []string {
	var forwarded []string
	param := tsutil.ParamAt(fn, paramIndex)
	if param == nil {
		return forwarded
	}
	collect := func(pattern *ast.Node) {
		for _, e := range pattern.Elements() {
			if e.AsBindingElement().DotDotDotToken != nil {
				continue
			}
			pn := e.PropertyName()
			switch {
			case pn != nil && ast.IsIdentifier(pn):
				forwarded = append(forwarded, pn.Text())
			case pn == nil && ast.IsIdentifier(e.Name()):
				forwarded = append(forwarded, e.Name().Text())
			case pn != nil && ast.IsIdentifier(e.Name()):
				// propertyName that is not an identifier (string/computed):
				// TS falls back to the local name.
				forwarded = append(forwarded, e.Name().Text())
			}
		}
	}
	if ast.IsObjectBindingPattern(param.Name()) {
		collect(param.Name())
		return forwarded
	}
	if !ast.IsIdentifier(param.Name()) {
		return forwarded
	}
	paramName := param.Name().Text()
	body := fn.Body()
	if body == nil || !ast.IsBlock(body) {
		return forwarded
	}
	var bindsName func(n *ast.Node) bool
	bindsName = func(n *ast.Node) bool {
		if ast.IsIdentifier(n) {
			return n.Text() == paramName
		}
		for _, e := range n.Elements() {
			if !ast.IsOmittedExpression(e) && bindsName(e.Name()) {
				return true
			}
		}
		return false
	}
	shadows := func(n *ast.Node) bool {
		if !ast.IsFunctionLike(n) {
			return false
		}
		for _, p := range n.Parameters() {
			if bindsName(p.Name()) {
				return true
			}
		}
		return false
	}
	var visit func(n *ast.Node) bool
	visit = func(n *ast.Node) bool {
		if ast.IsVariableDeclaration(n) && ast.IsObjectBindingPattern(n.Name()) && n.Initializer() != nil &&
			ast.IsIdentifier(n.Initializer()) && n.Initializer().Text() == paramName {
			collect(n.Name())
			return false
		}
		if shadows(n) {
			return false
		}
		n.ForEachChild(visit)
		return false
	}
	body.ForEachChild(visit)
	return forwarded
}

// extractReturnedServices: property names of the object literals the factory
// returns, skipping spreads and nested functions.
func extractReturnedServices(fn *ast.Node) []string {
	var returned []string
	collect := func(e *ast.Node) {
		for ast.IsParenthesizedExpression(e) {
			e = e.Expression()
		}
		if !ast.IsObjectLiteralExpression(e) {
			return
		}
		for _, p := range e.Properties() {
			if ast.IsSpreadAssignment(p) {
				continue
			}
			if n := p.Name(); n != nil && (ast.IsIdentifier(n) || ast.IsStringLiteral(n)) {
				returned = append(returned, n.Text())
			}
		}
	}
	body := fn.Body()
	if body == nil {
		return returned
	}
	if !ast.IsBlock(body) {
		collect(body)
		return returned
	}
	var visit func(n *ast.Node) bool
	visit = func(n *ast.Node) bool {
		if ast.IsFunctionDeclaration(n) || ast.IsFunctionExpression(n) || ast.IsArrowFunction(n) {
			return false
		}
		if ast.IsReturnStatement(n) && n.Expression() != nil {
			collect(n.Expression())
		}
		n.ForEachChild(visit)
		return false
	}
	body.ForEachChild(visit)
	return returned
}
