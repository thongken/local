"""Exercise multipart PDF processing without contacting Gemini."""

import unittest
from unittest.mock import patch

import pymupdf
from fastapi.testclient import TestClient

import server


QUESTION = {
    "question": "Which answer is correct?",
    "options": {"C": "Third", "B": "Second", "A": "First", "D": "Fourth"},
    "correct_answer": "B",
    "explanation": "The second option matches the source.",
    "option_explanations": {"A": "The first contradicts it.", "B": "The second matches it."},
}


def make_pdf(*sections):
    with pymupdf.open() as doc:
        for section in sections:
            page = doc.new_page()
            page.insert_text((96, 152), section)
        return doc.tobytes()


class PdfBatchTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(server.app)
        self.first = make_pdf("First source page one", "First source page two")
        self.last = make_pdf("Second source page one")

    def post(self, files, **fields):
        data = {"api_key": "test", "num_questions": 1, "enable_vision": 0, "enable_ocr": 0, **fields}
        return self.client.post("/api/v1/process-pdf", data=data, files=[
            (field, (f"{field}.pdf", content, "application/pdf")) for field, content in files
        ])

    @patch.object(server, "generate_quiz", return_value={"questions": [QUESTION]})
    @patch.object(server, "generate_summary", return_value={"short_summary": "Both sources"})
    def test_quiz_range_crosses_source_boundary_in_selection_order(self, summary, quiz):
        response = self.post([("file", self.first), ("file_1", self.last)], file_count=2, page_from=2)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual((result["source_count"], result["page_count"], result["total_pdf_pages"]), (2, 2, 3))
        for call in (summary.call_args, quiz.call_args):
            source = call.args[0]
            self.assertNotIn("First source page one", source)
            self.assertLess(source.index("First source page two"), source.index("Second source page one"))

    @patch.object(server, "generate_exercises", return_value={"exercises": []})
    @patch.object(server, "generate_lecture_quiz", return_value={"questions": [QUESTION, {
        **QUESTION, "question": "Which option matches the lesson?",
    }]})
    @patch.object(server, "generate_lesson", return_value={"title": "Section", "teaching_text": "Content"})
    def test_lecture_covers_both_sources_with_aligned_option_feedback(self, lesson, _quiz, _exercise):
        response = self.post([("file", self.first), ("file_1", self.last)], file_count=2, output_type="lecture")
        self.assertEqual(response.status_code, 200, response.text)
        content = response.json()["content"]
        self.assertEqual(content["coverage"]["covered_page_count"], 3)
        self.assertIn("Second source page one", lesson.call_args.args[0])
        question = content["segments"][-1]["quiz"][0]
        self.assertEqual(question["correct_answer"], "Second")
        self.assertEqual(question["option_explanations"], ["The first contradicts it.", "The second matches it.", "", ""])

    def test_missing_invalid_and_oversized_members_are_rejected(self):
        self.assertEqual(self.post([("file", self.first)], file_count=2).status_code, 400)
        self.assertEqual(self.post([("file", self.first), ("file_1", b"invalid")], file_count=2).status_code, 400)
        self.assertEqual(self.post(
            [("file", self.first), ("file_1", self.last)], file_count=2, max_bytes=len(self.first)
        ).status_code, 413)
        self.assertEqual(self.post(
            [("file", self.first), ("file_1", self.last)], file_count=2, max_pages=2
        ).status_code, 400)

    @patch.object(server, "generate_summary", return_value={"short_summary": "One source"})
    @patch.object(server, "generate_quiz")
    def test_fills_missing_questions_and_rejects_invalid_answer(self, quiz, _summary):
        quiz.side_effect = [
            {"questions": [QUESTION, {**QUESTION, "question": "Invalid answer", "correct_answer": "unknown"}]},
            {"questions": [{**QUESTION, "question": "Which statement matches the second part?"}]},
        ]
        response = self.post([("file", self.first)], num_questions=2)
        self.assertEqual(response.status_code, 200, response.text)
        questions = [q for segment in response.json()["content"]["segments"] for q in segment["quiz"]]
        self.assertEqual(len(questions), 2)
        self.assertEqual([call.kwargs["num_questions"] for call in quiz.call_args_list], [2, 1])


    @patch("src.verifier.verify_questions", side_effect=[[{"verdict": "fail"}], [{"verdict": "pass"}]])
    @patch.object(server, "generate_summary", return_value={"short_summary": "One source"})
    @patch.object(server, "generate_quiz")
    def test_cross_check_repair_keeps_the_codelit_slot(self, quiz, _summary, verify):
        quiz.side_effect = [
            {"questions": [QUESTION]},
            {"questions": [{**QUESTION, "question": "Which answer is supported by the first source?"}]},
        ]
        response = self.post(
            [("file", self.first)], assessment_preset="higher_order", verify=1, verify_model="gemini/verifier",
        )
        self.assertEqual(response.status_code, 200, response.text)
        content = response.json()["content"]
        question = content["segments"][0]["quiz"][0]
        first_slot = quiz.call_args_list[0].kwargs["blueprint"][0]
        self.assertEqual(quiz.call_args_list[1].kwargs["blueprint"], [first_slot])
        self.assertEqual(question["requested_slot"], first_slot["slot"])
        self.assertEqual(question["requested_skill_id"], first_slot["skill_id"])
        self.assertEqual(question["source_ref"]["segment_index"], 1)
        self.assertEqual(question["verification"]["verdict"], "pass")
        self.assertEqual(content["assessment_meta"]["preset"], "higher_order")
        self.assertEqual(content["verification"]["passed"], 1)
        self.assertEqual(verify.call_count, 2)
