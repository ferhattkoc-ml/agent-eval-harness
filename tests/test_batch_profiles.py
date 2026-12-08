"""`agent-eval run --profile a,b` runs several profiles in turn and saves one record per profile."""
import json
from pathlib import Path

import pytest

from agent_eval.cli import main

SUITE = str(Path(__file__).resolve().parent.parent / "examples" / "support_desk" / "suite.py")
CONFIG = str(Path(__file__).resolve().parent.parent / "agent-eval.config.json")


def _run(tmp_path, profile, *extra):
    return main(["run", SUITE, "--config", CONFIG, "--profile", profile, "--trials", "1", "--save-run", str(tmp_path), *extra])


def test_two_profiles_two_records_and_progress(tmp_path):
    progress = tmp_path / "p.json"
    code = _run(tmp_path, "mock-reliable,mock-sloppy", "--progress", str(progress))
    assert code == 0
    records = [f for f in tmp_path.glob("*.json") if f.name != "p.json"]
    assert len(records) == 2
    state = json.loads(progress.read_text())
    assert state["state"] == "done" and len(state["records"]) == 2
    assert state["done"] == state["total"] > 0


def test_a_profile_that_cannot_run_stops_everything_before_any_run(tmp_path, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    with pytest.raises(SystemExit) as e:
        _run(tmp_path, "mock-reliable,claude-haiku", "--env-file", str(tmp_path / "none.env"))
    assert "claude-haiku" in str(e.value)
    assert list(tmp_path.glob("*.json")) == []  # nothing ran, nothing was spent


def test_duplicate_profile_is_refused(tmp_path):
    with pytest.raises(SystemExit):
        _run(tmp_path, "mock-reliable,mock-reliable")
