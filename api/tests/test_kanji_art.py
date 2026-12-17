"""Animated kanji: stroke data, stroke descriptions, the SVG sanitiser and drawing a scene."""

import asyncio
import json
from types import SimpleNamespace

import pytest

from app.config import get_settings
from app.services.kanji_art import (
    ArtError, _Check, _Map, _Scene, describe_stroke, draw_scene, needed_strokes, path_points, sanitize_svg,
    render_png, scene_document, scene_prompt, stroke_paths,
)


def test_every_kanji_has_strokes_in_writing_order():
    data = json.loads((get_settings().curriculum_dir / "kanji_strokes.json").read_text(encoding="utf-8"))
    assert data["_source"].startswith("KanjiVG")
    kanji = json.loads((get_settings().curriculum_dir / "kanji.json").read_text(encoding="utf-8"))
    assert not {k for k in kanji if not k.startswith("_")} - set(data)
    sun = stroke_paths("日")
    assert len(sun) == 4
    # first stroke is the left side going down; the last is the bottom going right
    assert "vertical" in describe_stroke(1, sun[0])
    assert "horizontal" in describe_stroke(4, sun[3])
    assert len(stroke_paths("野")) == 11


def test_path_points_follow_relative_curves():
    pts = path_points("M10,10c0,5,0,10,0,20l5,0")
    assert pts[0] == (10, 10) and pts[-1] == (15, 30)


SCENE = """<?xml version="1.0"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 109 109"
     onload="alert(1)">
  <script>alert(1)</script>
  <!-- a comment -->
  <defs><linearGradient id="sky"><stop offset="0" stop-color="#BFD7E6"/></linearGradient></defs>
  <rect x="0" y="0" width="109" height="60" fill="url(#sky)"/>
  <path d="M10 10 L50 50" stroke="#4A4A55" onclick="evil()" class="wobble spin" transform="translate(2 3)"
        style="transform-origin: 50% 100%; background: url(http://x)"/>
  <image href="http://example.com/x.png"/>
  <foreignObject><div>hi</div></foreignObject>
  <circle cx="5" cy="5" r="2" fill="url(http://evil/#x)" xlink:href="#a" id="paper"/>
  <text x="1" y="1">野</text>
</svg>"""


def test_sanitiser_keeps_shapes_and_motion_and_drops_everything_else():
    out = sanitize_svg(SCENE)
    for bad in ("script", "alert", "onclick", "onload", "image", "foreignObject", "http", "text", "comment",
                'id="paper"', "xlink"):
        assert bad not in out
    assert 'fill="url(#sky)"' in out and "<linearGradient" in out
    # one motion class only, its placement moved to a wrapper group
    assert '<g transform="translate(2 3)"><path' in out and 'class="wobble"' in out
    assert 'style="transform-origin:50% 100%"' in out


def test_sanitiser_refuses_junk():
    with pytest.raises(ArtError):
        sanitize_svg('<!DOCTYPE svg [<!ENTITY x "y">]><svg><rect/></svg>')
    with pytest.raises(ArtError):
        sanitize_svg("<html><body/></html>")
    with pytest.raises(ArtError):
        sanitize_svg("<svg><script/></svg>")  # nothing left
    with pytest.raises(ArtError):
        sanitize_svg("<svg>" + '<rect width="1" height="1"/>' * 800 + "</svg>")


def test_scene_document_adds_paper_and_motion_unless_still():
    body = '<rect width="10" height="10" class="sway"/>'
    moving = scene_document(body)
    still = scene_document(body, still=True)
    assert moving.startswith("<svg") and 'viewBox="0 0 109 109"' in moving
    assert "@keyframes pl-sway" in moving and "prefers-reduced-motion" in moving
    assert "@keyframes" not in still and 'filter id="grain"' in still and body in still


def test_prompt_lists_every_stroke():
    k = SimpleNamespace(char="日", meanings=["day", "sun"], hook="A window with the sun shining in.", parts=["日"])
    p = scene_prompt(k, stroke_paths("日"))
    assert "4 strokes" in p and "\n4. " in p and "sun shining" in p
    assert needed_strokes(4) == 2 and needed_strokes(16) == 6


class FakeDB:
    def __init__(self, k):
        self.k = k

    async def get(self, model, key):
        return self.k

    async def commit(self):
        pass

    async def rollback(self):
        pass

    async def refresh(self, obj):
        pass


class FakeAI:
    def __init__(self, replies):
        self.replies = list(replies)
        self.prompts = []

    async def llm_json(self, task, kind, schema, *, system, messages, **kw):
        self.prompts.append(messages[-1].content)
        return self.replies.pop(0)


class LookingAI(FakeAI):
    def __init__(self, replies, checks):
        super().__init__(replies)
        self.checks = list(checks)
        self.images = []

    async def look_json(self, task, kind, schema, *, image, mime, prompt, system=None):
        self.images.append(image)
        return self.checks.pop(0)


def _kanji():
    return SimpleNamespace(char="日", meanings=["day", "sun"], hook="A window with the sun.", parts=[],
                           art_svg=None, art_status="none", art_version=0, art_score=None, art_note=None)


def test_draw_scene_retries_when_too_few_strokes_are_used():
    k = _kanji()
    svg = '<svg viewBox="0 0 109 109"><circle cx="50" cy="50" r="20" fill="#F0A879" class="pulse"/></svg>'
    ai = FakeAI([_Scene(mapping=[_Map(stroke=1, object="frame")], svg=svg),
                 _Scene(mapping=[_Map(stroke=1, object="frame"), _Map(stroke=3, object="sill")], svg=svg)])
    asyncio.run(draw_scene(FakeDB(k), ai, "日"))
    assert len(ai.prompts) == 2 and "only built on strokes [1]" in ai.prompts[1]
    assert k.art_status == "ready" and k.art_version == 1 and 'class="pulse"' in k.art_svg


def test_draw_scene_marks_failure():
    k = _kanji()
    ai = FakeAI([_Scene(svg="<html><body>no</body></html>")] * 3)
    with pytest.raises(ArtError):
        asyncio.run(draw_scene(FakeDB(k), ai, "日"))
    assert k.art_status == "failed" and k.art_svg is None


def test_unclear_pictures_are_redrawn_with_what_the_reviewer_saw():
    k = _kanji()
    blob = '<svg viewBox="0 0 109 109"><rect x="20" y="20" width="60" height="60" fill="#6F8FB0"/></svg>'
    window = '<svg viewBox="0 0 109 109"><circle cx="50" cy="50" r="20" fill="#F0A879" class="pulse"/></svg>'
    used = [_Map(stroke=1, object="frame"), _Map(stroke=2, object="frame")]
    ai = LookingAI([_Scene(concept="sun through a window", mapping=used, svg=blob),
                    _Scene(concept="sun through a window", mapping=used, svg=window)],
                   [_Check(seen="a blue square", score=2, fit=4, fix="Show the sun."),
                    _Check(seen="the sun in a window", score=5, fit=5, fix="")])
    asyncio.run(draw_scene(FakeDB(k), ai, "日"))
    assert 'reviewer comparing your picture with the kanji saw "a blue square"' in ai.prompts[1]
    assert ai.images[0].startswith(b"\x89PNG")
    assert k.art_score == 5 and 'class="pulse"' in k.art_svg and "seen: the sun in a window" in k.art_note


def test_the_clearest_of_three_drawings_is_kept():
    k = _kanji()
    svgs = [f'<svg viewBox="0 0 109 109"><circle cx="{x}" cy="50" r="9" fill="#F0A879"/></svg>' for x in (10, 20, 30)]
    used = [_Map(stroke=1, object="a"), _Map(stroke=2, object="b")]
    ai = LookingAI([_Scene(concept="c", mapping=used, svg=v) for v in svgs],
                   [_Check(seen="x", score=4, fit=s) for s in (2, 3, 1)])
    asyncio.run(draw_scene(FakeDB(k), ai, "日"))
    assert len(ai.prompts) == 3 and k.art_score == 3 and 'cx="20"' in k.art_svg
    # every try stays on the strokes, however the earlier ones scored
    assert not any("IGNORE" in p for p in ai.prompts)


def test_a_clear_picture_that_does_not_line_up_is_redrawn():
    k = _kanji()
    svgs = [f'<svg viewBox="0 0 109 109"><circle cx="{x}" cy="50" r="9" fill="#F0A879"/></svg>' for x in (10, 20)]
    used = [_Map(stroke=1, object="a"), _Map(stroke=2, object="b")]
    ai = LookingAI([_Scene(concept="c", mapping=used, svg=v) for v in svgs],
                   [_Check(seen="a lovely sun", score=5, fit=1, fix="Make the box the window frame."),
                    _Check(seen="a window", score=4, fit=4)])
    asyncio.run(draw_scene(FakeDB(k), ai, "日"))
    assert "Make the box the window frame" in ai.prompts[1]
    assert k.art_score == 4 and 'cx="20"' in k.art_svg


def test_render_includes_the_faint_kanji():
    png = render_png('<circle cx="50" cy="50" r="20" fill="#F0A879"/>', stroke_paths("日"), size=64)
    assert png.startswith(b"\x89PNG") and len(png) > 200


def test_admin_feedback_goes_into_the_redraw():
    k = _kanji()
    k.art_note = "A blue door — seen: a blue rectangle"
    svg = '<svg viewBox="0 0 109 109"><circle cx="50" cy="50" r="20" fill="#F0A879"/></svg>'
    used = [_Map(stroke=1, object="frame"), _Map(stroke=2, object="sill")]
    ai = LookingAI([_Scene(concept="sun in a window", mapping=used, svg=svg)], [_Check(seen="sun", score=5, fit=5)])
    asyncio.run(draw_scene(FakeDB(k), ai, "日", feedback="Make it a window with the sun in it"))
    assert 'asked for this change: "Make it a window with the sun in it"' in ai.prompts[0]
    assert "A blue door" in ai.prompts[0]


def test_complete_streamed_joins_the_stream():
    from app.providers.base import Usage
    from app.providers.llm import LLMProvider

    class Streamy(LLMProvider):
        name = "fake"

        async def stream(self, *, model, messages, usage, **kw):
            usage.output_tokens = 7
            for part in ('{"a": ', "1}"):
                yield part

    result = asyncio.run(Streamy("key").complete_streamed(model="m", messages=[]))
    assert result.text == '{"a": 1}' and result.usage.output_tokens == 7 and isinstance(result.usage, Usage)
