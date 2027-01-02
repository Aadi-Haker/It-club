from __future__ import annotations

import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import app as api_module


JOB_ID = "12345678-1234-5678-1234-567812345678"


class FakeRedis:
    def __init__(self) -> None:
        self.counts: dict[str, int] = {}

    def eval(self, _script: str, _key_count: int, key: str, _expiry: int) -> int:
        self.counts[key] = self.counts.get(key, 0) + 1
        return self.counts[key]

    @staticmethod
    def ttl(_key: str) -> int:
        return 30


class FakeQueue:
    instances: list[FakeQueue] = []

    def __init__(self, *_args, **_kwargs) -> None:
        self.count = 0
        self.enqueued: tuple[tuple, dict] | None = None
        self.instances.append(self)

    def enqueue(self, *args, **kwargs):
        self.enqueued = (args, kwargs)
        return SimpleNamespace(id=JOB_ID)

    @staticmethod
    def get_job_position(_job_id: str) -> int:
        return 0


class ExecutionApiTests(unittest.TestCase):
    def setUp(self) -> None:
        FakeQueue.instances.clear()
        self.environment = patch.dict(os.environ, {
            "ALLOWED_ORIGINS": "https://ide.example",
            "API_KEYS": "test-key",
            "RUN_RATE_LIMIT_PER_MINUTE": "100",
            "STATUS_RATE_LIMIT_PER_MINUTE": "2",
            "MAX_QUEUE_DEPTH": "10",
            "TRUST_CODE_LAB_PROXY_IP": "false",
        })
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.queue_patch = patch.object(api_module, "Queue", FakeQueue)
        self.queue_patch.start()
        self.addCleanup(self.queue_patch.stop)
        self.redis = FakeRedis()
        self.app = api_module.create_app(self.redis)
        self.app.testing = True
        self.client = self.app.test_client()

    def run_request(self, body: dict, **headers):
        return self.client.post(
            "/api/run",
            json=body,
            headers={"X-API-Key": "test-key", **headers},
        )

    def test_language_catalog_and_exact_origin_cors(self) -> None:
        allowed = self.client.get("/api/languages", headers={"Origin": "https://ide.example"})
        self.assertEqual(allowed.status_code, 200)
        self.assertEqual(allowed.headers["Access-Control-Allow-Origin"], "https://ide.example")
        ids = {entry["id"] for entry in allowed.json["languages"]}
        self.assertTrue({"python", "cpp", "javascript", "typescript", "sql", "swift"}.issubset(ids))

        rejected = self.client.get("/api/languages", headers={"Origin": "https://attacker.example"})
        self.assertEqual(rejected.status_code, 403)
        self.assertNotIn("Access-Control-Allow-Origin", rejected.headers)

    def test_run_validates_input_and_rejects_browser_languages(self) -> None:
        self.assertEqual(self.run_request({"language": "cpp", "code": "   "}).status_code, 400)
        self.assertEqual(self.run_request({"language": "cpp", "code": "int main(){}", "extra": True}).status_code, 400)
        self.assertEqual(self.run_request({"language": "cpp", "code": 3}).status_code, 400)
        self.assertEqual(self.run_request({"language": "javascript", "code": "console.log(1)"}).status_code, 409)
        oversized = self.run_request({"language": "python", "code": "x" * 100_001})
        self.assertEqual(oversized.status_code, 413)
        self.assertEqual(oversized.json["max_bytes"], 100_000)

    def test_run_enqueues_the_validated_source_and_stdin(self) -> None:
        response = self.run_request({"language": "c++", "code": "int main(){}", "stdin": "abc\n"})

        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.json["status"], "queued")
        queue = FakeQueue.instances[-1]
        self.assertIsNotNone(queue.enqueued)
        args, options = queue.enqueued
        self.assertEqual(args[1:], ("cpp", "int main(){}", "abc\n"))
        self.assertEqual(options["job_timeout"], 210)

    def test_rate_limit_applies_to_repeated_submissions(self) -> None:
        with patch.dict(os.environ, {"RUN_RATE_LIMIT_PER_MINUTE": "2"}):
            limited_client = api_module.create_app(FakeRedis()).test_client()
        def submit(code: str):
            return limited_client.post(
                "/api/run",
                json={"language": "python", "code": code},
                headers={"X-API-Key": "test-key"},
            )
        self.assertEqual(submit("print(1)").status_code, 202)
        self.assertEqual(submit("print(2)").status_code, 202)
        limited = submit("print(3)")
        self.assertEqual(limited.status_code, 429)
        self.assertEqual(limited.headers["Retry-After"], "30")

    def test_job_endpoint_returns_separated_execution_result(self) -> None:
        job = SimpleNamespace(
            id=JOB_ID,
            result={"stdout": "ok\n", "stderr": "warn\n", "compile_error": None,
                    "runtime_error": None, "execution_time_ms": 12, "exit_code": 0},
            meta={},
            get_status=lambda refresh=True: "finished",
        )
        with patch.object(api_module.Job, "fetch", return_value=job):
            response = self.client.get(f"/api/jobs/{JOB_ID}", headers={"X-API-Key": "test-key"})

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json["result"]["stdout"], "ok\n")
        self.assertEqual(response.json["result"]["stderr"], "warn\n")
        self.assertEqual(response.json["result"]["execution_time_ms"], 12)


if __name__ == "__main__":
    unittest.main()
