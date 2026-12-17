import { readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { initializeCanvas } from 'ag-psd'
import { createCanvas } from '@napi-rs/canvas'
function files(path) {
  if (statSync(path).isFile()) return [path]
  const all = []
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
    const child = join(path, entry.name)
    if (entry.isDirectory()) all.push(...files(child))
    else if (entry.isFile() && /\.ps[bd]$/i.test(entry.name)) all.push(child)
  }
  return all
}
function batch(paths) {
  const child = spawnSync(process.execPath, [process.argv[1], '--batch', ...paths], {
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 32 * 1024 * 1024,
  })
  if (child.status !== 0) {
    if (paths.length === 1)
      console.log(
        JSON.stringify({ file: paths[0], error: 'decoder exited ' + (child.signal || child.status) }),
      )
    else {
      const middle = Math.floor(paths.length / 2)
      batch(paths.slice(0, middle))
      batch(paths.slice(middle))
    }
  } else process.stdout.write(child.stdout)
}
export async function runCorpus(measure) {
  const args = process.argv.slice(2)
  if (args[0] === '--batch') {
    initializeCanvas(createCanvas)
    console.log = console.warn = () => {}
    for (const file of args.slice(1)) process.stdout.write(JSON.stringify(await measure(file)) + '\n')
  } else if (args.length) {
    const paths = args.flatMap((path) => files(resolve(path))).sort()
    for (let i = 0; i < paths.length; i += 12) batch(paths.slice(i, i + 12))
  } else {
    console.error('node ' + process.argv[1] + ' path/to/fixtures [more paths...] > output/results.jsonl')
    process.exitCode = 2
  }
}
