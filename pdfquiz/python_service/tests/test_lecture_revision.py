"""End-to-end refinement requests with offline model responses."""

import copy
import json
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import server
from src.lecture_revision import MAX_LECTURE_FEEDBACK, _target_language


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

    def test_detects_language_at_end_of_combined_request(self):
        for feedback in (
            "Làm tất cả bằng tiếng Việt", "Làm lại tất cả bằng tiếng việt",
            "Viết toàn bộ bài giảng bằng tiếng Việt", "Dich tat ca sang tieng Viet",
            "Viết lại toàn bộ bằng tiếng Việt, giải thích chi tiết hơn", "Rewrite the entire lecture in Vietnamese",
            "Hãy dùng tiếng Việt", "Viết toàn bộ tóm tắt và câu hỏi bằng tiếng Việt",
            "Viết tất cả bằng tiếng Việt, giữ tên riêng", "Viet lai toan bo bang tieng Viet va giai thich chi tiet",
            "Việt hóa bài giảng và câu hỏi",
            "Giải thích đáp án kỹ hơn; Làm câu hỏi chi tiết và khó hơn; Viết toàn bộ tóm tắt và câu hỏi bằng tiếng Việt",
            "Viết tóm tắt dài và đầy đủ ý hơn, viết toàn bộ bằng tiếng Việt",
            "Viết bằng tiếng Anh. Đổi lại toàn bộ bằng tiếng Việt",
        ):
            with self.subTest(feedback=feedback):
                self.assertEqual(_target_language(feedback), "Vietnamese")
        self.assertEqual(_target_language("Dịch từ tiếng Việt sang tiếng Anh"), "English")
        self.assertEqual(_target_language("Viết toàn bộ bài giảng bằng tiếng Tây Ban Nha"), "Spanish")
        self.assertEqual(_target_language("Rewrite everything in English"), "English")
        for feedback in ("Chỉ sửa câu hỏi bằng tiếng Việt", "Không dịch sang tiếng Việt",
                         "Giải thích kỹ hơn", "Viết hoa tiêu đề", "Chi dich cau hoi sang tieng Viet",
                         "Rewrite only the summary in Spanish"):
            with self.subTest(feedback=feedback):
                self.assertIsNone(_target_language(feedback))

    def test_long_multiline_feedback_reaches_every_batch_without_losing_final_language(self):
        self.request["feedback"] = (
            "Giải thích đáp án kỹ hơn và làm câu hỏi chi tiết hơn.\n" * 65
            + "Viết tóm tắt dài và đầy đủ ý hơn, viết toàn bộ bằng tiếng Việt."
        )
        self.assertGreater(len(self.request["feedback"]), 2000)
        self.request["content"]["segments"][1]["lesson"]["teaching_text"] *= 130
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertGreater(self.llm.call_count, 1)
        for call in self.llm.call_args_list:
            self.assertIn(self.request["feedback"], call.args[0])
            self.assertIn("Ngôn ngữ đích cho toàn bài: Vietnamese.", call.args[0])
        last = response.json()["content"]["segments"][-1]
        self.assertEqual(last["lesson"]["title"], "Đồ thị 4")
        self.assertEqual(last["exercises"][0]["solution"], "Nối hai đỉnh.")
        self.assertEqual(last["quiz"][0]["correct_answer"], "Nút")

    def test_retries_only_the_mixed_language_block(self):
        self.request["feedback"] = "Giải thích đáp án kỹ hơn; Viết toàn bộ bằng tiếng Việt"

        def partially_translated(prompt, **kwargs):
            result = translated(prompt, **kwargs)
            if self.llm.call_count == 1:
                result["card_2_exercises"][0]["solution"] = "This is the solution, as shown in the graph."
            else:
                self.assertEqual(list(result), ["card_2_exercises"])
                self.assertIn("AI vẫn để một đoạn tiếng Anh", prompt)
            return result

        self.llm.side_effect = partially_translated
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.llm.call_count, 2)
        self.assertEqual(response.json()["content"]["segments"][1]["exercises"][0]["solution"], "Nối hai đỉnh.")

    def test_truncated_response_is_retried_in_smaller_groups(self):
        def truncated(prompt, **kwargs):
            if self.llm.call_count == 1:
                return {"parse_error": True, "truncated": True}
            return translated(prompt, **kwargs)

        self.llm.side_effect = truncated
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        before, left, right = [json.loads(call.args[0].split("\nDỮ LIỆU:\n")[-1]) for call in self.llm.call_args_list]
        self.assertEqual({**left, **right}, before)
        self.assertFalse(left.keys() & right.keys())

    def test_feedback_limit_and_rate_limit_are_reported_without_replacing_draft(self):
        self.request["feedback"] = "a" * (MAX_LECTURE_FEEDBACK + 1)
        self.assertEqual(self.submit().status_code, 422)
        self.llm.assert_not_called()
        self.request["feedback"] = "Viết toàn bộ bằng tiếng Việt"
        self.llm.side_effect = None
        self.llm.return_value = {"error": "provider", "status": 429}
        response = self.submit()
        self.assertEqual(response.status_code, 429, response.text)
        self.assertNotIn("content", response.json())
        self.llm.assert_called_once()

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
                if self.llm.call_count == 1:
                    defect(result)
                else:
                    return {"parse_error": True}
                return result
            self.llm.side_effect = broken
            self.llm.reset_mock()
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
        self.assertEqual(review.call_args.kwargs["user_message"], "")
        self.assertGreater(review.call_args.kwargs["deadline"], 0)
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
    def test_only_pdf_quiz_uses_the_summary_and_questions_refiner(self, refine):
        refine.return_value = copy.deepcopy(self.request["content"])
        self.request["num_questions"] = 4
        self.request["output_type"] = "quiz"
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertNotIn("lesson", response.json()["content"]["segments"][0])
        self.request["output_type"] = "lecture"
        self.request["feedback"] = "Chỉ sửa câu hỏi bằng tiếng Việt"

        def scoped(prompt, **kwargs):
            data = json.loads(prompt.split("\nDỮ LIỆU:\n")[-1])
            revised = translated(prompt, **kwargs)
            self.assertNotIn("Ngôn ngữ đích cho toàn bài:", prompt)
            self.assertIn("trả nguyên văn các mục ngoài phạm vi", prompt)
            return {key: revised[key] if key.endswith("_quiz") or key == "summary" else value for key, value in data.items()}

        self.llm.side_effect = scoped
        response = self.submit()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["content"]["segments"][0]["lesson"]["title"], "Graphs 2")
        self.assertEqual(response.json()["content"]["segments"][0]["quiz"][0]["question"], "Đâu là đỉnh?")
        refine.assert_called_once()
        self.llm.assert_called_once()
