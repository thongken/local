"""
Unified CodeLit-adapted Cognitive Assessment Framework (09 Comprehension Skills x 06 Bloom Levels)
plus Blueprint Planner and 2-Tier Quality Assurance Gate (CMU ACE 2024 6-Criteria Rubric).

Shared specification synchronized with:
- local/microlearning/frontend/src/assessment_framework.js
- local/pdfquiz/classes/local/assessment_framework.php
"""

from __future__ import annotations

import re
from typing import Any


BLOOM_LEVELS: list[dict[str, Any]] = [
    {
        "id": "remember",
        "code": "B1",
        "order": 1,
        "label_vi": "Nhớ",
        "label_en": "Remember",
        "verbs": ["xác định", "liệt kê", "nhận diện", "nêu tên", "define", "identify", "recall"],
        "description": "Truy xuất, nhận diện khái niệm, thuật ngữ và thông tin tường minh từ học liệu.",
    },
    {
        "id": "understand",
        "code": "B2",
        "order": 2,
        "label_vi": "Hiểu",
        "label_en": "Understand",
        "verbs": ["giải thích", "tóm tắt", "phân loại", "so sánh", "explain", "summarize", "classify", "compare"],
        "description": "Diễn giải ý nghĩa bằng lời khác, phân loại và so sánh các khái niệm trong bài.",
    },
    {
        "id": "apply",
        "code": "B3",
        "order": 3,
        "label_vi": "Vận dụng",
        "label_en": "Apply",
        "verbs": ["áp dụng", "thực hiện", "sử dụng", "giải quyết", "apply", "execute", "implement", "use"],
        "description": "Áp dụng quy trình, công thức hoặc nguyên lý trong học liệu vào tình huống cụ thể.",
    },
    {
        "id": "analyze",
        "code": "B4",
        "order": 4,
        "label_vi": "Phân tích",
        "label_en": "Analyze",
        "verbs": ["phân tích", "phân biệt", "suy luận", "phát hiện lỗi", "analyze", "differentiate", "infer"],
        "description": "Phân tách cấu trúc, xác định quan hệ nhân quả, suy luận hàm ý và nhận diện sai lệch.",
    },
    {
        "id": "evaluate",
        "code": "B5",
        "order": 5,
        "label_vi": "Đánh giá",
        "label_en": "Evaluate",
        "verbs": ["đánh giá", "lựa chọn tối ưu", "phản biện", "biện luận", "evaluate", "critique", "justify"],
        "description": "Đánh giá ưu/nhược điểm, đánh đổi (trade-off) và chọn phương án phù hợp theo tiêu chí.",
    },
    {
        "id": "create",
        "code": "B6",
        "order": 6,
        "label_vi": "Sáng tạo",
        "label_en": "Create",
        "verbs": ["đề xuất", "thiết kế", "tổng hợp", "cải tiến", "design", "propose", "synthesize"],
        "description": "Tổng hợp nhiều thành phần kiến thức để đề xuất giải pháp, cấu trúc hoặc cải tiến mới.",
    },
]

BLOOM_BY_ID: dict[str, dict[str, Any]] = {b["id"]: b for b in BLOOM_LEVELS}
BLOOM_CODE_TO_ID: dict[str, str] = {b["code"]: b["id"] for b in BLOOM_LEVELS}
VALID_BLOOM_IDS: tuple[str, ...] = tuple(b["id"] for b in BLOOM_LEVELS)


COMPREHENSION_SKILLS: list[dict[str, Any]] = [
    {
        "id": "S1",
        "default_bloom": "remember",
        "question_kind": "literal",
        "label_vi": "Định danh thuật ngữ & khái niệm",
        "label_en": "Concept & Term Identification",
        "directive": "Identify exact definitions, key terms, symbols, or core concepts explicitly presented in the source.",
    },
    {
        "id": "S2",
        "default_bloom": "remember",
        "question_kind": "literal",
        "label_vi": "Truy xuất chi tiết tường minh",
        "label_en": "Explicit Detail Retrieval",
        "directive": "Retrieve specific facts, conditions, procedural steps, or parameters explicitly stated in the source.",
    },
    {
        "id": "S3",
        "default_bloom": "understand",
        "question_kind": "literal",
        "label_vi": "Tóm tắt & diễn giải ý chính",
        "label_en": "Main Idea & Paraphrasing",
        "directive": "Recognize an accurate paraphrase or summary of the main idea using different wording (not verbatim copying).",
    },
    {
        "id": "S4",
        "default_bloom": "understand",
        "question_kind": "inferential",
        "label_vi": "Phân loại & so sánh khái niệm",
        "label_en": "Classification & Comparison",
        "directive": "Contrast differences, compare similarities, or accurately classify concepts/methods described in the source.",
    },
    {
        "id": "S5",
        "default_bloom": "apply",
        "question_kind": "inferential",
        "label_vi": "Vận dụng vào tình huống cụ thể",
        "label_en": "Scenario Application",
        "directive": "Present a concrete short scenario or worked case requiring the learner to apply a rule, process, or formula from the source.",
    },
    {
        "id": "S6",
        "default_bloom": "analyze",
        "question_kind": "inferential",
        "label_vi": "Phân tích quan hệ nhân quả & cấu trúc",
        "label_en": "Cause-Effect & Structural Analysis",
        "directive": "Analyze cause-and-effect relationships, dependencies, or the role of one component within the overall mechanism.",
    },
    {
        "id": "S7",
        "default_bloom": "analyze",
        "question_kind": "inferential",
        "label_vi": "Suy luận hàm ý & phát hiện sai lệch",
        "label_en": "Inference & Misconception Detection",
        "directive": "Infer an implicit consequence or identify an incorrect statement / common misconception relative to the source.",
    },
    {
        "id": "S8",
        "default_bloom": "evaluate",
        "question_kind": "inferential",
        "label_vi": "Đánh giá phương án & đánh đổi (Trade-off)",
        "label_en": "Critical Evaluation & Trade-offs",
        "directive": "Evaluate pros/cons, limitations, or select the optimal approach based on criteria established in the source.",
    },
    {
        "id": "S9",
        "default_bloom": "create",
        "question_kind": "inferential",
        "label_vi": "Tổng hợp & đề xuất cải tiến / thiết kế",
        "label_en": "Synthesis & Solution Design",
        "directive": "Combine multiple ideas from the source to propose the best design, extension, or remediation approach.",
    },
]

SKILL_BY_ID: dict[str, dict[str, Any]] = {s["id"]: s for s in COMPREHENSION_SKILLS}
VALID_SKILL_IDS: tuple[str, ...] = tuple(s["id"] for s in COMPREHENSION_SKILLS)

SKILLS_BY_BLOOM: dict[str, list[str]] = {
    "remember": ["S1", "S2"],
    "understand": ["S3", "S4"],
    "apply": ["S5"],
    "analyze": ["S6", "S7"],
    "evaluate": ["S8"],
    "create": ["S9"],
}

PRESETS: dict[str, dict[str, Any]] = {
    "balanced": {
        "id": "balanced",
        "label_vi": "Cân bằng (B1–B6, mặc định)",
        "label_en": "Balanced (B1–B6, Default)",
        "blooms": ["remember", "understand", "apply", "analyze", "evaluate", "create"],
        "skills": list(VALID_SKILL_IDS),
        "weights": {
            "remember": 0.15,
            "understand": 0.25,
            "apply": 0.20,
            "analyze": 0.20,
            "evaluate": 0.12,
            "create": 0.08,
        },
    },
    "foundational": {
        "id": "foundational",
        "label_vi": "Cơ bản — Nắm nền tảng (B1–B3)",
        "label_en": "Foundational (B1–B3)",
        "blooms": ["remember", "understand", "apply"],
        "skills": ["S1", "S2", "S3", "S4", "S5"],
        "weights": {
            "remember": 0.35,
            "understand": 0.40,
            "apply": 0.25,
        },
    },
    "higher_order": {
        "id": "higher_order",
        "label_vi": "Tư duy bậc cao (B3–B6)",
        "label_en": "Higher-Order Thinking (B3–B6)",
        "blooms": ["apply", "analyze", "evaluate", "create"],
        "skills": ["S5", "S6", "S7", "S8", "S9"],
        "weights": {
            "apply": 0.20,
            "analyze": 0.35,
            "evaluate": 0.25,
            "create": 0.20,
        },
    },
    "custom": {
        "id": "custom",
        "label_vi": "Tùy chỉnh bậc Bloom & Kỹ năng",
        "label_en": "Custom Bloom & Skills",
        "blooms": list(VALID_BLOOM_IDS),
        "skills": list(VALID_SKILL_IDS),
        "weights": {b: 1.0 / len(VALID_BLOOM_IDS) for b in VALID_BLOOM_IDS},
    },
    "adaptive": {
        "id": "adaptive",
        "label_vi": "Cá nhân hóa theo điểm yếu",
        "label_en": "Adaptive (Weakest Skills)",
        "blooms": list(VALID_BLOOM_IDS),
        "skills": list(VALID_SKILL_IDS),
        "weights": {b: 1.0 / len(VALID_BLOOM_IDS) for b in VALID_BLOOM_IDS},
    },
}

RUBRIC_CRITERIA: tuple[str, ...] = (
    "grounding",
    "single_correct",
    "distractor_quality",
    "clarity",
    "bloom_alignment",
    "skill_alignment",
)

_LAZY_OPTION_RE = re.compile(
    r"^\s*(?:tất cả\s+(?:(?:các\s+)?(?:đáp án|phương án|lựa chọn|ý|câu)(?:\s+trên)?\s+)?đều\s+(?:đúng|sai)|"
    r"cả\s+[a-d](?:\s*(?:,|và)\s*[a-d])+\s+đều\s+(?:đúng|sai)|"
    r"không có (?:đáp án|phương án|lựa chọn) nào đúng|all of the above|none of the above|both [a-d] and [a-d])\s*[.!]?\s*$",
    re.IGNORECASE,
)


def normalize_bloom(value: Any, fallback: str = "") -> str:
    if not isinstance(value, str):
        return fallback
    cleaned = value.strip().lower()
    if cleaned in BLOOM_BY_ID:
        return cleaned
    upper = value.strip().upper()
    if upper in BLOOM_CODE_TO_ID:
        return BLOOM_CODE_TO_ID[upper]
    aliases = {
        "remembering": "remember",
        "nhớ": "remember",
        "understanding": "understand",
        "hiểu": "understand",
        "applying": "apply",
        "vận dụng": "apply",
        "áp dụng": "apply",
        "analyzing": "analyze",
        "analysing": "analyze",
        "analyse": "analyze",
        "phân tích": "analyze",
        "evaluating": "evaluate",
        "đánh giá": "evaluate",
        "creating": "create",
        "sáng tạo": "create",
    }
    if cleaned in aliases:
        return aliases[cleaned]
    for bid in VALID_BLOOM_IDS:
        if bid in cleaned:
            return bid
    return fallback


def normalize_skill(value: Any, fallback: str = "") -> str:
    if not isinstance(value, str):
        return fallback
    cleaned = value.strip().upper()
    if cleaned in SKILL_BY_ID:
        return cleaned
    m = re.search(r"\bS([1-9])\b", cleaned)
    if m:
        return f"S{m.group(1)}"
    return fallback


def parse_csv_tokens(raw: Any) -> list[str]:
    if isinstance(raw, (list, tuple)):
        return [str(x).strip() for x in raw if str(x).strip()]
    if isinstance(raw, str):
        return [part.strip() for part in raw.split(",") if part.strip()]
    return []


def normalize_config(
    preset: str = "balanced",
    bloom_levels: Any = None,
    skill_ids: Any = None,
    weak_skills: Any = None,
    weak_blooms: Any = None,
    quality_check: bool = True,
) -> dict[str, Any]:
    preset_id = (preset or "balanced").strip().lower()
    if preset_id not in PRESETS:
        preset_id = "balanced"

    selected_blooms = [b for b in (normalize_bloom(x) for x in parse_csv_tokens(bloom_levels)) if b]
    selected_skills = [s for s in (normalize_skill(x) for x in parse_csv_tokens(skill_ids)) if s]
    w_skills = [s for s in (normalize_skill(x) for x in parse_csv_tokens(weak_skills)) if s]
    w_blooms = [b for b in (normalize_bloom(x) for x in parse_csv_tokens(weak_blooms)) if b]

    # Deduplicate preserving order.
    selected_blooms = list(dict.fromkeys(selected_blooms))
    selected_skills = list(dict.fromkeys(selected_skills))
    w_skills = list(dict.fromkeys(w_skills))
    w_blooms = list(dict.fromkeys(w_blooms))

    if preset_id == "custom":
        if not selected_blooms and selected_skills:
            selected_blooms = list(dict.fromkeys(SKILL_BY_ID[s]["default_bloom"] for s in selected_skills))
        if not selected_blooms:
            selected_blooms = list(PRESETS["balanced"]["blooms"])
        if not selected_skills:
            selected_skills = [s for b in selected_blooms for s in SKILLS_BY_BLOOM[b]]
    elif preset_id == "adaptive":
        if not w_skills and w_blooms:
            w_skills = [s for b in w_blooms for s in SKILLS_BY_BLOOM[b]]
        if not w_blooms and w_skills:
            w_blooms = list(dict.fromkeys(SKILL_BY_ID[s]["default_bloom"] for s in w_skills))
        if not w_skills:
            # Fallback to higher-order skills if no weakness data provided.
            w_skills = ["S5", "S6", "S7", "S8"]
            w_blooms = ["apply", "analyze", "evaluate"]
        selected_blooms = w_blooms
        selected_skills = w_skills
    else:
        spec = PRESETS[preset_id]
        selected_blooms = list(spec["blooms"])
        selected_skills = list(spec["skills"])

    return {
        "preset": preset_id,
        "bloom_levels": selected_blooms,
        "skill_ids": selected_skills,
        "weak_skills": w_skills,
        "weak_blooms": w_blooms,
        "quality_check": bool(quality_check),
    }


def _allocate_counts(total: int, keys: list[str], weights: dict[str, float]) -> dict[str, int]:
    """Largest-remainder proportional allocation ensuring exact sum == total."""
    if total <= 0 or not keys:
        return {}
    raw_weights = [max(0.01, float(weights.get(k, 1.0))) for k in keys]
    wsum = sum(raw_weights)
    exact = [(k, total * w / wsum) for k, w in zip(keys, raw_weights)]
    counts = {k: int(val) for k, val in exact}
    remainder = total - sum(counts.values())
    ranked = sorted(exact, key=lambda pair: (pair[1] - int(pair[1]), pair[1]), reverse=True)
    for idx in range(remainder):
        counts[ranked[idx % len(ranked)][0]] += 1
    return counts


def build_blueprint(num_questions: int, config: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """
    Build a deterministic question-by-question cognitive blueprint mapping each slot
    to an exact (bloom_level, skill_id) pair.
    """
    total = max(1, min(30, int(num_questions)))
    cfg = config if isinstance(config, dict) and "preset" in config else normalize_config()
    preset_id = cfg["preset"]

    if preset_id == "adaptive":
        weak_skills = list(cfg.get("weak_skills") or [])
        weak_blooms = list(cfg.get("weak_blooms") or [])
        target_pool = weak_skills or [s for b in weak_blooms for s in SKILLS_BY_BLOOM[b]] or ["S5", "S6", "S7"]
        # Allocate ~75% of questions to weakest skills, ~25% to adjacent reinforcement skills when total >= 4.
        weak_count = total if total < 4 else max(1, round(total * 0.75))
        reinforce_pool = [s for s in VALID_SKILL_IDS if s not in target_pool]
        slots_skills: list[str] = []
        for i in range(weak_count):
            slots_skills.append(target_pool[i % len(target_pool)])
        for i in range(total - weak_count):
            pool = reinforce_pool or target_pool
            slots_skills.append(pool[i % len(pool)])

        blueprint = []
        for idx, sid in enumerate(slots_skills, start=1):
            skill = SKILL_BY_ID[sid]
            bloom_id = skill["default_bloom"]
            bloom = BLOOM_BY_ID[bloom_id]
            blueprint.append({
                "slot": idx,
                "bloom_level": bloom_id,
                "bloom_code": bloom["code"],
                "bloom_label": bloom["label_vi"],
                "skill_id": sid,
                "skill_label": skill["label_vi"],
                "question_kind": skill["question_kind"],
                "directive": skill["directive"],
                "is_weak_target": sid in target_pool,
            })
        return blueprint

    blooms = list(cfg.get("bloom_levels") or PRESETS["balanced"]["blooms"])
    skills = set(cfg.get("skill_ids") or VALID_SKILL_IDS)
    weights = PRESETS.get(preset_id, PRESETS["balanced"])["weights"]

    # If user picked custom skills/blooms, use uniform weights across selected blooms.
    if preset_id == "custom":
        weights = {b: 1.0 for b in blooms}

    bloom_counts = _allocate_counts(total, blooms, weights)
    skill_cursors: dict[str, int] = {b: 0 for b in blooms}

    # Build ordered list progressing from lower to higher Bloom levels.
    ordered_blooms = sorted(blooms, key=lambda b: BLOOM_BY_ID[b]["order"])
    blueprint = []
    slot_num = 1
    for bid in ordered_blooms:
        cnt = bloom_counts.get(bid, 0)
        candidate_skills = [s for s in SKILLS_BY_BLOOM[bid] if s in skills] or list(SKILLS_BY_BLOOM[bid])
        for _ in range(cnt):
            sid = candidate_skills[skill_cursors[bid] % len(candidate_skills)]
            skill_cursors[bid] += 1
            skill = SKILL_BY_ID[sid]
            bloom = BLOOM_BY_ID[bid]
            blueprint.append({
                "slot": slot_num,
                "bloom_level": bid,
                "bloom_code": bloom["code"],
                "bloom_label": bloom["label_vi"],
                "skill_id": sid,
                "skill_label": skill["label_vi"],
                "question_kind": skill["question_kind"],
                "directive": skill["directive"],
                "is_weak_target": False,
            })
            slot_num += 1
    return blueprint


def slice_blueprint(blueprint: list[dict[str, Any]], counts: list[int]) -> list[list[dict[str, Any]]]:
    """Split a global blueprint across segments matching `counts`."""
    chunks: list[list[dict[str, Any]]] = []
    cursor = 0
    for cnt in counts:
        part = blueprint[cursor : cursor + cnt]
        chunks.append(part)
        cursor += cnt
    return chunks


def format_blueprint_instructions(blueprint: list[dict[str, Any]]) -> str:
    """Format explicit per-question Bloom x Skill assignments for LLM prompting."""
    if not blueprint:
        return ""
    lines = [
        "COGNITIVE ASSESSMENT BLUEPRINT (CodeLit 09 Skills x Revised Bloom's Taxonomy):",
        "Generate each question strictly following its assigned Bloom level and Reading/Listening Comprehension Skill:",
    ]
    for i, item in enumerate(blueprint, start=1):
        bloom_en = BLOOM_BY_ID.get(item["bloom_level"], {}).get("label_en", item["bloom_level"])
        skill_en = SKILL_BY_ID.get(item["skill_id"], {}).get("label_en", item["skill_id"])
        lines.append(
            f"- Question {i}: bloom_level=\"{item['bloom_level']}\" ({item['bloom_code']} - {bloom_en}), "
            f"skill_id=\"{item['skill_id']}\" ({skill_en}). Goal: {item['directive']}"
        )
    lines.extend([
        "",
        "DISTRACTOR & QUALITY RULES (CMU ACE 2024 Best Practices):",
        "- Exactly 1 indisputably correct answer and 3 plausible misconception-based distractors.",
        "- Each distractor must reflect a distinct misconception or partial understanding of the source — NEVER obviously absurd.",
        "- Do NOT use 'All of the above', 'None of the above', 'Tất cả đều đúng', or 'Không có đáp án nào đúng'.",
        "- Keep all 4 options similar in length, grammatical structure, and specificity so the correct option does not stand out.",
        "- Ground every question and every option_explanations entry strictly in the provided source text; never fabricate external facts.",
        "- Distribute correct answer keys evenly across A, B, C, D.",
    ])
    return "\n".join(lines)


def evaluate_rule_quality(question: dict[str, Any]) -> dict[str, Any]:
    """
    Tier 1 Deterministic Rule Validator (0ms, 0 API tokens).
    Evaluates structural soundness, distractor heuristics, and Bloom/Skill tag validity.
    """
    issues: list[str] = []
    qtext = str(question.get("question", "")).strip()
    options = question.get("options") if isinstance(question.get("options"), list) else []
    correct = str(question.get("correct_answer", "")).strip()
    explanation = str(question.get("explanation", "")).strip()
    bloom = normalize_bloom(question.get("bloom_level", ""))
    skill = normalize_skill(question.get("skill_id", ""))

    clarity_ok = len(qtext) >= 12 and len(explanation) >= 10
    if len(qtext) < 12:
        issues.append("Câu hỏi quá ngắn hoặc thiếu ngữ cảnh.")
    if len(explanation) < 10:
        issues.append("Giải thích quá ngắn.")

    unique_opts = [str(o).strip() for o in options if str(o).strip()]
    single_correct_ok = len(unique_opts) == 4 and len(set(unique_opts)) == 4 and correct in unique_opts
    if not single_correct_ok:
        issues.append("Cần đúng 4 phương án khác nhau và 1 đáp án đúng khớp nguyên văn.")

    distractor_ok = True
    if single_correct_ok:
        lazy_hits = [o for o in unique_opts if _LAZY_OPTION_RE.match(o)]
        if lazy_hits:
            distractor_ok = False
            issues.append("Tránh phương án kiểu 'Tất cả đều đúng / Không có đáp án nào đúng'.")
        distractors = [o for o in unique_opts if o != correct]
        avg_dist_len = sum(len(d) for d in distractors) / max(1, len(distractors))
        if avg_dist_len >= 8 and len(correct) > avg_dist_len * 2.4 and (len(correct) - avg_dist_len) > 35:
            distractor_ok = False
            issues.append("Đáp án đúng dài hơn nhiều so với phương án nhiễu (dễ bị lộ đáp án).")

    bloom_ok = bool(bloom)
    skill_ok = bool(skill)
    if not bloom_ok:
        issues.append("Thiếu hoặc sai nhãn bậc nhận thức Bloom.")
    if not skill_ok:
        issues.append("Thiếu hoặc sai nhãn kỹ năng đọc hiểu (S1–S9).")
    elif bloom and SKILL_BY_ID[skill]["default_bloom"] != bloom:
        skill_ok = False
        issues.append("Nhãn kỹ năng và bậc Bloom không khớp nhau.")
    if bloom == "create":
        bloom_ok = False
        issues.append("Cần giảng viên duyệt bằng chứng sáng tạo của câu hỏi trắc nghiệm.")

    checks = {
        "grounding": True,  # Verified semantically by Tier 2 AI Critic when enabled.
        "single_correct": single_correct_ok,
        "distractor_quality": distractor_ok,
        "clarity": clarity_ok,
        "bloom_alignment": bloom_ok,
        "skill_alignment": skill_ok,
    }
    passed_count = sum(1 for v in checks.values() if v)
    score = round(passed_count / len(checks) * 100)
    passed = single_correct_ok and clarity_ok and bloom_ok and skill_ok and score >= 75

    return {
        "score": score,
        "passed": passed,
        "tier": "rule_checked",
        "checks": checks,
        "issues": issues,
        "repaired": bool(question.get("quality", {}).get("repaired", False))
        if isinstance(question.get("quality"), dict)
        else False,
    }


def apply_blueprint_defaults(
    questions: list[dict[str, Any]],
    blueprint: list[dict[str, Any]],
    source_ref: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Ensure every normalized question has valid bloom_level, skill_id, requested targets, source_ref, and Tier-1 quality."""
    out: list[dict[str, Any]] = []
    for idx, q in enumerate(questions):
        slot = blueprint[idx] if idx < len(blueprint) else None
        skill = normalize_skill(q.get("skill_id", ""))
        bloom = normalize_bloom(q.get("bloom_level", ""))
        if not skill and slot:
            skill = slot["skill_id"]
        if not bloom:
            if skill and skill in SKILL_BY_ID:
                bloom = SKILL_BY_ID[skill]["default_bloom"]
            elif slot:
                bloom = slot["bloom_level"]
            else:
                bloom = "understand"
        if not skill:
            skill = SKILLS_BY_BLOOM[bloom][0]

        enriched = dict(q)
        enriched["bloom_level"] = bloom
        enriched["skill_id"] = skill
        if slot:
            enriched["requested_slot"] = slot["slot"]
            enriched["requested_bloom_level"] = slot["bloom_level"]
            enriched["requested_skill_id"] = slot["skill_id"]
        if isinstance(source_ref, dict) and source_ref:
            enriched["source_ref"] = dict(source_ref)
        if not str(enriched.get("cognitive_rationale", "")).strip():
            enriched["cognitive_rationale"] = (
                f"{BLOOM_BY_ID[bloom]['code']} ({BLOOM_BY_ID[bloom]['label_vi']}) · "
                f"{skill}: {SKILL_BY_ID[skill]['label_vi']}"
            )
        enriched["quality"] = evaluate_rule_quality(enriched)
        out.append(enriched)
    return out


def summarize_assessment_meta(
    segments: list[dict[str, Any]],
    config: dict[str, Any],
    quality_gate: str = "rule_checked",
    blueprint: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Compute top-level assessment_meta summary across all generated segments."""
    bloom_counts: dict[str, int] = {b["id"]: 0 for b in BLOOM_LEVELS}
    skill_counts: dict[str, int] = {s["id"]: 0 for s in COMPREHENSION_SKILLS}
    rubric_passes: dict[str, int] = {c: 0 for c in RUBRIC_CRITERIA}
    total = 0
    passed = 0
    repaired = 0
    score_sum = 0.0
    planned = {slot["slot"]: slot for slot in (blueprint or [])}
    by_slot: dict[int, tuple[str, str, dict[str, Any]]] = {}
    source_truncated = False

    for seg in segments:
        for q in seg.get("quiz", []) if isinstance(seg, dict) else []:
            if not isinstance(q, dict):
                continue
            total += 1
            b = normalize_bloom(q.get("bloom_level", ""))
            if b in bloom_counts:
                bloom_counts[b] += 1
            s = normalize_skill(q.get("skill_id", ""))
            if s in skill_counts:
                skill_counts[s] += 1
            qual = q.get("quality") if isinstance(q.get("quality"), dict) else evaluate_rule_quality(q)
            score_sum += float(qual.get("score", 0))
            q_passed = bool(qual.get("passed"))
            if q_passed:
                passed += 1
            if qual.get("repaired"):
                repaired += 1
            if qual.get("insufficient_source_context") or qual.get("source_truncated"):
                source_truncated = True
            checks = qual.get("checks") if isinstance(qual.get("checks"), dict) else {}
            for crit in RUBRIC_CRITERIA:
                if checks.get(crit, True):
                    rubric_passes[crit] += 1

            req_b = normalize_bloom(q.get("requested_bloom_level", ""))
            req_s = normalize_skill(q.get("requested_skill_id", ""))
            slot_id = q.get("requested_slot") or total
            if req_b or req_s or q.get("requested_slot"):
                if blueprint is None:
                    planned.setdefault(slot_id, {"slot": slot_id, "bloom_level": req_b, "skill_id": req_s})
                by_slot.setdefault(slot_id, (b, s, qual))

    matched_target = 0
    mismatched_target = 0
    unmet_targets = []
    for slot_id, slot in planned.items():
        requested_bloom, requested_skill = slot["bloom_level"], slot["skill_id"]
        bloom, skill, quality = by_slot.get(slot_id, ("", "", {}))
        if slot_id not in by_slot:
            reason = "missing_question"
        elif (requested_bloom and bloom != requested_bloom) or (requested_skill and skill != requested_skill):
            mismatched_target += 1
            reason = "label_mismatch"
        elif quality.get("tier") != "ai_verified":
            reason = "unverified"
        elif not quality.get("passed"):
            reason = "not_passed"
        else:
            matched_target += 1
            continue
        unmet_targets.append({"slot": slot_id, "requested_bloom": requested_bloom, "requested_skill": requested_skill,
                              "actual_bloom": bloom, "actual_skill": skill, "reason": reason})

    return {
        "framework": "codelit_bloom_v1",
        "preset": config.get("preset", "balanced"),
        "target_blooms": list(config.get("bloom_levels") or []),
        "target_skills": list(config.get("skill_ids") or []),
        "weak_skills": list(config.get("weak_skills") or []),
        "weak_blooms": list(config.get("weak_blooms") or []),
        "quality_check_enabled": bool(config.get("quality_check")),
        "quality_gate": quality_gate,
        "source_truncated": source_truncated,
        "bloom_counts": bloom_counts,
        "skill_counts": skill_counts,
        "blueprint_slots": [{key: slot[key] for key in ("slot", "bloom_level", "skill_id", "segment_index") if key in slot}
                            for slot in planned.values()],
        "blueprint_coverage": {
            "requested_total": len(planned),
            "matched_target": matched_target,
            "mismatched_target": mismatched_target,
            "unmet_count": len(unmet_targets),
            "unmet_targets": unmet_targets[:10],
        },
        "quality_summary": {
            "total": total,
            "passed": passed,
            "repaired": repaired,
            "avg_score": round(score_sum / total, 1) if total else 0.0,
            "rubric_pass_rates": {
                crit: round(rubric_passes[crit] / total * 100, 1) if total else 0.0
                for crit in RUBRIC_CRITERIA
            },
        },
    }
