import './build.js'
import http from 'node:http'
import fs from 'node:fs'
const port = Number(process.env.PORT || 4317)
http
  .createServer((req, res) => {
    if (!['/', '/index.html'].includes(req.url)) {
      res.writeHead(404)
      res.end()
      return
    }
    res.setHeader('Content-Type', 'text/html;charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    fs.createReadStream('build/index.html').pipe(res)
  })
  .listen(port, '127.0.0.1', () => console.log('PhotoSuper · http://127.0.0.1:' + port))
