package schemas

import (
	"encoding/json"
	"fmt"
	"net/url"
	"sort"
	"strings"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/diag"
	"github.com/pikkujs/pikku/packages/inspector-go/internal/state"
)

// Hole is a place in a schema that admits anything ("unknown") or nothing
// ("never"). Path names properties with `.name`, array items with `[]` and
// open-map values with `[*]`; anyOf/allOf/$ref hops add nothing, so the same
// path is reachable from the TypeScript type or the Zod schema it came from.
type Hole struct {
	Path string
	Kind string
}

// FindSchemaHoles lists the holes of one JSON Schema, without repeats.
func FindSchemaHoles(schema state.Raw) []Hole {
	var root any
	if err := json.Unmarshal(schema, &root); err != nil {
		return nil
	}
	obj, ok := root.(map[string]any)
	if !ok {
		return nil
	}
	// draft-07 output keeps shared schemas under definitions, 2020-12 under $defs.
	definitions := map[string]any{}
	for _, key := range []string{"definitions", "$defs"} {
		if group, ok := obj[key].(map[string]any); ok {
			for name, target := range group {
				definitions[name] = target
			}
		}
	}
	body := map[string]any{}
	for k, v := range obj {
		if k != "definitions" && k != "$defs" {
			body[k] = v
		}
	}
	var holes []Hole
	seen := map[string]bool{}
	add := func(path, kind string) {
		if path == "" {
			path = "$"
		}
		if !seen[kind+":"+path] {
			seen[kind+":"+path] = true
			holes = append(holes, Hole{Path: path, Kind: kind})
		}
	}
	var visit func(node any, path string, refs []string)
	visit = func(node any, path string, refs []string) {
		n, ok := node.(map[string]any)
		if !ok {
			return
		}
		if len(n) == 0 {
			add(path, "unknown")
			return
		}
		if not, ok := n["not"].(map[string]any); ok && len(not) == 0 {
			add(path, "never")
			return
		}
		if ref, ok := n["$ref"].(string); ok {
			name, err := url.PathUnescape(strings.TrimPrefix(strings.TrimPrefix(ref, "#/definitions/"), "#/$defs/"))
			if err != nil {
				name = ref
			}
			for _, r := range refs {
				if r == name {
					return
				}
			}
			if target, ok := definitions[name]; ok {
				visit(target, path, append(append([]string{}, refs...), name))
			}
		}
		if props, ok := n["properties"].(map[string]any); ok {
			required := map[string]bool{}
			if list, ok := n["required"].([]any); ok {
				for _, r := range list {
					if name, ok := r.(string); ok {
						required[name] = true
					}
				}
			}
			for _, name := range sortedKeys(props) {
				// An optional property that admits nothing is one that must be
				// absent: `reason?: undefined`, which TypeScript adds to each
				// member of a union of object literals (`cond ? { a } : { b }`
				// is `{ a; b?: undefined } | { b; a?: undefined }`). That is the
				// type saying what it means, not a type the generator lost.
				if child, ok := props[name].(map[string]any); ok && !required[name] {
					if not, ok := child["not"].(map[string]any); ok && len(not) == 0 && len(child) == 1 {
						continue
					}
				}
				visit(props[name], path+"."+name, refs)
			}
		}
		if prefix, ok := n["prefixItems"].([]any); ok {
			for _, child := range prefix {
				visit(child, path+"[]", refs)
			}
		}
		switch items := n["items"].(type) {
		case map[string]any:
			visit(items, path+"[]", refs)
		case []any:
			for _, child := range items {
				visit(child, path+"[]", refs)
			}
		}
		if ap, ok := n["additionalProperties"].(map[string]any); ok {
			visit(ap, path+"[*]", refs)
		}
		for _, key := range []string{"anyOf", "oneOf", "allOf"} {
			if members, ok := n[key].([]any); ok {
				// One option of several that admits nothing changes nothing:
				// `undefined` in a union such as `JSONValue`. With no other
				// option left, the union itself admits nothing.
				skipNever := key != "allOf" && !allNever(members)
				for _, m := range members {
					if skipNever && isNever(m) {
						continue
					}
					visit(m, path, refs)
				}
			}
		}
	}
	visit(body, "", nil)
	return holes
}

// CheckGenerated fails a function whose generated input or output schema
// admits anything or nothing at a place its source did not say `unknown`: that
// is a type the generator could not follow, and the schema validating the wire
// is looser than the TypeScript the caller sees. declared maps a schema name to
// the paths its source wrote as unknown/any.
func CheckGenerated(log *diag.Logger, st *state.State, declared map[string]map[string]bool, findings map[string]VendorFindings, strictObjects bool) {
	tm := st.Functions.TypesMap
	st.Functions.Meta.Each(func(_ string, fm *state.FunctionMeta) {
		if fm == nil {
			return
		}
		for _, side := range []struct {
			label string
			names []string
		}{{"input", fm.Inputs}, {"output", fm.Outputs}} {
			for _, typeName := range side.names {
				schemaName, err := tm.GetUniqueName(typeName)
				if err != nil || schemaName == "" {
					continue
				}
				schema, ok := st.Schemas.Get(schemaName)
				if !ok {
					continue
				}
				if side.label == "input" {
					f := findings[schemaName]
					checkInputFindings(log, fm.PikkuFuncId, schemaName, f, strictObjects)
					for _, key := range []string{typeName, schemaName} {
						if ref, ok := st.SchemaLookup.Get(key); ok {
							ref.OpenObjects = f.OpenObjects
							st.SchemaLookup.Set(key, ref)
							break
						}
					}
				}
				for _, hole := range FindSchemaHoles(schema) {
					if hole.Kind == "unknown" && declared[schemaName][hole.Path] {
						log.Diagnostic(diag.Error, diag.ContractTypeIsLoose, fmt.Sprintf(
							"'%s' %s schema '%s' is `any` or `unknown` at '%s'. Describe the shape, or use `JSONValue` from '@pikku/core/utils' if it really is arbitrary.",
							fm.PikkuFuncId, side.label, schemaName, hole.Path))
						continue
					}
					what := "admits anything (unknown)"
					if hole.Kind == "never" {
						what = "admits nothing (never)"
					}
					log.Diagnostic(diag.Error, diag.GeneratedSchemaHasUnknown, fmt.Sprintf(
						"'%s' %s schema '%s' %s at '%s', which its source does not declare as unknown. "+
							"The generator could not follow a type there, so the schema is looser than the TypeScript type. "+
							"Declare the type fully, or write `unknown` explicitly if that is the intent.",
						fm.PikkuFuncId, side.label, schemaName, what, hole.Path))
				}
			}
		}
	})
}

// isNever is the schema nothing satisfies: `{"not": {}}`.
func isNever(node any) bool {
	n, ok := node.(map[string]any)
	if !ok {
		return false
	}
	not, ok := n["not"].(map[string]any)
	return ok && len(not) == 0
}

func allNever(members []any) bool {
	for _, m := range members {
		if !isNever(m) {
			return false
		}
	}
	return true
}

func sortedKeys(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// checkInputFindings reports what a Zod schema may not hold when it is a
// function's input. A z.date() can only be fed text over JSON, which it
// refuses. An object that is not z.strictObject lets a malformed request
// through, when the project asks for strict objects.
func checkInputFindings(log *diag.Logger, funcID, schemaName string, f VendorFindings, strictObjects bool) {
	for _, path := range f.Dates {
		where := path
		if where == "" {
			where = "the schema itself"
		}
		log.Diagnostic(diag.Error, diag.SchemaDateNotSupported, fmt.Sprintf(
			"'%s' input schema '%s' contains a z.date() at %s. "+
				"An input arrives as JSON, text or argv, none of which carry a Date, so a z.date() can only be fed a string, which it refuses. "+
				"Use z.coerce.date(), which reads an ISO string and hands the function a Date.",
			funcID, schemaName, where))
	}
	if !strictObjects {
		return
	}
	for _, path := range f.OpenObjects {
		where := path
		if where == "" {
			where = "the schema itself"
		}
		log.Diagnostic(diag.Error, diag.SchemaObjectNotStrict, fmt.Sprintf(
			"'%s' input schema '%s' has an object at %s that is not z.strictObject. "+
				"strictObjects is on, so an input must refuse keys it does not declare. "+
				"Use z.strictObject(...), or run `pikku update --update` to rewrite them.",
			funcID, schemaName, where))
	}
}
