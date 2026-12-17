"""Animated kanji pictures: the stroke-order data (KanjiVG) and a small moving
scene of each kanji's memory hook, drawn by the LLM as SVG *on the kanji's own
strokes* so that the picture visibly turns into the character.

The scene is stored sanitised (an allowlist of shapes and attributes, no
scripts, links or external references) and without styling; Parlo adds its own
paper texture, filters and animation keyframes when serving it, so every scene
shares one look and the motion can be tuned later without redrawing anything.
"""

import json
import logging
import math
import re
import xml.etree.ElementTree as ET
from functools import lru_cache
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import get_settings
from ..models import AppSetting, Kanji
from ..providers.base import ChatMessage, ProviderError

log = logging.getLogger("parlo.kanji_art")

BOX = 109  # KanjiVG's coordinate box; scenes are drawn in the same box so they line up
AUTO_KEY = "kanji_art_auto"  # app_settings: draw scenes automatically when kanji are reached
MAX_INPUT = 60_000
MAX_SVG = 40_000
MAX_ELEMENTS = 700


class ArtError(ValueError):
    pass


# ------------------------------------------------------------------ strokes

@lru_cache
def _strokes_file() -> dict[str, list[str]]:
    path = get_settings().curriculum_dir / "kanji_strokes.json"
    if not path.exists():
        return {}
    return {k: v for k, v in json.loads(path.read_text("utf-8")).items() if not k.startswith("_")}


def stroke_paths(char: str) -> list[str]:
    """The kanji's strokes as SVG path data, in writing order (109 x 109 box)."""
    return _strokes_file().get(char, [])


_TOKEN = re.compile(r"[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?")
_ARGS = {"M": 2, "L": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "T": 2, "A": 7, "Z": 0}


def path_points(d: str) -> list[tuple[float, float]]:
    """Every end and control point of a path, absolute (enough for a direction and a bounding box)."""
    tokens = _TOKEN.findall(d)
    pts: list[tuple[float, float]] = []
    x = y = sx = sy = 0.0
    i, cmd = 0, ""
    while i < len(tokens):
        if tokens[i].isalpha():
            cmd = tokens[i]
            i += 1
            if cmd in "Zz":
                x, y = sx, sy
                pts.append((x, y))
                continue
        if not cmd:
            break
        n = _ARGS[cmd.upper()]
        nums = tokens[i:i + n]
        if len(nums) < n or any(t.isalpha() for t in nums):
            break
        v = [float(t) for t in nums]
        i += n
        rel = cmd.islower()
        c = cmd.upper()
        ox, oy = (x, y) if rel else (0.0, 0.0)
        if c == "H":
            x = v[0] + (x if rel else 0)
        elif c == "V":
            y = v[0] + (y if rel else 0)
        elif c == "A":
            x, y = v[5] + ox, v[6] + oy
        else:
            pairs = [(v[k] + ox, v[k + 1] + oy) for k in range(0, n, 2)]
            pts += pairs[:-1]
            x, y = pairs[-1]
        pts.append((x, y))
        if c == "M":
            sx, sy = x, y
            cmd = "l" if rel else "L"  # extra pairs after a move are lines
    return pts


def describe_stroke(n: int, d: str) -> str:
    pts = path_points(d)
    if not pts:
        return f"{n}. (unreadable)"
    (x0, y0), (x1, y1) = pts[0], pts[-1]
    dx, dy = x1 - x0, y1 - y0
    if abs(dx) < 3 and abs(dy) < 3:
        kind = "dot"
    elif abs(dx) > 2 * abs(dy):
        kind = "horizontal"
    elif abs(dy) > 2 * abs(dx):
        kind = "vertical"
    else:
        kind = "diagonal down-" + ("right" if dx > 0 else "left") if dy > 0 else "diagonal up-" + (
            "right" if dx > 0 else "left")
    chord = math.hypot(dx, dy) or 1.0
    bend = max(abs(dy * (px - x0) - dx * (py - y0)) / chord for px, py in pts)
    if bend > 8 and kind != "dot":
        kind += ", bends/hooks"
    return f"{n}. {kind}, ({x0:.0f},{y0:.0f}) → ({x1:.0f},{y1:.0f}); path: {d}"


# ------------------------------------------------------------------ sanitiser

ELEMENTS = {"svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon", "defs",
            "linearGradient", "radialGradient", "stop", "clipPath"}
ATTRS = {"id", "class", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "width", "height",
         "points", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray",
         "stroke-miterlimit", "opacity", "fill-opacity", "stroke-opacity", "fill-rule", "clip-rule", "transform",
         "offset", "stop-color", "stop-opacity", "gradientUnits", "gradientTransform", "fx", "fy", "fr",
         "clip-path", "filter", "style"}
STYLE_PROPS = {"transform-origin", "animation-delay", "animation-duration", "opacity", "fill-opacity",
               "stroke-opacity", "mix-blend-mode"}
MOTIONS = {
    # class: (default transform-origin, animation)
    "sway": ("50% 100%", "pl-sway 4s ease-in-out infinite alternate"),
    "wobble": ("50% 100%", "pl-wobble 1.8s ease-in-out infinite alternate"),
    "bob": ("50% 50%", "pl-bob 3s ease-in-out infinite alternate"),
    "drift": ("50% 50%", "pl-drift 9s ease-in-out infinite alternate"),
    "wave": ("50% 50%", "pl-wave 3.2s ease-in-out infinite alternate"),
    "flicker": ("50% 100%", "pl-flicker 0.9s ease-in-out infinite alternate"),
    "twinkle": ("50% 50%", "pl-twinkle 2.2s ease-in-out infinite alternate"),
    "pulse": ("50% 50%", "pl-pulse 4s ease-in-out infinite alternate"),
    "spin": ("50% 50%", "pl-spin 24s linear infinite"),
    "fall": ("50% 50%", "pl-fall 3.5s linear infinite"),
}
RESERVED_IDS = {"paper", "wash", "grain"}
_URL_OK = re.compile(r"^url\(\s*#[A-Za-z][\w-]*\s*\)$")
_BAD_VALUE = re.compile(r"javascript|data:|expression|@import|\\|<|>|&", re.I)
_ID_OK = re.compile(r"^[A-Za-z][\w-]{0,40}$")
_STYLE_VALUE_OK = re.compile(r"^[\w\s.%#,()+-]+$")


def _local(name: str) -> tuple[str, bool]:
    """('path', False) for '{svg-ns}path'; namespaced attributes (xlink:href…) report True."""
    if name.startswith("{"):
        ns, _, local = name[1:].partition("}")
        return local, ns != "http://www.w3.org/2000/svg"
    return name, ":" in name


def _clean_value(name: str, value: str) -> str | None:
    value = value.strip()
    if not value or len(value) > 6000:
        return None
    if name == "style":  # judged per declaration: a bad one doesn't sink the rest
        kept = []
        for decl in value.split(";"):
            prop, _, val = decl.partition(":")
            prop, val = prop.strip().lower(), val.strip()
            if prop in STYLE_PROPS and val and _STYLE_VALUE_OK.match(val) and "url" not in val:
                kept.append(f"{prop}:{val}")
        return ";".join(kept) or None
    if _BAD_VALUE.search(value) or ("url(" in value and not _URL_OK.match(value)):
        return None
    if name == "id" and (not _ID_OK.match(value) or value in RESERVED_IDS):
        return None
    if name == "class":
        kept = [c for c in value.split() if c in MOTIONS]
        return " ".join(kept[:1]) or None
    return value


def sanitize_svg(text: str) -> str:
    """The drawing's inner markup with only allowed shapes and attributes. Raises ArtError."""
    if len(text) > MAX_INPUT:
        raise ArtError("drawing too large")
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S).strip()
    text = re.sub(r"^<\?xml[^>]*\?>", "", text).strip()
    if "<!" in text:
        raise ArtError("doctype or entity in drawing")
    try:
        root = ET.fromstring(text)
    except ET.ParseError as e:
        raise ArtError(f"not valid SVG: {e}") from None
    if _local(root.tag)[0] != "svg":
        raise ArtError("not an <svg> drawing")
    count = 0

    def clean(el: ET.Element) -> ET.Element | None:
        nonlocal count
        tag, foreign = _local(el.tag)
        if foreign or tag not in ELEMENTS or tag == "svg":
            return None
        count += 1
        if count > MAX_ELEMENTS:
            raise ArtError("drawing has too many shapes")
        out = ET.Element(tag)
        for raw, value in el.attrib.items():
            name, foreign_attr = _local(raw)
            if foreign_attr or name not in ATTRS or name.startswith("on"):
                continue
            v = _clean_value(name, value)
            if v is not None:
                out.set(name, v)
        for child in el:
            c = clean(child)
            if c is not None:
                out.append(c)
        # Stroked lines without a fill would default to a solid black fill.
        if tag in ("path", "polyline") and out.get("stroke") and "fill" not in out.attrib:
            out.set("fill", "none")
        # A CSS animation replaces the transform attribute, so a moving shape keeps
        # its placement on a wrapper group instead.
        if out.get("class") and out.get("transform"):
            wrapper = ET.Element("g", {"transform": out.attrib.pop("transform")})
            wrapper.append(out)
            return wrapper
        return out

    parts = [c for c in (clean(child) for child in root) if c is not None]
    if not parts:
        raise ArtError("empty drawing")
    body = "".join(ET.tostring(p, encoding="unicode") for p in parts)
    body = body.replace("ns0:", "").replace(':ns0="http://www.w3.org/2000/svg"', "")
    if len(body) > MAX_SVG:
        raise ArtError("drawing too large after cleaning")
    return body


# ------------------------------------------------------------------ serving

PALETTE = {
    "paper": "#F6EFE1", "sakura": "#F2C4CE", "rose": "#E39AA8", "matcha": "#B8D4A8", "pine": "#7FA88A",
    "mist": "#BFD7E6", "indigo": "#6F8FB0", "persimmon": "#F0A879", "sun": "#E07A5F", "sand": "#E6D3B3",
    "wood": "#B08D6A", "skin": "#F3D5B5", "ink": "#4A4A55", "soft-ink": "#8A8794", "white": "#FFFFFF",
}

_DEFS = (
    '<defs>'
    '<filter id="grain" x="0" y="0" width="100%" height="100%">'
    '<feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" seed="7"/>'
    '<feColorMatrix values="0 0 0 0 0.45 0 0 0 0 0.38 0 0 0 0 0.3 0 0 0 0.10 0"/></filter>'
    '<filter id="wash" x="-10%" y="-10%" width="120%" height="120%">'
    '<feTurbulence type="fractalNoise" baseFrequency="0.07" numOctaves="2" seed="2" result="t"/>'
    '<feDisplacementMap in="SourceGraphic" in2="t" scale="2.5"/><feGaussianBlur stdDeviation="0.25"/></filter>'
    '</defs>'
)

_KEYFRAMES = (
    "@keyframes pl-sway{from{transform:rotate(-3deg)}to{transform:rotate(3deg)}}"
    "@keyframes pl-wobble{from{transform:rotate(-4deg)}to{transform:rotate(4deg)}}"
    "@keyframes pl-bob{from{transform:translateY(-1px)}to{transform:translateY(1px)}}"
    "@keyframes pl-drift{from{transform:translateX(-3px)}to{transform:translateX(3px)}}"
    "@keyframes pl-wave{from{transform:translate(-1.5px,.4px)}to{transform:translate(1.5px,-.4px)}}"
    "@keyframes pl-flicker{from{transform:scale(1,.92);opacity:.85}to{transform:scale(1.03,1.06);opacity:1}}"
    "@keyframes pl-twinkle{from{opacity:.25}to{opacity:1}}"
    "@keyframes pl-pulse{from{transform:scale(.96)}to{transform:scale(1.05)}}"
    "@keyframes pl-spin{to{transform:rotate(360deg)}}"
    "@keyframes pl-fall{0%{transform:translateY(-6px);opacity:0}15%{opacity:1}85%{opacity:1}"
    "100%{transform:translateY(8px);opacity:0}}"
)


def _motion_css() -> str:
    rules = "".join(f".{name}{{transform-box:fill-box;transform-origin:{origin};animation:{anim}}}"
                    for name, (origin, anim) in MOTIONS.items())
    return (f"<style>{_KEYFRAMES}{rules}"
            "@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>")


def scene_document(body: str, still: bool = False) -> str:
    """The stored drawing wrapped with Parlo's paper, filters and (unless still) motion."""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {BOX} {BOX}">'
            f'{_DEFS}{"" if still else _motion_css()}'
            f'<rect width="{BOX}" height="{BOX}" fill="{PALETTE["paper"]}"/>'
            f'{body}'
            f'<rect width="{BOX}" height="{BOX}" filter="url(#grain)" pointer-events="none"/>'
            '</svg>')


async def auto_draw(db: AsyncSession) -> bool:
    row = await db.get(AppSetting, AUTO_KEY)
    return bool(row and row.value_json)


async def set_auto_draw(db: AsyncSession, on: bool) -> None:
    row = await db.get(AppSetting, AUTO_KEY)
    if row is None:
        db.add(AppSetting(key=AUTO_KEY, value_json=on))
    else:
        row.value_json = on
    await db.commit()


# ------------------------------------------------------------------ drawing

ART_SYSTEM = f"""You are an illustrator drawing tiny animated scenes that teach Japanese kanji.
Each scene illustrates the kanji's memory hook AND is built on the kanji's own strokes: the learner first
watches the kanji being written, then your scene fades in underneath it, and it must be obvious that the
kanji's strokes ARE parts of the picture (a vertical stroke becomes a spear or a tree trunk, a horizontal
stroke becomes a horizon, a roof or an arm, a box becomes a window or a field, dots become birds or drops).

Canvas: viewBox "0 0 {BOX} {BOX}" — exactly the box the kanji's stroke paths are given in. Parlo already paints
a cream paper background and a paper grain on top; do not paint a full-canvas background rect yourself
(a sky gradient or a ground wash that leaves edges soft is fine).

First decide the CONCEPT: one clear, concrete picture a learner can name at a glance, whose parts naturally
have the SHAPE of this kanji. Both matter equally: it shows the meaning, and you can see the kanji in it.
Start from the strokes, not from a scene. Look at each component of the kanji (the groups of strokes that sit
together) and ask what everyday object already looks like that, in that position: three strokes down the left
can be three splashes or waves; a small roof of strokes on top can be a straw hat or a sail; a box with strokes
inside can be a person's body in a kimono, a boat, a window or a net. Then choose the story that joins those
objects up and fits the meaning. Adapt or drop details of the memory hook if they don't fit the shape.

Rules for the composition:
- EVERY component of the kanji must be an object in the picture, in the same place, at the same size and
  following the same lines. Each stroke becomes a coloured object or part of one, lying along that stroke's
  path: reuse the stroke's path data with a coloured stroke-width 4–7 plus details on top, or build a filled
  shape closely around it. A learner tracing the kanji with a finger should be running along the picture.
- A pretty illustration of the meaning with the kanji floating over it is WRONG, even if it is clear. So is
  an object placed where the kanji has no strokes while the strokes themselves lie over empty background.
- Do NOT draw the kanji as dark ink lines: Parlo lays a faint ink outline of the kanji over your scene, so
  your job is the coloured picture underneath. Avoid large dark areas. No unnameable blocks or scribbles.
- Behind the objects keep the setting simple and pale (sky, ground, water, hills) so the objects that form
  the kanji are what stands out.
- People are simple and cute: round heads, dot eyes, simple bodies, no detailed faces or hands.
- Every shape needs an explicit fill (use fill="none" for lines); unfilled shapes turn black.

Style — pastel East-Asian watercolour, the same on every card:
- Soft flat washes, overlapping shapes with fill-opacity 0.6–0.95, gentle linear gradients for sky or water.
- Thin outlines in ink colour {PALETTE['ink']} (stroke-width 0.6–1.2, round caps and joins) on key objects only.
- Mist bands, a pale sun disc, clouds, hills, waves, petals, grass where they fit.
- Colours ONLY from this palette: {", ".join(f"{k} {v}" for k, v in PALETTE.items() if k != "paper")}.
- You may put filter="url(#wash)" on large STILL background shapes for soft watercolour edges (never on
  moving shapes). No other filters, no text, no letters, no kanji or kana in the picture.

Motion — 1 to 3 small, gentle movements that bring the hook alive (wind in a tree, a wobbling spear, waves,
drifting clouds, a flickering flame, twinkling stars, falling petals or rain). Mark a moving shape or group
with exactly one class from: {", ".join(MOTIONS)} (sway/flicker pivot at the bottom of the shape, the others
at its centre; set style="transform-origin: …" only if a different pivot is needed, and
style="animation-delay: -1s" to stagger repeats). Never write CSS, <style>, scripts, <text>, <image>, links
or external references. Allowed elements: g, path, circle, ellipse, rect, line, polyline, polygon, defs,
linearGradient, radialGradient, stop, clipPath. Keep the SVG under 25 KB: simple shapes, coordinates with at
most one decimal place.

Return JSON: {{"concept": "the one picture in at most 15 words", "mapping": [{{"stroke": 1, "object": "what that stroke becomes"}}], "svg": "<svg viewBox=\\"0 0 {BOX} {BOX}\\">…</svg>"}}
with one mapping item per stroke you used."""


class _Map(BaseModel):
    stroke: int
    object: str = Field(max_length=120)


class _Scene(BaseModel):
    concept: str = Field(default="", max_length=300)
    mapping: list[_Map] = Field(default_factory=list)
    svg: str = Field(min_length=20, max_length=MAX_INPUT)


def needed_strokes(n: int) -> int:
    return min(math.ceil(n / 2), 6)


def scene_prompt(k: Kanji, strokes: list[str]) -> str:
    lines = "\n".join(describe_stroke(i + 1, d) for i, d in enumerate(strokes))
    return (f"Kanji: {k.char}\nMeaning: {', '.join(k.meanings) or '?'}\n"
            f"Memory hook: {k.hook or ', '.join(k.meanings)}\n"
            f"Built from: {' '.join(k.parts) or '-'}\n\n"
            f"Its {len(strokes)} strokes in writing order (same {BOX}x{BOX} box as your drawing):\n{lines}\n\n"
            f"Draw the scene of the memory hook on these strokes (use at least {needed_strokes(len(strokes))}).")


CHECK_PROMPT = """This small picture is for a Japanese-learning flashcard. It should show: "{concept}"
The kanji {char} (meaning "{meaning}") is drawn over it in thin magenta lines so you can compare the two.
The picture is supposed to BE the kanji: each magenta stroke should lie along an object in the picture.
Judge the picture underneath the magenta lines, strictly:
- "seen": what does it show? Name the recognisable things, at most 12 words.
- "score": how clearly does it show the intended picture? 5 = obvious at a glance, 4 = clear, 3 = you have to
  guess, 2 = confusing or contains shapes you can't name, 1 = can't tell what it is.
- "fit": how well does the picture line up with the magenta kanji? 5 = nearly every stroke runs along an object,
  4 = all the main parts of the kanji are objects, with a stroke or two loose, 3 = only about half,
  2 = one or two strokes match by chance, 1 = an illustration with the kanji floating over unrelated scenery.
- "fix": one sentence on the most important change, naming which part of the kanji should become what.
Return JSON: {{"seen": "...", "score": 4, "fit": 4, "fix": "..."}}"""

PASS_SCORE = 4
MAX_DRAWINGS = 3


class _Check(BaseModel):
    seen: str = Field(default="", max_length=300)
    score: int = Field(ge=1, le=5)
    fit: int = Field(ge=1, le=5)
    fix: str = Field(default="", max_length=400)


def render_png(body: str, strokes: list[str], size: int = 384) -> bytes:
    """The still scene with the kanji traced over it in magenta, for the reviewer to compare."""
    import resvg_py

    ink = "".join(f'<path d="{d}"/>' for d in strokes)
    doc = scene_document(body, still=True).replace(
        "</svg>", f'<g fill="none" stroke="#E0218A" stroke-width="1.3" stroke-linecap="round" '
                  f'stroke-linejoin="round" opacity=".85">{ink}</g></svg>')
    return bytes(resvg_py.svg_to_bytes(svg_string=doc, width=size, height=size))


async def check_scene(ai: Any, k: Kanji, concept: str, body: str, strokes: list[str]) -> _Check | None:
    """A second look at the finished picture; None when it can't be checked (provider without
    image input, render error) — the drawing is then kept as it is."""
    try:
        png = render_png(body, strokes)
        return await ai.look_json("kanji_art_check", "feedback", _Check, image=png, mime="image/png",
                                  prompt=CHECK_PROMPT.format(concept=concept or k.hook or k.meanings[0],
                                                             char=k.char, meaning=", ".join(k.meanings)))
    except Exception as e:  # noqa: BLE001 - the check is a bonus, never a blocker
        log.warning("kanji art check for %s skipped: %s", k.char, e)
        return None


async def draw_scene(db: AsyncSession, ai: Any, char: str, feedback: str | None = None) -> Kanji:
    """Draw (or redraw) a kanji's scene and store it. Each drawing is looked at again as a
    picture; one that is unclear or doesn't line up with the kanji is redrawn with the
    reviewer's notes (up to three drawings), and the best is kept. Raises on failure (status → failed)."""
    from .kanji import write_hooks

    k = await db.get(Kanji, char)
    strokes = stroke_paths(char)
    if k is None or not strokes:
        raise ArtError(f"no stroke data for {char}")
    if not k.hook:
        await write_hooks(db, ai, [char])
        await db.refresh(k)
    previous = k.art_note
    k.art_status = "drawing"
    await db.commit()
    try:
        prompt = scene_prompt(k, strokes)
        if feedback:  # an admin didn't like the current picture and said why
            prompt += (f"\n\nAn admin looked at the current picture"
                       f"{f' ({previous})' if previous else ''} and asked for this change: \"{feedback.strip()}\". "
                       "Make that change, keeping the picture built on the kanji's strokes.")
        need = needed_strokes(len(strokes))
        note = ""
        best: tuple[tuple[int, int, int, int], str, str] | None = None  # (rank, svg, note)
        last_error: Exception | None = None
        for _ in range(MAX_DRAWINGS):
            try:
                # Main model only: the cheaper backup draws noticeably worse, and a picture is kept for good.
                result = await ai.llm_json("kanji_art", "content", _Scene, system=ART_SYSTEM,
                                           messages=[ChatMessage("user", prompt + note)],
                                           temperature=0.8, max_tokens=24000, thinking="medium", backup=False,
                                           streamed=True)
            except ProviderError as e:
                last_error = e
                continue
            used = {m.stroke for m in result.mapping if 1 <= m.stroke <= len(strokes)}
            try:
                body = sanitize_svg(result.svg)
            except ArtError as e:
                last_error = e
                note = f"\n\nYour previous drawing was rejected ({e}). Follow the element and size rules."
                continue
            check = await check_scene(ai, k, result.concept, body, strokes)
            score, fit = (check.score, check.fit) if check else (PASS_SCORE, PASS_SCORE)
            summary = (f"{result.concept} — seen: {check.seen} (clear {score}/5, lines up {fit}/5)" if check
                       else result.concept)[:500]
            rank = (min(score, fit), fit, score, min(len(used), need))
            if best is None or rank > best[0]:
                best = (rank, body, summary)
            if min(score, fit) >= PASS_SCORE and len(used) >= need:
                break
            problems = []
            if check and min(score, fit) < PASS_SCORE:
                problems.append(f"A reviewer comparing your picture with the kanji saw \"{check.seen}\" "
                                f"(clear {score}/5, lines up with the kanji {fit}/5). {check.fix}")
            if len(used) < need:
                problems.append(f"It only built on strokes {sorted(used) or 'none'}; build the objects on at "
                                f"least {need} of the strokes.")
            note = "\n\nYour previous drawing needs another go. " + " ".join(problems)
        if best is None:
            raise last_error or ArtError("no usable drawing")
        rank, body, summary = best
        score = rank[0]
        k.art_svg = body
        k.art_score = score
        k.art_note = summary
        k.art_status = "ready"
        k.art_version = (k.art_version or 0) + 1
        await db.commit()
        return k
    except Exception:
        await db.rollback()
        k = await db.get(Kanji, char)
        if k is not None:
            k.art_status = "failed"
            await db.commit()
        raise


async def missing_art(db: AsyncSession, chars: list[str]) -> list[str]:
    """Of these kanji, the ones with stroke data and no scene yet (or a failed one)."""
    rows = await db.scalars(select(Kanji.char).where(Kanji.char.in_(chars), Kanji.art_status.in_(["none", "failed"])))
    found = set(rows)
    return [c for c in chars if c in found and stroke_paths(c)]
