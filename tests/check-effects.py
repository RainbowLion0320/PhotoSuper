"""Read a browser-produced effects PSD independently. Does not change it."""
from pathlib import Path
from psd_tools import PSDImage

doc = PSDImage.open(Path('output/playwright/ui-effects.psd'))
layers = {l.layer_id:l for l in doc.descendants()}
caption = layers[7]
assert caption.kind == 'type' and caption.fill_opacity == 133
shadow, = caption.effects
assert shadow.name == 'DropShadow' and shadow.opacity == 70 and shadow.size == 8
levels = next(l for l in layers.values() if l.kind == 'levels')
assert levels.data[0].input_floor == 24 and levels.data[0].gamma == 135
assert levels.data[2].output_ceiling == 196
curve = next(l for l in layers.values() if l.kind == 'curves')
assert curve.clipping
assert len(curve.data.data) == 2 and len(curve.data.data[1]) == 3
assert curve.data.data[1][1] != (0,0)
print('psd-tools verified editable type, fill opacity, drop shadow, RGB/green levels and a clipped channel curve.')
