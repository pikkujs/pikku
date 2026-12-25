import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkRustBinaries } from '../packages/inspector-rust/scripts/check-platform-binary.mjs'

test('a release needs a valid Rust inspector for every target', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pikku-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const write = (target, bytes) => {
    const path = join(dir, 'prebuilt', target)
    mkdirSync(path, { recursive: true })
    writeFileSync(join(path, 'pikku-inspect-rs'), bytes, { mode: 0o755 })
  }
  const elf = Buffer.alloc(1024 * 1024)
  elf.writeUInt32BE(0x7f454c46)
  elf[4] = 2
  elf.writeUInt16LE(62, 18)
  write('linux-x64', elf)
  assert.match(checkRustBinaries(dir).join(), /linux-arm64/)
  elf.writeUInt16LE(183, 18)
  write('linux-arm64', elf)
  assert.match(checkRustBinaries(dir).join(), /darwin-arm64/)
  write('darwin-arm64', 'corrupt')
  assert.match(checkRustBinaries(dir).join(), /darwin-arm64/)
  const macho = Buffer.alloc(1024 * 1024)
  macho.writeUInt32LE(0xfeedfacf)
  macho.writeUInt32LE(0x0100000c, 4)
  write('darwin-arm64', macho)
  assert.deepEqual(checkRustBinaries(dir), [])
})
