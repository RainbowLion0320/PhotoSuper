import mountain from '../assets/landscape.png'
import { imageDocument, applyOperation, surface } from '../core/document.js'

export async function decodeImage(url) {
  const img = new Image()
  img.src = url
  await img.decode()
  const c = surface(img.naturalWidth, img.naturalHeight)
  c.getContext('2d').drawImage(img, 0, 0)
  return c
}

export async function demo() {
  const photo = await decodeImage(mountain)
  const d = imageDocument(photo, '山脉 · 日照金山')
  const op = (o) => applyOperation(d, o)
  const put = (name, text, x, y, size, font = 'ArialMT', color = '#fff9e9') =>
    op({ op: 'text', name, text, x, y, size, font, color })
  const bottom = put('地理坐标', '46°  37′  N     12°  18′  E', 88, 950, 21, 'CourierNewPSMT')
  const edition = put('期号', 'N°  01    /    06', 1300, 950, 21, 'ArialMT')
  const deco = surface(1536, 1024),
    ctx = deco.getContext('2d')
  ctx.fillStyle = '#ffa06c'
  ctx.fillRect(92, 102, 49, 6)
  ctx.strokeStyle = '#fff9e9'
  ctx.lineWidth = 3
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(1360, 130)
  ctx.lineTo(1391, 84)
  ctx.lineTo(1421, 130)
  ctx.closePath()
  ctx.moveTo(1397, 130)
  ctx.lineTo(1420, 96)
  ctx.lineTo(1444, 130)
  ctx.closePath()
  ctx.stroke()
  const mark = op({ op: 'image', name: '山形标志', canvas: deco })
  const group = op({ op: 'group', ids: [bottom, edition, mark], name: '版式与标记' })
  d.layers.find((l) => l.id === group).opened = false
  put('副标题', 'I T A L I A N    A L P S     /     2 0 2 6', 96, 382, 23)
  put('栏目', 'F I E L D   N O T E S', 166, 114, 23, 'Arial-BoldMT')
  const title = put('Dolomiti', 'Dolomiti', 81, 308, 210, 'TimesNewRomanPSMT')
  d.dirty = false
  return { doc: d, title }
}
