"""Unit tests for trigger detection and eval-set loading. No `claude` process is spawned.

Run from skills/skill-creator:
    PYTHONPATH=. python3 -m unittest discover -s scripts/tests -t .
"""

import json
import shutil
import unittest
from pathlib import Path

from scripts.run_eval import detect_trigger
from scripts.utils import load_eval_set

FIXTURES = Path(__file__).parent / "fixtures"
CLEAN = "project-context-skill-abc12345"


def lines(name):
    return (FIXTURES / name).read_text().splitlines()


class TriggerDetectionTest(unittest.TestCase):
    def test_toolsearch_then_skill_is_triggered(self):
        self.assertTrue(detect_trigger(lines("toolsearch_then_skill.jsonl"), CLEAN, "project-context"))

    def test_bash_only_is_not_triggered(self):
        self.assertFalse(detect_trigger(lines("bash_only.jsonl"), CLEAN, "project-context"))

    def test_read_of_command_file_is_triggered(self):
        self.assertTrue(detect_trigger(lines("read_command_file.jsonl"), CLEAN, "project-context"))

    def test_plugin_qualified_skill_name_is_triggered(self):
        self.assertTrue(detect_trigger(lines("plugin_skill_named.jsonl"), CLEAN, "project-context"))

    def test_other_skill_in_same_plugin_is_not_triggered(self):
        # The plugin prefix "agentic-sdlc:" must not count as a call to the skill "agentic-sdlc".
        self.assertFalse(detect_trigger(lines("plugin_skill_other.jsonl"), "agentic-sdlc-skill-abc12345", "agentic-sdlc"))

    def test_assistant_messages_without_stream_events(self):
        self.assertTrue(detect_trigger(lines("assistant_only.jsonl"), CLEAN, "project-context"))
        self.assertFalse(detect_trigger(lines("assistant_only.jsonl"), CLEAN, "other-skill"))

    def test_garbage_lines_are_ignored(self):
        self.assertFalse(detect_trigger(["not json", "", "{}"], CLEAN, "project-context"))


class LoadEvalSetTest(unittest.TestCase):
    def setUp(self):
        self.dir = Path(__file__).parent / ".work"
        self.dir.mkdir(exist_ok=True)

    def tearDown(self):
        shutil.rmtree(self.dir, ignore_errors=True)

    def write(self, name, data):
        path = self.dir / name
        path.write_text(json.dumps(data))
        return path

    def test_accepts_a_list(self):
        items = [{"query": "q", "should_trigger": True}]
        self.assertEqual(load_eval_set(self.write("list.json", items)), items)

    def test_accepts_queries_object(self):
        items = [{"id": "a", "query": "q", "should_trigger": False}]
        doc = {"skill_name": "x", "description": "d", "queries": items}
        self.assertEqual(load_eval_set(self.write("obj.json", doc)), items)

    def test_rejects_other_shapes(self):
        with self.assertRaises(ValueError):
            load_eval_set(self.write("bad.json", {"evals": []}))

    def test_repo_trigger_eval_files_load(self):
        skills = Path(__file__).resolve().parents[3]
        files = sorted(skills.glob("*/evals/trigger-eval.json"))
        self.assertTrue(files)
        for f in files:
            items = load_eval_set(f)
            self.assertTrue(all("query" in q and "should_trigger" in q for q in items), f)


if __name__ == "__main__":
    unittest.main()
