"""Independent PSD plates, editable type, PDF graphs, text and two page renderers."""

import json
import logging
from pathlib import Path
import subprocess
import sys
import tempfile

import numpy as np
import pikepdf
from PIL import Image
from psd_tools import PSDImage
from psd_tools.psd.image_resources import TYPES
from pypdf import PdfReader
import pypdfium2 as pdfium

if not __debug__:
    raise RuntimeError("Enable assertions")
logging.disable(logging.CRITICAL)
TYPES.pop(1074, None)
root = Path(sys.argv[1])
specs = json.loads((root / "cases.json").read_bytes())
assert len(specs) == 12
seen = 0
total = 0
equal = 0
peak = 0
warnings = []
files = []
poppler = 0


def read_tints(path, row, text):
    psd = PSDImage.open(path)
    assert len(psd) == 7 and psd[-1].kind == "type" and psd[-1].text == text, path
    assert psd.size == (313, 191) and psd.depth == row["depth"]
    if path.parent.name in ("edited", "second"):
        assert psd[1].name == "New label", path
    raw = psd._record.image_data.get_data(psd._record.header)
    n = len(row["inks"])
    return np.stack(
        [
            np.frombuffer(plane, dtype="u1" if psd.depth == 8 else ">u2").reshape(
                191, 313
            )
            for plane in raw[-n:]
        ],
        axis=0,
    ).astype(np.int32)


def inspect_pdf(path, text):
    global seen, poppler
    native = path.parent.name in ("returned", "second")
    with pikepdf.open(path) as pdf:
        checks = pdf.check_pdf_syntax()
        if native:
            assert all(
                "shared identifier" in err
                or "hint table" in err
                or "input stream is complete" in err
                for err in checks
            ), checks
        else:
            assert not checks, (path, checks)
        warnings.extend(checks)
        assert len(pdf.pages) == 1
        page = pdf.pages[0]
        private = page.PieceInfo.AdobePhotoshop.Private
        assert private.RoundTrip and private.StandardImageFileLength > 0
        if not native:
            for im in page.Resources.XObject.values():
                if im.get("/BitsPerComponent") == 16:
                    assert im.get("/DecodeParms") is None, path
    if native or "-rename" in path.name:
        value = PdfReader(path).pages[0].extract_text()
        assert "".join(value.split()) == text.replace(" ", ""), (path, value)
    doc = pdfium.PdfDocument(path)
    page = doc[0]
    pix = page.render(scale=2)
    a = np.asarray(pix.to_pil().convert("RGB")).copy()
    pix.close()
    page.close()
    doc.close()
    assert a.shape == (191, 313, 3), path
    assert 45 < a[76, 226].mean() < 121 and a[76:110, 24:224].max() > 190, (
        path,
        a[76, 226],
    )
    if not native:
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder) / "preview"
            subprocess.run(
                ["pdftoppm", "-r", "144", "-singlefile", "-png", str(path), str(base)],
                check=True,
            )
            b = np.array(Image.open(base.with_suffix(".png")).convert("RGB"))
            assert (
                b.shape == a.shape
                and 37 < b[76, 226].mean() < 151
                and b[76:110, 24:224].max() > 190
            ), (path, b[76, 226])
            poppler += 1
    seen += 1
    return a


for row in specs:
    name = row["file"]
    psd = name + ".psd"
    pdf = name + ".pdf"
    original = read_tints(root / "input" / psd, row, "Coast 2018")
    assert original.shape[0] == len(row["inks"])
    for i, ink in enumerate(row["inks"]):
        assert (
            original[i, ink["y"], ink["x"]] == ink["inside"]
            and original[i, 0, 0] == ink["outside"]
        )
    for folder, suffix, text in [
        ("returned", "-before", "Coast 2018"),
        ("returned", "-after", "Shore 2026"),
        ("returned", "-reopen", "Shore 2026"),
        ("edited", "", "Harbor 2027"),
        ("second", "-rename", "Shore 2026"),
        ("second", "-before", "Harbor 2027"),
        ("second", "-after", "Design 2028"),
        ("second", "-reopen", "Design 2028"),
    ]:
        path = root / folder / (name + suffix + ".psd")
        a = read_tints(path, row, text)
        delta = np.abs(a - original)
        assert delta.max() <= (1 if row["depth"] == 16 else 0), (path, delta.max())
        peak = max(peak, int(delta.max()))
        total += a.size
        equal += int(np.count_nonzero(delta == 0))
    one = inspect_pdf(root / "input" / pdf, "Coast 2018")
    two = inspect_pdf(root / "returned" / pdf, "Shore 2026")
    same = inspect_pdf(root / "edited" / (name + "-rename.pdf"), "Shore 2026")
    three = inspect_pdf(root / "edited" / pdf, "Harbor 2027")
    four = inspect_pdf(root / "second" / pdf, "Design 2028")
    assert np.array_equal(two, same), name
    for pair in [(one, three), (two, four)]:
        assert (
            np.count_nonzero(pair[0][76:110, 24:224] != pair[1][76:110, 24:224]) > 300
        ), name
    files.append(name)
report = dict(
    files=files,
    pdfium=seen,
    poppler=poppler,
    plateSamples=total,
    identical=equal,
    peak=peak,
    nativeWarnings=len(warnings),
)
(root / "verified.json").write_text(json.dumps(report, indent=2), encoding="utf8")
print(report)
