"""Check public text extraction, highlight bounds and pixel identity in two independent readers."""

from pathlib import Path
import re
import numpy as np
import pikepdf
from pypdf import PdfReader
import pypdfium2 as pdfium

if not __debug__:
    raise RuntimeError("Enable assertions")
root = Path("output/playwright")
expected = [
    "Morning 2027 · 海岸手册 Lumière — Bretagne & Café 第一行标题 下一行中文和 numbers 45 Rotate 36° A😊B · Æuß · Iñtërnâtiônàl",
    "PUBLIC / 可检索",
    "".join(chr(0x4E00 + i) for i in range(540)),
]


def compact(value):
    return re.sub(r"\s+", "", value)


def page(name, number=0):
    path = root / (name + ".pdf")
    with pikepdf.open(path) as pdf:
        assert not pdf.check_pdf_syntax(), name
    doc = pdfium.PdfDocument(path)
    item = doc[number]
    text = item.get_textpage()
    raw = text.get_text_bounded()
    second = PdfReader(path).pages[number].extract_text()
    assert compact(raw) == compact(second), (name, raw, second)
    pix = item.render(scale=2)
    image = np.asarray(pix.to_pil()).copy()
    if raw:
        for index, ch in enumerate(raw):
            if not ch.isascii() or not ch.isalpha():
                continue
            # PDFium exposes UTF-16 indices. Validate a real footprint,
            # including the angled word, not an invisible baseline.
            i = len(raw[:index].encode("utf-16-le")) // 2
            x, y, r, t = text.get_charbox(i)
            assert r - x > 1.5 and t - y > 7, (name, ch, x, y, r, t)
            height = image.shape[0]
            box = image[
                max(0, int(height - 2 * t)) : int(height - 2 * y) + 1,
                max(0, int(2 * x)) : int(2 * r) + 1,
            ]
            assert box.size and box.min() < 180, (name, ch, x, y, r, t)
    pix.close()
    text.close()
    item.close()
    doc.close()
    return compact(raw), image


samples = 0
for i, key in enumerate(["search-card", "search-private"]):
    raw, control = page(key + "-flat")
    assert raw == ""
    for name, idx in [(key + "-browser", 0), (key + "-node", 0), ("search-book", i)]:
        actual, image = page(name, idx)
        assert actual == compact(expected[i]), (name, actual)
        assert np.array_equal(image, control), name
        samples += image.size
assert page("search-alphabet")[0] == expected[2]
print(
    "PDFium and pypdf text, glyph bounds, 540 distinct CJK characters, seven omitted layers and",
    samples,
    "page samples verified",
)
