"""Independent check for tests/browser.shortcuts.js exports."""
import json
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

folder = Path(sys.argv[1] if len(sys.argv) > 1 else "output/playwright")
portable = json.loads((folder / "keys.json").read_text(encoding="utf-8"))
assert portable["version"] == 1 and portable["format"] == "PhotoSuper.Shortcuts"
profile = portable["profile"]
assert profile["hidden"] == ["new"] and profile["colors"] == {"open": "green"}
assert profile["bindings"]["tone:levels"] == []
assert profile["bindings"]["newLayer"] == ["Mod+Shift+N", "Mod+L"]
assert profile["bindings"]["tool-brush"] == ["K"]

root = ET.parse(folder / "keys.kys").getroot()
assert root.tag == "photoshop-keyboard-shortcuts" and root.get("version") == "4"
assert root.get("filename") == "Ink Keys"
assert root.find("./tool[@key='1886286946']").text == "K"
assert root.find("./command[@id='1801']/shortcut") is None
new = root.findall("./command[@id='1099']/shortcut")
assert [t.text.replace("Ctrl", "Cmd") for t in new] == ["Shift+Cmd+N", "Cmd+L"]


class Summary(HTMLParser):
    rows = 0

    def handle_starttag(self, tag, attrs):
        assert tag not in {"script", "iframe", "object", "img"}
        if tag == "tr":
            self.rows += 1


summary = Summary()
summary.feed((folder / "keys.html").read_text(encoding="utf-8"))
summary.close()
assert summary.rows > 500
print(f"{summary.rows - 1} HTML commands, {len(root)} KYS records, JSON and KYS bindings verified.")
