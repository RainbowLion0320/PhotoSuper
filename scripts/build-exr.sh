#!/usr/bin/env bash
# Rebuild the offline block codec. Requires the Rust wasm32-unknown-unknown target.
set -euo pipefail
cd "$(dirname "$0")/.."
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
cp scripts/exr-rs/{Cargo.toml,Cargo.lock,lib.rs} "$staging/"
(
 cd "$staging"
 export RUSTFLAGS="-C link-arg=--max-memory=805306368 --remap-path-prefix=$staging=build --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=cargo"
 # Work on a private copy of Cargo's checksum-verified source. B44 uses
 # one sample per stored chroma position. The upstream code applies the
 # subsampling grid a second time, overrunning the decoded scanline.
 cargo metadata --locked --format-version=1 --filter-platform wasm32-unknown-unknown > dependencies.json
 node <<'NODE'
const fs = require('node:fs'), path = require('node:path')
const row = require('./dependencies.json').packages.find(p=>p.name==='exr'&&p.version==='1.74.3')
const local='exr'
fs.cpSync(path.dirname(row.manifest_path),local,{recursive:true})
const mod=path.join(local,'src/compression/b44/mod.rs')
const src=fs.readFileSync(mod,'utf8'), key='samples_per_pixel: channel.sampling.area(),'
if(src.split(key).length!==3)throw Error('Unexpected B44 revision')
fs.writeFileSync(mod,src.replaceAll(key,'samples_per_pixel: 1,'))
// Apple Clang contracts the reference inverse DCT and 709 reconstruction
// into fused multiply-adds. Scalar wasm would round the product a second
// time before addition. One ULP here can change the rounded half sample.
// Preserve reference evaluation order, rounding the second product first.
const base=path.join(local,'src/compression/dwa')
const dct=path.join(base,'discrete_cosine_transform/mod.rs')
let count=0
const transform=fs.readFileSync(dct,'utf8').replace(/beta\[(\d)\] = ([^;]+);/g,(_,index,expr)=>{
 const terms=[...expr.matchAll(/([+-]?)\s*([a-g]) \* ([^\]]+\])/g)].map(m=>[m[1]==='-'?'-'+m[2]:m[2],m[3]])
 if(terms.length!==4)throw Error('Unexpected inverse DCT terms')
 count++
 const [first,second,...rest]=terms
 let sum=second.join('*')
 for(const [coefficient,value] of [first,...rest])sum=value+'.mul_add('+coefficient+','+sum+')'
 return 'beta['+index+'] = '+sum+';'
})
if(count!==8)throw Error('Unexpected DCT revision')
fs.writeFileSync(dct,transform)
const colors=path.join(base,'lossy_dct/mod.rs')
let inverse=fs.readFileSync(colors,'utf8')
for(const [old,next] of [
 ['comp0 + 1.5747 * comp2','comp2.mul_add(1.5747,comp0)'],
 ['comp0 - 0.1873 * comp1 - 0.4682 * comp2','comp2.mul_add(-0.4682,comp1.mul_add(-0.1873,comp0))'],
 ['comp0 + 1.8556 * comp1','comp1.mul_add(1.8556,comp0)']
]){
 if(inverse.split(old).length!==2)throw Error('Unexpected 709 revision')
 inverse=inverse.replace(old,next)
}
fs.writeFileSync(colors,inverse)
fs.appendFileSync('Cargo.toml','\n[patch.crates-io]\nexr = { path = "exr" }\n')
NODE
 cargo build --target wasm32-unknown-unknown --offline --release
)
out="$staging/target/wasm32-unknown-unknown/release/photo_exr.wasm"
node -e 'const m = new WebAssembly.Module(require("node:fs").readFileSync(process.argv[1])); if(WebAssembly.Module.imports(m).length) process.exit(1)' "$out"
cat "$out" >assets/exr-block.wasm
cmp "$out" assets/exr-block.wasm
shasum -a 256 assets/exr-block.wasm
