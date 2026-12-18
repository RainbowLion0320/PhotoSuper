// rustc 1.90.0, rustup target add wasm32-unknown-unknown. No crates or network.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
const target = 'assets/photocraft.wasm'
execFileSync(process.env.RUSTC || 'rustc', [
  'scripts/photocraft/lib.rs', '--edition=2024', '--target=wasm32-unknown-unknown',
  '--crate-type=cdylib', '-C', 'opt-level=3', '-C', 'lto=fat', '-C', 'panic=abort',
  '-C', 'strip=symbols', '-C', 'link-arg=--max-memory=268435456',
  '--remap-path-prefix=' + process.cwd() + '=.', '-o', target,
], { stdio: 'inherit' })
const module = new WebAssembly.Module(readFileSync(target))
if (WebAssembly.Module.imports(module).length) throw Error('Expected self-contained object selection')
