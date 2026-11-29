"""Video lines are one sentence each, split where the speaker pauses when we know."""

from app.services.subtitles import Cue, split_cues


def test_several_sentences_become_several_lines_timed_by_length():
    lines = split_cues([Cue(0, 6000, "おはよう。今日はいい天気ですね！")], "ja")
    assert [c.text for c in lines] == ["おはよう。", "今日はいい天気ですね！"]
    assert lines[0].start_ms == 0 and lines[-1].end_ms == 6000
    assert lines[0].end_ms == lines[1].start_ms and 1000 < lines[0].end_ms < 2500


def test_cuts_go_in_the_pause_where_speech_stops():
    lines = split_cues([Cue(0, 6000, "おはよう。今日はいい天気ですね！")], "ja", silences=[(2200, 2700)])
    assert (lines[0].end_ms, lines[1].start_ms) == (2200, 2700)


def test_long_sentences_split_at_the_comma_nearest_the_middle():
    text = "駅の近くにある大きな公園で、毎朝友達と一緒に散歩しています。"
    lines = split_cues([Cue(0, 5000, text)], "ja")
    assert [c.text for c in lines] == ["駅の近くにある大きな公園で、", "毎朝友達と一緒に散歩しています。"]


def test_short_lines_and_scraps_are_left_alone():
    assert [c.text for c in split_cues([Cue(0, 2000, "はい。そう。")], "ja")] == ["はい。そう。"]
    assert [c.text for c in split_cues([Cue(0, 2000, "Bonjour.")], "fr")] == ["Bonjour."]


def test_french_sentences_split_on_full_stops_not_inside_numbers():
    lines = split_cues([Cue(0, 6000, "Il est 3.5 fois plus grand. On y va ?")], "fr")
    assert [c.text for c in lines] == ["Il est 3.5 fois plus grand.", "On y va ?"]
