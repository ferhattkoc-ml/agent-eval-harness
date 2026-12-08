

def test_final_matches_ignores_typographic_quotes():
    from agent_eval.graders import _plain

    assert _plain("I couldn’t find it") == "I couldn't find it"
    assert _plain(None) == ""
