#!/usr/bin/env python3
"""Run trigger evaluation for a skill description.

Tests whether a skill's description causes Claude to trigger (read the skill)
for a set of queries. Outputs results as JSON.
"""

from __future__ import annotations

import argparse
import json
import os
import select
import subprocess
import sys
import time
import uuid
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

from scripts.utils import load_eval_set, parse_skill_md


def find_project_root() -> Path:
    """Find the project root by walking up from cwd looking for .claude/.

    Mimics how Claude Code discovers its project root, so the command file
    we create ends up where claude -p will look for it.
    """
    current = Path.cwd()
    for parent in [current, *current.parents]:
        if (parent / ".claude").is_dir():
            return parent
    return current


class TriggerDetector:
    """Decides from stream-json events whether a run invoked the skill under test.

    Every tool call is inspected until the run ends (the `result` event) or the
    caller's timeout: hosts that load tools on demand often call ToolSearch,
    Bash, Glob or similar before Skill, so the first tool call decides nothing.
    The query counts as triggered when a Skill call names the skill, or a Read
    opens the temporary command file or the skill's SKILL.md.
    """

    WATCHED = ("Skill", "Read")

    def __init__(self, clean_name: str, skill_name: str):
        self.clean_name = clean_name
        self.skill_name = skill_name
        self.triggered = False
        self.finished = False
        self._tool: str | None = None
        self._json = ""

    def matches(self, tool_name: str, tool_input: dict) -> bool:
        if not isinstance(tool_input, dict):
            return False
        if tool_name == "Skill":
            value = str(tool_input.get("skill") or tool_input.get("command") or "").strip().lstrip("/")
            return (
                self.clean_name in value
                or value == self.skill_name
                or value.endswith(":" + self.skill_name)
            )
        if tool_name == "Read":
            path = str(tool_input.get("file_path") or "").replace("\\", "/")
            return self.clean_name in path or path.endswith(f"/{self.skill_name}/SKILL.md")
        return False

    def feed(self, event: dict) -> bool | None:
        """Consume one event. Returns True once triggered, False when the run ended without it, else None."""
        if self.triggered:
            return True
        etype = event.get("type")
        if etype == "stream_event":
            se = event.get("event") or {}
            se_type = se.get("type", "")
            if se_type == "content_block_start":
                cb = se.get("content_block") or {}
                if cb.get("type") == "tool_use" and cb.get("name") in self.WATCHED:
                    self._tool = cb.get("name")
                    self._json = ""
                    if self.matches(self._tool, cb.get("input") or {}):
                        self.triggered = True
                else:
                    self._tool = None
            elif se_type == "content_block_delta" and self._tool:
                delta = se.get("delta") or {}
                if delta.get("type") == "input_json_delta":
                    self._json += delta.get("partial_json", "")
                    # The unique command-file name can decide before the block closes.
                    if self.clean_name in self._json:
                        self.triggered = True
            elif se_type == "content_block_stop" and self._tool:
                try:
                    tool_input = json.loads(self._json) if self._json else {}
                except json.JSONDecodeError:
                    tool_input = {}
                if self.matches(self._tool, tool_input):
                    self.triggered = True
                self._tool = None
                self._json = ""
        elif etype == "assistant":
            for item in (event.get("message") or {}).get("content", []) or []:
                if item.get("type") == "tool_use" and self.matches(item.get("name", ""), item.get("input") or {}):
                    self.triggered = True
        elif etype == "result":
            self.finished = True
        if self.triggered:
            return True
        return False if self.finished else None

    def feed_line(self, line: str) -> bool | None:
        line = line.strip()
        if not line:
            return None
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            return None
        if not isinstance(event, dict):
            return None
        return self.feed(event)


def detect_trigger(lines, clean_name: str, skill_name: str) -> bool:
    """Run the detector over recorded stream-json lines; True when the skill was triggered."""
    detector = TriggerDetector(clean_name, skill_name)
    for line in lines:
        verdict = detector.feed_line(line)
        if verdict is not None:
            return verdict
    return detector.triggered


def run_single_query(
    query: str,
    skill_name: str,
    skill_description: str,
    timeout: int,
    project_root: str,
    model: str | None = None,
) -> bool:
    """Run a single query and return whether the skill was triggered.

    Creates a command file in .claude/commands/ so it appears in Claude's
    available_skills list, then runs `claude -p` with the raw query.
    Uses --include-partial-messages so a Skill or Read call is seen as soon as
    it streams; TriggerDetector keeps scanning past unrelated tool calls until
    the run ends or the timeout expires.
    """
    unique_id = uuid.uuid4().hex[:8]
    clean_name = f"{skill_name}-skill-{unique_id}"
    project_commands_dir = Path(project_root) / ".claude" / "commands"
    command_file = project_commands_dir / f"{clean_name}.md"

    try:
        project_commands_dir.mkdir(parents=True, exist_ok=True)
        # Use YAML block scalar to avoid breaking on quotes in description
        indented_desc = "\n  ".join(skill_description.split("\n"))
        command_content = (
            f"---\n"
            f"description: |\n"
            f"  {indented_desc}\n"
            f"---\n\n"
            f"# {skill_name}\n\n"
            f"This skill handles: {skill_description}\n"
        )
        command_file.write_text(command_content)

        cmd = [
            "claude",
            "-p", query,
            "--output-format", "stream-json",
            "--verbose",
            "--include-partial-messages",
        ]
        if model:
            cmd.extend(["--model", model])

        # Remove CLAUDECODE env var to allow nesting claude -p inside a
        # Claude Code session. The guard is for interactive terminal conflicts;
        # programmatic subprocess usage is safe.
        env = {k: v for k, v in os.environ.items() if k != "CLAUDECODE"}

        process = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            cwd=project_root,
            env=env,
        )

        detector = TriggerDetector(clean_name, skill_name)
        start_time = time.time()
        buffer = ""

        def drain(text: str) -> bool | None:
            nonlocal buffer
            buffer += text
            while "\n" in buffer:
                line, buffer = buffer.split("\n", 1)
                verdict = detector.feed_line(line)
                if verdict is not None:
                    return verdict
            return None

        try:
            while time.time() - start_time < timeout:
                if process.poll() is not None:
                    remaining = process.stdout.read() or b""
                    verdict = drain(remaining.decode("utf-8", errors="replace") + "\n")
                    return detector.triggered if verdict is None else verdict

                ready, _, _ = select.select([process.stdout], [], [], 1.0)
                if not ready:
                    continue

                chunk = os.read(process.stdout.fileno(), 8192)
                if not chunk:
                    verdict = drain("\n")
                    return detector.triggered if verdict is None else verdict
                verdict = drain(chunk.decode("utf-8", errors="replace"))
                if verdict is not None:
                    return verdict
        finally:
            # Clean up process on any exit path (return, exception, timeout)
            if process.poll() is None:
                process.kill()
                process.wait()

        return detector.triggered
    finally:
        if command_file.exists():
            command_file.unlink()


def run_eval(
    eval_set: list[dict],
    skill_name: str,
    description: str,
    num_workers: int,
    timeout: int,
    project_root: Path,
    runs_per_query: int = 1,
    trigger_threshold: float = 0.5,
    model: str | None = None,
) -> dict:
    """Run the full eval set and return results."""
    results = []

    with ProcessPoolExecutor(max_workers=num_workers) as executor:
        future_to_info = {}
        for item in eval_set:
            for run_idx in range(runs_per_query):
                future = executor.submit(
                    run_single_query,
                    item["query"],
                    skill_name,
                    description,
                    timeout,
                    str(project_root),
                    model,
                )
                future_to_info[future] = (item, run_idx)

        query_triggers: dict[str, list[bool]] = {}
        query_items: dict[str, dict] = {}
        for future in as_completed(future_to_info):
            item, _ = future_to_info[future]
            query = item["query"]
            query_items[query] = item
            if query not in query_triggers:
                query_triggers[query] = []
            try:
                query_triggers[query].append(future.result())
            except Exception as e:
                print(f"Warning: query failed: {e}", file=sys.stderr)
                query_triggers[query].append(False)

    for query, triggers in query_triggers.items():
        item = query_items[query]
        trigger_rate = sum(triggers) / len(triggers)
        should_trigger = item["should_trigger"]
        if should_trigger:
            did_pass = trigger_rate >= trigger_threshold
        else:
            did_pass = trigger_rate < trigger_threshold
        results.append({
            "query": query,
            "should_trigger": should_trigger,
            "trigger_rate": trigger_rate,
            "triggers": sum(triggers),
            "runs": len(triggers),
            "pass": did_pass,
        })

    passed = sum(1 for r in results if r["pass"])
    total = len(results)

    return {
        "skill_name": skill_name,
        "description": description,
        "results": results,
        "summary": {
            "total": total,
            "passed": passed,
            "failed": total - passed,
        },
    }


def main():
    parser = argparse.ArgumentParser(description="Run trigger evaluation for a skill description")
    parser.add_argument("--eval-set", required=True, help="Path to eval set JSON file")
    parser.add_argument("--skill-path", required=True, help="Path to skill directory")
    parser.add_argument("--description", default=None, help="Override description to test")
    parser.add_argument("--num-workers", type=int, default=10, help="Number of parallel workers")
    parser.add_argument("--timeout", type=int, default=30, help="Timeout per query in seconds")
    parser.add_argument("--runs-per-query", type=int, default=3, help="Number of runs per query")
    parser.add_argument("--trigger-threshold", type=float, default=0.5, help="Trigger rate threshold")
    parser.add_argument("--model", default=None, help="Model to use for claude -p (default: user's configured model)")
    parser.add_argument("--verbose", action="store_true", help="Print progress to stderr")
    args = parser.parse_args()

    eval_set = load_eval_set(args.eval_set)
    skill_path = Path(args.skill_path)

    if not (skill_path / "SKILL.md").exists():
        print(f"Error: No SKILL.md found at {skill_path}", file=sys.stderr)
        sys.exit(1)

    name, original_description, content = parse_skill_md(skill_path)
    description = args.description or original_description
    project_root = find_project_root()

    if args.verbose:
        print(f"Evaluating: {description}", file=sys.stderr)

    output = run_eval(
        eval_set=eval_set,
        skill_name=name,
        description=description,
        num_workers=args.num_workers,
        timeout=args.timeout,
        project_root=project_root,
        runs_per_query=args.runs_per_query,
        trigger_threshold=args.trigger_threshold,
        model=args.model,
    )

    if args.verbose:
        summary = output["summary"]
        print(f"Results: {summary['passed']}/{summary['total']} passed", file=sys.stderr)
        for r in output["results"]:
            status = "PASS" if r["pass"] else "FAIL"
            rate_str = f"{r['triggers']}/{r['runs']}"
            print(f"  [{status}] rate={rate_str} expected={r['should_trigger']}: {r['query'][:70]}", file=sys.stderr)

    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
