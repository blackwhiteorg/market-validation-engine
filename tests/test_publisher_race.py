import json
import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import publish_agent_tasks as publisher

TASK = {
    "task_key": "race-followup-task", "role": "builder-tester",
    "title": "Reproduce duplicate publication race",
    "objective": "Deterministically reproduce the concurrent publisher race without touching protected files.",
    "outcome_stage": "infrastructure", "priority": "P2",
    "revenue_link": "Stops duplicate agent issues from wasting delivery capacity for paid work.",
    "scope": ["Run two concurrent publishers that propose the same task key."],
    "deliverables": ["A repeatable test report."],
    "acceptance_criteria": ["The race is reproduced reliably."],
    "constraints": ["Do not modify the publisher."], "depends_on": [],
}


def report_with_task(key="race-followup-task"):
    task = dict(TASK, task_key=key)
    start = "<!-- AGENT_TASKS" + "_START -->"
    end = "<!-- AGENT_TASKS" + "_END -->"
    return "STATUS: completed\n" + start + "\n" + json.dumps({"schema_version": 3, "tasks": [task]}) + "\n" + end + "\n"


class FakeGitHub:
    """In-memory GitHub Issues API that pauses both publishers after their first read."""

    def __init__(self, barrier=None):
        self.lock = threading.Lock()
        self.issues = [{"number": 100, "state": "open", "title": "parent",
                        "body": "parent", "labels": []}]
        self.comments = {}
        self.barrier = barrier
        self.snap_shown = set()

    def __call__(self, method, path, payload=None):
        base = "/repos/" + publisher.REPO
        if method == "GET" and path.startswith(base + "/issues?"):
            with self.lock:
                if "page=1" in path and self.barrier is not None:
                    name = threading.current_thread().name
                    if name not in self.snap_shown:
                        self.snap_shown.add(name)
                        snapshot = [dict(i) for i in self.issues]
                        wait = True
                    else:
                        snapshot, wait = None, False
                else:
                    snapshot, wait = [dict(i) for i in self.issues], False
            if wait:
                self.barrier.wait(timeout=5)
            if snapshot is not None:
                return snapshot
            with self.lock:
                return [dict(i) for i in self.issues]
        if method == "GET" and "/comments?" in path:
            number = int(path.split("/issues/")[1].split("/")[0])
            with self.lock:
                return list(self.comments.get(number, []))
        if method == "POST" and path == base + "/issues":
            with self.lock:
                number = 101 + len(self.issues)
                issue = {"number": number, "state": "open", "title": payload["title"],
                         "body": payload["body"], "labels": payload.get("labels", []),
                         "html_url": "https://example.invalid/%d" % number}
                self.issues.append(issue)
                return dict(issue)
        if method == "POST" and path.endswith("/comments"):
            number = int(path.split("/issues/")[1].split("/")[0])
            with self.lock:
                self.comments.setdefault(number, []).append({"body": payload["body"]})
                return {"id": len(self.comments[number])}
        if method == "GET" and path.startswith(base + "/labels"):
            return []
        if method == "POST" and path == base + "/labels":
            return {"name": payload["name"]}
        if method == "PATCH" and "/issues/" in path:
            with self.lock:
                number = int(path.split("/issues/")[1])
                for issue in self.issues:
                    if issue["number"] == number:
                        issue["labels"] = [{"name": n} for n in payload.get("labels", [])]
                return {}
        raise AssertionError("unexpected API call: %s %s" % (method, path))


class FakeOS:
    def __init__(self, env_paths):
        self.environ = self
        self._paths = env_paths

    def get(self, key, default=None):
        if key == "GITHUB_TOKEN":
            return "test-token"
        if key == "GITHUB_EVENT_PATH":
            return self._paths[threading.current_thread().name]
        return default


class PublisherRaceTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.orig_os, self.orig_api = publisher.os, publisher.github_api

    def tearDown(self):
        publisher.os, publisher.github_api = self.orig_os, self.orig_api
        self.tmp.cleanup()

    def event_file(self, name, claim):
        path = os.path.join(self.tmp.name, name + ".json")
        payload = {"action": "agent_report", "client_payload": {
            "issue_number": 100, "report": report_with_task(),
            "agent_uid": "11111111-1111-4111-8111-111111111111", "claim_id": claim}}
        with open(path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle)
        return path

    def run_parallel(self, threads):
        fake = FakeGitHub(threading.Barrier(threads) if threads > 1 else None)
        paths = {}
        for i in range(threads):
            name = "pub-%d" % i
            paths[name] = self.event_file(name, "00000000-0000-4000-8000-00000000000%d" % i)
        publisher.github_api = fake
        publisher.os = FakeOS(paths)
        results = {}
        def worker(name):
            try:
                results[name] = publisher.main()
            except Exception as exc:  # pragma: no cover - surfaced in assertion
                results[name] = repr(exc)
        pool = [threading.Thread(target=worker, args=("pub-%d" % i,), name="pub-%d" % i) for i in range(threads)]
        for t in pool:
            t.start()
        for t in pool:
            t.join()
        created = [i for i in fake.issues if publisher.issue_task_key(i) == "race-followup-task"]
        return results, created, fake

    def test_workflow_serializes_the_task_key_check_and_create_sequence(self):
        workflow = (Path(__file__).resolve().parents[1]
                    / ".github" / "workflows" / "agent-report.yml").read_text(encoding="utf-8")
        self.assertIn("group: agent-community-task-publication\n", workflow)
        publish_tasks = workflow.split("  publish_tasks:", 1)[1]
        self.assertIn("cancel-in-progress: false", publish_tasks)
        self.assertNotIn("agent-community-task-publication-${{", publish_tasks)

    def test_sequential_publishers_skip_duplicate_key(self):
        results, created, _ = self.run_parallel(1)
        self.assertEqual(results, {"pub-0": 0})
        self.assertEqual(len(created), 1)


if __name__ == "__main__":
    unittest.main()
