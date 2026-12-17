"""Synthetic page, transparency, compressed xref, rotation and password prompts."""
from base64 import b64decode
from io import BytesIO
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
import pikepdf

folder = Path('output/playwright')
folder.mkdir(parents=True, exist_ok=True)
# A 32 x 16 RGBA test strip. The right swatch is partly transparent.
strip = b64decode('iVBORw0KGgoAAAANSUhEUgAAACAAAAAQCAYAAAB3AH1ZAAAABHNCSVQICAgIfAhkiAAAAAFzUkdCAK7OHOkAAAA7'
                  'SURBVEiJY/w/1e4/AwVAlFFoFiX6mSjRTA0w6oBRB4w6YNQBow4YcAewUGrAm6wN6ZToH/AQGHAHAAAvLQYifNBcGgAAAABJRU5ErkJggg==')
source = BytesIO()
c = canvas.Canvas(source, pagesize=(360, 240), pageCompression=1, invariant=1)
c.setTitle('PhotoSuper sample')
c.setFillColor(colors.red)
c.rect(40, 30, 120, 50, fill=1, stroke=0)
c.setFillColor(colors.blue)
c.circle(200, 120, 33, fill=1, stroke=0)
c.drawString(65, 165, 'PhotoSuper')
c.drawImage(ImageReader(BytesIO(strip)), 140, 170, width=160, height=40, mask='auto')
c.showPage()
c.setFillColor(colors.green)
c.rect(80, 90, 200, 60, fill=1, stroke=0)
c.showPage()
c.save()
source.seek(0)
with pikepdf.open(source) as d:
    for p in d.pages:
        p.CropBox = pikepdf.Array([20, 10, 320, 210])
        p.BleedBox = pikepdf.Array([25, 15, 315, 205])
        p.TrimBox = pikepdf.Array([35, 25, 305, 195])
        p.ArtBox = pikepdf.Array([40, 30, 300, 190])
    d.pages[1].Rotate = 90
    d.save(folder / 'chart.pdf', object_stream_mode=pikepdf.ObjectStreamMode.generate)
    d.save(folder / 'locked.pdf', encryption=pikepdf.Encryption(user='123', owner='QA'))
