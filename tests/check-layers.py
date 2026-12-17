"""Independently check the records edited by browser.layers.js."""
from psd_tools import PSDImage

doc = PSDImage.open("output/playwright/layers.psd")
assert [l.layer_id for l in doc] == [1, 5, 6, 8, 7]
assert len(doc[1]) == 3
subtitle, title, section = doc[2:]
assert title.text == "Dolomiti" and title.transform[4:] == (82, 318)
assert subtitle.transform[4:] == (97, 392)
assert section.transform[4:] == (166, 114)
groups = doc.image_resources.get_data(1026)
enabled = doc.image_resources.get_data(1072)
assert len(groups) == len(enabled) == 9
assert groups[6] == groups[7] != 0 and not any(groups[:6]) and not groups[8]
assert enabled[6:] == [0, 1, 1]
assert int(section.tagged_blocks.get_data(b"lspf")) & 4
assert int(title.tagged_blocks.get_data(b"lclr")) == int(subtitle.tagged_blocks.get_data(b"lclr")) == 2
assert int(title.tagged_blocks.get_data(b"knko")) == 2
assert int(title.tagged_blocks.get_data(b"infx")) == 1
assert list(title.tagged_blocks.get_data(b"brst")) == [2]
ranges = title._record.blending_ranges
assert ranges.composite_ranges[0] == (0, 65535)
assert 60 <= ranges.composite_ranges[1][0] <= 62
assert ranges.channel_ranges[0][0] == (87, 220 * 256 + 255)
print("Verified links across group boundaries, locks, labels, channel, knockout and split Blend If handles")
