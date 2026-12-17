"""Independent read-back of browser.atn.js. Run at the repository root."""
from pathlib import Path
import runpy
from psd_tools import PSDImage

if not __debug__:
    raise RuntimeError("Enable assertions")

parse = runpy.run_path("scripts/verify-atn.py")["parse"]
root = Path("output/playwright")
original = Path("validation/photoshop/PhotoSuper.atn").read_bytes()
assert (root / "offset.atn").read_bytes() == original
for name, count, percentage in (("offset", 3, 60), ("offset-revised", 1, 50)):
    group, actions, trailing = parse((root / (name + ".atn")).read_bytes())
    assert group == "PhotoSuper" and len(actions) == count and not trailing
    steps = actions[0][1]
    assert [v[0] for v in steps] == ["duplicate", "set", "move"]
    assert steps[1][3][b"T   "][b"Opct"].value == percentage
    point = steps[2][3][b"T   "]
    assert (point[b"Hrzn"].value, point[b"Vrtc"].value) == (10, 5)

doc = PSDImage.open(root / "offset.psd")
assert doc[-1].name == "Offset" and doc[-1].opacity == 153
assert doc[-1].bbox == (18, 13, 29, 20) and doc[-2].bbox == (8, 8, 19, 15)
assert all(a.data == b.data for a, b in zip(doc[-1]._channels, doc[-2]._channels))
print("Verified unchanged and revised native actions and the translated PSD copy.")
