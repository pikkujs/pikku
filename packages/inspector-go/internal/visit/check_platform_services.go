package visit

import (
	"fmt"
	"slices"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/checker"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// PKU726: an app's pikkuServices factory may hand on what the host built
// (`existingServices.<key>`), decorate it, or add services of its own. A key of
// CoreSingletonServices it constructs, fallbacks included, belongs in the
// platform layer (pikkuPlatformServices). Addon factories are not checked.

// appBuiltCoreServices are the CoreSingletonServices the app still builds.
// Every runtime hands the factory a logger, variables, secrets and (with a
// schema package installed) a schema service, filled in by the generated
// pikkuServices wrapper when the host passed none, and config is the factory's
// own first parameter. jwt has no default: its signing keys are the app's.
// messagingHost serves the app's own messages to whoever the app lets manage
// them, so no host has one to pass.
var appBuiltCoreServices = map[string]bool{
	"jwt":           true,
	"messagingHost": true,
}

type appServicesFactory struct {
	variable string
	fn       *ast.Node
}

func (s *Context) recordAppServicesFactory(variable string, fn *ast.Node) {
	s.appServicesFactories = append(s.appServicesFactories, appServicesFactory{variable, fn})
}

// coreSingletonServiceKeys: the members of CoreSingletonServices, read off the
// base of the project's own SingletonServices.
func (s *Context) coreSingletonServiceKeys() map[string]bool {
	singleton := s.resolveCoreType(s.State.SingletonServicesTypeImportMap)
	if singleton == nil {
		return nil
	}
	var find func(t *checker.Type, depth int) *checker.Type
	find = func(t *checker.Type, depth int) *checker.Type {
		if depth > 8 || t.Flags()&checker.TypeFlagsObject == 0 {
			return nil
		}
		for _, base := range s.Checker.GetBaseTypes(t) {
			if sym := base.Symbol(); sym != nil && sym.Name == "CoreSingletonServices" {
				return base
			}
			if found := find(base, depth+1); found != nil {
				return found
			}
		}
		return nil
	}
	core := find(singleton, 0)
	if core == nil {
		return nil
	}
	keys := map[string]bool{}
	for _, p := range s.Checker.GetPropertiesOfType(core) {
		keys[p.Name] = true
	}
	return keys
}

// CheckPlatformServices reports PKU726 for every app factory recorded in the
// setup sweep. It runs once the core types are known.
func (s *Context) CheckPlatformServices() {
	if s.Options.IsAddon || len(s.appServicesFactories) == 0 {
		return
	}
	keys := s.coreSingletonServiceKeys()
	if keys == nil {
		return
	}
	for _, f := range s.appServicesFactories {
		s.checkAppServicesFactory(f, keys)
	}
}

func (s *Context) checkAppServicesFactory(f appServicesFactory, keys map[string]bool) {
	pv := &provenance{s: s, fn: f.fn, config: tsutil.ParamAt(f.fn, 0), existing: tsutil.ParamAt(f.fn, 1)}
	for _, obj := range returnedObjectLiterals(f.fn) {
		for _, p := range obj.Properties() {
			if ast.IsSpreadAssignment(p) {
				continue
			}
			name := p.Name()
			if name == nil || !(ast.IsIdentifier(name) || ast.IsStringLiteral(name)) {
				continue
			}
			key := name.Text()
			if !keys[key] || appBuiltCoreServices[key] {
				continue
			}
			var value *ast.Node
			var r origin
			switch {
			case ast.IsPropertyAssignment(p):
				value = p.Initializer()
				r = pv.classify(value)
			case ast.IsShorthandPropertyAssignment(p):
				sym := s.Checker.GetShorthandAssignmentValueSymbol(p)
				value = name
				if decl := tsutil.FirstDecl(sym); decl != nil && ast.IsVariableDeclaration(decl) && decl.Initializer() != nil {
					value = decl.Initializer()
				}
				r = pv.symbolOrigin(sym)
			default:
				value = p
			}
			if r.passThrough(key) {
				continue
			}
			if key == "config" {
				s.Log.Diagnostic(diag.Error, diag.CoreServiceNotFromPlatform, fmt.Sprintf(
					"'%s' at %s returns 'config' as `%s`, which the app builds. The runtime built the config with createConfig and passes it as the factory's first parameter: return that parameter (`config`), and put anything else in createConfig.",
					f.variable, s.nodePosition(p), snippet(value)))
				continue
			}
			s.Log.Diagnostic(diag.Error, diag.CoreServiceNotFromPlatform, fmt.Sprintf(
				"'%s' at %s returns '%s' as `%s`, which the app builds. '%s' is a CoreSingletonServices interface, so it comes from the platform layer (a pikkuPlatformServices module the host passes), never from pikkuServices, and that holds for a fallback (`existingServices.%s ?? new ...`) too. "+
					"Return the host's own (`%s: existingServices.%s`), or %s, and move the construction into a platform services module.",
				f.variable, s.nodePosition(p), key, snippet(value), key, key, key, key, keepHint(key)))
		}
	}
}

func keepHint(key string) string {
	if key == "messaging" {
		return "add to it (`{ ...existingServices.messaging, ...registry }`)"
	}
	return "wrap it (`new Wrapper(existingServices." + key + ")`)"
}

func snippet(n *ast.Node) string {
	text := []rune(tsutil.CollapseWhitespace(tsutil.NodeText(n)))
	if len(text) > 100 {
		return string(text[:97]) + "..."
	}
	return string(text)
}

// returnedObjectLiterals: the object literals the factory returns, with the
// ones spread into them (`...(cond ? { key: value } : {})`), not descending
// into nested functions.
func returnedObjectLiterals(fn *ast.Node) []*ast.Node {
	var out []*ast.Node
	var collect func(e *ast.Node)
	collect = func(e *ast.Node) {
		e = ast.SkipOuterExpressions(e, ast.OEKAll)
		switch {
		case ast.IsObjectLiteralExpression(e):
			out = append(out, e)
			for _, p := range e.Properties() {
				if ast.IsSpreadAssignment(p) {
					collect(p.Expression())
				}
			}
		case ast.IsConditionalExpression(e):
			collect(e.AsConditionalExpression().WhenTrue)
			collect(e.AsConditionalExpression().WhenFalse)
		case ast.IsBinaryExpression(e):
			switch e.AsBinaryExpression().OperatorToken.Kind {
			case ast.KindAmpersandAmpersandToken, ast.KindQuestionQuestionToken, ast.KindBarBarToken:
				collect(e.AsBinaryExpression().Left)
				collect(e.AsBinaryExpression().Right)
			}
		}
	}
	body := fn.Body()
	if body == nil {
		return out
	}
	if !ast.IsBlock(body) {
		collect(body)
		return out
	}
	var visit func(n *ast.Node) bool
	visit = func(n *ast.Node) bool {
		if ast.IsFunctionDeclaration(n) || ast.IsFunctionExpression(n) || ast.IsArrowFunction(n) || ast.IsClassLike(n) {
			return false
		}
		if ast.IsReturnStatement(n) && n.Expression() != nil {
			collect(n.Expression())
		}
		n.ForEachChild(visit)
		return false
	}
	body.ForEachChild(visit)
	return out
}

// origin is where a value comes from. ok: nothing in it is built by the app,
// apart from wrappers. root: it is the factory's existingServices object
// itself. keys: the existingServices members it can be. wraps: one entry per
// wrapper it can be, each the keys that wrapper was handed; the value passes
// for a key only when every wrapper wraps that key's own service.
type origin struct {
	ok    bool
	root  bool
	keys  []string
	wraps [][]string
}

var built = origin{}

func (o origin) passThrough(key string) bool {
	if !o.ok || o.root {
		return false
	}
	for _, w := range o.wraps {
		if !slices.Contains(w, key) {
			return false
		}
	}
	return true
}

func merge(a, b origin) origin {
	if !a.ok || !b.ok {
		return built
	}
	return origin{
		ok:    true,
		root:  a.root && b.root,
		keys:  append(slices.Clone(a.keys), b.keys...),
		wraps: append(slices.Clone(a.wraps), b.wraps...),
	}
}

type provenance struct {
	s        *Context
	fn       *ast.Node
	config   *ast.Node
	existing *ast.Node
	visiting map[*ast.Symbol]bool
}

func (p *provenance) within(n *ast.Node) bool {
	for c := n; c != nil; c = c.Parent {
		if c == p.fn {
			return true
		}
	}
	return false
}

func (p *provenance) classify(e *ast.Node) origin {
	if e == nil {
		return origin{ok: true}
	}
	e = ast.SkipOuterExpressions(e, ast.OEKAll)
	switch {
	case e.Kind == ast.KindNullKeyword, ast.IsVoidExpression(e):
		return origin{ok: true}
	case ast.IsIdentifier(e):
		if e.Text() == "undefined" {
			return origin{ok: true}
		}
		return p.symbolOrigin(p.s.Checker.GetSymbolAtLocation(e))
	case ast.IsPropertyAccessExpression(e):
		obj := p.classify(e.Expression())
		if !obj.ok {
			return built
		}
		if obj.root {
			return origin{ok: true, keys: []string{e.Name().Text()}}
		}
		return origin{ok: true, wraps: obj.wraps}
	case ast.IsElementAccessExpression(e):
		obj := p.classify(e.Expression())
		if !obj.ok {
			return built
		}
		arg := e.AsElementAccessExpression().ArgumentExpression
		if obj.root && arg != nil && ast.IsStringLiteralLike(arg) {
			return origin{ok: true, keys: []string{arg.Text()}}
		}
		return origin{ok: true, wraps: obj.wraps}
	case ast.IsBinaryExpression(e):
		b := e.AsBinaryExpression()
		switch b.OperatorToken.Kind {
		case ast.KindQuestionQuestionToken, ast.KindBarBarToken:
			left := p.classify(b.Left)
			right := b.Right
			// `existingServices ?? {}` is still the host's object.
			if left.ok && left.root {
				if r := ast.SkipOuterExpressions(right, ast.OEKAll); ast.IsObjectLiteralExpression(r) && len(r.Properties()) == 0 {
					return left
				}
			}
			return merge(left, p.classify(right))
		case ast.KindAmpersandAmpersandToken:
			return p.classify(b.Right)
		}
		return built
	case ast.IsConditionalExpression(e):
		c := e.AsConditionalExpression()
		return merge(p.classify(c.WhenTrue), p.classify(c.WhenFalse))
	case ast.IsNewExpression(e), ast.IsCallExpression(e):
		return p.decorator(e)
	case ast.IsAwaitExpression(e):
		return p.classify(e.Expression())
	case ast.IsObjectLiteralExpression(e):
		return p.extension(e)
	}
	return built
}

// extension: an object literal that spreads the host's own messaging
// (`{ ...existingServices.messaging, ...registry }`) adds to it. Only messaging:
// it is a plain record of providers, where the other services can be classes,
// whose methods a spread drops.
func (p *provenance) extension(e *ast.Node) origin {
	const key = "messaging"
	for _, prop := range e.Properties() {
		if !ast.IsSpreadAssignment(prop) {
			continue
		}
		if r := p.classify(withoutEmptyObject(prop.Expression())); r.passThrough(key) && slices.Contains(r.keys, key) {
			return origin{ok: true, keys: []string{key}, wraps: [][]string{{key}}}
		}
	}
	return built
}

// withoutEmptyObject: `x` for `x ?? {}`, `x || {}` and `c ? x : {}`. Spreading
// an empty object adds nothing.
func withoutEmptyObject(e *ast.Node) *ast.Node {
	empty := func(n *ast.Node) bool {
		n = ast.SkipOuterExpressions(n, ast.OEKAll)
		return ast.IsObjectLiteralExpression(n) && len(n.Properties()) == 0
	}
	e = ast.SkipOuterExpressions(e, ast.OEKAll)
	switch {
	case ast.IsBinaryExpression(e):
		b := e.AsBinaryExpression()
		switch b.OperatorToken.Kind {
		case ast.KindQuestionQuestionToken, ast.KindBarBarToken:
			if empty(b.Right) {
				return b.Left
			}
		}
	case ast.IsConditionalExpression(e):
		c := e.AsConditionalExpression()
		if empty(c.WhenFalse) {
			return c.WhenTrue
		}
		if empty(c.WhenTrue) {
			return c.WhenFalse
		}
	}
	return e
}

// decorator: a call or `new` that takes the host's own service for a key
// (directly, or as a property of an object argument) wraps that service.
func (p *provenance) decorator(e *ast.Node) origin {
	var keys []string
	consider := func(r origin) {
		if r.ok && !r.root {
			keys = append(keys, r.keys...)
		}
	}
	for _, arg := range e.Arguments() {
		inner := ast.SkipOuterExpressions(arg, ast.OEKAll)
		if ast.IsObjectLiteralExpression(inner) {
			for _, prop := range inner.Properties() {
				switch {
				case ast.IsPropertyAssignment(prop):
					consider(p.classify(prop.Initializer()))
				case ast.IsShorthandPropertyAssignment(prop):
					consider(p.symbolOrigin(p.s.Checker.GetShorthandAssignmentValueSymbol(prop)))
				}
			}
			continue
		}
		consider(p.classify(arg))
	}
	if len(keys) == 0 {
		return built
	}
	return origin{ok: true, keys: keys, wraps: [][]string{keys}}
}

// symbolOrigin follows a name to where it is bound: the factory's own
// parameters, a destructuring of existingServices, or a variable declared in
// the factory (with every later assignment to it). Anything bound outside the
// factory, an import included, is the app's own.
func (p *provenance) symbolOrigin(sym *ast.Symbol) origin {
	decl := tsutil.FirstDecl(sym)
	if decl == nil {
		return built
	}
	if p.visiting == nil {
		p.visiting = map[*ast.Symbol]bool{}
	}
	if p.visiting[sym] {
		return origin{ok: true}
	}
	p.visiting[sym] = true
	defer delete(p.visiting, sym)

	switch {
	case decl.Kind == ast.KindParameter:
		switch decl {
		case p.existing:
			return origin{ok: true, root: true}
		case p.config:
			return origin{ok: true}
		}
		return built
	case ast.IsBindingElement(decl):
		return p.bindingOrigin(decl)
	case ast.IsVariableDeclaration(decl) && p.within(decl):
		r := p.classify(decl.Initializer())
		if ast.GetCombinedNodeFlags(decl)&ast.NodeFlagsConst == 0 {
			for _, assigned := range p.assignmentsTo(sym) {
				r = merge(r, p.classify(assigned))
			}
		}
		return r
	}
	return built
}

// bindingOrigin: a name destructured from existingServices (in the parameter
// list or from a local holding it) is that member of it.
func (p *provenance) bindingOrigin(element *ast.Node) origin {
	top := element
	for top.Parent != nil && (ast.IsBindingElement(top.Parent) || ast.IsObjectBindingPattern(top.Parent) || ast.IsArrayBindingPattern(top.Parent)) {
		top = top.Parent
	}
	owner := top.Parent
	var source origin
	switch {
	case owner == nil:
		return built
	case owner == p.existing:
		source = origin{ok: true, root: true}
	case ast.IsVariableDeclaration(owner) && p.within(owner):
		source = p.classify(owner.Initializer())
	default:
		return built
	}
	if !source.ok {
		return built
	}
	if source.root && ast.IsObjectBindingPattern(element.Parent) && element.Parent.Parent == owner {
		key := element.PropertyName()
		if key == nil {
			key = element.Name()
		}
		if name, ok := literalKeyName(key); ok {
			return origin{ok: true, keys: []string{name}}
		}
	}
	return origin{ok: true, wraps: source.wraps}
}

// assignmentsTo: the right-hand sides of every assignment to sym inside the
// factory, compound `??=` and `||=` included.
func (p *provenance) assignmentsTo(sym *ast.Symbol) []*ast.Node {
	var out []*ast.Node
	var visit func(n *ast.Node) bool
	visit = func(n *ast.Node) bool {
		if ast.IsBinaryExpression(n) {
			b := n.AsBinaryExpression()
			if ast.IsAssignmentOperator(b.OperatorToken.Kind) && ast.IsIdentifier(b.Left) &&
				p.s.Checker.GetSymbolAtLocation(b.Left) == sym {
				out = append(out, b.Right)
			}
		}
		n.ForEachChild(visit)
		return false
	}
	if body := p.fn.Body(); body != nil {
		body.ForEachChild(visit)
	}
	return out
}
