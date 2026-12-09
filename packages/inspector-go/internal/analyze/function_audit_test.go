package analyze

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

func TestFunctionAuditReachesMeta(t *testing.T) {
	dir := t.TempDir()
	src := `declare const pikkuFunc: any
declare const flag: boolean
const AUDIT = true
const audit = true
export const literal = pikkuFunc({ audit: true, func: async () => {} })
export const durable = pikkuFunc({ audit: { durability: 'transactional' }, func: async () => {} })
export const constant = pikkuFunc({ audit: AUDIT, func: async () => {} })
export const shorthand = pikkuFunc({ audit, func: async () => {} })
export const casted = pikkuFunc({ audit: true as const, func: async () => {} })
export const conditional = pikkuFunc({ audit: flag ? true : false, func: async () => {} })
export const off = pikkuFunc({ audit: false, func: async () => {} })
export const unset = pikkuFunc({ audit: undefined, func: async () => {} })
export const plain = pikkuFunc({ func: async () => {} })
const shared = { audit: true }
const unrelated = { expose: true }
const sharedOff = { audit: false as const }
export const spread = pikkuFunc({ ...shared, func: async () => {} })
export const spreadUnrelated = pikkuFunc({ ...unrelated, func: async () => {} })
export const spreadOff = pikkuFunc({ ...sharedOff, func: async () => {} })
export const spreadOverridden = pikkuFunc({ ...shared, audit: false, func: async () => {} })
declare const loose: any
export const spreadAny = pikkuFunc({ ...loose, func: async () => {} })
export const onThenOff = pikkuFunc({ ...shared, ...sharedOff, func: async () => {} })
declare const either: { audit: true } | { expose: true }
export const spreadUnion = pikkuFunc({ ...either, func: async () => {} })
const durableShared = { audit: { durability: 'transactional' as const } }
export const spreadDurable = pikkuFunc({ ...durableShared, func: async () => {} })
export const durableThenOn = pikkuFunc({ ...durableShared, ...shared, func: async () => {} })
declare const maybe: { audit?: { durability: 'transactional' } }
export const onThenMaybeDurable = pikkuFunc({ audit: true, ...maybe, func: async () => {} })
export const maybeDurable = pikkuFunc({ ...maybe, func: async () => {} })
`
	files := map[string]string{
		"tsconfig.json": `{"compilerOptions":{"strict":true,"module":"nodenext","target":"esnext"},"include":["*.ts"]}`,
		"fns.ts":        src,
	}
	for name, text := range files {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	res, err := Run(protocol.Request{
		RouteFiles: []string{filepath.Join(dir, "fns.ts")},
		Options:    protocol.Options{Tsconfig: filepath.Join(dir, "tsconfig.json"), RootDir: dir},
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	bestEffort := `{"durability":"best-effort"}`
	want := map[string]string{
		"literal":     bestEffort,
		"durable":     `{"durability":"transactional"}`,
		"constant":    bestEffort,
		"shorthand":   bestEffort,
		"casted":      bestEffort,
		"conditional": bestEffort,
		"off":         `null`,
		"unset":       `null`,
		"plain":       `null`,

		"spread":             bestEffort,
		"spreadUnrelated":    `null`,
		"spreadOff":          `null`,
		"spreadOverridden":   `null`,
		"spreadAny":          bestEffort,
		"onThenOff":          `null`,
		"spreadUnion":        bestEffort,
		"spreadDurable":      `{"durability":"transactional"}`,
		"durableThenOn":      bestEffort,
		"onThenMaybeDurable": bestEffort,
		"maybeDurable":       `{"durability":"transactional"}`,
	}
	for name, expected := range want {
		meta := res.State.Functions.Meta.At(name)
		if meta == nil {
			t.Fatalf("no function meta for %s; diagnostics: %+v", name, res.Diagnostics)
		}
		got, err := json.Marshal(meta.Audit)
		if err != nil {
			t.Fatal(err)
		}
		if string(got) != expected {
			t.Errorf("%s audit = %s, want %s", name, got, expected)
		}
	}
}
