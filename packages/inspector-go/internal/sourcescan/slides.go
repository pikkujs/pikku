package sourcescan

import (
	"fmt"
	"regexp"
	"strings"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/core"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// ReadSlides inspects one declaration independently of the app's source tree.
func ReadSlides(file, content string) (map[string]any, error) {
	sf := Parse(file, content, core.ScriptKindTS)
	if problems := sf.Diagnostics(); len(problems) > 0 {
		return nil, fmt.Errorf("%s:%d: Invalid TypeScript", file, lineOf(sf, problems[0].Pos()))
	}
	r := slideReader{file: file, sf: sf, components: map[string]string{}}
	var config *ast.Node
	hasImport := false
	for _, stmt := range sf.Statements.Nodes {
		if ast.IsImportDeclaration(stmt) {
			decl := stmt.AsImportDeclaration()
			clause := decl.ImportClause
			if clause == nil || !ast.IsStringLiteral(decl.ModuleSpecifier) || strings.HasPrefix(getText(clause, sf), "type ") {
				return nil, r.problem(stmt, "Use value imports")
			}
			path := decl.ModuleSpecifier.Text()
			bindings := clause.AsImportClause().NamedBindings
			if path == "@pikku/slides" && !hasImport && clause.Name() == nil && bindings != nil && ast.IsNamedImports(bindings) {
				names := bindings.AsNamedImports().Elements.Nodes
				if len(names) == 1 && getText(names[0], sf) == "pikkuSlides" {
					hasImport = true
					continue
				}
			}
			if !slideModule.MatchString(path) || bindings != nil || clause.Name() == nil {
				return nil, r.problem(stmt, "Use a default import for each local slide component")
			}
			name := clause.Name().Text()
			if _, ok := r.components[name]; ok || name == "pikkuSlides" || name == "deck" {
				return nil, r.problem(stmt, "Duplicate component binding")
			}
			r.components[name] = path
			continue
		}
		if config != nil || !ast.IsVariableStatement(stmt) || !tsutil.HasExportModifier(stmt) {
			return nil, r.problem(stmt, "Expected one exported deck declaration")
		}
		list := stmt.AsVariableStatement().DeclarationList
		decls := list.AsVariableDeclarationList().Declarations.Nodes
		if list.Flags&ast.NodeFlagsConst == 0 || len(decls) != 1 || !ast.IsIdentifier(decls[0].Name()) || decls[0].Name().Text() != "deck" {
			return nil, r.problem(stmt, "Use export const deck = pikkuSlides(...)")
		}
		init := decls[0].Initializer()
		if init == nil || !ast.IsCallExpression(init) || !ast.IsIdentifier(init.Expression()) || init.Expression().Text() != "pikkuSlides" || len(init.AsCallExpression().Arguments.Nodes) != 1 {
			return nil, r.problem(stmt, "Expected a pikkuSlides call with one argument")
		}
		config = init.AsCallExpression().Arguments.Nodes[0]
	}
	if config == nil || !hasImport {
		return nil, r.problem(nil, "Import pikkuSlides from @pikku/slides and export one deck")
	}
	return r.object(config, true)
}

var slideModule = regexp.MustCompile(`^\./[a-zA-Z0-9][a-zA-Z0-9_-]*(\.(js|tsx))?$`)
var slideID = regexp.MustCompile(`^[a-z][a-z0-9-]{0,63}$`)

type slideReader struct {
	file       string
	sf         *ast.SourceFile
	components map[string]string
}

func (r slideReader) problem(n *ast.Node, reason string) error {
	line := 1
	if n != nil {
		line = lineOf(r.sf, start(n, r.sf))
	}
	return fmt.Errorf("%s:%d: %s", r.file, line, reason)
}

func (r slideReader) object(n *ast.Node, deck bool) (map[string]any, error) {
	if !ast.IsObjectLiteralExpression(n) {
		return nil, r.problem(n, "Use a literal object")
	}
	out := map[string]any{}
	for _, prop := range n.AsObjectLiteralExpression().Properties.Nodes {
		if !ast.IsPropertyAssignment(prop) || !ast.IsIdentifier(prop.Name()) {
			return nil, r.problem(prop, "Expected a named property without spreads or computed keys")
		}
		key := prop.Name().Text()
		if _, exists := out[key]; exists {
			return nil, r.problem(prop, "Duplicate property "+key)
		}
		v := prop.Initializer()
		switch {
		case deck && key == "slides":
			if !ast.IsArrayLiteralExpression(v) || len(v.AsArrayLiteralExpression().Elements.Nodes) == 0 {
				return nil, r.problem(v, "Use a nonempty literal slides array")
			}
			seen := map[string]bool{}
			slides := []map[string]any{}
			for _, el := range v.AsArrayLiteralExpression().Elements.Nodes {
				slide, err := r.object(el, false)
				if err != nil {
					return nil, err
				}
				id := slide["id"].(string)
				if seen[id] {
					return nil, r.problem(el, "Duplicate slide id "+id)
				}
				seen[id] = true
				slides = append(slides, slide)
			}
			out[key] = slides
		case !deck && key == "component" && ast.IsIdentifier(v):
			source, ok := r.components[v.Text()]
			if !ok {
				return nil, r.problem(v, "Import the slide component")
			}
			out[key] = v.Text()
			out["source"] = source
		case !deck && key == "hidden" && (v.Kind == ast.KindTrueKeyword || v.Kind == ast.KindFalseKeyword):
			out[key] = v.Kind == ast.KindTrueKeyword
		case ast.IsStringLiteral(v) && ((deck && (key == "title" || key == "theme")) || (!deck && (key == "id" || key == "notes" || key == "transition"))):
			if key == "id" && !slideID.MatchString(v.Text()) {
				return nil, r.problem(v, "Invalid slide id")
			}
			out[key] = v.Text()
		default:
			return nil, r.problem(prop, "Invalid or nonliteral field "+key)
		}
	}
	if deck {
		if out["title"] == nil || out["title"] == "" || out["slides"] == nil {
			return nil, r.problem(n, "Expected title and slides")
		}
	} else {
		if out["id"] == nil || out["component"] == nil {
			return nil, r.problem(n, "Expected id and component")
		}
		out["line"] = lineOf(r.sf, start(n, r.sf))
	}
	return out, nil
}
