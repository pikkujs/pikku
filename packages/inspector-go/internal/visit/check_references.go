package visit

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/checker"
	"github.com/microsoft/typescript-go/shim/scanner"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/tsutil"
)

// isUnresolved tells the `any` TypeScript gives a name it cannot resolve from
// one the author wrote.
func isUnresolved(t *checker.Type) bool {
	if t.Flags()&checker.TypeFlagsAny == 0 || t.Flags()&checker.TypeFlagsIntrinsic == 0 {
		return false
	}
	name := t.AsIntrinsicType().IntrinsicName()
	return name == "error" || name == "unresolved"
}

// CheckReferences reports every import of the project's own code that resolves
// to nothing. Everything it was meant to bring reads as `any`, so codegen would
// otherwise succeed on source it cannot read. A package import is left to the
// type-check: without `@types/*`, which the inspector does not load, a module
// that is only declared cannot be told from one that is missing.
func (s *Context) CheckReferences(files []*ast.SourceFile, resolves func(*ast.SourceFile, *ast.Node) bool) {
	for _, sf := range files {
		// Pikku's own output is not the author's to fix.
		if sf.IsDeclarationFile || isGenerated(sf.FileName()) {
			continue
		}
		report := func(node *ast.Node, message string) {
			line := scanner.GetECMALineOfPosition(sf, tsutil.NodeStart(node)) + 1
			s.criticalOnce(diag.SourceReferenceUnresolved,
				fmt.Sprintf("%s (%s:%d)", message, sf.FileName(), line))
		}
		tsutil.Walk(sf.AsNode(), func(n *ast.Node) {
			if n.Kind == ast.KindImportDeclaration {
				s.checkImport(sf, n.AsImportDeclaration(), report, func(specifier *ast.Node) bool {
					return resolves(sf, specifier)
				})
			}
		})
	}
}

func (s *Context) declared(name *ast.Node) bool {
	sym := s.Checker.GetSymbolAtLocation(name)
	if sym == nil {
		return false
	}
	return len(checker.SkipAlias(sym, s.Checker).Declarations) > 0
}

func isGenerated(file string) bool {
	return strings.Contains(file, "/.pikku/") || strings.Contains(file, ".gen.")
}

func isGeneratedImport(from string) bool {
	return strings.Contains(from, ".pikku/") || strings.Contains(from, ".gen")
}

// targetExists tells whether a relative import names a file on disk.
func targetExists(importer, from string) bool {
	if !strings.HasPrefix(from, ".") {
		return false
	}
	// A bundler reads `./styles.css?inline` as that file, loaded its own way.
	from, _, _ = strings.Cut(from, "?")
	base := filepath.Join(filepath.Dir(importer), from)
	stem := strings.TrimSuffix(strings.TrimSuffix(strings.TrimSuffix(base, ".js"), ".mjs"), ".cjs")
	candidates := []string{base}
	for _, ext := range []string{".ts", ".tsx", ".d.ts", ".mts", ".cts", ".js", ".jsx"} {
		candidates = append(candidates, stem+ext, filepath.Join(base, "index"+ext))
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return true
		}
	}
	return false
}

func (s *Context) checkImport(sf *ast.SourceFile, node *ast.ImportDeclaration, report func(*ast.Node, string), resolves func(*ast.Node) bool) {
	// `import './styles.css'` binds nothing, so nothing can become `any`.
	if node.ImportClause == nil {
		return
	}
	specifier := node.ModuleSpecifier
	from := strings.Trim(tsutil.NodeText(specifier), `'"`)
	// `#pikku` files are what codegen writes, and may not be complete yet.
	if !strings.HasPrefix(from, ".") && !strings.HasPrefix(from, "#") || strings.HasPrefix(from, "#pikku") {
		return
	}
	if s.Checker.GetSymbolAtLocation(specifier) == nil {
		// A file that is there but that this tsconfig cannot read, such as
		// `.tsx` without `jsx`, is for the type-check to say.
		// Nor is a file codegen has yet to write, or one that another tsconfig
		// reads, such as a bundled frontend's import without an extension.
		if !resolves(specifier) && !isGeneratedImport(from) && !targetExists(sf.FileName(), from) {
			report(specifier, fmt.Sprintf("Cannot resolve the import '%s'", from))
		}
		return
	}
	bindings := node.ImportClause.AsImportClause().NamedBindings
	if bindings == nil || bindings.Kind != ast.KindNamedImports {
		return
	}
	for _, element := range bindings.AsNamedImports().Elements.Nodes {
		name := element.Name()
		if !s.declared(name) {
			report(name, fmt.Sprintf("'%s' has no export '%s'", from, tsutil.NodeText(name)))
		}
	}
}

// criticalOnce says a thing once, however many sweeps come across it.
func (s *Context) criticalOnce(code diag.Code, message string) {
	if s.reported[message] {
		return
	}
	if s.reported == nil {
		s.reported = map[string]bool{}
	}
	s.reported[message] = true
	s.Log.Critical(code, message)
}
