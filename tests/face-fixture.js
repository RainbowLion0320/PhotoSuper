// Provide a local test portrait, e.g. the public-domain astronaut.png from
// scikit-image. No picture is downloaded or committed with this test.
import '../cli/engine.js'
import { createDocument, saveDocument } from '../core/document.js'
import { loadImage } from '@napi-rs/canvas'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
const file = process.argv[2]
if (!file) throw Error('Usage: node tests/face-fixture.js astronaut.png')
const source = await loadImage(readFileSync(file))
const doc = createDocument(source.width * 2, source.height, '#ffffff')
const ctx = doc.layers[0].canvas.getContext('2d')
ctx.drawImage(source, 0, 0)
ctx.drawImage(source, source.width, 0)
mkdirSync('output/playwright', { recursive: true })
writeFileSync('output/playwright/face-pair.psd', saveDocument(doc))
