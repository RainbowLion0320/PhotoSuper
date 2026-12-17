"""Independent resource, pixel and link checks after tests/browser.slices.js."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
from psd_tools import PSDImage
import numpy as np
from PIL import Image
import sys

root = Path('output/playwright')


def check():
    psd = PSDImage.open(root / 'slices.psd')
    merged = np.array(psd.topil().convert('RGBA'))
    record = psd.image_resources.get_data(1050)
    assert record.version == 6
    items = record.data.items
    assert len(items) == 7 and items[-1].slice_id == 0
    assert items[0].name == 'Dolomiti #1'
    assert items[0].url == 'https://example.org/path?a=4&b=3'
    assert items[0].target == '_blank' and items[0].alt_tag == 'Dolomiti · 云海'
    assert items[0].message == '主视觉'
    assert items[5].cell_is_html
    assert (items[5].red, items[5].green, items[5].blue) == (249, 230, 191)
    assert items[5].cell_text == '<strong>Dolomiti</strong><br>Open Studio'
    rows = items[-1].data[b'slices']
    assert len(rows) == 7
    assert rows[5][b'horzAlign'].enum == b'center'
    assert rows[5][b'vertAlign'].enum == b'middle'
    with ZipFile(root / 'slices.zip') as z:
        names = z.namelist()
        assert len(names) == 6
        for i, name in enumerate(names[:-1]):
            assert name.endswith('.png')
            a = np.array(Image.open(BytesIO(z.read(name))).convert('RGBA'))
            x, y, r, b = items[i].bbox
            assert (x, y) == ((i % 3)*512, (i // 3)*512)
            assert (r-x, b-y) == (512, 512)
            assert np.array_equal(a, merged[y:b, x:r]), 'slice pixels'
        html = z.read('index.html').decode()
        assert 'Dolomiti%20%231.png' in html and '&amp;b=3' in html
        assert '<strong>Dolomiti</strong><br>Open Studio' in html
        assert 'noopener noreferrer' in html and 'script' not in html.lower()
    print('Six native slices, five exact image regions and a formatted text cell checked.')


def serve():
    from http.server import BaseHTTPRequestHandler, HTTPServer
    from urllib.parse import unquote, urlsplit
    with ZipFile(root / 'slices.zip') as z:
        files = {'/' + k: z.read(k) for k in z.namelist() if k == 'index.html' or k.endswith('.png')}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            path = unquote(urlsplit(self.path).path)
            if path == '/done':
                self.server.done = True
                self.send_response(204)
                self.end_headers()
                return
            if path not in files:
                self.send_error(404)
                return
            b = files[path]
            self.send_response(200)
            self.send_header('Content-Type', 'image/png' if path.endswith('.png') else 'text/html; charset=UTF-8')
            self.send_header('Content-Length', str(len(b)))
            self.end_headers()
            self.wfile.write(b)

    with HTTPServer(('127.0.0.1', 0), Handler) as server:
        server.done = False
        server.timeout = 120
        server.handle_timeout = lambda: setattr(server, 'done', True)
        print('http://127.0.0.1:%d/index.html' % server.server_port, flush=True)
        while not server.done:
            server.handle_request()


if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('requires Python assertions')
    check()
    if '--serve' in sys.argv:
        serve()
