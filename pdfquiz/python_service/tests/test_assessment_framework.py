"""Unit tests for the CodeLit (09 Skills x 06 Bloom Levels) framework, 2-tier Quality Gate, and adaptive quiz endpoint."""

import json
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

import server
from src.ai_router import verify_and_repair_quiz_batch
from src.core.assessment_framework import (
    BLOOM_LEVELS,
    COMPREHENSION_SKILLS,
    apply_blueprint_defaults,
    build_blueprint,
    evaluate_rule_quality,
    normalize_bloom,
    normalize_config,
    normalize_skill,
    summarize_assessment_meta,
)


class AssessmentFrameworkTest(unittest.TestCase):
    @patch("src.ai_router.call_text_llm")
    def test_missing_source_in_mixed_batch_does_not_get_certified(self, llm):
        checks = {name: True for name in (
            "grounding", "single_correct", "clarity", "distractor_quality", "bloom_alignment", "skill_alignment",
        )}
        llm.return_value = {"reviews": [{"index": 0, "checks": checks, "score": 100, "passed": True}]}
        question = {"question": "What is the primary role of the validation set?", "options": ["Tune hyperparameters", "Train weights", "Store logs", "Run deployments"],
                    "correct_answer": "Tune hyperparameters", "explanation": "A validation set guides hyperparameter choice.",
                    "bloom_level": "understand", "skill_id": "S3"}
        audited, _ = verify_and_repair_quiz_batch("Whole source", [
            {**question, "source_ref": {"segment_index": 1}},
            {**question, "source_ref": {"segment_index": 2}},
            {**question, "source_ref": {"segment_index": 3}},
        ], segment_texts={1: "A validation set guides hyperparameter choice.", 2: ""})
        self.assertTrue(audited[0]["quality"]["passed"])
        for rejected in audited[1:]:
            self.assertFalse(rejected["quality"]["passed"])
            self.assertTrue(rejected["quality"]["insufficient_source_context"])
        llm.assert_called_once()

    def test_taxonomy_counts_match_codelit_spec(self):
        self.assertEqual(len(BLOOM_LEVELS), 6)
        self.assertEqual(len(COMPREHENSION_SKILLS), 9)
        self.assertEqual(normalize_bloom("B4"), "analyze")
        self.assertEqual(normalize_bloom("Phân tích"), "analyze")
        self.assertEqual(normalize_skill("s7"), "S7")

    def test_balanced_and_higher_order_blueprints(self):
        bal_cfg = normalize_config("balanced")
        bal_bp = build_blueprint(10, bal_cfg)
        self.assertEqual(len(bal_bp), 10)
        self.assertGreaterEqual(len({slot["bloom_level"] for slot in bal_bp}), 5)
        self.assertGreaterEqual(len({slot["skill_id"] for slot in bal_bp}), 6)

        ho_cfg = normalize_config("higher_order")
        ho_bp = build_blueprint(6, ho_cfg)
        self.assertEqual(len(ho_bp), 6)
        self.assertTrue(all(slot["bloom_level"] in ("apply", "analyze", "evaluate", "create") for slot in ho_bp))
        self.assertTrue(all(slot["skill_id"] in ("S5", "S6", "S7", "S8", "S9") for slot in ho_bp))

    def test_adaptive_blueprint_prioritizes_weak_skills(self):
        cfg = normalize_config("adaptive", weak_skills=["S6", "S8"])
        bp = build_blueprint(6, cfg)
        self.assertEqual(len(bp), 6)
        weak_slots = [slot for slot in bp if slot["skill_id"] in ("S6", "S8")]
        self.assertGreaterEqual(len(weak_slots), 4)

    def test_tier1_rule_validator_flags_lazy_distractor(self):
        bad_q = {
            "question": "Đâu là đặc điểm của thuật toán học có giám sát?",
            "options": [
                "Cần dữ liệu đã gắn nhãn",
                "Không cần dữ liệu đầu vào",
                "Chỉ dùng cho dữ liệu hình ảnh",
                "Tất cả đều đúng",
            ],
            "correct_answer": "Cần dữ liệu đã gắn nhãn",
            "explanation": "Học có giám sát huấn luyện trên cặp dữ liệu đầu vào và nhãn tương ứng.",
            "bloom_level": "remember",
            "skill_id": "S1",
        }
        q = evaluate_rule_quality(bad_q)
        self.assertFalse(q["checks"]["distractor_quality"])
        self.assertTrue(any("Tất cả đều đúng" in issue for issue in q["issues"]))

    @patch("src.ai_router.call_text_llm")
    def test_tier2_ai_verifier_auto_repairs_failed_question(self, mock_llm):
        original = apply_blueprint_defaults([{
            "question": "Khái niệm overfitting là gì?",
            "options": ["Mô hình khớp quá sát dữ liệu huấn luyện", "Dữ liệu quá ít", "Tất cả đều đúng", "Thuật toán chạy nhanh"],
            "correct_answer": "Mô hình khớp quá sát dữ liệu huấn luyện",
            "explanation": "Overfitting xảy ra khi mô hình học thuộc nhiễu trên tập train.",
        }], build_blueprint(1, normalize_config("foundational")))
        mock_llm.side_effect = [
            {
                "reviews": [{
                    "index": 0,
                    "score": 55,
                    "passed": False,
                    "checks": {
                        "grounding": True,
                        "single_correct": True,
                        "distractor_quality": False,
                        "clarity": True,
                        "bloom_alignment": True,
                        "skill_alignment": True,
                    },
                    "issues": ["Phương án C dùng 'Tất cả đều đúng'."],
                    "revised_question": {
                        "question": "Hiện tượng overfitting trong học máy được hiểu chính xác là gì?",
                        "options": [
                            "Mô hình học quá sát nhiễu tập huấn luyện nên kém tổng quát trên dữ liệu mới",
                            "Mô hình quá đơn giản nên không học được quy luật cơ bản của tập huấn luyện",
                            "Tập kiểm thử có kích thước lớn hơn nhiều so với tập huấn luyện",
                            "Tốc độ hội tụ của hàm mất mát tăng nhanh sau mỗi epoch",
                        ],
                        "correct_answer": "Mô hình học quá sát nhiễu tập huấn luyện nên kém tổng quát trên dữ liệu mới",
                        "explanation": "Overfitting xảy ra khi mô hình nhớ chi tiết và nhiễu tập train nhưng dự đoán kém trên dữ liệu mới.",
                        "option_explanations": ["Đúng theo tài liệu.", "Đây là underfitting.", "Không phải định nghĩa overfitting.", "Không phản ánh overfitting."],
                        "bloom_level": "understand",
                        "skill_id": "S3",
                    },
                }]
            },
            {
                "reviews": [{
                    "index": 0,
                    "score": 100,
                    "passed": True,
                    "checks": {
                        "grounding": True,
                        "single_correct": True,
                        "distractor_quality": True,
                        "clarity": True,
                        "bloom_alignment": True,
                        "skill_alignment": True,
                    },
                    "issues": [],
                    "revised_question": None,
                }]
            },
        ]
        verified, tier = verify_and_repair_quiz_batch("Overfitting occurs when a model memorizes training noise.", original, api_key="dummy")
        self.assertEqual(tier, "ai_verified")
        self.assertEqual(mock_llm.call_count, 2)  # initial audit + bounded semantic re-verification
        self.assertTrue(verified[0]["quality"]["passed"])
        self.assertTrue(verified[0]["quality"]["repaired"])
        self.assertTrue(verified[0]["quality"]["reverified"])
        self.assertNotIn("Tất cả đều đúng", verified[0]["options"])

        # Strict pass rule: bloom_alignment=False must NOT pass even with score 90.
        mock_llm.reset_mock()
        mock_llm.side_effect = None
        mock_llm.return_value = {
            "reviews": [{
                "index": 0,
                "score": 90,
                "passed": True,
                "checks": {
                    "grounding": True,
                    "single_correct": True,
                    "distractor_quality": True,
                    "clarity": True,
                    "bloom_alignment": False,
                    "skill_alignment": True,
                },
                "issues": ["Sai bậc Bloom mục tiêu."],
                "revised_question": None,
            }]
        }
        strict_out, _ = verify_and_repair_quiz_batch("Overfitting occurs when a model memorizes training noise.", verified, api_key="dummy")
        self.assertFalse(strict_out[0]["quality"]["passed"])
        self.assertLessEqual(strict_out[0]["quality"]["score"], 83)

    @patch.object(server, "verify_and_repair_quiz_batch")
    @patch.object(server, "generate_adaptive_quiz")
    def test_adaptive_quiz_endpoint(self, mock_gen, mock_verify):
        mock_gen.return_value = {
            "study_tip": "Tập trung luyện kỹ năng phân tích nhân quả S6.",
            "questions": [{
                "question": "Vì sao chia tập train/test riêng biệt giúp phát hiện overfitting?",
                "options": {
                    "A": "Vì tập test đánh giá khả năng tổng quát trên dữ liệu chưa từng thấy",
                    "B": "Vì tập test giúp tăng tốc độ huấn luyện",
                    "C": "Vì tập test giảm kích thước bộ nhớ RAM",
                    "D": "Vì tập test tự động chuẩn hóa nhãn đầu ra",
                },
                "correct_answer": "A",
                "explanation": "Đánh giá trên dữ liệu chưa gặp giúp phát hiện mô hình chỉ học thuộc tập train.",
                "option_explanations": {
                    "A": "Đúng, phản ánh năng lực tổng quát hóa.",
                    "B": "Sai, không nhằm tăng tốc huấn luyện.",
                    "C": "Sai, không nhằm giảm RAM.",
                    "D": "Sai, không tự chuẩn hóa nhãn.",
                },
                "bloom_level": "analyze",
                "skill_id": "S6",
            }],
        }
        mock_verify.side_effect = lambda source_text, questions, model, api_key: (questions, "ai_verified")
        client = TestClient(server.app)
        resp = client.post("/api/v1/adaptive-quiz", json={
            "source_text": "Trong học máy, chia tập huấn luyện và tập kiểm thử giúp đo khả năng tổng quát hóa và phát hiện overfitting.",
            "weak_skills": ["S6"],
            "weak_blooms": ["analyze"],
            "num_questions": 1,
            "api_key": "dummy",
        })
        self.assertEqual(resp.status_code, 200, resp.text)
        data = resp.json()
        self.assertEqual(data["weak_skills"], ["S6"])
        self.assertEqual(data["questions"][0]["bloom_level"], "analyze")
        self.assertEqual(data["questions"][0]["skill_id"], "S6")
        self.assertEqual(data["assessment_meta"]["preset"], "adaptive")
        self.assertEqual(data["assessment_meta"]["quality_gate"], "ai_verified")
        meta = summarize_assessment_meta([{"quiz": data["questions"]}], normalize_config("adaptive", weak_skills=["S6"]), "ai_verified")
        self.assertEqual(meta["bloom_counts"]["analyze"], 1)
        self.assertEqual(meta["skill_counts"]["S6"], 1)

    @patch("src.ai_router.call_text_llm")
    def test_tier2_ai_verifier_chunks_large_batches_and_reports_ai_unavailable(self, mock_llm):
        qs = apply_blueprint_defaults([
            {
                "question": f"Câu hỏi kiểm tra số {i + 1} về kiến thức lập trình?",
                "options": [f"Đúng {i}", f"Nhiễu A {i}", f"Nhiễu B {i}", f"Nhiễu C {i}"],
                "correct_answer": f"Đúng {i}",
                "explanation": f"Giải thích chi tiết cho câu hỏi số {i + 1}.",
            }
            for i in range(10)
        ], build_blueprint(10, normalize_config("balanced")))

        def _ok_batch(prompt, **_kwargs):
            count = 8 if "index\": 7" in prompt else 2
            return {
                "reviews": [
                    {
                        "index": i,
                        "score": 95,
                        "passed": True,
                        "checks": {
                            "grounding": True,
                            "single_correct": True,
                            "distractor_quality": True,
                            "clarity": True,
                            "bloom_alignment": True,
                            "skill_alignment": True,
                        },
                        "issues": [],
                        "revised_question": None,
                    }
                    for i in range(count)
                ]
            }

        mock_llm.side_effect = _ok_batch
        verified, tier = verify_and_repair_quiz_batch("Đoạn 1.\n\nĐoạn cuối bài giảng.", qs, api_key="dummy")
        self.assertEqual(tier, "ai_verified")
        self.assertEqual(mock_llm.call_count, 2)
        self.assertTrue(all(q["quality"]["tier"] == "ai_verified" for q in verified))

        mock_llm.reset_mock()
        mock_llm.side_effect = None
        mock_llm.return_value = {"error": "HTTP 503 Service Unavailable"}
        fallback_qs, fallback_tier = verify_and_repair_quiz_batch("Đoạn 1.", qs[:2], api_key="dummy")
        self.assertEqual(fallback_tier, "ai_unavailable")
        self.assertEqual(len(fallback_qs), 2)
        self.assertTrue(all(q["quality"]["tier"] == "ai_unavailable" for q in fallback_qs))

        # REVIEW_3 T02: empty required source (and whitespace-only segment_texts) forces insufficient_source_context & passed=False even if LLM would return grounding=True
        mock_llm.reset_mock()
        mock_llm.return_value = {"reviews": [{"index": 0, "score": 100, "passed": True, "checks": {"grounding": True, "single_correct": True, "distractor_quality": True, "clarity": True, "bloom_alignment": True, "skill_alignment": True}}]}
        empty_out, empty_tier = verify_and_repair_quiz_batch("   ", qs[:1], api_key="dummy")
        self.assertEqual(mock_llm.call_count, 0)
        self.assertEqual(empty_tier, "ai_verified")
        self.assertFalse(empty_out[0]["quality"]["passed"])
        self.assertTrue(empty_out[0]["quality"]["insufficient_source_context"])
        self.assertFalse(empty_out[0]["quality"]["checks"]["grounding"])

        seg_q = dict(qs[0], source_ref={"segment_index": 1, "page_start": 1, "page_end": 1})
        seg_empty_out, _ = verify_and_repair_quiz_batch("Non-empty fallback", [seg_q], api_key="dummy", segment_texts={1: "   "})
        self.assertEqual(mock_llm.call_count, 0)
        self.assertFalse(seg_empty_out[0]["quality"]["passed"])
        self.assertTrue(seg_empty_out[0]["quality"]["insufficient_source_context"])

        # REVIEW_3 T05: matching label but passed=False does NOT increment blueprint_coverage.matched_target
        meta_unmet = summarize_assessment_meta([{"quiz": empty_out}], normalize_config("balanced"), "ai_verified")
        self.assertEqual(meta_unmet["blueprint_coverage"]["matched_target"], 0)
        self.assertEqual(meta_unmet["blueprint_coverage"]["unmet_count"], 1)

    @patch.object(server, "verify_and_repair_quiz_batch")
    @patch.object(server, "refine_summary_and_quiz")
    def test_review2_refine_recomputes_status_and_does_not_keep_stale_pass(self, mock_refine, mock_verify):
        mock_refine.return_value = {
            "summary": {"short_summary": "Tóm tắt mới", "main_points": ["Ý 1"]},
            "segments": [{
                "page_start": 1,
                "page_end": 1,
                "segment_summary": "Phần 1",
                "quiz": [{
                    "question": "Câu hỏi mới sau khi refine về scope là gì?",
                    "options": {"A": "Đúng", "B": "Sai 1", "C": "Sai 2", "D": "Sai 3"},
                    "correct_answer": "A",
                    "explanation": "Giải thích chi tiết cho câu hỏi mới.",
                    "bloom_level": "remember",
                    "skill_id": "S1",
                }],
            }],
        }
        # Simulate AI verifier failing during refine -> must become ai_unavailable, NOT stay ai_verified!
        mock_verify.side_effect = lambda **kw: (kw["questions"], "ai_unavailable")
        client = TestClient(server.app)
        payload = {
            "extracted_text": "Static scope và dynamic scope trong ngôn ngữ lập trình.",
            "content": {
                "summary": {"short_summary": "Cũ", "main_points": ["Cũ"]},
                "segments": [],
                "assessment_meta": {"preset": "custom", "target_blooms": ["analyze"], "target_skills": ["S6"], "quality_gate": "ai_verified"},
            },
            "feedback": "Đổi câu hỏi",
            "num_questions": 1,
            "api_key": "dummy",
        }
        for previous_gate, enabled, expected_gate in (
            ("ai_verified", None, "ai_unavailable"),
            ("edited_unverified", None, "ai_unavailable"),
            ("edited_unverified", True, "ai_unavailable"),
            ("edited_unverified", False, "rule_checked"),
        ):
            with self.subTest(previous_gate=previous_gate, enabled=enabled):
                mock_verify.reset_mock()
                original_meta = payload["content"]["assessment_meta"]
                original_meta["quality_gate"] = previous_gate
                original_meta.pop("quality_check_enabled", None)
                if enabled is not None:
                    original_meta["quality_check_enabled"] = enabled
                resp = client.post("/api/v1/refine-pdf", json=payload)
                self.assertEqual(resp.status_code, 200, resp.text)
                meta = resp.json()["content"]["assessment_meta"]
                self.assertEqual(meta["quality_gate"], expected_gate)
                self.assertEqual(meta["quality_check_enabled"], enabled is not False)
                self.assertEqual(mock_verify.call_count, int(enabled is not False))
                self.assertEqual(meta["blueprint_coverage"]["mismatched_target"], 1)
                self.assertEqual(meta["blueprint_coverage"]["matched_target"], 0)

    @patch("src.ai_router.call_text_llm")
    def test_lecture_refine_retries_a_missing_question_block_without_shifting_slots(self, llm):
        question = {"question": "What is the purpose of a stub?", "options": ["Fixed response", "Network call", "Live query", "Cleanup"],
                    "correct_answer": "Fixed response", "explanation": "A stub returns a predefined response.",
                    "bloom_level": "remember", "skill_id": "S1"}
        summary = {"short_summary": "Test doubles", "main_points": ["Stubs"]}
        sections = [{"page_start": i, "page_end": i, "segment_summary": "Chapter", "lesson": {"title": f"Part {i}"},
                     "quiz": [question]} for i in (1, 2)]
        slots = [{"slot": i, "segment_index": i, "bloom_level": "remember", "skill_id": "S1"} for i in (1, 2)]
        def omit_first_quiz_then_retry(prompt, **kwargs):
            result = json.loads(prompt.split("\nDỮ LIỆU:\n")[-1])
            if llm.call_count == 1:
                result.pop("card_1_quiz")
            else:
                self.assertEqual(list(result), ["card_1_quiz"])
            return result

        llm.side_effect = omit_first_quiz_then_retry
        response = TestClient(server.app).post("/api/v1/refine-pdf", json={"extracted_text": "A stub returns predefined data.",
            "feedback": "Clarify the example", "api_key": "offline", "output_type": "lecture",
            "content": {"summary": summary, "segments": sections, "assessment_meta": {
                "quality_check_enabled": False, "blueprint_slots": slots,
            }},
        })
        self.assertEqual(response.status_code, 200, response.text)
        content = response.json()["content"]
        self.assertEqual(content["output_type"], "lecture")
        self.assertEqual(content["segments"][0]["quiz"][0]["requested_slot"], 1)
        self.assertEqual(content["segments"][1]["quiz"][0]["requested_slot"], 2)
        self.assertEqual(content["segments"][1]["lesson"]["title"], "Part 2")
        coverage = content["assessment_meta"]["blueprint_coverage"]
        self.assertEqual(coverage["requested_total"], 2)
        self.assertEqual(coverage["unmet_count"], 2 - coverage["matched_target"])
        self.assertNotIn("missing_question", [entry["reason"] for entry in coverage["unmet_targets"]])

    @patch("src.ai_router.call_text_llm")
    def test_lecture_refine_preserves_card_contents_coverage_and_question_counts(self, llm):
        question = {
            "question": "What does encapsulation achieve?",
            "options": ["Hides internal state", "Removes memory", "Disables typing", "Skips compilation"],
            "correct_answer": "Hides internal state",
            "explanation": "Encapsulation hides internal state behind a public interface.",
            "bloom_level": "understand",
            "skill_id": "S3",
        }
        sections = [
            {
                "page_start": i,
                "page_end": i,
                "segment_summary": f"Summary {i}",
                "lesson": {"title": f"Lesson {i}", "teaching_text": "Long lesson text " * 200},
                "exercises": [{"instruction": "Exercise " * 50}],
                "quiz": [question, {**question, "question": f"Second question for section {i}?"}],
            }
            for i in range(1, 6)
        ]
        def update(prompt, **kwargs):
            result = json.loads(prompt.split("\nDỮ LIỆU:\n")[-1])
            if "summary" in result:
                result["summary"] = {"short_summary": "Updated summary", "main_points": ["Point 1"]}
            return result

        llm.side_effect = update
        response = TestClient(server.app).post("/api/v1/refine-pdf", json={
            "extracted_text": "Encapsulation hides internal state behind a public interface.",
            "feedback": "Rewrite the summary and review questions in English",
            "num_questions": 3,
            "api_key": "offline",
            "output_type": "lecture",
            "content": {
                "output_type": "lecture",
                "summary": {"short_summary": "", "main_points": []},
                "coverage": {"page_start": 1, "page_end": 5, "page_count": 5, "covered_page_count": 5},
                "segments": sections,
                "assessment_meta": {"quality_check_enabled": False},
            },
        })
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()["content"]
        self.assertEqual(body["output_type"], "lecture")
        self.assertEqual(body["coverage"]["covered_page_count"], 5)
        self.assertEqual(len(body["segments"]), 5)
        self.assertTrue(all(len(seg["quiz"]) == 2 for seg in body["segments"]))
        for updated, original in zip(body["segments"], sections):
            self.assertEqual(updated["lesson"]["title"], original["lesson"]["title"])
            self.assertEqual(updated["lesson"]["teaching_text"], original["lesson"]["teaching_text"].strip())
            self.assertEqual(updated["exercises"][0]["instruction"], original["exercises"][0]["instruction"].strip())
        self.assertGreater(llm.call_count, 1)

    @patch("src.ai_router.call_text_llm")
    def test_review2_failed_recheck_and_truncated_source_never_force_pass(self, mock_llm):
        qs = apply_blueprint_defaults([{
            "question": "Câu hỏi có nguồn bị cắt và tự sửa vẫn lỗi?",
            "options": ["Đáp án đúng", "Nhiễu 1", "Nhiễu 2", "Nhiễu 3"],
            "correct_answer": "Đáp án đúng",
            "explanation": "Giải thích ngắn gọn hợp lệ.",
            "bloom_level": "analyze",
            "skill_id": "S6",
        }], build_blueprint(1, normalize_config("custom", bloom_levels="analyze", skill_ids="S6")))
        # Pass 1: fails + proposes repair; Pass 2 (semantic recheck): STILL fails!
        mock_llm.side_effect = [
            {"reviews": [{
                "index": 0, "score": 50, "passed": False,
                "checks": {"grounding": True, "single_correct": True, "distractor_quality": True, "clarity": True, "bloom_alignment": False, "skill_alignment": False},
                "issues": ["Sai bậc Bloom"],
                "revised_question": {
                    "question": "Bản sửa mới vẫn chỉ kiểm tra định nghĩa cơ bản?",
                    "options": ["Đúng", "Nhiễu A", "Nhiễu B", "Nhiễu C"],
                    "correct_answer": "Đúng",
                    "explanation": "Giải thích chi tiết cho bản sửa.",
                    "bloom_level": "analyze",
                    "skill_id": "S6",
                },
            }]},
            {"reviews": [{
                "index": 0, "score": 67, "passed": False,
                "checks": {"grounding": True, "single_correct": True, "distractor_quality": True, "clarity": True, "bloom_alignment": False, "skill_alignment": False},
                "issues": ["Bản sửa vẫn sai bậc Bloom"],
                "revised_question": None,
            }]},
        ]
        out, tier = verify_and_repair_quiz_batch("Nguồn đầy đủ.", qs, api_key="dummy")
        self.assertEqual(tier, "ai_verified")
        self.assertTrue(out[0]["quality"]["repaired"])
        self.assertTrue(out[0]["quality"]["reverified"])
        self.assertFalse(out[0]["quality"]["passed"])

        # Scenario 7: huge truncated source (>36k chars) + grounding=False => insufficient_source_context=True & passed=False
        mock_llm.reset_mock()
        mock_llm.side_effect = None
        mock_llm.return_value = {"reviews": [{
            "index": 0, "score": 83, "passed": False,
            "checks": {"grounding": False, "single_correct": True, "distractor_quality": True, "clarity": True, "bloom_alignment": True, "skill_alignment": True},
            "issues": ["Thiếu căn cứ trong đoạn trích."],
            "revised_question": None,
        }]}
        long_src = "Nội dung giáo trình dài. " * 2500
        out2, _ = verify_and_repair_quiz_batch(long_src, qs, api_key="dummy")
        self.assertFalse(out2[0]["quality"]["passed"])
        self.assertTrue(out2[0]["quality"]["insufficient_source_context"])
        self.assertTrue(out2[0]["quality"]["source_truncated"])
