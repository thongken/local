"""
ai_router.py - Integrated from Process-PDF with per-request API key/model support,
Exponential Backoff for 429/503 Rate Limits, language-agnostic prompts,
CodeLit (09 Skills x 06 Bloom Levels) Blueprint prompting, and CMU 6-Criteria AI Quality Verification.
"""
import base64
import json
import os
import re
import time
from pathlib import Path

import litellm
from dotenv import load_dotenv

from src.core.assessment_framework import (
    BLOOM_BY_ID,
    RUBRIC_CRITERIA,
    SKILL_BY_ID,
    evaluate_rule_quality,
    format_blueprint_instructions,
    normalize_bloom,
    normalize_skill,
)

litellm.drop_params = True

_env_path = Path(__file__).parent.parent / ".env"
if _env_path.exists():
    load_dotenv(_env_path, override=False)

TEXT_MODEL = os.getenv("PDFQUIZ_MODEL", "gemini/gemini-3.5-flash-lite")
VISION_MODEL = os.getenv("PDFQUIZ_MODEL", "gemini/gemini-3.5-flash-lite")
MAX_OUTPUT_TOKENS = 8192
MAX_RETRIES = 3
LLM_CALL_TIMEOUT = int(os.getenv("PDFQUIZ_LLM_TIMEOUT", "45"))

SUMMARY_PROMPT = """You are an educational expert. Summarize the following content into a short Micro-learning lecture (3-5 key points).
CRITICAL INSTRUCTIONS:
- You MUST answer in the EXACT SAME LANGUAGE as the source content.
- FOR MATH/PHYSICS EXERCISES WITHOUT PROVIDED SOLUTIONS: DO NOT attempt to calculate or solve the numerical problems yourself. Instead, focus on theory, formulas, or solution methods.
- If there are math formulas, describe them in words. DO NOT use backslash (\\) character in JSON.
- Output MUST be valid JSON.

Content to summarize:
{content}

Return JSON in this format:
{{
  "title": "Course Title",
  "short_summary": "Concise 2-3 sentence summary",
  "summary_points": ["Point 1", "Point 2", "Point 3"],
  "key_concepts": ["concept 1", "concept 2"]
}}"""

LESSON_PROMPT = """You are an experienced university lecturer. Turn the source material below into a detailed, easy-to-understand lesson section for students.

CRITICAL INSTRUCTIONS:
- Write in the EXACT SAME LANGUAGE as the source content.
- Teach the concept step by step in plain language, assuming the student is seeing it for the first time.
- Explain definitions, relationships, purpose, and how to apply the idea in practice.
- Include concrete, source-grounded examples. If the source contains formulas, explain every symbol and give a simple worked interpretation without inventing unsupported data.
- Clearly distinguish the source fact from an illustrative example.
- Do not merely repeat or shorten the source, but keep it focused: normally 4-7 short paragraphs and roughly 250-500 words per section.
- Prefer familiar words and practical explanations over academic terminology. Explain a technical term immediately when it is first used.
- Do NOT greet or address students. Start directly with the lesson content. Never write a greeting such as "Chào các em", "Hôm nay chúng ta...", "Các em sẽ...", "Dear students", or any equivalent opening.
- Do not repeat book titles, page references, or the same conclusion unless they are necessary to understand this section.
- Do not invent facts, citations, formulas or conclusions that are not supported by the source.
- For math/physics material without a provided solution, explain the method and reasoning rather than inventing a numerical result.
- Describe formulas in words and do not use backslash characters inside JSON strings.
- Output MUST be valid JSON only.

SOURCE CONTENT:
{content}

Return JSON in this format:
{{
  "title": "Clear lesson title",
  "teaching_text": "Detailed step-by-step explanation in several paragraphs",
  "examples": [
    {{"title": "Example title", "explanation": "Detailed example and why it matters"}}
  ],
  "key_takeaways": ["Takeaway 1", "Takeaway 2"]
}}"""

QUIZ_PROMPT = """You are a university assessment expert specializing in Revised Bloom's Taxonomy and reading comprehension assessment.
Based strictly on the source content, create EXACTLY {num_questions} multiple-choice questions.

{blueprint_instructions}

CRITICAL INSTRUCTIONS:
- You MUST write the questions, options, explanations, and option_explanations in the EXACT SAME LANGUAGE as the source content.
- Each question MUST have 4 distinct options (A, B, C, D) and ONLY 1 indisputably correct answer.
- Each distractor must represent a realistic misconception grounded in the topic — never obviously absurd or "All/None of the above".
- Every question MUST include exact "bloom_level" ("remember"|"understand"|"apply"|"analyze"|"evaluate"|"create"), "skill_id" ("S1".."S9"), "cognitive_rationale" (1 brief sentence), and "option_explanations" (concise reason why each of A, B, C, D is correct or incorrect).
- FOR MATH/PHYSICS EXERCISES WITHOUT PROVIDED SOLUTIONS: DO NOT attempt to calculate or solve the numerical problems yourself. Instead, create questions that test theory, formulas, or the method of solving.
- If there are math formulas, describe them in words. DO NOT use backslash (\\) character in JSON.
- Output MUST be valid JSON ONLY.

Content:
{content}

Return JSON in this format:
{{
  "questions": [
    {{
      "question": "Question text?",
      "options": {{"A": "Option A", "B": "Option B", "C": "Option C", "D": "Option D"}},
      "correct_answer": "A",
      "explanation": "Clear explanation grounded in the source",
      "option_explanations": {{"A": "Why A is correct", "B": "Why B is incorrect (misconception)", "C": "Why C is incorrect", "D": "Why D is incorrect"}},
      "bloom_level": "understand",
      "skill_id": "S3",
      "cognitive_rationale": "Tests paraphrasing the core mechanism rather than verbatim recall."
    }}
  ]
}}"""

EXERCISE_PROMPT = """You are a university teaching expert. Based only on the source content, create EXACTLY {num_exercises} detailed practice exercises.
CRITICAL INSTRUCTIONS:
- Write in the EXACT SAME LANGUAGE as the source content.
- Exercises must help a student apply the concepts, not repeat the summary.
- Make every exercise detailed and meaningful: include a realistic context, a clear task, and what the student should show in the answer.
- Prefer a mix of conceptual explanation, guided application, comparison, interpretation, or a small worked example when supported by the source.
- Provide a clear step-by-step reference solution that explains the reasoning, not just the final answer. Keep each exercise focused and readable.
- Do not invent facts, formulas, data or solutions that are not supported by the source.
- For numerical material without a provided solution, ask for the method or formula instead of inventing a result.
- Output MUST be valid JSON only.

Content:
{content}

Return JSON in this format:
{{
  "exercises": [
    {{"instruction": "Exercise instruction", "expected_answer": "What the student should produce", "solution": "Short guidance or answer based on the source"}}
  ]
}}"""

LECTURE_QUIZ_PROMPT = """You are an assessment expert supporting a detailed university lesson.
Decide yourself whether this lesson needs multiple-choice questions and how many are pedagogically useful.
Usually create 2 questions for an important concept (1 foundational/understanding + 1 application/analysis); create up to 3 when the source contains several distinct concepts. Never create filler questions.

{blueprint_instructions}

CRITICAL INSTRUCTIONS:
- Write in the EXACT SAME LANGUAGE as the source content.
- Questions must test understanding, application, or analysis of this section, not trivia or verbatim copying.
- Every question must have exactly 4 distinct options (A, B, C, D), one correct answer key, a clear explanation, and misconception-based distractors (never "All/None of the above").
- Include "bloom_level" ("remember"|"understand"|"apply"|"analyze"|"evaluate"|"create"), "skill_id" ("S1".."S9"), and "cognitive_rationale" for every question.
- In option_explanations, give a concise reason for each option, explaining what makes it correct or incorrect based on the source.
- Do not use facts, formulas or conclusions that are not supported by the source.
- Output MUST be valid JSON only.

SOURCE CONTENT:
{content}

Return JSON in this format:
{{
  "questions": [
    {{
      "question": "Question text?",
      "options": {{"A": "Option A", "B": "Option B", "C": "Option C", "D": "Option D"}},
      "correct_answer": "A",
      "explanation": "Clear explanation",
      "option_explanations": {{"A": "Why A is correct", "B": "Why B is incorrect", "C": "Why C is incorrect", "D": "Why D is incorrect"}},
      "bloom_level": "apply",
      "skill_id": "S5",
      "cognitive_rationale": "Applies the section concept to a concrete scenario."
    }}
  ]
}}"""

VISION_PROMPT = """You are an educational expert. This page contains both text and images.
Here is the extracted text from this page (if any):
---
{text}
---
Please look at the attached image, analyze its visual elements (charts, diagrams, illustrations), and COMBINE it with the extracted text above to provide a comprehensive analysis of the page's educational content.

CRITICAL INSTRUCTIONS:
- You MUST answer in the EXACT SAME LANGUAGE as the source text/image.
- Do NOT use backslash (\\) character in JSON.
Return JSON in this format:
{{
  "page_description": "Detailed description combining text and visual knowledge...",
  "key_points": ["Point 1", "Point 2"],
  "visual_elements": ["Chart 1", "Diagram 2"]
}}"""

QUALITY_VERIFY_PROMPT = """You are a strict MCQ Quality Assurance Reviewer applying a 6-criteria educational MCQ rubric inspired by Doughty et al. (ACE 2024) and extended with source grounding and Revised Bloom / skill alignment checks.

SOURCE LEARNING MATERIAL (ground truth):
{source_text}

GENERATED QUESTIONS TO AUDIT (JSON list, indexed 0..N-1):
{questions_json}

AUDIT EACH QUESTION ON THESE 6 CRITERIA (boolean true/false):
1. grounding: Every factual claim and reasoning step in the question, correct answer, and explanation is supported by or logically inferable from the source material (grounded application/inference is allowed; hallucinated external facts are NOT).
2. single_correct: Exactly ONE option is indisputably correct; the other 3 options cannot be defended as correct.
3. distractor_quality: All 3 distractors are plausible, distinct, not obviously absurd, and avoid "All/None of the above" or giveaway length imbalance.
4. clarity: Stem and options are grammatically clear, concise, self-contained, and in the same language as the source.
5. bloom_alignment: The question actually exercises the assigned bloom_level ("remember"|"understand"|"apply"|"analyze"|"evaluate"|"create"). In particular, if a question labeled "create" (B6) only asks to evaluate/select among existing alternatives without design synthesis, set bloom_alignment=false.
6. skill_alignment: The question actually exercises the assigned skill_id ("S1".."S9").

INSTRUCTIONS:
- Compute "score" (0-100) reflecting the 6 criteria (roughly 17 points per passing check).
- Set "passed": true ONLY if grounding, single_correct, bloom_alignment, AND skill_alignment are ALL true AND score >= 75.
- ONLY if passed is false, provide a complete fixed version in "revised_question" (same language, 4 distinct options as list of 4 strings, exact correct_answer string matching one option, explanation, option_explanations list of 4 strings, bloom_level, skill_id). Otherwise set "revised_question": null and "issues": [].
- Keep "issues" concise (in Vietnamese if the questions are Vietnamese, otherwise same language as questions).
- Do NOT use backslash (\\) characters in JSON.
- Output MUST be valid JSON ONLY.

Return JSON in this format:
{{
  "reviews": [
    {{
      "index": 0,
      "score": 95,
      "passed": true,
      "checks": {{
        "grounding": true,
        "single_correct": true,
        "distractor_quality": true,
        "clarity": true,
        "bloom_alignment": true,
        "skill_alignment": true
      }},
      "issues": [],
      "revised_question": null
    }}
  ]
}}"""

ADAPTIVE_QUIZ_PROMPT = """You are an adaptive personal tutor designing a personalized remediation quiz based on a learner's diagnostic competency profile (CodeLit 09 Skills x 06 Bloom Levels).

LEARNER DIAGNOSTIC PROFILE & WEAKNESS FOCUS:
{weak_summary}

{blueprint_instructions}

PREVIOUS QUESTIONS TO AVOID REPEATING (do NOT copy or closely rephrase these):
{previous_questions}

SOURCE LEARNING MATERIAL (ground truth — stay 100% accurate to this material):
{source_text}

CRITICAL INSTRUCTIONS:
- Create EXACTLY {num_questions} NEW multiple-choice questions targeting the assigned Bloom levels and Comprehension Skills above.
- Write in the EXACT SAME LANGUAGE as the source material (default Vietnamese if mixed).
- Every question MUST have 4 distinct options (A, B, C, D), ONLY 1 correct answer, misconception-based distractors, a clear "explanation", "option_explanations" for all 4 options, "bloom_level", "skill_id", and "cognitive_rationale".
- Never use "Tất cả đều đúng" / "All of the above" / "None of the above".
- Do NOT use backslash (\\) characters in JSON.
- Output MUST be valid JSON ONLY.

Return JSON in this format:
{{
  "study_tip": "1-2 sentence personalized coaching tip addressing the learner's weak skills",
  "questions": [
    {{
      "question": "Question text?",
      "options": {{"A": "Option A", "B": "Option B", "C": "Option C", "D": "Option D"}},
      "correct_answer": "A",
      "explanation": "Clear explanation grounded in the source",
      "option_explanations": {{"A": "Why A is correct", "B": "Why B is incorrect", "C": "Why C is incorrect", "D": "Why D is incorrect"}},
      "bloom_level": "analyze",
      "skill_id": "S6",
      "cognitive_rationale": "Targets cause-effect analysis where the learner previously struggled."
    }}
  ]
}}"""


def _parse_json_response(response_text: str) -> dict:
    text = (response_text or "").strip()
    if text.startswith("```json"):
        text = text[7:]
    elif text.startswith("```"):
        text = text[3:]
    if text.endswith("```"):
        text = text[:-3]
    try:
        return json.loads(text.strip())
    except Exception:
        return {"raw_text": response_text, "parse_error": True}


def safe_litellm_call(model: str, messages: list, max_tokens: int, api_key: str = "", retry_count: int = 0,
                      *, json_output: bool = False, deadline: float | None = None) -> dict:
    effective_key = (api_key or "").strip()
    if not effective_key and model.lower().startswith(("gemini/", "vertex_ai/")):
        # Only fall back to the Gemini key for Gemini models; other providers
        # (openai/, anthropic/...) read their own env vars through LiteLLM.
        effective_key = os.getenv("GEMINI_API_KEY", "").strip()
    timeout = LLM_CALL_TIMEOUT if deadline is None else min(LLM_CALL_TIMEOUT, deadline - time.monotonic())
    if deadline is not None and timeout <= 0:
        return {"error": "timeout", "status": 504}
    try:
        kwargs = {
            "model": model,
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": max_tokens,
            "timeout": timeout,
            "drop_params": True,
        }
        if effective_key:
            kwargs["api_key"] = effective_key
        if json_output:
            kwargs["response_format"] = {"type": "json_object"}
        if deadline is not None:
            # Let the lecture editor decide whether to retry or shrink the batch.
            kwargs["num_retries"] = 0
        response = litellm.completion(**kwargs)
        if deadline is not None and response.choices[0].finish_reason in ("length", "max_tokens"):
            return {"parse_error": True, "truncated": True}
        return _parse_json_response(response.choices[0].message.content)
    except Exception as e:
        if deadline is not None:
            # Return a status without passing provider data (which can include request details) to Moodle.
            status = 504 if isinstance(e, (TimeoutError, litellm.Timeout)) else getattr(e, "status_code", 503)
            failure = {"error": "provider", "status": status or 503}
            if status == 429:
                headers = getattr(getattr(e, "response", None), "headers", {}) or {}
                hint = re.search(r"retry in\s+([\d.]+)s", str(e), re.I)
                try:
                    failure["retry_after"] = float(headers.get("Retry-After") or (hint[1] if hint else 0))
                except ValueError:
                    pass
            return failure
        error_str = str(e).lower()
        if retry_count >= MAX_RETRIES:
            return {"error": f"Failed after {MAX_RETRIES} retries. Last error: {str(e)[:200]}"}

        if "429" in error_str or "quota" in error_str or "rate limit" in error_str:
            wait_time = 25
            match = re.search(r"retry in ([\d\.]+)s", error_str)
            if match:
                wait_time = int(float(match.group(1))) + 2
            print(f"  [AI Router] RATE LIMIT (429). Backoff: {wait_time}s (attempt {retry_count + 1})", flush=True)
            time.sleep(wait_time)
            return safe_litellm_call(model, messages, max_tokens, api_key=effective_key, retry_count=retry_count + 1,
                                     json_output=json_output)

        if "503" in error_str or "unavailable" in error_str or "timeout" in error_str or "timed out" in error_str:
            wait_time = (2 ** retry_count) * 2
            print(f"  [AI Router] 503/Timeout. Backoff: {wait_time}s (attempt {retry_count + 1})", flush=True)
            time.sleep(wait_time)
            return safe_litellm_call(model, messages, max_tokens, api_key=effective_key, retry_count=retry_count + 1,
                                     json_output=json_output)

        if "401" in error_str or "403" in error_str or "api key" in error_str or "not found" in error_str:
            return {"error": str(e)[:250]}

        print(f"  [AI Router] Error: {str(e)[:120]}. Retrying in 2s...", flush=True)
        time.sleep(2)
        return safe_litellm_call(model, messages, max_tokens, api_key=effective_key, retry_count=retry_count + 1,
                                 json_output=json_output)


def call_text_llm(prompt: str, model: str = TEXT_MODEL, max_tokens: int = MAX_OUTPUT_TOKENS, api_key: str = "",
                  *, json_output: bool = False, deadline: float | None = None) -> dict:
    return safe_litellm_call(model, [{"role": "user", "content": prompt}], max_tokens, api_key=api_key,
                             json_output=json_output, deadline=deadline)


def call_verifier_llm(prompt: str, *, model: str, api_key: str, max_tokens: int,
                      response_format: dict, deadline: float | None = None) -> dict:
    """Make one bounded call. The verifier alone decides which questions to retry."""
    remaining = LLM_CALL_TIMEOUT if deadline is None else min(LLM_CALL_TIMEOUT, deadline - time.monotonic())
    if remaining <= 0:
        raise TimeoutError("Verification deadline reached")
    kwargs = {
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "response_format": response_format,
        "max_tokens": max_tokens,
        "timeout": remaining,
        "num_retries": 0,
        "drop_params": False,
    }
    if api_key:
        kwargs["api_key"] = api_key
    # Reserve space for JSON and avoid raising the default thinking level of Flash-Lite.
    if model.lower() == "gemini/gemini-3.6-flash":
        kwargs["reasoning_effort"] = "minimal"
    elif model.lower() == "gemini/gemini-3.8-flash":
        kwargs["reasoning_effort"] = "low"
    response = litellm.completion(**kwargs)
    return _parse_json_response(response.choices[0].message.content)


def call_vision_llm(
    prompt: str,
    image_bytes: bytes,
    model: str = VISION_MODEL,
    max_tokens: int = MAX_OUTPUT_TOKENS,
    api_key: str = "",
) -> dict:
    b64_image = base64.b64encode(image_bytes).decode("utf-8")
    messages = [
        {
            "role": "user",
            "content": [
                {"type": "text", "text": prompt},
                {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64_image}"}},
            ],
        }
    ]
    return safe_litellm_call(model, messages, max_tokens, api_key=api_key)


def _user_request_block(user_message: str) -> str:
    msg = (user_message or "").strip()[:1000]
    if not msg:
        return ""
    return (
        "\n\nADDITIONAL TEACHER/USER REQUEST (HIGHEST PRIORITY for output language, tone, and focus while staying grounded in the source — "
        "if a target language such as Vietnamese or English is requested, write EVERY single output field strictly in that ONE language, never mix languages):\n"
        + msg
    )


def generate_summary(text: str, model: str = TEXT_MODEL, api_key: str = "", user_message: str = "") -> dict:
    prompt = SUMMARY_PROMPT.format(content=text[:12000]) + _user_request_block(user_message)
    return call_text_llm(prompt, model=model, api_key=api_key)


def generate_lesson(text: str, model: str = TEXT_MODEL, api_key: str = "", user_message: str = "") -> dict:
    prompt = LESSON_PROMPT.format(content=text[:16000]) + _user_request_block(user_message)
    result = call_text_llm(prompt, model=model, max_tokens=5000, api_key=api_key)
    if result.get("parse_error") or (isinstance(result, dict) and not result.get("error") and not result.get("teaching_text")):
        shorter = LESSON_PROMPT.format(content=text[:10000]) + _user_request_block(user_message)
        result = call_text_llm(shorter, model=model, max_tokens=5000, api_key=api_key)
    return result


def generate_quiz(
    text: str,
    num_questions: int = 5,
    model: str = TEXT_MODEL,
    api_key: str = "",
    blueprint: list[dict] | None = None,
    user_message: str = "",
) -> dict:
    bp_text = format_blueprint_instructions(blueprint or [])
    extra = _user_request_block(user_message)
    result = call_text_llm(
        QUIZ_PROMPT.format(
            content=text[:12000],
            num_questions=num_questions,
            blueprint_instructions=bp_text,
        ) + extra,
        model=model,
        api_key=api_key,
    )
    if result.get("parse_error"):
        result = call_text_llm(
            QUIZ_PROMPT.format(
                content=text[:6000],
                num_questions=num_questions,
                blueprint_instructions=bp_text,
            ) + extra,
            model=model,
            api_key=api_key,
        )
    return result


def generate_exercises(text: str, num_exercises: int = 1, model: str = TEXT_MODEL, api_key: str = "", user_message: str = "") -> dict:
    prompt = EXERCISE_PROMPT.format(
        content=text[:12000],
        num_exercises=max(1, min(3, num_exercises)),
    ) + _user_request_block(user_message)
    return call_text_llm(prompt, model=model, max_tokens=3000, api_key=api_key)


def generate_lecture_quiz(
    text: str,
    model: str = TEXT_MODEL,
    api_key: str = "",
    blueprint: list[dict] | None = None,
    user_message: str = "",
) -> dict:
    bp_text = format_blueprint_instructions(blueprint or [])
    prompt = LECTURE_QUIZ_PROMPT.format(
        content=text[:12000],
        blueprint_instructions=bp_text,
    ) + _user_request_block(user_message)
    return call_text_llm(prompt, model=model, max_tokens=2600, api_key=api_key)


def analyze_visual_page(image_bytes: bytes, text: str = "", model: str = VISION_MODEL, api_key: str = "") -> dict:
    prompt = VISION_PROMPT.format(text=text if text else "No text extracted.")
    return call_vision_llm(prompt, image_bytes, model=model, api_key=api_key)


def _apply_revised_question(original: dict, revised: dict) -> dict | None:
    """Validate an AI-suggested revised question before replacing the original."""
    if not isinstance(revised, dict):
        return None
    qtext = str(revised.get("question", "")).strip()
    raw_opts = revised.get("options")
    raw_correct = str(revised.get("correct_answer", "")).strip()
    explanation = str(revised.get("explanation", "")).strip()
    opts: list[str] = []
    keys: list[str] = []
    correct_text = ""

    if isinstance(raw_opts, list):
        for i, val in enumerate(raw_opts[:4]):
            s = str(val).strip()
            if s:
                opts.append(s)
                letter = ["A", "B", "C", "D"][i]
                keys.append(letter)
                if raw_correct.upper() == letter or s == raw_correct:
                    correct_text = s
    elif isinstance(raw_opts, dict):
        for letter in ["A", "B", "C", "D"]:
            if letter in raw_opts:
                s = str(raw_opts[letter]).strip()
                if s:
                    opts.append(s)
                    keys.append(letter)
                    if raw_correct.upper() == letter or s == raw_correct:
                        correct_text = s

    if not qtext or len(opts) != 4 or len(set(opts)) != 4 or correct_text not in opts or not explanation:
        return None

    bloom = normalize_bloom(revised.get("bloom_level", ""), fallback=original.get("bloom_level", "understand"))
    skill = normalize_skill(revised.get("skill_id", ""), fallback=original.get("skill_id", "S3"))
    updated = dict(original)
    updated.update({
        "question": qtext,
        "options": opts,
        "correct_answer": correct_text,
        "explanation": explanation,
        "bloom_level": bloom,
        "skill_id": skill,
    })
    rationale = str(revised.get("cognitive_rationale", "")).strip()
    if rationale:
        updated["cognitive_rationale"] = rationale
    opt_exp = revised.get("option_explanations")
    if isinstance(opt_exp, dict):
        opt_exp = [opt_exp.get(k, "") for k in keys]
    if isinstance(opt_exp, list) and len(opt_exp) == 4:
        updated["option_explanations"] = [str(x or "").strip() for x in opt_exp]
    return updated


VERIFY_BATCH_SIZE = 8
VERIFY_SOURCE_MAX_CHARS = 36000


def _balanced_source_excerpt(source_text: str, max_chars: int = VERIFY_SOURCE_MAX_CHARS) -> tuple[str, bool]:
    """Keep excerpts evenly balanced across all sections; return (text, was_truncated)."""
    full = str(source_text or "").strip()
    if not full:
        return "", True
    if len(full) <= max_chars:
        return full, False
    blocks = [b.strip() for b in re.split(r"\n{2,}", full) if b.strip()]
    if len(blocks) <= 1:
        return full[:max_chars], True
    remaining = max_chars - 2 * (len(blocks) - 1)
    excerpts: list[str] = []
    for idx, block in enumerate(blocks):
        budget = max(200, remaining // (len(blocks) - idx))
        piece = block[:budget]
        excerpts.append(piece)
        remaining -= len(piece)
    return "\n\n".join(excerpts), True


def _extract_verify_reviews(raw: object) -> list[dict] | None:
    if isinstance(raw, list):
        return [r for r in raw if isinstance(r, dict)]
    if isinstance(raw, dict):
        for key in ("reviews", "results", "evaluations", "questions"):
            val = raw.get(key)
            if isinstance(val, list):
                return [r for r in val if isinstance(r, dict)]
    return None


def _match_batch_reviews(reviews: list[dict], batch_len: int, offset: int) -> list[dict | None]:
    by_idx: dict[int, dict] = {}
    for rev in reviews:
        raw_idx = rev.get("index")
        if isinstance(raw_idx, bool):
            continue
        if isinstance(raw_idx, int):
            by_idx[raw_idx] = rev
        elif isinstance(raw_idx, str) and raw_idx.strip().isdigit():
            by_idx[int(raw_idx.strip())] = rev

    matched = [by_idx.get(local_i) or by_idx.get(offset + local_i) for local_i in range(batch_len)]
    if any(matched):
        if matched[0] is None and batch_len in by_idx and 0 not in by_idx:
            return [by_idx.get(local_i + 1) for local_i in range(batch_len)]
        return matched
    if len(reviews) == batch_len:
        return list(reviews)
    return matched


def _question_source_section(question: dict) -> int | None:
    reference = question.get("source_ref")
    index = reference.get("segment_index") if isinstance(reference, dict) else None
    return index if isinstance(index, int) else None


def _reject_missing_source(question: dict) -> dict:
    quality = evaluate_rule_quality(question)
    quality["checks"]["grounding"] = False
    check_ratio = round(sum(quality["checks"].values()) / len(RUBRIC_CRITERIA) * 100)
    quality.update(score=min(quality["score"], check_ratio), passed=False, tier="ai_verified",
                   source_truncated=True, insufficient_source_context=True)
    quality["issues"].append("Thiếu học liệu nguồn bắt buộc để rà soát ngữ nghĩa.")
    return dict(question, quality=quality)


def _evaluate_review_entry(q: dict, rev: dict, *, source_truncated: bool = False) -> tuple[dict, bool, bool]:
    """Merge deterministic Tier-1 checks with LLM Tier-2 review; enforce strict core criteria."""
    base_rule = evaluate_rule_quality(q)
    raw_checks = rev.get("checks") if isinstance(rev.get("checks"), dict) else {}
    merged_checks = {
        crit: bool(raw_checks.get(crit, base_rule["checks"].get(crit, True)))
        for crit in RUBRIC_CRITERIA
    }
    # Never allow AI reviewer to override deterministic structural failures.
    merged_checks["single_correct"] = merged_checks["single_correct"] and base_rule["checks"]["single_correct"]
    merged_checks["distractor_quality"] = merged_checks["distractor_quality"] and base_rule["checks"]["distractor_quality"]
    merged_checks["clarity"] = merged_checks["clarity"] and base_rule["checks"]["clarity"]
    merged_checks["bloom_alignment"] = merged_checks["bloom_alignment"] and base_rule["checks"]["bloom_alignment"]
    merged_checks["skill_alignment"] = merged_checks["skill_alignment"] and base_rule["checks"]["skill_alignment"]

    ai_issues = [str(x).strip() for x in (rev.get("issues") or []) if str(x).strip()]
    merged_issues = list(dict.fromkeys(base_rule["issues"] + ai_issues))

    insufficient_source = bool(source_truncated and not merged_checks["grounding"])
    if insufficient_source:
        note = "Ngữ cảnh nguồn bị rút gọn do vượt giới hạn; chưa đủ căn cứ để kết luận — cần giảng viên duyệt thủ công."
        if note not in merged_issues:
            merged_issues.append(note)

    check_ratio_score = round(sum(1 for v in merged_checks.values() if v) / len(RUBRIC_CRITERIA) * 100)
    ai_score = rev.get("score")
    if isinstance(ai_score, (int, float)):
        # Cap AI score by deterministic check ratio so failed checks cannot be masked by an inflated score.
        score = max(0, min(100, min(int(round(ai_score)), check_ratio_score)))
    else:
        score = check_ratio_score

    # Strict pass condition: all 4 core pedagogical criteria must hold, plus score >= 75 and no source-truncation ambiguity.
    core_ok = (
        merged_checks["grounding"]
        and merged_checks["single_correct"]
        and merged_checks["bloom_alignment"]
        and merged_checks["skill_alignment"]
        and not insufficient_source
    )
    passed = bool(rev.get("passed", score >= 75)) and core_ok and score >= 75

    quality = {
        "score": score,
        "passed": passed,
        "tier": "ai_verified",
        "checks": merged_checks,
        "issues": merged_issues,
        "repaired": bool(q.get("quality", {}).get("repaired", False)) if isinstance(q.get("quality"), dict) else False,
        "reverified": bool(q.get("quality", {}).get("reverified", False)) if isinstance(q.get("quality"), dict) else False,
        "source_truncated": bool(source_truncated),
        "insufficient_source_context": insufficient_source,
    }
    return quality, passed, core_ok


def verify_and_repair_quiz_batch(
    source_text: str,
    questions: list[dict],
    model: str = TEXT_MODEL,
    api_key: str = "",
    user_message: str = "",
    segment_texts: dict[int, str] | None = None,
    allow_repair: bool = True,
    deadline: float | None = None,
) -> tuple[list[dict], str]:
    """
    Step 6 Tier-2 AI Quality Review Gate (chunked calls for all questions).
    Audits questions against 6 criteria (strict core check: grounding + single_correct + bloom + skill + score>=75).
    Any auto-repaired question undergoes 1 bounded semantic re-verification pass (never blindly forced to pass).
    """
    if not questions:
        return [], "rule_checked"

    if segment_texts is not None:
        valid = [bool(str(segment_texts.get(_question_source_section(q)) or "").strip()) for q in questions]
        if not all(valid):
            reviewed, _ = verify_and_repair_quiz_batch(
                source_text, [q for q, has_source in zip(questions, valid) if has_source],
                model=model, api_key=api_key, user_message=user_message, segment_texts=segment_texts,
                allow_repair=allow_repair,
                deadline=deadline,
            )
            known = iter(reviewed)
            return [next(known) if has_source else _reject_missing_source(q)
                    for q, has_source in zip(questions, valid)], "ai_verified"
    elif not str(source_text or "").strip():
        return [_reject_missing_source(q) for q in questions], "ai_verified"

    verified_out: list[dict] = []
    verified_count = 0
    repaired_indices: list[int] = []

    for offset in range(0, len(questions), VERIFY_BATCH_SIZE):
        batch = questions[offset : offset + VERIFY_BATCH_SIZE]
        if segment_texts is None:
            excerpt = source_text.strip()
        else:
            sections = dict.fromkeys(_question_source_section(q) for q in batch)
            excerpt = "\n\n".join(f"=== SECTION {index} ===\n{segment_texts[index].strip()}" for index in sections)
        batch_source, source_truncated = _balanced_source_excerpt(excerpt, VERIFY_SOURCE_MAX_CHARS)
        audit_payload = [
            {
                "index": local_idx,
                "question": str(q.get("question", ""))[:800],
                "options": [str(o or "")[:400] for o in (q.get("options") or [])],
                "correct_answer": str(q.get("correct_answer", ""))[:400],
                "explanation": str(q.get("explanation", ""))[:800],
                "bloom_level": q.get("bloom_level", ""),
                "skill_id": q.get("skill_id", ""),
                "source_ref": q.get("source_ref") if isinstance(q.get("source_ref"), dict) else None,
            }
            for local_idx, q in enumerate(batch)
        ]
        prompt = QUALITY_VERIFY_PROMPT.format(
            source_text=batch_source,
            questions_json=json.dumps(audit_payload, ensure_ascii=False),
        ) + _user_request_block(user_message)
        if deadline is not None and not allow_repair:
            prompt += ("\nAudit only: judge clarity in the language of the revised questions, even if the source "
                       "uses a different language. Set revised_question to null for every review.")
        if deadline is None:
            raw = call_text_llm(prompt, model=model, max_tokens=6000, api_key=api_key)
        else:
            raw = call_text_llm(prompt, model=model, max_tokens=6000, api_key=api_key, deadline=deadline)
        reviews = _extract_verify_reviews(raw)
        if not reviews:
            for q in batch:
                unavail_q = evaluate_rule_quality(q)
                unavail_q["tier"] = "ai_unavailable"
                verified_out.append(dict(q, quality=unavail_q))
            continue

        matched = _match_batch_reviews(reviews, len(batch), offset)
        for local_idx, q in enumerate(batch):
            rev = matched[local_idx]
            if not rev:
                unavail_q = evaluate_rule_quality(q)
                unavail_q["tier"] = "ai_unavailable"
                verified_out.append(dict(q, quality=unavail_q))
                continue

            verified_count += 1
            quality, passed, _ = _evaluate_review_entry(q, rev, source_truncated=source_truncated)
            final_q = dict(q)
            final_q["quality"] = quality

            if allow_repair and not passed and not quality.get("insufficient_source_context") and isinstance(rev.get("revised_question"), dict):
                patched = _apply_revised_question(final_q, rev["revised_question"])
                if patched is not None:
                    patched_rule = evaluate_rule_quality(patched)
                    if patched_rule["checks"]["single_correct"] and patched_rule["checks"]["clarity"]:
                        # Mark pending semantic re-verification instead of blindly forcing passed=True.
                        patched["quality"] = dict(patched_rule, repaired=True, reverified=False, passed=False)
                        final_q = patched
                        repaired_indices.append(len(verified_out))

            verified_out.append(final_q)

    # Bounded 1-pass semantic re-verification for auto-repaired questions only.
    if allow_repair and repaired_indices:
        repaired_subset = [verified_out[i] for i in repaired_indices]
        rechecked, recheck_tier = verify_and_repair_quiz_batch(
            source_text=source_text,
            questions=repaired_subset,
            model=model,
            api_key=api_key,
            user_message=user_message,
            segment_texts=segment_texts,
            allow_repair=False,
            deadline=deadline,
        )
        for idx_pos, global_i in enumerate(repaired_indices):
            updated_q = dict(rechecked[idx_pos])
            qmeta = dict(updated_q.get("quality") or evaluate_rule_quality(updated_q))
            qmeta["repaired"] = True
            qmeta["reverified"] = recheck_tier == "ai_verified" and qmeta.get("tier") == "ai_verified"
            if not qmeta["reverified"]:
                qmeta["passed"] = False
                issues = list(qmeta.get("issues") or [])
                note = "Câu hỏi sau khi tự sửa chưa được rà soát ngữ nghĩa lại; cần giảng viên duyệt."
                if note not in issues:
                    issues.append(note)
                qmeta["issues"] = issues
            updated_q["quality"] = qmeta
            verified_out[global_i] = updated_q

    return verified_out, ("ai_verified" if verified_count > 0 else "ai_unavailable")


def generate_adaptive_quiz(
    source_text: str,
    blueprint: list[dict],
    weak_skills: list[str],
    weak_blooms: list[str],
    num_questions: int = 5,
    previous_questions: list[str] | None = None,
    model: str = TEXT_MODEL,
    api_key: str = "",
) -> dict:
    weak_skill_labels = [
        f"{sid} ({SKILL_BY_ID[sid]['label_vi']})" for sid in weak_skills if sid in SKILL_BY_ID
    ]
    weak_bloom_labels = [
        f"{BLOOM_BY_ID[bid]['code']} ({BLOOM_BY_ID[bid]['label_vi']})" for bid in weak_blooms if bid in BLOOM_BY_ID
    ]
    weak_summary = (
        f"- Weak Comprehension Skills: {', '.join(weak_skill_labels) or 'General higher-order comprehension'}\n"
        f"- Weak Bloom Cognitive Levels: {', '.join(weak_bloom_labels) or 'Apply / Analyze / Evaluate'}\n"
        "- Pedagogical goal: Help the learner overcome misconceptions in these weak areas with clear misconception-grounded explanations."
    )
    prev_text = "\n".join(f"- {str(q).strip()[:200]}" for q in (previous_questions or [])[:15] if str(q).strip())
    if not prev_text:
        prev_text = "(None)"

    prompt = ADAPTIVE_QUIZ_PROMPT.format(
        weak_summary=weak_summary,
        blueprint_instructions=format_blueprint_instructions(blueprint),
        previous_questions=prev_text,
        source_text=source_text[:14000],
        num_questions=max(1, min(15, int(num_questions))),
    )
    return call_text_llm(prompt, model=model, max_tokens=MAX_OUTPUT_TOKENS, api_key=api_key, json_output=True)


REFINE_PROMPT = """You are an educational expert refining a previously generated micro-learning summary and multiple-choice quiz based on the user's explicit feedback.

USER FEEDBACK / REVISION REQUEST:
{feedback}

SOURCE PDF CONTENT (ground truth — stay accurate to this content):
{source_text}

CURRENT SUMMARY & QUIZ JSON:
{current_json}

CRITICAL INSTRUCTIONS:
- Follow the USER FEEDBACK carefully (e.g., change language to Vietnamese/English, make summaries longer or shorter, make quiz questions more detailed/harder/easier, adjust Bloom levels or skills, improve explanations, etc.).
- Keep the EXACT JSON schema below.
- Generate {num_questions} total multiple-choice questions across the segments (unless the user explicitly asked for a different number between 1 and 30).
- Every question MUST have EXACTLY 4 distinct options (A, B, C, D), 1 correct answer key ("A", "B", "C", or "D"), a helpful explanation, "bloom_level" ("remember"|"understand"|"apply"|"analyze"|"evaluate"|"create"), "skill_id" ("S1".."S9"), and "cognitive_rationale".{option_rule}
- Avoid "All of the above" / "None of the above" distractors.
- Preserve EVERY segment from CURRENT SUMMARY & QUIZ JSON with its exact page_start and page_end integers, and include at least 1 valid 4-option question in EVERY segment.
- FOR MATH/PHYSICS EXERCISES WITHOUT PROVIDED SOLUTIONS: DO NOT attempt to calculate numerical answers yourself; focus on theory, formulas, or methods.
- Describe math formulas in words. DO NOT use backslash (\\) characters inside JSON strings.
- Output MUST be valid JSON ONLY (no markdown prose outside JSON).

Return JSON in this exact format:
{{
  "summary": {{
    "short_summary": "Updated concise summary",
    "main_points": ["Point 1", "Point 2", "Point 3"]
  }},
  "segments": [
    {{
      "page_start": 1,
      "page_end": 5,
      "segment_summary": "Updated segment summary",
      "quiz": [
        {{
          "question": "Question text?",
          "options": {{"A": "Option A", "B": "Option B", "C": "Option C", "D": "Option D"}},
          "correct_answer": "A",
          "explanation": "Explanation text",
          "bloom_level": "understand",
          "skill_id": "S3",
          "cognitive_rationale": "Short cognitive rationale"{option_schema}
        }}
      ]
    }}
  ]
}}"""


def refine_summary_and_quiz(
    source_text: str,
    current_content: dict,
    feedback: str,
    num_questions: int = 5,
    model: str = TEXT_MODEL,
    api_key: str = "",
) -> dict:
    option_rule = "\n- Explain why each choice is correct or incorrect in option_explanations, based on the source."
    option_schema = ',\n          "option_explanations": {"A": "Reason", "B": "Reason", "C": "Reason", "D": "Reason"}'
    prompt = REFINE_PROMPT.format(
        feedback=feedback.strip()[:1000],
        source_text=source_text[:14000],
        current_json=json.dumps(current_content, ensure_ascii=False)[:28000],
        num_questions=max(1, min(30, int(num_questions))),
        option_rule=option_rule,
        option_schema=option_schema,
    )
    result = call_text_llm(prompt, model=model, api_key=api_key, json_output=True)
    if result.get("parse_error"):
        shorter_prompt = REFINE_PROMPT.format(
            feedback=feedback.strip()[:500],
            source_text=source_text[:8000],
            current_json=json.dumps(current_content, ensure_ascii=False)[:16000],
            num_questions=max(1, min(15, int(num_questions))),
            option_rule=option_rule,
            option_schema=option_schema,
        )
        result = call_text_llm(shorter_prompt, model=model, api_key=api_key, json_output=True)
    return result
