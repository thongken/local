"""End-to-end refinement requests with offline model responses."""

import copy
import json
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import server
from src.lecture_revision import requests_whole_lecture


def card(page):
    question = {
        "question": "Which item is a vertex?",
        "options": ["An edge", "A node", "A path", "A cycle"],
        "correct_answer": "A node",
        "explanation": "A node is the same as a vertex.",
        "option_explanations": ["An edge connects nodes.", "A node is a vertex.", "A path links nodes.", "A cycle is closed."],
        "cognitive_rationale": "Identify the concept.",
        "bloom_level": "remember", "skill_id": "S1",
        "verification": {"evidence": "obsolete review"}, "quality": {"score": 94},
    }
    return {
        "page_start": page, "page_end": page + 1, "segment_summary": "Old preview",
        "lesson": {
            "title": f"Graphs {page}",
            "teaching_text": "A graph is made up of vertices and edges.",
            "key_takeaways": ["Edges connect vertices."],
            "examples": [{"title": "Cities", "explanation": "Each city is a vertex."}],
        },
        "exercises": [{"instruction": "Draw a graph.", "expected_answer": "Two cities", "solution": "Connect two vertices."}],
        "quiz": [question, {**copy.deepcopy(question), "question": "Which item connects nodes?", "correct_answer": "An edge"}],
    }


def translated(prompt, **kwargs):
    blocks = json.loads(prompt.split("\nDỮ LIỆU:\n")[-1])
    for name, data in blocks.items():
        if name == "summary":
            blocks[name] = {"short_summary": "Lý thuyết đồ thị", "main_points": ["Đỉnh và cạnh"]}
        elif name.endswith("_segment_summary"):
            blocks[name] = "Giới thiệu đỉnh và cạnh."
        elif name.endswith("_lesson"):
            blocks[name] = {
                "title": data["title"].replace("Graphs", "Đồ thị"),
                "teaching_text": "Đồ thị gồm các đỉnh và cạnh.",
                "key_takeaways": ["Cạnh nối các đỉnh."],
                "examples": [{"title": "Thành phố", "explanation": "Mỗi thành phố là một đỉnh."}],
            }
        elif name.endswith("_exercises"):
            blocks[name] = [{"instruction": "Vẽ đồ thị.", "expected_answer": "Hai thành phố", "solution": "Nối hai đỉnh."}]
        elif name.endswith("_quiz"):
            for q in data:
                q.update({
                    "question": "Đâu là đỉnh?" if q["correct_answer"] == "B" else "Thành phần nào nối các đỉnh?",
                    "options": ["Cạnh", "Nút", "Đường đi", "Chu trình"],
                    "explanation": "Nút là một tên gọi khác của đỉnh.",
                    "option_explanations": ["Cạnh nối hai đỉnh.", "Nút là đỉnh.", "Đường đi nối các đỉnh.", "Chu trình khép kín."],
                    "cognitive_rationale": "Nhận biết khái niệm.",
                })
    return blocks


class LectureRevisionTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)
        self.request = {
            "extracted_text": "The original PDF is in English.", "feedback": "Làm lại tất cả bằng tiếng Việt",
            "output_type": "lecture", "api_key": "offline", "num_questions": 3,
            "content": {
                "output_type": "lecture", "summary": {"short_summary": "", "main_points": []},
                "segments": [card(2), card(4)], "coverage": {"page_start": 2, "page_end": 5},
                "assessment_meta": {"quality_check_enabled": False},
            },
        }
        # A missing mock must never result in a network request.
        network = patch("litellm.completion", side_effect=AssertionError("Unexpected network request"))
        network.start()
        self.addCleanup(network.stop)
        llm = patch("src.ai_router.call_text_llm", side_effect=translated)
        self.llm = llm.start()
        self.addCleanup(llm.stop)

    def submit(self):
        return self.client.post("/api/v1/refine-pdf", json=self.request)

    def test_request_scope(self):
        for feedback in (
            "Làm tất cả bằng tiếng Việt", "Làm lại tất cả bằng tiếng việt",
            "Viết toàn bộ bài giảng bằng tiếng Việt", "Dich tat ca sang tieng Viet",
            "Viết lại toàn bộ bằng tiếng Việt, giải thích chi tiết hơn", "Rewrite the entire lecture in Vietnamese",
            "Hãy dùng tiếng Việt", "Viết toàn bộ tóm tắt và câu hỏi bằng tiếng Việt",
            "Viết tất cả bằng tiếng Việt, giữ tên riêng", "Viet lai toan bo bang tieng Viet va giai thich chi tiet",
            "Việt hóa bài giảng và câu hỏi",
            "Viết toàn bộ bài giảng bằng tiếng Tây Ban Nha", "Viết toàn bộ bằng tiếng Pháp",
            "Translate the entire lecture into Spanish", "Rewrite everything in English",
            "Dịch từ tiếng Việt sang tiếng Anh", "Viết lại toàn bộ bài giảng bằng tiếng Việt và giải thích ví dụ",
        ):
            with self.subTest(feedback=feedback):
                self.assertTrue(requests_whole_lecture(feedback))
        for feedback in ("Chỉ sửa câu hỏi bằng tiếng Việt", "Sửa tóm tắt bằng tiếng Việt",
                         "Không dịch sang tiếng Việt", "Giải thích kỹ hơn",
                         "Viết hoa tiêu đề", "Chi dich cau hoi sang tieng Viet",
                         "Viết tất cả các câu hỏi bằng tiếng Việt", "Translate all quiz questions into Vietnamese",
                         "Chỉ sửa câu hỏi ôn tập của bài giảng bằng tiếng Tây Ban Nha",
                         "Rewrite only the summary in Spanish"):
            with self.subTest(feedback=feedback):
                self.assertFalse(requests_whole_lecture(feedback))

    def test_translates_all_visible_fields_and_preserves_answer_positions_and_source(self):
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        content = response.json()["content"]
        self.assertEqual(content["output_type"], "lecture")
        self.assertEqual(content["coverage"], self.request["content"]["coverage"])
        self.assertEqual(content["summary"], {"short_summary": "Lý thuyết đồ thị", "main_points": ["Đỉnh và cạnh"]})
        self.assertEqual(len(content["segments"]), 2)
        for i, segment in enumerate(content["segments"], start=1):
            self.assertEqual((segment["page_start"], segment["page_end"]), (2 * i, 2 * i + 1))
            self.assertEqual(segment["lesson"]["title"], f"Đồ thị {2 * i}")
            self.assertEqual(segment["lesson"]["teaching_text"], "Đồ thị gồm các đỉnh và cạnh.")
            self.assertEqual(segment["segment_summary"], "Giới thiệu đỉnh và cạnh.")
            self.assertEqual(segment["lesson"]["key_takeaways"], ["Cạnh nối các đỉnh."])
            self.assertEqual(segment["lesson"]["examples"], [{"title": "Thành phố", "explanation": "Mỗi thành phố là một đỉnh."}])
            self.assertEqual(segment["exercises"], [
                {"instruction": "Vẽ đồ thị.", "expected_answer": "Hai thành phố", "solution": "Nối hai đỉnh."},
            ])
            first, second = segment["quiz"]
            self.assertEqual(first["question"], "Đâu là đỉnh?")
            self.assertEqual(first["options"], ["Cạnh", "Nút", "Đường đi", "Chu trình"])
            self.assertEqual(first["correct_answer"], "Nút")
            self.assertEqual(second["correct_answer"], "Cạnh")
            self.assertEqual(first["option_explanations"][1], "Nút là đỉnh.")
            self.assertIn("tên gọi khác", first["explanation"])
            self.assertEqual(first["cognitive_rationale"], "Nhận biết khái niệm.")
            self.assertEqual((first["bloom_level"], first["skill_id"]), ("remember", "S1"))
            self.assertEqual(first["source_ref"]["segment_index"], i)
            self.assertNotIn("verification", first)
        self.assertEqual(self.llm.call_count, 1)
        prompt = self.llm.call_args.args[0]
        self.assertTrue(self.llm.call_args.kwargs["json_output"])
        self.assertIn("Each city is a vertex.", prompt)
        self.assertIn("Draw a graph.", prompt)
        self.assertNotIn("obsolete review", prompt)
        self.assertNotIn("offline", prompt)

    def test_spanish_updates_card_exercise_and_review_in_the_same_response(self):
        self.request["feedback"] = "Viết toàn bộ bài giảng bằng tiếng Tây Ban Nha"

        def spanish(prompt, **kwargs):
            self.assertIn(self.request["feedback"], prompt)
            self.assertNotIn("Dùng tiếng Việt", prompt)
            blocks = json.loads(prompt.split("\nDỮ LIỆU:\n")[-1])
            for name, block in blocks.items():
                if name == "summary":
                    blocks[name] = {"short_summary": "Teoría de grafos", "main_points": ["Vértices y aristas"]}
                elif name.endswith("_segment_summary"):
                    blocks[name] = "Introducción a los grafos."
                elif name.endswith("_lesson"):
                    block.update(title=block["title"].replace("Graphs", "Grafos"),
                                 teaching_text="Un grafo está formado por vértices y aristas.",
                                 key_takeaways=["Las aristas conectan los vértices."],
                                 examples=[{"title": "Ciudades", "explanation": "Cada ciudad representa un vértice."}])
                elif name.endswith("_exercises"):
                    block[0].update(instruction="Dibuja un grafo.", expected_answer="Dos ciudades",
                                    solution="Conecta los dos vértices.")
                elif name.endswith("_quiz"):
                    for question in block:
                        question.update(
                            question="¿Qué representa un vértice?" if question["correct_answer"] == "B"
                            else "¿Qué conecta los vértices?",
                            options=["Una arista", "Un nodo", "Un camino", "Un ciclo"],
                            explanation="Un nodo es un vértice.",
                            option_explanations=["Una arista conecta.", "Un nodo es un vértice.",
                                                 "Un camino une nodos.", "Un ciclo es cerrado."],
                            cognitive_rationale="Reconocer el concepto.",
                        )
            return blocks

        self.llm.side_effect = spanish
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        content = response.json()["content"]
        self.assertEqual(content["summary"]["short_summary"], "Teoría de grafos")
        self.assertEqual(content["coverage"], self.request["content"]["coverage"])
        last = content["segments"][-1]
        self.assertEqual(last["segment_summary"], "Introducción a los grafos.")
        self.assertEqual(last["lesson"]["title"], "Grafos 4")
        self.assertIn("formado por", last["lesson"]["teaching_text"])
        self.assertEqual(last["lesson"]["key_takeaways"], ["Las aristas conectan los vértices."])
        self.assertEqual(last["lesson"]["examples"][0]["title"], "Ciudades")
        self.assertEqual(last["exercises"][0], {
            "instruction": "Dibuja un grafo.", "expected_answer": "Dos ciudades", "solution": "Conecta los dos vértices.",
        })
        self.assertEqual([q["correct_answer"] for q in last["quiz"]], ["Un nodo", "Una arista"])
        self.assertEqual(last["quiz"][0]["option_explanations"][1], "Un nodo es un vértice.")

        def incomplete_spanish(prompt, **kwargs):
            result = spanish(prompt, **kwargs)
            result["card_2_exercises"][0]["solution"] = "Hãy nối hai đỉnh của đồ thị bằng một cạnh."
            return result

        self.llm.side_effect = incomplete_spanish
        response = self.submit()
        self.assertEqual(response.status_code, 502, response.text)
        self.assertNotIn("content", response.json())
        self.assertIn("tiếng Việt", response.json()["detail"])

    def test_english_output_allows_english_prose(self):
        self.request["feedback"] = "Rewrite the entire lecture in English"

        def english(prompt, **kwargs):
            blocks = json.loads(prompt.split("\nDỮ LIỆU:\n")[-1])
            blocks["summary"] = {
                "short_summary": "This is an introduction to graph theory.", "main_points": ["Vertices and edges"],
            }
            return blocks

        self.llm.side_effect = english
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIn("made up", response.json()["content"]["segments"][0]["lesson"]["teaching_text"])

    def test_long_lecture_keeps_last_card_and_teacher_edits(self):
        cards = [card(i) for i in range(1, 7)]
        for page, item in enumerate(cards, start=1):
            item["lesson"]["teaching_text"] = "This is a graph. " * 280 + f"Teacher edit {page}"
        self.request["content"]["segments"] = cards
        self.request["content"]["summary"] = {"short_summary": "Old summary", "main_points": ["Old points"]}
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        content = response.json()["content"]
        self.assertEqual([s["lesson"]["title"] for s in content["segments"]], [f"Đồ thị {i}" for i in range(1, 7)])
        self.assertEqual(sum(len(s["quiz"]) for s in content["segments"]), 12)
        self.assertGreater(self.llm.call_count, 1)
        self.assertIn("Teacher edit 6", self.llm.call_args.args[0])
        self.assertIn("Old summary", self.llm.call_args_list[0].args[0])

    def test_allows_unchanged_sql_and_proper_names(self):
        source = self.request["content"]["segments"][0]
        source["quiz"][0]["options"][0] = "SELECT value FROM t WHERE value IS NULL AND id > 0"
        source["lesson"]["examples"][0]["title"] = "Ho Chi Minh City"

        def with_code(*args, **kwargs):
            result = translated(*args, **kwargs)
            result["card_1_quiz"][0]["options"][0] = source["quiz"][0]["options"][0]
            result["card_1_lesson"]["examples"][0]["title"] = source["lesson"]["examples"][0]["title"]
            return result

        self.llm.side_effect = with_code
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        segment = response.json()["content"]["segments"][0]
        self.assertIn("IS NULL", segment["quiz"][0]["options"][0])
        self.assertEqual(segment["lesson"]["examples"][0]["title"], "Ho Chi Minh City")

    def test_bad_response_never_returns_partial_content(self):
        for defect in (
            lambda r: r.pop("card_2_lesson"),
            lambda r: r["card_1_lesson"]["examples"].clear(),
            lambda r: r["card_1_lesson"].update(teaching_text=card(2)["lesson"]["teaching_text"]),
            lambda r: r["card_2_exercises"][0].update(solution=""),
            lambda r: r["card_1_quiz"].pop(),
            lambda r: r["card_2_quiz"][0].update(correct_answer="A"),
            lambda r: r["card_1_quiz"][0].update(options=["A"] * 4),
            lambda r: r["summary"].update(main_points=[]),
            lambda r: r["summary"].update(short_summary="This is the full lecture summary."),
        ):
            def broken(*args, **kwargs):
                result = translated(*args, **kwargs)
                defect(result)
                return result
            self.llm.side_effect = broken
            response = self.submit()
            self.assertEqual(response.status_code, 502, response.text)
            self.assertNotIn("content", response.json())
            self.assertIn("Bản nháp", response.json()["detail"])

    def test_later_batch_failure_is_atomic(self):
        self.request["content"]["segments"][1]["lesson"]["teaching_text"] *= 200
        self.llm.side_effect = lambda *args, **kwargs: (
            translated(*args, **kwargs) if self.llm.call_count == 1 else {"parse_error": True}
        )
        response = self.submit()
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("content", response.json())

    @patch.object(server, "verify_and_repair_quiz_batch")
    def test_quality_review_runs_on_the_vietnamese_questions(self, review):
        self.request["content"]["assessment_meta"]["quality_check_enabled"] = True
        review.side_effect = lambda **kw: (kw["questions"], "ai_verified")
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(review.call_args.kwargs["questions"][0]["correct_answer"], "Nút")
        self.assertIn(self.request["feedback"], review.call_args.kwargs["user_message"])
        self.assertIn("language of the revised questions", review.call_args.kwargs["user_message"])
        self.assertFalse(review.call_args.kwargs["allow_repair"])

    @patch.object(server, "verify_and_repair_quiz_batch", return_value=([], "ai_verified"))
    def test_incomplete_quality_review_keeps_the_entire_old_preview(self, _review):
        self.request["content"]["assessment_meta"]["quality_check_enabled"] = True
        response = self.submit()
        self.assertEqual(response.status_code, 502)
        self.assertNotIn("content", response.json())

    @patch.object(server, "verify_and_repair_quiz_batch")
    def test_quality_audit_does_not_request_repair_of_a_revised_question(self, review):
        def audit(questions, allow_repair, **kwargs):
            self.assertFalse(allow_repair)
            revised = copy.deepcopy(questions)
            revised[0]["quality"] = {"repaired": False, "passed": False, "issues": ["Cần duyệt."]}
            return revised, "ai_verified"
        review.side_effect = audit
        self.request["content"]["assessment_meta"]["quality_check_enabled"] = True
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        item = response.json()["content"]["segments"][0]["quiz"][0]
        self.assertEqual(item["question"], "Đâu là đỉnh?")
        self.assertFalse(item["quality"]["passed"])
        self.assertIn("Cần duyệt", item["quality"]["issues"][-1])

    @patch.object(server, "refine_summary_and_quiz")
    def test_quiz_and_scoped_lecture_requests_still_use_existing_refiner(self, refine):
        refine.return_value = copy.deepcopy(self.request["content"])
        self.request["num_questions"] = 4
        self.request["output_type"] = "quiz"
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("lesson", response.json()["content"]["segments"][0])
        self.request["output_type"] = "lecture"
        self.request["feedback"] = "Chỉ sửa câu hỏi bằng tiếng Việt"
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["content"]["segments"][0]["lesson"]["title"], "Graphs 2")
        self.assertEqual(refine.call_count, 2)
        self.llm.assert_not_called()
