"""On-demand quiz checks with a deterministic, offline provider."""

import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

import server
from src.verifier import VerificationBudget, verify_questions


SOURCE = "Mỗi cạnh của một đồ thị vô hướng nối hai đỉnh."
GOOD = {"id": 0, "answer": "B", "evidence": SOURCE, "supported": True, "ambiguous": False, "issue": ""}


def question(tag):
    return {"question": f"{tag}: Một cạnh nối mấy đỉnh?", "options": ["Một", "Hai", "Ba", "Bốn"],
            "correct_answer": "Hai", "explanation": "Không gửi đáp án hoặc lời giải này cho AI."}


def response(*items):
    return {"results": list(items)}


def reply(value):
    content = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])


class RetryTest(unittest.TestCase):
    def test_only_unresolved_ids_are_sent_again_even_when_results_are_reordered(self):
        rows = [
            response({**GOOD, "id": 3}, {**GOOD, "id": 1, "answer": "C"}, GOOD, {**GOOD, "id": 4, "answer": "AB"}),
            response({**GOOD, "id": 4, "supported": False, "evidence": ""}, {**GOOD, "id": 2}),
        ]
        with patch("src.ai_router.litellm.completion", side_effect=[reply(r) for r in rows]) as llm:
            checks = verify_questions(SOURCE, [question(f"Item-{i}") for i in range(5)])
        self.assertEqual([v["verdict"] for v in checks], ["pass", "fail", "pass", "pass", "fail"])
        self.assertEqual(llm.call_count, 2)
        for call in llm.call_args_list:
            kwargs = call.kwargs
            self.assertEqual(kwargs["num_retries"], 0)
            self.assertGreaterEqual(kwargs["max_tokens"], 3000)
            fmt = kwargs["response_format"]
            self.assertEqual(fmt["type"], "json_schema")
            self.assertIs(fmt["json_schema"]["strict"], True)
            schema = fmt["json_schema"]["schema"]
            self.assertEqual(schema["required"], ["results"])
            self.assertEqual(set(schema["properties"]["results"]["items"]["required"]), set(GOOD))
            self.assertNotIn("correct_answer", kwargs["messages"][0]["content"])
            self.assertNotIn("Không gửi đáp án", kwargs["messages"][0]["content"])
        retry = llm.call_args_list[1].kwargs["messages"][0]["content"]
        self.assertIn('"id": 2', retry)
        self.assertIn("[2] Item-2", retry)
        self.assertIn("[4] Item-4", retry)
        for i in (0, 1, 3):
            self.assertNotIn(f"Item-{i}", retry)

    def test_truncated_json_preserves_complete_rows_and_retries_the_rest(self):
        partial = '{"results":[' + json.dumps(GOOD, ensure_ascii=False) + ', {"id":1,"evidence":"unfinished'
        with patch("src.ai_router.litellm.completion", side_effect=[
            reply(partial), reply(response({**GOOD, "id": 1})),
        ]) as llm:
            results = verify_questions(SOURCE, [question("Finished"), question("Pending")])
        self.assertEqual([item["verdict"] for item in results], ["pass", "pass"])
        retry = llm.call_args.kwargs["messages"][0]["content"]
        self.assertNotIn("Finished", retry)
        self.assertIn("Pending", retry)

    def test_invalid_rows_cannot_become_passes_or_change_other_answers(self):
        bad_rows = [
            [], [GOOD, GOOD], [{**GOOD, "id": False}], [{**GOOD, "id": 100}], [{**GOOD, "id": "0"}],
            [{**GOOD, "supported": "true"}], [{**GOOD, "ambiguous": 0}], [{**GOOD, "answer": "B or C"}],
            [{**GOOD, "evidence": ""}], [{k: v for k, v in GOOD.items() if k != "ambiguous"}],
        ]
        for bad in bad_rows:
            with self.subTest(bad=bad):
                with patch("src.ai_router.litellm.completion", side_effect=[
                    reply(response(*bad, {**GOOD, "id": 1})), reply('not JSON'),
                ]) as llm:
                    checks = verify_questions(SOURCE, [question("Bad"), question("Valid")])
                self.assertEqual(llm.call_count, 2)
                self.assertNotIn("Valid:", llm.call_args.kwargs["messages"][0]["content"])
                self.assertEqual([v["verdict"] for v in checks], ["unsure", "pass"])
                self.assertIn("JSON", checks[0]["issues"][0])

    def test_timeout_and_incomplete_retry_leave_original_fail_and_pass_intact(self):
        with patch("src.ai_router.litellm.completion", side_effect=[
            reply(response(GOOD, {**GOOD, "id": 1, "ambiguous": True})), TimeoutError("secret-token"),
        ]) as llm:
            checks = verify_questions(SOURCE, [question("First"), question("Second"), question("Third")])
        self.assertEqual(llm.call_count, 2)
        self.assertEqual([v["verdict"] for v in checks], ["pass", "fail", "unsure"])
        self.assertNotIn("secret-token", str(checks))

    def test_temporary_failure_retries_once_but_auth_and_quota_do_not_loop(self):
        for reason, expected in (("503 busy", 2), ("429 quota", 1), ("401 invalid API key", 1)):
            with self.subTest(reason=reason):
                with patch("src.ai_router.litellm.completion", side_effect=[
                    RuntimeError(reason + " secret-token"), reply(response(GOOD)),
                ]) as llm:
                    checks = verify_questions(SOURCE, [question("Test")])
                self.assertEqual(llm.call_count, expected)
                self.assertEqual(checks[0]["verdict"], "pass" if expected == 2 else "unsure")
                self.assertNotIn("secret-token", str(checks))

    def test_deadline_preserves_completed_rows_without_another_request(self):
        with patch("src.verifier.time.monotonic", side_effect=[1, 3]), patch(
            "src.ai_router.call_verifier_llm", return_value=response(GOOD)
        ) as llm:
            checks = verify_questions(SOURCE, [question("First"), question("Second")], budget=VerificationBudget(deadline=2))
        self.assertEqual(llm.call_count, 1)
        self.assertEqual([v["verdict"] for v in checks], ["pass", "unsure"])

    def test_batch_boundaries_and_multiple_bad_responses(self):
        returned = [reply("invalid"), reply(response({**GOOD, "id": 10})), reply("invalid"),
                    reply("invalid"), reply("invalid")]
        with patch("src.ai_router.litellm.completion", side_effect=returned) as llm:
            checks = verify_questions(SOURCE, [question(f"Item-{i}") for i in range(11)])
        prompts = [call.kwargs["messages"][0]["content"] for call in llm.call_args_list]
        for i in range(11):
            self.assertEqual(sum(f"Item-{i}:" in prompt for prompt in prompts), 1 if i == 10 else 2)
        self.assertEqual([v["verdict"] for v in checks], ["unsure"] * 10 + ["pass"])


class VerificationEndpointTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)
        self.items = [{"title": str(i), "quiz": [question(f"Q{i}")]} for i in range(3)]
        self.body = {"content": {"segments": self.items}, "verify_model": "gemini/gemini-3.6-flash",
                     "api_key": "offline", "timeout_seconds": 20}

    def verify(self):
        resp = self.client.post("/api/v1/verify-quiz", json=self.body)
        self.assertEqual(resp.status_code, 200, resp.text)
        return resp.json()["content"]

    def test_pdf_groups_same_document_without_changing_card_positions(self):
        self.body["extracted_text"] = SOURCE
        self.items.insert(1, {"title": "No quiz", "quiz": []})
        self.items[-1]["quiz"][0]["verification"] = {"verdict": "pass", "evidence": "stale"}
        with patch("src.ai_router.litellm.completion", side_effect=[
            reply(response({**GOOD, "id": 2, "answer": "A"}, GOOD)), reply(response({**GOOD, "id": 1})),
        ]) as llm:
            content = self.verify()
        self.assertEqual(llm.call_count, 2)
        retry = llm.call_args.kwargs
        self.assertEqual(retry["model"], self.body["verify_model"])
        self.assertLessEqual(retry["timeout"], 15)
        self.assertIn("Q1:", retry["messages"][0]["content"])
        self.assertNotIn("Q0:", retry["messages"][0]["content"])
        self.assertNotIn("Q2:", retry["messages"][0]["content"])
        segments = content["segments"]
        self.assertEqual(segments[1], self.items[1])
        self.assertEqual([s["title"] for s in segments], ["0", "No quiz", "1", "2"])
        self.assertEqual(segments[-1]["quiz"][0]["verification"]["verdict"], "fail")
        summary = content["verification"]
        self.assertEqual(summary["retried"], 1)
        self.assertEqual((summary["passed"], summary["failed"], summary["unsure"]), (2, 1, 0))

    def test_permanent_error_stops_following_transcripts(self):
        self.body["sources"] = ["Segment 1", "Segment 2", "Segment 3"]
        with patch("src.ai_router.litellm.completion", side_effect=RuntimeError("429 quota secret-token")) as llm:
            content = self.verify()
        self.assertEqual(llm.call_count, 1)
        self.assertEqual(content["verification"]["unsure"], 3)
        self.assertNotIn("secret-token", str(content))

    def test_audio_and_record_retry_only_with_corresponding_transcript(self):
        for kind in ("audio", "record"):
            with self.subTest(kind=kind):
                self.body["content"]["kind"] = kind
                self.body["content"]["output_type"] = "lecture" if kind == "audio" else "quiz"
                sources = [f"Transcript {i}. {SOURCE}" for i in range(3)]
                self.body["sources"] = sources
                responses = [reply(response(GOOD)), reply(""), reply(response(GOOD)), reply(response(GOOD))]
                with patch("src.ai_router.litellm.completion", side_effect=responses) as llm:
                    content = self.verify()
                self.assertEqual(llm.call_count, 4)
                for call, target in zip(llm.call_args_list, [0, 1, 1, 2]):
                    prompt = call.kwargs["messages"][0]["content"]
                    for index, source in enumerate(sources):
                        self.assertEqual(source in prompt, target == index)
                        self.assertEqual(f"Q{index}:" in prompt, target == index)
                self.assertEqual(content["verification"]["passed"], 3)
