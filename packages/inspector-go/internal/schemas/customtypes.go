package schemas

import (
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/typesmap"
)

// Port of utils/custom-types-generator.ts: the source of the virtual file the
// schema program is rooted at.

var (
	undefinedGeneric  = regexp.MustCompile(`\b(Name|In|Out|Key)\b`)
	bracketed         = regexp.MustCompile(`\[.*\]`)
	capitalisedIdent  = regexp.MustCompile(`\b[A-Z][a-zA-Z0-9]*\b`)
	utilityTypeNames  = map[string]bool{"Pick": true, "Omit": true, "Partial": true, "Required": true, "Record": true, "Readonly": true}
	classificationTag = map[string]bool{"Private": true, "Pii": true, "Secret": true}
)

// hasUndefinedGeneric reports a type whose text names a placeholder generic
// (`Name`, `In`, `Out`, `Key`) inside brackets: the type parameter of a
// generic that was never given an argument, which the schema program cannot
// resolve. A project type that happens to carry one of those names (an `Out[]`
// of a declared `Out`) is not a placeholder, and skipping it dropped the
// schema without a diagnostic, so a word counts only when the typesMap has no
// declaration under that name.
func hasUndefinedGeneric(tm *typesmap.TypesMap, typ string) bool {
	if !bracketed.MatchString(typ) {
		return false
	}
	for _, word := range undefinedGeneric.FindAllString(typ, -1) {
		meta, err := tm.GetTypeMeta(word)
		if err != nil || meta.Path == nil || *meta.Path == "" {
			return true
		}
	}
	return false
}

// SanitizeTypeName is sanitizeTypeName. The TS regex has no u flag, so a
// character outside the BMP is two code units and becomes two underscores.
func SanitizeTypeName(name string) string {
	var b strings.Builder
	for _, r := range name {
		switch {
		case r < utf8.RuneSelf && isIdentPart(byte(r)):
			b.WriteRune(r)
		case r > 0xFFFF:
			b.WriteString("__")
		default:
			b.WriteByte('_')
		}
	}
	s := b.String()
	if s != "" && s[0] >= '0' && s[0] <= '9' {
		return "_" + s
	}
	return s
}

func isIdentStart(c byte) bool {
	return c == '_' || c == '$' || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z')
}

func isIdentPart(c byte) bool { return isIdentStart(c) || (c >= '0' && c <= '9') }

// The TS walks UTF-16 code units; walking bytes is equivalent here because
// every byte it acts on is ASCII and every other byte is copied through.
func findMatchingAngleBracket(typ string, start int) int {
	depth := 0
	for i := start; i < len(typ); i++ {
		switch {
		case typ[i] == '<':
			depth++
		case typ[i] == '>' && (i == 0 || typ[i-1] != '='):
			depth--
			if depth == 0 {
				return i
			}
		}
	}
	return -1
}

func stripClassificationWrappers(typ string) string {
	var out strings.Builder
	for i := 0; i < len(typ); {
		if !isIdentStart(typ[i]) {
			out.WriteByte(typ[i])
			i++
			continue
		}
		end := i + 1
		for end < len(typ) && isIdentPart(typ[end]) {
			end++
		}
		ident := typ[i:end]
		if classificationTag[ident] && end < len(typ) && typ[end] == '<' {
			if closing := findMatchingAngleBracket(typ, end); closing != -1 {
				out.WriteString(stripClassificationWrappers(typ[end+1 : closing]))
				i = closing + 1
				continue
			}
		}
		out.WriteString(ident)
		i = end
	}
	return out.String()
}

// orderedSet is a JS Set of strings.
type orderedSet struct {
	items []string
	seen  map[string]bool
}

func (s *orderedSet) add(v string) {
	if s.seen == nil {
		s.seen = map[string]bool{}
	}
	if !s.seen[v] {
		s.seen[v] = true
		s.items = append(s.items, v)
	}
}

func (s *orderedSet) has(v string) bool { return s.seen[v] }

// localeCompare stands in for String.prototype.localeCompare under Node's
// default ICU locale. Only declaration order in the virtual file depends on
// it, never a schema.
func localeSort(names []string) {
	c := collate.New(language.English)
	sort.SliceStable(names, func(i, j int) bool { return c.CompareString(names[i], names[j]) < 0 })
}

// GenerateCustomTypes is generateCustomTypes. It returns the virtual file's
// source and the names it imports (the TS requiredTypes out-parameter).
func GenerateCustomTypes(tm *typesmap.TypesMap) (string, []string) {
	var required orderedSet
	names := tm.CustomTypeKeys()
	localeSort(names)

	// A contract may name JSONValue without the project importing it, as the
	// type inferred from `z.record(z.string(), Json)` does.
	needsJSONValue := false
	var decls []string
	for _, originalName := range names {
		ct, _ := tm.CustomType(originalName)
		if hasUndefinedGeneric(tm, ct.Type) {
			continue
		}
		name := SanitizeTypeName(originalName)
		for _, ref := range ct.References {
			if ref != "__object" && !strings.HasPrefix(ref, "__object_") && !classificationTag[ref] {
				required.add(ref)
			}
		}

		typeString := stripClassificationWrappers(ct.Type)
		// Each name once: a large type repeats the same few names thousands of times.
		checked := map[string]bool{}
		for _, typeName := range capitalisedIdent.FindAllString(typeString, -1) {
			if checked[typeName] {
				continue
			}
			checked[typeName] = true
			if strings.Contains(typeString, `"`+typeName+`"`) || utilityTypeNames[typeName] {
				continue
			}
			if meta, err := tm.GetTypeMeta(typeName); err == nil && meta.Path != nil && *meta.Path != "" {
				required.add(meta.OriginalName)
			} else if typeName == "JSONValue" {
				needsJSONValue = true
			}
		}

		if name == typeString {
			continue
		}
		decls = append(decls, "export type "+name+" = "+typeString)
	}

	var paths []string
	importsByPath := map[string]*orderedSet{}
	for _, typeName := range required.items {
		if classificationTag[typeName] {
			continue
		}
		meta, err := tm.GetTypeMeta(typeName)
		if err != nil || meta.Path == nil || *meta.Path == "" {
			continue
		}
		set := importsByPath[*meta.Path]
		if set == nil {
			set = &orderedSet{}
			importsByPath[*meta.Path] = set
			paths = append(paths, *meta.Path)
		}
		set.add(meta.OriginalName)
	}

	imports := make([]string, len(paths))
	for i, p := range paths {
		imports[i] = "import type { " + strings.Join(importsByPath[p].items, ", ") + " } from '" + p + "'"
	}
	if needsJSONValue {
		imports = append(imports, "import type { JSONValue } from '@pikku/core/utils'")
	}
	return strings.Join(imports, "\n") + "\n\n" + strings.Join(decls, "\n"), required.items
}

// NamedTypeImports is what generateCustomTypes leaves out: an import line for
// each name a schema is wanted for that is a declared type rather than a custom
// one, which `import type` brings into the schema program.
//
// The program is rooted at the virtual file alone, so a declared type only gets
// in when something already imported happens to import its file. Which things
// do depends on what has been generated so far (an addon's `#pikku/function`
// resolves to a barrel that imports every function file only once that barrel
// exists), so a cold build found a declared input or output type on its second
// pass but not its first, and the first pass was the one that reported it
// missing. alreadyImported is the names generateCustomTypes imported, which are
// not imported again. A name whose unique name differs from its declared one
// (two types sharing it) cannot be imported under it and is left out.
func NamedTypeImports(tm *typesmap.TypesMap, names, alreadyImported []string) string {
	done := map[string]bool{}
	for _, n := range alreadyImported {
		done[n] = true
	}
	var paths []string
	byPath := map[string]*orderedSet{}
	for _, name := range names {
		if _, custom := tm.CustomType(name); custom || classificationTag[name] || done[name] {
			continue
		}
		meta, err := tm.GetTypeMeta(name)
		if err != nil || meta.Path == nil || *meta.Path == "" || meta.OriginalName != name || meta.UniqueName != name {
			continue
		}
		set := byPath[*meta.Path]
		if set == nil {
			set = &orderedSet{}
			byPath[*meta.Path] = set
			paths = append(paths, *meta.Path)
		}
		set.add(name)
	}
	var b strings.Builder
	for _, p := range paths {
		b.WriteString("import type { " + strings.Join(byPath[p].items, ", ") + " } from '" + p + "'\n")
	}
	return b.String()
}
