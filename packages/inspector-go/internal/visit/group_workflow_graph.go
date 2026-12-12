package visit

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"

	"github.com/microsoft/typescript-go/shim/ast"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// Port of add/add-workflow-graph.ts.

func init() {
	Register(Visitor{Name: "addWorkflowGraph", Phase: PhaseRoutes, Order: OrderAddWorkflowGraph, Visit: (*Context).addWorkflowGraph})
}

var templateRefPattern = regexp.MustCompile(`\$(\d+)`)

// graphOptionKeys are the only keys a node's config may carry.
const graphOptionKeys = "next, recover, compensate, input, forEach, mode, retries, retryDelay, notes"

// graphProblems collects everything the extractor cannot represent. A graph
// the compiler cannot convert fails the build (PKU646) rather than losing the
// part it could not read.
type graphProblems struct {
	lines []string
	node  string
	key   string
}

func (g *graphProblems) at(node, key string) { g.node, g.key = node, key }

func (g *graphProblems) add(msg string) {
	var where []string
	if g.node != "" {
		where = append(where, "node '"+g.node+"'")
	}
	if g.key != "" {
		where = append(where, "key '"+g.key+"'")
	}
	prefix := "graph"
	if len(where) > 0 {
		prefix = strings.Join(where, ", ")
	}
	g.lines = append(g.lines, "- "+prefix+": "+msg)
}

// graphTopLevelKeys are the keys the pikkuWorkflowGraph argument may carry
// (PikkuWorkflowGraphConfig).
const graphTopLevelKeys = "name, description, tags, notes, expose, auth, disabled, nodes, config"

const (
	graphEntryUnreadable = "an entry is a spread, shorthand or method and cannot be read; write it as `key: value`"
	graphKeyUnreadable   = "a key is not an identifier, a string literal or a computed string; write it as a plain name"
)

// graphEntryKey reads the key of a property assignment, reporting an entry or
// key it cannot read.
func graphEntryKey(p *ast.Node, g *graphProblems) (string, bool) {
	if !ast.IsPropertyAssignment(p) {
		g.add(graphEntryUnreadable)
		return "", false
	}
	key, ok := graphPropKey(p)
	if !ok || key == "" {
		g.add(graphKeyUnreadable)
		return "", false
	}
	return key, true
}

func unwrapAsParen(n *ast.Node) *ast.Node {
	for ast.IsAsExpression(n) || ast.IsParenthesizedExpression(n) {
		n = n.Expression()
	}
	return n
}

// graphPropKey is an identifier or string-literal property name, or "". A
// computed name holding a plain string (`['send welcome']`) is the same key
// as the quoted form.
func graphPropKey(p *ast.Node) (string, bool) {
	name := p.Name()
	if ast.IsIdentifier(name) || ast.IsStringLiteral(name) {
		return name.Text(), true
	}
	if ast.IsComputedPropertyName(name) {
		if e := name.Expression(); ast.IsStringLiteral(e) || ast.IsNoSubstitutionTemplateLiteral(e) {
			return e.Text(), true
		}
	}
	return "", false
}

func stringArg(args []*ast.Node, i int) any {
	if len(args) > i && ast.IsStringLiteral(args[i]) {
		return args[i].Text()
	}
	return jsUndefined
}

// extractGraphAstValue is add-workflow-graph.ts extractAstValue; it returns
// jsUndefined for anything it cannot read.
func extractGraphAstValue(expr *ast.Node, refParam string, templateParam, itemParam string, g *graphProblems) any {
	expr = unwrapAsParen(expr)
	if v, ok := literalScalar(expr); ok {
		return v
	}
	if ast.IsCallExpression(expr) && ast.IsIdentifier(expr.Expression()) {
		callee := expr.Expression().Text()
		args := expr.Arguments()
		switch {
		case callee == refParam:
			nodeID := "unknown"
			if len(args) > 0 && ast.IsStringLiteral(args[0]) {
				nodeID = args[0].Text()
			} else {
				g.add("the node id passed to " + callee + "(...) is not a string literal")
			}
			return newObj("$ref", nodeID, "path", stringArg(args, 1))
		case itemParam != "" && callee == itemParam:
			return newObj("$ref", "$item", "path", stringArg(args, 0))
		case templateParam != "" && callee == templateParam:
			templateStr := ""
			if len(args) > 0 && ast.IsStringLiteral(args[0]) {
				templateStr = args[0].Text()
			} else {
				g.add("the template passed to " + callee + "(...) is not a string literal")
			}
			var refs []*jsObj
			if len(args) > 1 && ast.IsArrayLiteralExpression(args[1]) {
				for _, el := range args[1].Elements() {
					v := extractGraphAstValue(el, refParam, templateParam, itemParam, g)
					if o, ok := v.(*jsObj); ok {
						if _, has := o.rec.Get("$ref"); has {
							refs = append(refs, o)
							continue
						}
					}
					if !isUndefined(v) {
						g.add("a " + callee + "(...) argument is not a " + refParam + "(...) reference")
					}
				}
			}
			parts := []string{}
			exprs := []*jsObj{}
			last := 0
			for _, m := range templateRefPattern.FindAllStringSubmatchIndex(templateStr, -1) {
				parts = append(parts, templateStr[last:m[0]])
				idx, _ := strconv.Atoi(templateStr[m[2]:m[3]])
				if idx < len(refs) {
					exprs = append(exprs, refs[idx])
				} else {
					g.add("the template placeholder $" + templateStr[m[2]:m[3]] + " has no matching argument; pass one " + refParam + "(...) per placeholder")
					exprs = append(exprs, newObj("$ref", "unknown"))
				}
				last = m[1]
			}
			parts = append(parts, templateStr[last:])
			return newObj("$template", newObj("parts", parts, "expressions", exprs))
		}
	}
	if ast.IsArrayLiteralExpression(expr) {
		vals := []any{}
		base := g.key
		for i, el := range expr.Elements() {
			g.key = base + "[" + strconv.Itoa(i) + "]"
			vals = append(vals, extractGraphAstValue(el, refParam, templateParam, itemParam, g))
		}
		g.key = base
		return vals
	}
	if ast.IsObjectLiteralExpression(expr) {
		obj := newObj()
		base := g.key
		for _, p := range expr.Properties() {
			key, ok := graphEntryKey(p, g)
			if !ok {
				continue
			}
			g.key = base + "." + key
			obj.Set(key, extractGraphAstValue(p.Initializer(), refParam, templateParam, itemParam, g))
		}
		g.key = base
		return obj
	}
	if ast.IsPrefixUnaryExpression(expr) {
		pu := expr.AsPrefixUnaryExpression()
		if pu.Operator == ast.KindMinusToken && ast.IsNumericLiteral(pu.Operand) {
			return -jsNumber(pu.Operand.Text())
		}
	}
	g.add("the value is not a literal or a ref(...), template(...) or item(...) call, so it cannot be compiled")
	return jsUndefined
}

func paramName(fn *ast.Node, i int) (string, bool) {
	params := fn.Parameters()
	if len(params) > i && ast.IsIdentifier(params[i].Name()) {
		return params[i].Name().Text(), true
	}
	return "", false
}

func extractGraphInputMapping(n *ast.Node, g *graphProblems) *jsObj {
	input := newObj()
	if !ast.IsArrowFunction(n) {
		g.add("input must be an arrow function returning an object, e.g. (ref) => ({ id: ref('a', 'id') })")
		return input
	}
	var bodyObj *ast.Node
	body := n.Body()
	switch {
	case ast.IsObjectLiteralExpression(body):
		bodyObj = body
	case ast.IsParenthesizedExpression(body):
		if ast.IsObjectLiteralExpression(body.Expression()) {
			bodyObj = body.Expression()
		}
	case ast.IsBlock(body):
		for _, st := range body.Statements() {
			if ast.IsReturnStatement(st) && st.Expression() != nil && ast.IsObjectLiteralExpression(st.Expression()) {
				bodyObj = st.Expression()
			}
		}
	}
	if bodyObj == nil {
		g.add("the input arrow function must return an object literal")
		return input
	}
	refParam, ok := paramName(n, 0)
	if !ok {
		refParam = "ref"
	}
	templateParam, ok := paramName(n, 1)
	if !ok {
		templateParam = "template"
	}
	itemParam, _ := paramName(n, 2)
	for _, p := range bodyObj.Properties() {
		key, ok := graphEntryKey(p, g)
		if !ok {
			continue
		}
		g.key = "input." + key
		if v := extractGraphAstValue(p.Initializer(), refParam, templateParam, itemParam, g); !isUndefined(v) {
			input.Set(key, v)
		}
	}
	g.key = "input"
	return input
}

func extractForEachConfig(n *ast.Node, g *graphProblems) any {
	n = unwrapAsParen(n)
	if ast.IsStringLiteral(n) {
		return newObj("$ref", n.Text())
	}
	if ast.IsArrowFunction(n) {
		refParam, ok := paramName(n, 0)
		if !ok {
			refParam = "ref"
		}
		body := n.Body()
		if ast.IsBlock(body) {
			for _, st := range body.Statements() {
				if ast.IsReturnStatement(st) && st.Expression() != nil {
					body = st.Expression()
				}
			}
		}
		if !ast.IsExpression(body) {
			g.add("forEach must return a ref(...) to an array")
			return jsUndefined
		}
		before := len(g.lines)
		if o, ok := extractGraphAstValue(body, refParam, "", "", g).(*jsObj); ok {
			if _, isStr := o.Str("$ref"); isStr {
				return o
			}
		}
		if len(g.lines) == before {
			g.add("forEach must return a ref(...) to an array")
		}
		return jsUndefined
	}
	g.add("forEach must be a node id string or an arrow function returning a ref(...), e.g. (ref) => ref('a', 'items')")
	return jsUndefined
}

func stringLiterals(arr *ast.Node) []string {
	out := []string{}
	for _, el := range arr.Elements() {
		if ast.IsStringLiteral(el) {
			out = append(out, el.Text())
		}
	}
	return out
}

// checkedStringLiterals is stringLiterals for a node-id list: an entry that is
// not a string literal is a problem rather than dropped.
func checkedStringLiterals(arr *ast.Node, g *graphProblems) []string {
	for _, el := range arr.Elements() {
		if !ast.IsStringLiteral(el) {
			g.add("every entry of a node id list must be a string literal")
			break
		}
	}
	return stringLiterals(arr)
}

func extractNextConfig(n *ast.Node, g *graphProblems) any {
	n = unwrapAsParen(n)
	switch {
	case ast.IsStringLiteral(n):
		return n.Text()
	case ast.IsArrayLiteralExpression(n):
		return checkedStringLiterals(n, g)
	case ast.IsObjectLiteralExpression(n):
		res := newObj()
		for _, p := range n.Properties() {
			key, ok := graphEntryKey(p, g)
			if !ok {
				continue
			}
			init := p.Initializer()
			if ast.IsStringLiteral(init) {
				res.Set(key, init.Text())
			} else if ast.IsArrayLiteralExpression(init) {
				res.Set(key, checkedStringLiterals(init, g))
			} else {
				g.add("the target for '" + key + "' must be a node id string or an array of node id strings")
			}
		}
		return res
	}
	g.add("the value must be a node id string, an array of node id strings, or an object of branch to node ids")
	return jsUndefined
}

func computeEntryNodeIds(nodes *jsObj) []string {
	incoming := map[string]bool{}
	addTargets := func(v any) {
		switch t := v.(type) {
		case string:
			incoming[t] = true
		case []string:
			for _, x := range t {
				incoming[x] = true
			}
		}
	}
	keys := nodes.rec.Keys()
	for _, k := range keys {
		node := nodes.Get(k).(*jsObj)
		next := node.Get("next")
		switch t := next.(type) {
		case string:
			if t != "" {
				incoming[t] = true
			}
		case []string:
			addTargets(t)
		case *jsObj:
			for _, nk := range t.rec.Keys() {
				addTargets(t.Get(nk))
			}
		}
		// A recover target runs because another node failed: it is reached
		// by recovery, never an entry. 'ignore' names no node.
		switch t := node.Get("recover").(type) {
		case string:
			if t != "" && t != "ignore" {
				incoming[t] = true
			}
		case []string:
			addTargets(t)
		}
	}
	out := []string{}
	for _, k := range keys {
		if !incoming[k] {
			out = append(out, k)
		}
	}
	return out
}

func (s *Context) addWorkflowGraph(node *ast.Node) {
	if !ast.IsCallExpression(node) || !ast.IsIdentifier(node.Expression()) || node.Expression().Text() != "pikkuWorkflowGraph" {
		return
	}
	args := node.Arguments()
	if len(args) == 0 {
		s.Log.Critical(diag.MissingFunc, "pikkuWorkflowGraph requires an argument")
		return
	}
	firstArg := args[0]
	if !ast.IsObjectLiteralExpression(firstArg) {
		s.Log.Critical(diag.MissingFunc, "pikkuWorkflowGraph requires an object argument")
		return
	}

	var name, exportedName string
	var description, tags, notes, expose, auth any = jsUndefined, jsUndefined, jsUndefined, jsUndefined, jsUndefined
	var disabled bool
	var nodesNode, configNode *ast.Node
	g := &graphProblems{}
	g.at("", "")
	for _, p := range firstArg.Properties() {
		if !ast.IsPropertyAssignment(p) || !ast.IsIdentifier(p.Name()) {
			g.add("a property of the pikkuWorkflowGraph argument is a spread, shorthand, method or non-identifier key and cannot be read; write it as `name: value`")
			continue
		}
		init := p.Initializer()
		switch p.Name().Text() {
		case "name":
			v, err := s.extractStringLiteral(init)
			if err != nil {
				g.add("name must be a string literal")
			}
			name = v
		case "description":
			if v, err := s.extractStringLiteral(init); err == nil {
				description = v
			}
		case "disabled":
			if init.Kind == ast.KindTrueKeyword {
				disabled = true
			}
		case "expose":
			expose = propValueToJS(tsutil.GetPropertyValue(firstArg, "expose"))
		case "auth":
			auth = propValueToJS(tsutil.GetPropertyValue(firstArg, "auth"))
		case "tags":
			if ast.IsArrayLiteralExpression(init) {
				tags = stringLiterals(init)
			}
		case "notes":
			if ast.IsArrayLiteralExpression(init) {
				notes = stringLiterals(init)
			}
		case "nodes":
			if ast.IsObjectLiteralExpression(init) {
				nodesNode = init
			} else {
				g.at("", "nodes")
				g.add("nodes must be an object literal of node id to function name")
				g.at("", "")
			}
		case "config":
			if ast.IsObjectLiteralExpression(init) {
				configNode = init
			} else {
				g.at("", "config")
				g.add("config must be an object literal of node id to node options")
				g.at("", "")
			}
		default:
			g.add("unknown key '" + p.Name().Text() + "'; the keys are " + graphTopLevelKeys)
		}
	}
	if parent := node.Parent; parent != nil && ast.IsVariableDeclaration(parent) && ast.IsIdentifier(parent.Name()) {
		exportedName = parent.Name().Text()
	}
	workflowName := name
	if workflowName == "" {
		workflowName = exportedName
	}
	if workflowName == "" {
		s.Log.Critical(diag.MissingName, "pikkuWorkflowGraph requires a name property or exported variable name")
		return
	}

	nodes := newObj()
	if nodesNode != nil {
		s.extractGraphNodes(nodesNode, configNode, nodes, g)
	}
	if len(g.lines) > 0 {
		s.Log.Critical(diag.InvalidGraphWorkflow, fmt.Sprintf(
			"Workflow graph '%s' does not conform to graph rules:\n%s", workflowName, strings.Join(g.lines, "\n")))
		return
	}

	serialized := newObj(
		"name", workflowName,
		"pikkuFuncId", workflowName,
		"source", "graph",
		"description", description,
		"tags", tags,
		"expose", expose,
		"auth", auth,
		"notes", notes,
		"nodes", nodes,
		"entryNodeIds", computeEntryNodeIds(nodes),
	)
	if disabled {
		return
	}
	if exportedName == "" {
		exportedName = workflowName
	}
	s.State.Workflows.GraphMeta.Set(workflowName, serialized.raw())
	s.State.Workflows.GraphFiles.Set(workflowName, state.FileExport{
		Path: ast.GetSourceFileOfNode(node).FileName(), ExportedName: exportedName,
	})
}

func (s *Context) extractGraphNodes(nodesNode, configNode *ast.Node, nodes *jsObj, g *graphProblems) {
	st := s.State
	rpcByNode := newObj()
	refused := map[string]bool{}
	for _, p := range nodesNode.Properties() {
		g.at("", "nodes")
		nodeID, ok := graphEntryKey(p, g)
		if !ok {
			continue
		}
		g.at(nodeID, "")
		rpcName, err := s.extractStringLiteral(p.Initializer())
		if err != nil || rpcName == "" {
			g.add("the function name is not a string literal; write it as `" + nodeID + ": 'functionName'`")
			refused[nodeID] = true
			continue
		}
		rpcByNode.Set(nodeID, rpcName)
		st.RPC.InvokedFunctions.Add(rpcName)
		if f, ok := st.Functions.Files.Get(rpcName); ok && !st.RPC.InternalFiles.Has(rpcName) {
			st.RPC.InternalFiles.Set(rpcName, f)
		}
	}
	for _, nodeID := range rpcByNode.rec.Keys() {
		nodes.Set(nodeID, newObj(
			"nodeId", nodeID,
			"rpcName", rpcByNode.Get(nodeID),
			"input", newObj(),
			"forEach", jsUndefined,
			"mode", jsUndefined,
			"next", jsUndefined,
			"recover", jsUndefined,
			"compensate", jsUndefined,
			"retries", jsUndefined,
			"retryDelay", jsUndefined,
			"notes", jsUndefined,
		))
	}
	if configNode == nil {
		return
	}
	for _, p := range configNode.Properties() {
		g.at("", "config")
		nodeID, ok := graphEntryKey(p, g)
		if !ok {
			continue
		}
		g.at(nodeID, "config")
		target, ok := nodes.Get(nodeID).(*jsObj)
		if !ok {
			// A node whose function name was refused is already reported.
			if !refused[nodeID] {
				g.add("config for a node that is not in nodes; add it to nodes or remove this entry")
			}
			continue
		}
		if !ast.IsObjectLiteralExpression(p.Initializer()) {
			g.add("the config must be an object literal, e.g. `{ next: 'other' }`")
			continue
		}
		var next, recoverTo, compensate, forEach, mode, retries, retryDelay, notes any = jsUndefined, jsUndefined, jsUndefined, jsUndefined, jsUndefined, jsUndefined, jsUndefined, jsUndefined
		input := newObj()
		for _, cp := range p.Initializer().Properties() {
			g.at(nodeID, "")
			if !ast.IsPropertyAssignment(cp) || !ast.IsIdentifier(cp.Name()) {
				g.add("an option key is not a plain identifier; the options are " + graphOptionKeys)
				continue
			}
			key := cp.Name().Text()
			g.at(nodeID, key)
			init := cp.Initializer()
			switch key {
			case "next":
				next = extractNextConfig(init, g)
				checkGraphTargets(next, false, nodes, refused, g)
			case "recover":
				recoverTo = extractNextConfig(init, g)
				checkGraphTargets(recoverTo, true, nodes, refused, g)
			case "compensate":
				if init.Kind == ast.KindFalseKeyword {
					compensate = false
				} else {
					g.add("compensate only accepts the literal false (opt this node out of compensation); remove it otherwise")
				}
			case "input":
				input = extractGraphInputMapping(init, g)
			case "forEach":
				forEach = extractForEachConfig(init, g)
			case "mode":
				if v, err := s.extractStringLiteral(init); err == nil {
					mode = v
				} else {
					g.add("mode must be a string literal")
				}
			case "retries":
				if ast.IsNumericLiteral(init) {
					retries = jsNumber(init.Text())
				} else {
					g.add("retries must be a number literal")
				}
			case "retryDelay":
				if ast.IsNumericLiteral(init) {
					retryDelay = jsNumber(init.Text())
				} else if ast.IsStringLiteral(init) {
					retryDelay = init.Text()
				} else {
					g.add("retryDelay must be a number or string literal")
				}
			case "notes":
				if v, err := s.extractStringLiteral(init); err == nil {
					notes = v
				} else {
					g.add("notes must be a string literal")
				}
			case "onError":
				g.add("onError was removed; use recover instead, e.g. `recover: 'handlerNode'`")
			default:
				g.add(fmt.Sprintf("unknown option '%s'; the options are %s", key, graphOptionKeys))
			}
		}
		target.Set("next", next)
		target.Set("recover", recoverTo)
		target.Set("compensate", compensate)
		target.Set("input", input)
		target.Set("forEach", forEach)
		target.Set("mode", mode)
		target.Set("retries", retries)
		target.Set("retryDelay", retryDelay)
		target.Set("notes", notes)
	}
}

// checkGraphTargets refuses a next or recover target that names no node.
func checkGraphTargets(v any, allowIgnore bool, nodes *jsObj, refused map[string]bool, g *graphProblems) {
	check := func(t string) {
		if _, ok := nodes.Get(t).(*jsObj); ok || refused[t] || (allowIgnore && t == "ignore") {
			return
		}
		g.add("'" + t + "' is not a node in this graph")
	}
	switch t := v.(type) {
	case string:
		check(t)
	case []string:
		for _, x := range t {
			check(x)
		}
	case *jsObj:
		for _, k := range t.rec.Keys() {
			switch b := t.Get(k).(type) {
			case string:
				check(b)
			case []string:
				for _, x := range b {
					check(x)
				}
			}
		}
	}
}
