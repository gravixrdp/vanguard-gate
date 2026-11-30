from app.core.gate import GateCheck, describe_blockers, evaluate, gate_passes


def test_member_statuses_pass():
    for status in ("creator", "administrator", "member"):
        assert gate_passes(GateCheck(1, "News", status=status))


def test_restricted_member_passes_only_while_joined():
    assert gate_passes(GateCheck(1, "News", status="restricted", is_member=True))
    assert not gate_passes(GateCheck(1, "News", status="restricted", is_member=False))


def test_left_and_unknown_fail():
    for status in ("left", "kicked", None):
        assert not gate_passes(GateCheck(1, "News", status=status))


def test_evaluate_splits_results():
    checks = [
        GateCheck(1, "Announcements", status="member"),
        GateCheck(2, "Insider", status="left"),
        GateCheck(3, "Lounge", status=None),
    ]
    result = evaluate(checks)
    assert result.complete is False
    assert result.summary == "1/3"
    assert [c.channel_id for c in result.pending] == [2, 3]


def test_evaluate_complete_when_all_pass():
    result = evaluate([GateCheck(1, "A", status="member"), GateCheck(2, "B", status="creator")])
    assert result.complete is True
    assert result.summary == "2/2"


def test_describe_blockers_is_plain_text_with_reasons():
    result = evaluate(
        [
            GateCheck(1, "<News>", status="left"),
            GateCheck(2, "Insider", status="restricted", is_member=False),
        ]
    )
    text = describe_blockers(result)
    assert "<News>" not in text
    assert "&lt;News&gt;" in text
    assert "not joined yet" in text
    assert "not confirmed" in text
