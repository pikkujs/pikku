package sourcescan

import (
	"github.com/microsoft/typescript-go/shim/ast"
	"github.com/microsoft/typescript-go/shim/core"
)

// ReadModuleSpecifiers ports utils/read-module-specifiers.ts: the module
// specifiers a file imports from or re-exports from, in statement order.
func ReadModuleSpecifiers(fileName, content string) []string {
	bindings := ReadModuleBindings(fileName, content)
	found := make([]string, len(bindings))
	for i, binding := range bindings {
		found[i] = binding.Module
	}
	return found
}

type ModuleBinding struct {
	Module string   `json:"module"`
	Names  []string `json:"names"`
}

// ReadModuleBindings keeps original names per declaration, before local aliases.
func ReadModuleBindings(fileName, content string) []ModuleBinding {
	sf := Parse(fileName, content, core.ScriptKindUnknown)
	found := []ModuleBinding{}
	for _, statement := range sf.Statements.Nodes {
		if !ast.IsImportDeclaration(statement) && !ast.IsExportDeclaration(statement) {
			continue
		}
		specifier := statement.ModuleSpecifier()
		if specifier == nil || !ast.IsStringLiteral(specifier) {
			continue
		}
		names := []string{}
		if ast.IsImportDeclaration(statement) {
			if clause := statement.AsImportDeclaration().ImportClause; clause != nil {
				if clause.Name() != nil {
					names = append(names, "default")
				}
				if bindings := clause.AsImportClause().NamedBindings; bindings != nil && ast.IsNamedImports(bindings) {
					for _, el := range bindings.AsNamedImports().Elements.Nodes {
						name := el.AsImportSpecifier().PropertyName
						if name == nil {
							name = el.Name()
						}
						names = append(names, name.Text())
					}
				}
			}
		} else if clause := statement.AsExportDeclaration().ExportClause; clause != nil && ast.IsNamedExports(clause) {
			for _, el := range clause.AsNamedExports().Elements.Nodes {
				name := el.AsExportSpecifier().PropertyName
				if name == nil {
					name = el.Name()
				}
				names = append(names, name.Text())
			}
		}
		found = append(found, ModuleBinding{Module: specifier.Text(), Names: names})
	}
	return found
}
