package analyze

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/pikkujs/pikku/packages/inspector-go/internal/protocol"
)

func TestRemoteChannelCapability(t *testing.T) {
	root := t.TempDir()
	config := filepath.Join(root, "tsconfig.json")
	file := filepath.Join(root, "room.ts")
	if err := os.WriteFile(config, []byte(`{"compilerOptions":{"strict":true,"noEmit":true}}`), 0600); err != nil {
		t.Fatal(err)
	}
	// The inspector resolves the validation library from the declaration file.
	vendor := filepath.Join(root, "node_modules", "zod")
	if err := os.MkdirAll(vendor, 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(vendor, "index.d.ts"), []byte("export interface Schema { parse(value: unknown): unknown }"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(`
import type { Schema } from './node_modules/zod/index.js'
declare function pikkuRemoteChannelFunc(options: unknown): unknown
export declare const Revision: Schema
export const roomRevision = pikkuRemoteChannelFunc({ output: Revision })
`), 0600); err != nil {
		t.Fatal(err)
	}
	res, err := Run(protocol.Request{RouteFiles: []string{file}, Options: protocol.Options{
		RootDir: root, Tsconfig: config,
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	st := res.State
	const id = "roomRevision"
	meta := st.Functions.Meta.At(id)
	if meta == nil || meta.FunctionType != "remote" || meta.OutputSchemaName == nil || *meta.OutputSchemaName != "RoomRevisionOutput" {
		t.Fatalf("missing client output contract: %+v", meta)
	}
	if st.RPC.InternalMeta.At(id) != id || st.RPC.ExposedMeta.At(id) != "" || st.RPC.RemoteMeta.At(id) != "" {
		t.Fatal("the channel client capability should only be registered in the internal RPC map")
	}
}
