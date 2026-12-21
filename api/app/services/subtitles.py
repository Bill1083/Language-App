"""Read subtitle files (SRT, WebVTT, ASS/SSA) into timed lines.

Formatting is stripped (HTML-style tags, ASS override blocks like {\\an8}),
line breaks inside a cue become spaces, and YouTube's "rolling" auto-captions
— where each cue repeats the previous line plus a few new words — are collapsed
so every sentence appears once.
"""

import re
from dataclasses import dataclass

MAX_LINES = 3000  # ~2 hours of dialogue; protects the annotation step from huge files
MAX_LINE_CHARS = 300


@dataclass
class Cue:
    start_ms: int
    end_ms: int
    text: str


class SubtitleError(ValueError):
    pass


_TIME = re.compile(r"(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})")
_TAGS = re.compile(r"<[^>]+>")
_ASS_OVERRIDES = re.compile(r"\{[^}]*\}")
_SPACES = re.compile(r"[ \t　]+")
_NOT_DIALOGUE = {"sign", "signs", "song", "songs", "op", "ed", "opening", "ending", "kara", "karaoke", "title",
                 "lyrics", "insert"}


def decode(data: bytes) -> str:
    """Subtitle files come in UTF-8 (with or without BOM), UTF-16 or Shift-JIS."""
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        return data.decode("utf-16")
    for encoding in ("utf-8-sig", "cp932"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise SubtitleError("Couldn't read the subtitle file — save it as UTF-8 and try again.")


def _ms(stamp: str) -> int:
    m = _TIME.search(stamp)
    if not m:
        raise SubtitleError(f"Unreadable timestamp: {stamp.strip()[:40]}")
    h, mi, s, frac = m.groups()
    return ((int(h or 0) * 60 + int(mi)) * 60 + int(s)) * 1000 + int(frac.ljust(3, "0")[:3])


def _clean(text: str) -> str:
    text = text.replace("\\N", " ").replace("\\n", " ").replace("\\h", " ")
    text = _ASS_OVERRIDES.sub("", _TAGS.sub("", text))
    text = text.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">")
    return _SPACES.sub(" ", " ".join(part.strip() for part in text.splitlines())).strip()


def _parse_blocks(text: str) -> list[Cue]:
    """SRT and WebVTT: blank-line separated blocks with an `a --> b` line."""
    cues = []
    for block in re.split(r"\n\s*\n", text.replace("\r\n", "\n").replace("\r", "\n")):
        lines = [ln for ln in block.split("\n") if ln.strip()]
        at = next((i for i, ln in enumerate(lines) if "-->" in ln), None)
        if at is None:
            continue  # WEBVTT header, NOTE/STYLE blocks, stray numbers
        start, _, end = lines[at].partition("-->")
        body = _clean("\n".join(lines[at + 1:]))
        if body:
            cues.append(Cue(_ms(start), _ms(end.split()[0] if end.split() else end), body))
    return cues


def _parse_ass(text: str) -> list[Cue]:
    cues, fields = [], None
    for line in text.splitlines():
        if line.startswith("Format:") and fields is None and "Text" in line:
            fields = [f.strip().lower() for f in line[7:].split(",")]
        elif line.startswith("Dialogue:"):
            names = fields or ["layer", "start", "end", "style", "name", "marginl", "marginr", "marginv",
                               "effect", "text"]
            parts = line[9:].split(",", len(names) - 1)
            row = dict(zip(names, (p.strip() for p in parts), strict=False))
            # On-screen signs, song lyrics and karaoke aren't dialogue
            if set(re.findall(r"[a-z]+", row.get("style", "").lower())) & _NOT_DIALOGUE:
                continue
            body = _clean(row.get("text", ""))
            if body:
                cues.append(Cue(_ms(row["start"]), _ms(row["end"]), body))
    return cues


def _collapse_rolling(cues: list[Cue]) -> list[Cue]:
    """YouTube auto-captions repeat the previous line at the start of the next cue."""
    out: list[Cue] = []
    shown = ""  # the previous cue's full text (before trimming what it repeated)
    for cue in cues:
        if out and cue.start_ms <= out[-1].end_ms + 100:
            prev = out[-1]
            if cue.text in (shown, prev.text):  # the same words again: just keep them on screen longer
                prev.end_ms = max(prev.end_ms, cue.end_ms)
                continue
            if shown and cue.text.startswith(shown):
                rest = cue.text[len(shown):].strip()
                out.append(Cue(prev.end_ms, cue.end_ms, rest))
                shown = cue.text
                continue
        out.append(cue)
        shown = cue.text
    return out


def parse(data: bytes, filename: str = "") -> list[Cue]:
    text = decode(data)
    name = filename.lower()
    if name.endswith((".ass", ".ssa")) or "[Events]" in text:
        cues = _parse_ass(text)
    else:
        cues = _parse_blocks(text)
    cues = sorted((c for c in cues if c.end_ms > c.start_ms), key=lambda c: c.start_ms)
    cues = _collapse_rolling(cues)
    if not cues:
        raise SubtitleError("No subtitle lines found — is this an .srt, .vtt or .ass file?")
    if len(cues) > MAX_LINES:
        raise SubtitleError(f"That's {len(cues)} lines — the limit is {MAX_LINES}.")
    for c in cues:
        c.text = c.text[:MAX_LINE_CHARS]
    return cues


# ---------------------------------------------------------------- one sentence per line

LINES_VERSION = 2  # bump when splitting changes: existing videos are re-split and re-prepared
# Short enough for a beginner to read in one go: about one breath of speech.
MAX_CHARS = {"ja": 16}  # longer lines are split at a comma or space, then after a particle
DEFAULT_MAX_CHARS = 45  # about 6–9 words
MIN_PIECE = 4  # never leave a scrap like 「ね。」 on its own
_ENDS = re.compile(r"[。！？!?…]+[」』）)\"']*|(?<=[a-zà-ÿ\d])[.]+[\"')]*(?=\s)", re.I)
_COMMAS = re.compile(r"[、，,；;：:　]|\s[-–—]\s")
# Japanese without commas: a particle (or て-form) right before a kanji or katakana word is a
# natural place to breathe, e.g. 私は|学校に|行きます. Never cuts inside a word written in kana.
_JA_BREAK = re.compile(r"(?:から|けど|ので|のに|は|が|を|に|で|と|も|へ|て|ね|よ)(?=[一-鿿ァ-ヿ々])")


def _sentences(text: str) -> list[str]:
    parts, last = [], 0
    for m in _ENDS.finditer(text):
        parts.append(text[last:m.end()])
        last = m.end()
    parts.append(text[last:])
    return [p.strip() for p in parts if p.strip()]


def _shorten(text: str, limit: int) -> list[str]:
    """Split an over-long sentence at the comma nearest its middle (repeatedly)."""
    if len(text) <= limit:
        return [text]
    def fit(ends: list[int]) -> list[int]:
        return [e for e in ends if MIN_PIECE <= e <= len(text) - MIN_PIECE]

    cuts = fit([m.end() for m in _COMMAS.finditer(text)])
    if not cuts and " " in text.strip():
        cuts = fit([m.end() for m in re.finditer(r"\s+", text)])
    if not cuts:
        cuts = fit([m.end() for m in _JA_BREAK.finditer(text)])
    if not cuts:
        return [text]
    cut = min(cuts, key=lambda c: abs(c - len(text) / 2))
    return _shorten(text[:cut].strip(), limit) + _shorten(text[cut:].strip(), limit)


def _merge_scraps(parts: list[str]) -> list[str]:
    out: list[str] = []
    for p in parts:
        if out and (len(p) < MIN_PIECE or len(out[-1]) < MIN_PIECE):
            out[-1] = f"{out[-1]}{'' if re.search(r'[぀-ヿ一-鿿]', p) else ' '}{p}".strip()
        else:
            out.append(p)
    return out


def snap_to_pauses(cues: list[Cue], silences: list[tuple[int, int]], reach: int = 700) -> list[Cue]:
    """Move each line's edges onto the nearest pause in the speech (ms), so a line ends when
    the speaker stops rather than when the subtitle file (or a transcription guess) says.
    "Pause after each line" then stops between phrases instead of mid-word."""
    if not silences:
        return cues
    out = [Cue(c.start_ms, c.end_ms, c.text) for c in cues]
    for i, cue in enumerate(out):
        nxt = out[i + 1] if i + 1 < len(out) else None
        limit = nxt.end_ms - 300 if nxt else cue.end_ms + reach  # never swallow the next line
        # a pause a little before the end (the file runs long) or up to `reach` after it (it cuts off early)
        near = [s for s in silences
                if cue.start_ms + 300 < s[0] < limit and -350 <= s[0] - cue.end_ms <= reach]
        if not near:
            continue
        gap = min(near, key=lambda s: abs(s[0] - cue.end_ms))
        cue.end_ms = gap[0] + 120  # a breath after the last sound
        if nxt is not None:
            # the next line starts when the speaker starts again
            nxt.start_ms = max(cue.end_ms, gap[1] - 120) if nxt.start_ms <= gap[1] else max(nxt.start_ms, cue.end_ms)
    return out


def split_cues(cues: list[Cue], lang: str, silences: list[tuple[int, int]] | None = None) -> list[Cue]:
    """One sentence per line, so "pause after each line" pauses after each sentence.

    A cue with several sentences (or one very long one) is split. Where the audio could be
    analysed (`silences`, ms), each cut goes in the pause nearest to where the text says it
    should be; otherwise the time is shared out by length of text."""
    limit = MAX_CHARS.get(lang, DEFAULT_MAX_CHARS)
    silences = silences or []
    out: list[Cue] = []
    for cue in cues:
        parts = _merge_scraps([piece for s in _sentences(cue.text) for piece in _shorten(s, limit)])
        if len(parts) <= 1:
            out.append(cue)
            continue
        total = sum(len(p) for p in parts)
        length = cue.end_ms - cue.start_ms
        start, done = cue.start_ms, 0
        for k, part in enumerate(parts):
            done += len(part)
            if k == len(parts) - 1:
                out.append(Cue(start, cue.end_ms, part))
                break
            guess = cue.start_ms + length * done // total
            # a pause inside the cue near the guess: speech stops there
            near = [s for s in silences if start + 300 < s[0] and s[1] < cue.end_ms - 300
                    and abs((s[0] + s[1]) // 2 - guess) <= length // 4]
            if near:
                gap = min(near, key=lambda s: abs((s[0] + s[1]) // 2 - guess))
                end, nxt = gap[0], gap[1]
            else:
                end = nxt = guess
            if end - start < 400:  # too short to be a line of its own
                end = nxt = start + 400
            out.append(Cue(start, end, part))
            start = nxt
    return snap_to_pauses(out, silences)
