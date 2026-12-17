"""Validate the browser PDF workflow using independent parsers and two renderers."""
from io import BytesIO
from pathlib import Path
import shutil
import subprocess
import tempfile

import pikepdf
import pypdfium2
from PIL import Image
from psd_tools import PSDImage
from psd_tools.constants import Tag

root = Path('output/playwright')
book = root / 'pdf-print.pdf'
assert book.read_bytes() == (root / 'pdf-identical.pdf').read_bytes()
with pikepdf.open(book) as f:
    assert not f.check_pdf_syntax() and len(f.pages) == 2 and len(f.attachments) == 2
    for i, page in enumerate(f.pages):
        private = page.PieceInfo.AdobePhotoshop.Private
        assert private.CompositeImage.BitsPerComponent == 16
        assert private.StandardImageFileData.read_bytes()[:8] == b'8BIMLr16'
        size = (340, 540) if i == 0 else (540, 340)
        assert (private.CompositeImage.Width, private.CompositeImage.Height) == size
        attached = list(f.attachments.values())[i].get_file().read_bytes()
        psd = PSDImage.open(BytesIO(attached))
        assert psd.size == size and psd.depth == 16
        assert list(page.TrimBox[:2]) == [28, 28]
        assert list(page.BleedBox[:2]) == [20, 20]
        assert (page.MediaBox[2] * 2 - 80, page.MediaBox[3] * 2 - 80) == size
with pikepdf.open(root / 'pdf-edited.pdf') as f:
    assert not f.check_pdf_syntax() and len(f.pages) == 1 and len(f.attachments) == 0
    layers = f.pages[0].PieceInfo.AdobePhotoshop.Private.StandardImageFileData.read_bytes()
    assert '测试页 · 02'.encode('utf-16be') in layers

source = PSDImage.open(root / 'pdf-placed.psd')[-1]
assert source.smart_object.data == (root / 'chart.pdf').read_bytes()
record = source.tagged_blocks.get_data(Tag.SMART_OBJECT_LAYER_DATA2)
if not record:
    record = source.tagged_blocks.get_data(Tag.SMART_OBJECT_LAYER_DATA1)
assert (record.data[b'PgNm'], record.data[b'totalPages'], record.data[b'Crop']) == (2, 2, 5)
assert source.smart_object.transform_box == (468, 312, 1068, 312, 1068, 712, 468, 712)
image = PSDImage.open(root / 'pdf-image.psd').topil()
assert image.mode == 'RGBA' and image.size == (32, 16)
assert image.getpixel((5, 4)) == (255, 149, 62, 255)
assert image.getpixel((26, 8)) == (20, 150, 80, 153)


def check_color(rendered, center):
    x, y = rendered.width // 2, rendered.height // 2
    actual = rendered.convert('RGB').getpixel((x, y))
    assert all(abs(a - b) <= 1 for a, b in zip(actual, center)), (actual, center, x, y)
    assert rendered.convert('RGB').getpixel((40, 40)) == (255, 255, 255)


assert shutil.which('pdftoppm'), 'Install Poppler for the second renderer'
with tempfile.TemporaryDirectory() as t:
    prefix = Path(t) / 'proof'
    subprocess.run(['pdftoppm', '-png', '-r', '72', str(book), str(prefix)], check=True)
    pdf = pypdfium2.PdfDocument(book)
    for i, color in enumerate([(0, 128, 0), (0, 0, 255)]):
        with Image.open(str(prefix) + f'-{i+1}.png') as frame:
            check_color(frame, color)
        page = pdf[i]
        frame = page.render(scale=1)
        check_color(frame.to_pil(), color)
        frame.close()
        page.close()
    pdf.close()
print('Checked 16-bit layer records, attached PSDs, boxes, two renderers, image alpha and placed PDF.')
