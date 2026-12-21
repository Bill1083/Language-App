"""Video lines are one sentence each, split where the speaker pauses when we know."""

from app.services.subtitles import Cue, snap_to_pauses, split_cues


def test_several_sentences_become_several_lines_timed_by_length():
    lines = split_cues([Cue(0, 6000, "おはよう。今日はいい天気ですね！")], "ja")
    assert [c.text for c in lines] == ["おはよう。", "今日はいい天気ですね！"]
    assert lines[0].start_ms == 0 and lines[-1].end_ms == 6000
    assert lines[0].end_ms == lines[1].start_ms and 1000 < lines[0].end_ms < 2500


def test_cuts_go_in_the_pause_where_speech_stops():
    lines = split_cues([Cue(0, 6000, "おはよう。今日はいい天気ですね！")], "ja", silences=[(2200, 2700)])
    # the line ends a breath after the speaker stops; the next starts just before they start again
    assert (lines[0].end_ms, lines[1].start_ms) == (2320, 2580)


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


def test_japanese_without_commas_breaks_after_a_particle():
    text = "私は毎朝駅の近くの公園で友達と散歩します"  # no punctuation at all, as transcripts often are
    lines = split_cues([Cue(0, 5000, text)], "ja")
    assert len(lines) > 1 and "".join(c.text for c in lines) == text
    assert all(len(c.text) <= 16 for c in lines)
    assert all(c.text[-1] in "はがをにでとも" for c in lines[:-1])  # never inside a word


def test_long_french_sentences_are_cut_to_a_readable_length():
    text = "Quand je suis arrivé à la gare ce matin il n'y avait plus aucun train pour Lyon"
    lines = split_cues([Cue(0, 6000, text)], "fr")
    assert len(lines) >= 2 and all(len(c.text) <= 45 for c in lines)
    assert " ".join(c.text for c in lines) == text


def test_lines_end_where_the_speaker_stops():
    cues = [Cue(0, 2000, "Bonjour tout le monde."), Cue(2000, 4000, "Ça va ?")]
    late = snap_to_pauses(cues, [(2400, 2900)])  # the speaker really talked until 2.4 s
    assert (late[0].end_ms, late[1].start_ms) == (2520, 2780)
    early = snap_to_pauses(cues, [(1800, 2300)])  # or stopped a little before the file says
    assert (early[0].end_ms, early[1].start_ms) == (1920, 2180)
    assert snap_to_pauses(cues, [(3000, 3200)])[0].end_ms == 2000  # too far away: left alone
    assert snap_to_pauses(cues, []) == cues
