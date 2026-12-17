"""Build curriculum/kanji_strokes.json (stroke order) from KanjiVG.

Run once on a dev machine when the data should be refreshed (the result is
committed; the server never downloads anything):

    curl -L -o /tmp/kanjivg.xml.gz \
      https://github.com/KanjiVG/kanjivg/releases/download/r20260714/kanjivg-20260714.xml.gz
    python scripts/build_kanji_strokes.py /tmp/kanjivg.xml.gz

Writes {kanji: [svg path, ...]} with the strokes in writing order, in KanjiVG's
109 x 109 box, for every kanji in curriculum/kanji.json.

KanjiVG is copyright (C) 2009-2013 Ulrich Apel and is used under the Creative
Commons Attribution-Share Alike 3.0 licence (http://kanjivg.tagaini.net).
"""

import gzip
import json
import re
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "curriculum" / "kanji_strokes.json"
ATTRIBUTION = "KanjiVG (C) Ulrich Apel, kanjivg.tagaini.net, CC BY-SA 3.0"
STROKE_ID = re.compile(r"-s(\d+)$")


def _short(d: str) -> str:
    """Trim numbers to one decimal place and tidy spaces: about a third smaller."""
    d = re.sub(r"(\d+\.\d)\d+", r"\1", d)
    return re.sub(r"\s+", " ", d).strip()


def main(xml_gz: str) -> None:
    wanted = {k for k in json.loads((ROOT / "curriculum" / "kanji.json").read_text("utf-8")) if not k.startswith("_")}
    out: dict[str, list[str]] = {}
    with gzip.open(xml_gz, "rb") as f:
        for _, el in ET.iterparse(f, events=("end",)):
            if el.tag != "kanji":
                continue
            kid = el.get("id", "")  # kvg:kanji_091ce; variants carry a suffix (…-Kaisho)
            code = kid.removeprefix("kvg:kanji_")
            if "-" not in code:
                ch = chr(int(code, 16))
                if ch in wanted:
                    strokes = []
                    for p in el.iter("path"):
                        m = STROKE_ID.search(p.get("id", ""))
                        if m and p.get("d"):
                            strokes.append((int(m.group(1)), _short(p.get("d"))))
                    out[ch] = [d for _, d in sorted(strokes)]
            el.clear()
    missing = sorted(wanted - out.keys())
    data = {"_source": ATTRIBUTION, "_box": 109, **dict(sorted(out.items()))}
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), "utf-8")
    print(f"wrote {len(out)} kanji to {OUT} ({OUT.stat().st_size // 1024} KB); missing {len(missing)}: "
          f"{''.join(missing[:40])}")


if __name__ == "__main__":
    main(sys.argv[1])
