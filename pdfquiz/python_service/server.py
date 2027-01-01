"""
Process-PDF FastAPI HTTP Service for Moodle local_pdfquiz plugin.

Wraps the Process-PDF pipeline:
1. Smart PDF extraction (PyMuPDF multi-column sort=True, 10% top/bottom margin trim,
   duplicate logo hashing, selective Tesseract OCR on scan pages).
2. Semantic page classification (TEXT_HEAVY / MIXED / VISUAL_HEAVY).
3. OpenCV image preprocessing (blur detection, denoise, CLAHE) + Vision LLM analysis.
4. LangChain RecursiveCharacterTextSplitter (3000 chars, 300 overlap) with source page tracking.
5. LiteLLM Gemini routing (language-agnostic, anti-hallucination math prompt,
   Exponential Backoff on 429/503, Quality Gate retry) producing Moodle-ready JSON.
"""

import math
import os
import re
import sys
import tempfile
import time
from bisect import bisect_left
from itertools import zip_longest
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
import pymupdf as fitz
from starlette.datastructures import UploadFile as MultipartFile

sys.path.insert(0, str(Path(__file__).parent))

load_dotenv(Path(__file__).parent / ".env", override=False)

from src.extractors.pdf_parser import HAS_TESSERACT, extract_pages, get_pdf_metadata
from src.core.classifier import PageType, classify_document, get_routing_summary
from src.core.text_chunking import chunk_pages_text
from src.core.vision_cv import preprocess_for_vision
from src.core.assessment_framework import (
    apply_blueprint_defaults,
    build_blueprint,
    normalize_bloom,
    normalize_config,
    normalize_skill,
    slice_blueprint,
    summarize_assessment_meta,
)
from src.ai_router import (
    TEXT_MODEL,
    analyze_visual_page,
    generate_adaptive_quiz,
    generate_quiz,
    generate_lecture_quiz,
    generate_lesson,
    generate_exercises,
    generate_summary,
    refine_summary_and_quiz,
    verify_and_repair_quiz_batch,
)
from src.lecture_revision import LectureRevisionError, requests_vietnamese_lecture, revise_lecture, reviewed_translation
from src.verifier import (
    DEFAULT_VERIFY_MODEL,
    VerificationBudget,
    summarize as summarize_verification,
    verify_and_repair,
    verify_questions,
)

app = FastAPI(title="Process-PDF Service for Moodle local_pdfquiz", version="1.0.0")


def _normalize_quiz_items(raw_quiz: dict, lecture: bool = False) -> list[dict]:
    """Convert Process-PDF quiz output {options: {A,B,C,D}, correct_answer: 'A'} to Moodle validator format."""
    questions_out = []
    for q in raw_quiz.get("questions", []) if isinstance(raw_quiz, dict) else []:
        if not isinstance(q, dict):
            continue
        qtext = str(q.get("question", "")).strip()
        explanation = str(q.get("explanation", "")).strip() or "Xem lại nội dung tương ứng trong tài liệu PDF."
        raw_opts = q.get("options")
        raw_correct = str(q.get("correct_answer", "")).strip()

        options_list: list[str] = []
        option_keys: list[str] = []
        correct_text = ""

        if isinstance(raw_opts, dict):
            ordered_keys = ["A", "B", "C", "D"]
            keys = [k for k in ordered_keys if k in raw_opts] + [k for k in raw_opts.keys() if k not in ordered_keys]
            for k in keys[:4]:
                val = str(raw_opts[k]).strip()
                if val:
                    options_list.append(val)
                    option_keys.append(k)
                    if k.upper() == raw_correct.upper() or val == raw_correct:
                        correct_text = val
        elif isinstance(raw_opts, list):
            for idx, val in enumerate(raw_opts[:4]):
                sval = str(val).strip()
                if sval:
                    options_list.append(sval)
                    letter = ["A", "B", "C", "D"][idx]
                    option_keys.append(letter)
                    if raw_correct.upper() == letter or sval == raw_correct:
                        correct_text = sval

        # Ensure 4 unique non-empty options and valid correct_answer.
        deduped = []
        seen = set()
        for o in options_list:
            if o not in seen:
                seen.add(o)
                deduped.append(o)
        if not qtext or len(deduped) != 4:
            continue
        if correct_text not in seen:
            continue

        question = {
            "question": qtext,
            "options": deduped,
            "correct_answer": correct_text,
            "explanation": explanation,
        }
        bloom = normalize_bloom(q.get("bloom_level", ""))
        skill = normalize_skill(q.get("skill_id", ""))
        if bloom:
            question["bloom_level"] = bloom
        if skill:
            question["skill_id"] = skill
        rationale = str(q.get("cognitive_rationale", "")).strip()
        if rationale:
            question["cognitive_rationale"] = rationale
        reasons = q.get("option_explanations")
        if isinstance(reasons, dict):
            reasons = [reasons.get(key) for key in option_keys]
        if isinstance(reasons, list) and len(reasons) == len(deduped):
            cleaned_reasons = [reason.strip() if isinstance(reason, str) else "" for reason in reasons]
            if lecture or any(cleaned_reasons):
                question["option_explanations"] = cleaned_reasons
        questions_out.append(question)
    return questions_out


def _distribute_questions(total: int, num_buckets: int) -> list[int]:
    """Distribute `total` questions across `num_buckets` non-empty segments."""
    if num_buckets <= 0:
        return []
    buckets = min(total, num_buckets)
    base = total // buckets
    rem = total % buckets
    return [base + (1 if i < rem else 0) for i in range(buckets)]


def _question_request(message: str, count: int, previous: list[str]) -> str:
    request = f"Return exactly {count} valid questions in this response."
    if previous:
        request += " Do not repeat these questions: " + "; ".join(q[:100] for q in previous[-5:])
    return f"{request}\n{message}"


def _collect_questions(count: int, generate, *, lecture: bool = False) -> list[dict]:
    """Generate bounded batches and return the requested number of distinct valid questions."""
    questions = []
    seen = set()
    for batch_start in range(0, count, 5):
        target = min(batch_start + 5, count)
        for _ in range(2):
            remaining = target - len(questions)
            if remaining == 0:
                break
            raw = generate(remaining, len(questions), [q["question"] for q in questions])
            if isinstance(raw, dict) and raw.get("error"):
                raise HTTPException(status_code=502, detail=f"AI generation failed: {raw['error']}")
            for question in _normalize_quiz_items(raw, lecture=lecture):
                key = " ".join(question["question"].casefold().split())
                if key not in seen and len(questions) < target:
                    seen.add(key)
                    questions.append(question)
        if len(questions) < target:
            raise HTTPException(status_code=502, detail=(
                f"AI supplied {len(questions)} of {count} valid distinct questions. Try again or use a longer source."
            ))
    return questions


def _normalize_exercises(raw: dict) -> list[dict]:
    result = []
    for item in raw.get("exercises", []) if isinstance(raw, dict) else []:
        if not isinstance(item, dict):
            continue
        instruction = str(item.get("instruction", "")).strip()
        expected = str(item.get("expected_answer", "")).strip()
        solution = str(item.get("solution", "")).strip()
        if instruction and expected and solution:
            result.append({"instruction": instruction, "expected_answer": expected, "solution": solution})
    return result


def _fallback_exercise(source_text: str, section_number: int) -> list[dict]:
    """Keep a lecture usable when Gemini exhausts quota on one exercise call."""
    source_excerpt = re.sub(r"\s+", " ", str(source_text or "")).strip()[:500]
    if not source_excerpt:
        source_excerpt = "nội dung chính của phần học này"
    return [{
        "instruction": (
            f"Bài tập phần {section_number}: Đọc lại nội dung phần học và giải thích bằng lời của bạn "
            "khái niệm trọng tâm, mối liên hệ giữa các ý chính và một cách áp dụng vào tình huống thực tế. "
            "Không chép nguyên văn tài liệu; hãy nêu rõ lý do cho từng ý."
        ),
        "expected_answer": "Một câu trả lời có giải thích khái niệm, mối liên hệ và ví dụ áp dụng.",
        "solution": (
            "Gợi ý chấm: xác định đúng khái niệm trung tâm, giải thích được bằng ngôn ngữ dễ hiểu, "
            "liên hệ đúng với nội dung nguồn và đưa ra ví dụ phù hợp. Nội dung nguồn để ôn tập: "
            + source_excerpt
        ),
    }]


def _normalize_lesson(raw: dict) -> dict:
    if not isinstance(raw, dict):
        return {}
    title = str(raw.get("title", "")).strip()
    teaching_text = _clean_lecture_text(raw.get("teaching_text", ""))
    examples = []
    for item in raw.get("examples", []):
        if not isinstance(item, dict):
            continue
        example_title = str(item.get("title", "")).strip()
        explanation = _clean_lecture_text(item.get("explanation", ""))
        if example_title and explanation:
            examples.append({"title": example_title, "explanation": explanation})
    takeaways = [_clean_lecture_text(item) for item in raw.get("key_takeaways", []) if _clean_lecture_text(item)]
    if not title or not teaching_text:
        return {}
    return {"title": title, "teaching_text": teaching_text, "examples": examples, "key_takeaways": takeaways}


# Gemini may still add a classroom greeting even when the prompt forbids it.
# Remove that boilerplate deterministically before returning lecture content.
_LECTURE_GREETING_RE = re.compile(
    r"(?:\bch\u00e0o\s+(?:c\u00e1c\s+)?em(?:\s+sinh\s+vi\u00ean)?[,:.!-]*\s*"
    r"|\bh\u00f4m\s+nay\s+(?:ch\u00fang\s+ta|ta)[^.!?\n]*[.!?]\s*"
    r"|\btrong\s+b\u00e0i\s+h\u1ecdc\s+h\u00f4m\s+nay[^.!?\n]*[.!?]\s*)",
    re.IGNORECASE,
)


def _clean_lecture_text(value: object) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    text = _LECTURE_GREETING_RE.sub("", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def _balanced_text(segments: list[dict], limit: int = 12000) -> str:
    """Keep material from later pages when the combined input exceeds the prompt budget."""
    stride = max(1, math.ceil(len(segments) / (limit // 3)))
    texts = [segment["text"] for segment in segments[::stride]]
    remaining = limit - 2 * (len(texts) - 1)
    excerpts = []
    for index, text in enumerate(texts):
        excerpt = text[:remaining // (len(texts) - index)]
        excerpts.append(excerpt)
        remaining -= len(excerpt)
    return "\n\n".join(excerpts)


def _verify_settings(verify: int, verify_model: str, verify_api_key: str, gemini_key: str) -> Optional[dict]:
    """Resolve the second-model settings, or None when verification is disabled."""
    if not verify:
        return None
    model = (verify_model or "").strip() or os.getenv("PDFQUIZ_VERIFY_MODEL", DEFAULT_VERIFY_MODEL)
    key = (verify_api_key or "").strip()
    if not key and model.lower().startswith(("gemini/", "vertex_ai/")):
        key = gemini_key
    return {"model": model, "api_key": key}


@app.get("/health")
def health() -> dict:
    return {
        "status": "ok",
        "service": "process-pdf",
        "lecture_pipeline": "all-pages-v2",
        "default_model": os.getenv("PDFQUIZ_MODEL", TEXT_MODEL),
        "has_env_api_key": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        "has_tesseract_ocr": bool(HAS_TESSERACT),
        "verify_model": os.getenv("PDFQUIZ_VERIFY_MODEL", DEFAULT_VERIFY_MODEL),
    }


@app.post("/api/v1/process-pdf")
async def process_pdf_endpoint(
    request: Request,
    file: UploadFile = File(...),
    file_count: int = Form(1, ge=1),
    max_bytes: int = Form(50 * 1024 * 1024, ge=5),
    num_questions: int = Form(5),
    model: str = Form(""),
    api_key: str = Form(""),
    page_from: Optional[int] = Form(None),
    page_to: Optional[int] = Form(None),
    max_pages: int = Form(100),
    enable_vision: int = Form(1),
    enable_ocr: int = Form(1),
    output_type: str = Form("quiz"),
    user_message: str = Form(""),
    assessment_preset: str = Form("balanced"),
    bloom_levels: str = Form(""),
    skill_ids: str = Form(""),
    enable_quality_check: int = Form(0),
    verify: int = Form(0),
    verify_model: str = Form(""),
    verify_api_key: str = Form(""),
) -> dict:
    if num_questions < 1 or num_questions > 30:
        raise HTTPException(status_code=400, detail="num_questions must be between 1 and 30.")

    effective_key = (api_key or "").strip() or os.getenv("GEMINI_API_KEY", "").strip()
    if not effective_key:
        raise HTTPException(
            status_code=400,
            detail="Missing Gemini API key. Provide api_key in the form, Moodle Admin settings, or python_service/.env.",
        )

    effective_model = (model or "").strip() or os.getenv("PDFQUIZ_MODEL", TEXT_MODEL)
    files = [file]
    if file_count > 1:
        form = await request.form()
        if file_count > len(form):
            raise HTTPException(status_code=400, detail="Some PDF files are missing from the request.")
        for index in range(1, file_count):
            extra = form.get(f"file_{index}")
            if not isinstance(extra, MultipartFile):
                raise HTTPException(status_code=400, detail=f"PDF file {index + 1} is missing from the request.")
            files.append(extra)

    start_time = time.time()
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
            tmp_path = Path(tmp.name)
        source_ends = await _write_pdf_input(files, tmp_path, max_bytes)
        batch = len(files) > 1
        return await run_in_threadpool(
            _process_pdf_sync,
            tmp_path=tmp_path,
            source_ends=source_ends,
            batch=batch,
            first_filename=files[0].filename or "document.pdf",
            source_count=len(files),
            num_questions=num_questions,
            effective_model=effective_model,
            effective_key=effective_key,
            page_from=page_from,
            page_to=page_to,
            max_pages=max_pages,
            enable_vision=enable_vision,
            enable_ocr=enable_ocr,
            output_type=output_type,
            user_message=user_message,
            assessment_preset=assessment_preset,
            bloom_levels=bloom_levels,
            skill_ids=skill_ids,
            enable_quality_check=enable_quality_check,
            verify=verify,
            verify_model=verify_model,
            verify_api_key=verify_api_key,
            start_time=start_time,
        )
    finally:
        if tmp_path and tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass


def _process_pdf_sync(
    *,
    tmp_path: Path,
    source_ends: list[int],
    batch: bool,
    first_filename: str,
    source_count: int,
    num_questions: int,
    effective_model: str,
    effective_key: str,
    page_from: Optional[int],
    page_to: Optional[int],
    max_pages: int,
    enable_vision: int,
    enable_ocr: int,
    output_type: str,
    user_message: str,
    assessment_preset: str,
    bloom_levels: str,
    skill_ids: str,
    enable_quality_check: int,
    verify: int,
    verify_model: str,
    verify_api_key: str,
    start_time: float,
) -> dict:

        metadata = get_pdf_metadata(tmp_path)
        total_doc_pages = int(metadata.get("total_pages", 0))
        if total_doc_pages < 1:
            raise HTTPException(status_code=422, detail="PDF contains no readable pages.")

        start_p = max(1, page_from) if page_from else 1
        end_p = min(total_doc_pages, page_to) if page_to else total_doc_pages
        if start_p > end_p:
            raise HTTPException(status_code=400, detail="Invalid page range (page_from > page_to).")
        if (end_p - start_p + 1) > max(1, max_pages):
            raise HTTPException(
                status_code=400,
                detail=f"Selected page range ({end_p - start_p + 1} pages) exceeds max_pages limit ({max_pages}).",
            )

        # Step 1: Smart extraction (multi-column, 10% margin trim, duplicate logo hash, selective OCR).
        pages_data = extract_pages(
            tmp_path,
            page_from=start_p,
            page_to=end_p,
            ocr_enabled=bool(enable_ocr),
        )

        # Step 2: Semantic page classification (TEXT_HEAVY / MIXED / VISUAL_HEAVY).
        classified_pages = classify_document(pages_data)
        routing_summary = get_routing_summary(classified_pages)

        # Step 3: OpenCV preprocessing + Vision LLM for MIXED / VISUAL_HEAVY pages (capped to avoid runaway latency).
        vision_results = []
        # A lecture must cover the whole slide deck. The old cap of 8 visual
        # pages was acceptable for quiz mode, but silently dropped later slides
        # from a 24-page lecture.
        if enable_vision:
            visual_pages = [cp for cp in classified_pages
                            if cp.page_type in (PageType.VISUAL_HEAVY, PageType.MIXED) and (cp.page_image or cp.images)]
            if output_type != "lecture":
                by_source = {}
                for cp in visual_pages:
                    by_source.setdefault(bisect_left(source_ends, cp.page_number), []).append(cp)
                # Give each PDF a turn before using the rest of the quiz vision budget.
                visual_pages = [cp for column in zip_longest(*by_source.values()) for cp in column if cp is not None]
                visual_pages = visual_pages[:max(8, len(by_source))]
            for cp in visual_pages:
                image_to_process = cp.page_image or cp.images[0]
                cv_result = preprocess_for_vision(image_to_process)
                vision_analysis = analyze_visual_page(
                    cv_result["processed_image"],
                    text=cp.text,
                    model=effective_model,
                    api_key=effective_key,
                )
                vision_results.append({
                    "page_number": cp.page_number,
                    "analysis": vision_analysis,
                    "blur_score": cv_result["blur_score"],
                })

        # Step 4: LangChain chunking with source page tracking.
        by_page = output_type == "lecture" or batch
        text_chunks = [] if by_page else chunk_pages_text(classified_pages)

        # Combine text chunks + vision page descriptions into unified segments with page bounds.
        segment_inputs: list[dict] = []
        for ch in text_chunks:
            pages = [p for p in ch.get("source_pages", []) if p > 0]
            segment_inputs.append({
                "text": ch["text"],
                "page_start": min(pages) if pages else start_p,
                "page_end": max(pages) if pages else end_p,
            })

        vision_by_page: dict[int, str] = {}
        for vr in vision_results:
            analysis = vr.get("analysis")
            if isinstance(analysis, dict) and analysis.get("page_description"):
                desc = str(analysis["page_description"]).strip()
                kps = analysis.get("key_points") or []
                if isinstance(kps, list) and kps:
                    desc += "\n" + "\n".join(f"- {k}" for k in kps if isinstance(k, str))
                vision_by_page[int(vr["page_number"])] = desc
                segment_inputs.append({
                    "text": desc,
                    "page_start": vr["page_number"],
                    "page_end": vr["page_number"],
                })

        if by_page:
            # Include readable text on every page, including PDF pages with both text and images.
            ordered_pages: list[dict] = []
            readable_sources = set()
            for cp in classified_pages:
                page_number = int(cp.page_number)
                parts = []
                if cp.text and cp.text.strip():
                    parts.append(cp.text.strip())
                if page_number in vision_by_page:
                    parts.append(vision_by_page[page_number])
                if parts:
                    readable_sources.add(bisect_left(source_ends, page_number))
                if not parts:
                    if output_type != "lecture":
                        continue
                    parts.append(
                        f"Trang {page_number} có nội dung hình ảnh nhưng không trích xuất được văn bản. "
                        "Không được tự đoán nội dung không nhìn thấy."
                    )
                ordered_pages.append({
                    "text": "\n\n".join(parts),
                    "page_start": page_number,
                    "page_end": page_number,
                })
            if batch:
                first_source = bisect_left(source_ends, start_p)
                last_source = bisect_left(source_ends, end_p)
                missing = [str(index + 1) for index in range(first_source, last_source + 1) if index not in readable_sources]
                if missing:
                    raise HTTPException(
                        status_code=422,
                        detail="No readable text or visual content in selected pages of PDF file(s): " + ", ".join(missing),
                    )
            segment_inputs = ordered_pages

        # Fallback: if pages were MIXED/VISUAL without vision enabled, still use extracted text.
        if not segment_inputs:
            raw_combined = "\n\n".join(cp.text.strip() for cp in classified_pages if cp.text.strip())
            if raw_combined:
                segment_inputs.append({
                    "text": raw_combined,
                    "page_start": start_p,
                    "page_end": end_p,
                })

        if not segment_inputs:
            raise HTTPException(
                status_code=422,
                detail="No readable text or visual content could be extracted from this PDF.",
            )

        clean_user_message = (user_message or "").strip()[:1000]
        extracted_text = "\n\n".join(s["text"] for s in segment_inputs)
        if output_type == "lecture" and clean_user_message:
            extracted_text = extracted_text + "\n\nTEACHER'S ADDITIONAL REQUEST (follow only when consistent with the source):\n" + clean_user_message

        # Group segments into at most min(num_questions, 6) balanced buckets so LLM calls stay fast & accurate.
        max_buckets = min(6 if output_type == "lecture" else num_questions, len(segment_inputs))
        grouped_segments: list[dict] = []
        bucket_size = math.ceil(len(segment_inputs) / max_buckets)
        for i in range(0, len(segment_inputs), bucket_size):
            grp = segment_inputs[i : i + bucket_size]
            grouped_segments.append({
                "text": _balanced_text(grp) if batch else "\n\n".join(g["text"] for g in grp),
                "page_start": min(g["page_start"] for g in grp),
                "page_end": max(g["page_end"] for g in grp),
            })

        # Step 5: Generate global summary.
        raw_summary = ({"short_summary": "", "summary_points": []}
                       if output_type == "lecture"
                       else generate_summary(
                           _balanced_text(segment_inputs) if batch else extracted_text,
                           model=effective_model,
                           api_key=effective_key,
                           user_message=clean_user_message,
                       ))
        if isinstance(raw_summary, dict) and raw_summary.get("error"):
            raise HTTPException(status_code=502, detail=f"AI Summary failed: {raw_summary['error']}")

        summary_points = []
        if isinstance(raw_summary, dict):
            raw_pts = raw_summary.get("summary_points") or raw_summary.get("main_points") or []
            if isinstance(raw_pts, list):
                summary_points = [str(p).strip() for p in raw_pts if str(p).strip()]
            short_summary = str(raw_summary.get("short_summary") or "").strip()
            if not short_summary:
                title_part = str(raw_summary.get("title") or "").strip()
                short_summary = (
                    (f"{title_part}: " if title_part else "")
                    + ("; ".join(summary_points[:3]) if summary_points else extracted_text[:300])
                ).strip()
        else:
            short_summary = extracted_text[:300].strip()

        if output_type == "lecture":
            short_summary = ""
            summary_points = []
        elif not summary_points:
            summary_points = [short_summary]

        # Step 6: Generate lecture exercises and quiz questions for every grouped
        # segment using the CodeLit (09 Skills x 06 Bloom Levels) Blueprint.
        assessment_cfg = normalize_config(
            preset=assessment_preset,
            bloom_levels=bloom_levels,
            skill_ids=skill_ids,
            quality_check=bool(enable_quality_check),
        )
        plan = (_distribute_questions(num_questions, len(grouped_segments))
                if output_type != "lecture" else [])
        global_blueprint = (
            build_blueprint(num_questions, assessment_cfg)
            if output_type != "lecture"
            else build_blueprint(max(2, len(grouped_segments) * 2), assessment_cfg)
        )
        blueprint_slices = (
            slice_blueprint(global_blueprint, plan)
            if output_type != "lecture"
            else slice_blueprint(global_blueprint, [2] * len(grouped_segments))
        )
        for index, slots in enumerate(blueprint_slices, start=1):
            for slot in slots:
                slot["segment_index"] = index
        segments_out: list[dict] = []
        verifier = _verify_settings(verify, verify_model, verify_api_key, effective_key)
        regenerated_total = 0
        for idx, seg in enumerate(grouped_segments):
            qcount = plan[idx] if idx < len(plan) else 0
            seg_blueprint = blueprint_slices[idx] if idx < len(blueprint_slices) else []
            if output_type == "lecture":
                raw_lesson = generate_lesson(
                    seg["text"],
                    model=effective_model,
                    api_key=effective_key,
                    user_message=clean_user_message,
                )
                if isinstance(raw_lesson, dict) and raw_lesson.get("error"):
                    raise HTTPException(status_code=502, detail=f"AI Lesson failed for section {idx + 1}: {raw_lesson['error']}")
                lesson = _normalize_lesson(raw_lesson)
                if not lesson:
                    raise HTTPException(status_code=502, detail=f"AI returned no valid detailed lesson for section {idx + 1}.")
                qs = _collect_questions(2, lambda remaining, used, previous: generate_lecture_quiz(
                    seg["text"], model=effective_model, api_key=effective_key,
                    blueprint=seg_blueprint[used:used + remaining],
                    user_message=_question_request(clean_user_message, remaining, previous),
                ), lecture=True)
            else:
                lesson = {}
                qs = _collect_questions(qcount, lambda remaining, used, previous: generate_quiz(
                    seg["text"], num_questions=remaining, model=effective_model, api_key=effective_key,
                    blueprint=seg_blueprint[used:used + remaining],
                    user_message=_question_request(clean_user_message, remaining, previous),
                ))
            qs = apply_blueprint_defaults(
                qs,
                seg_blueprint,
                source_ref={
                    "segment_index": idx + 1,
                    "page_start": seg["page_start"],
                    "page_end": seg["page_end"],
                },
            )
            seg_sum = f"Nội dung từ trang {seg['page_start']} đến trang {seg['page_end']}."
            if output_type != "lecture" and idx < len(summary_points):
                seg_sum = summary_points[idx]
            segment_out = {
                "page_start": seg["page_start"],
                "page_end": seg["page_end"],
                "segment_summary": seg_sum,
                "quiz": qs,
            }
            if output_type == "lecture":
                segment_out["segment_summary"] = lesson["teaching_text"]
                raw_exercises = generate_exercises(
                    seg["text"],
                    num_exercises=2,
                    model=effective_model,
                    api_key=effective_key,
                    user_message=clean_user_message,
                )
                exercises = _normalize_exercises(raw_exercises)
                if not exercises:
                    # A 429 can occur after the lesson and quiz calls have
                    # already succeeded. Do not discard the whole lecture;
                    # retain one source-grounded exercise for this section.
                    print(
                        f"  [Lecture] Exercise generation unavailable for segment {idx + 1}; "
                        "using deterministic fallback exercise."
                    )
                    exercises = _fallback_exercise(seg["text"], idx + 1)
                segment_out["lesson"] = lesson
                segment_out["exercises"] = exercises
            segments_out.append(segment_out)

        # Step 6b: Optional Tier-2 AI Quality Verification Gate (1 batched call for all questions).
        quality_gate_tier = "rule_checked"
        all_questions = [q for seg in segments_out for q in seg.get("quiz", [])]
        if assessment_cfg["quality_check"] and all_questions:
            seg_text_map = {idx + 1: seg["text"] for idx, seg in enumerate(grouped_segments)}
            verified_qs, quality_gate_tier = verify_and_repair_quiz_batch(
                source_text=_balanced_text(segment_inputs, limit=36000) if batch else extracted_text,
                questions=all_questions,
                model=effective_model,
                api_key=effective_key,
                user_message=clean_user_message,
                segment_texts=seg_text_map,
            )
            cursor = 0
            for seg in segments_out:
                count_here = len(seg.get("quiz", []))
                if count_here:
                    seg["quiz"] = verified_qs[cursor : cursor + count_here]
                    cursor += count_here
        # Check the final questions after the optional CodeLit/Bloom quality gate.
        if verifier:
            for idx, (segment, source_segment, segment_blueprint) in enumerate(
                zip(segments_out, grouped_segments, blueprint_slices), start=1,
            ):
                if not segment["quiz"]:
                    continue
                source_text = source_segment["text"]
                existing = [question["question"] for question in segment["quiz"]]
                lecture = output_type == "lecture"

                def regenerate(failed_slots: list[int]) -> list[dict]:
                    retry_blueprint = [segment_blueprint[slot] for slot in failed_slots]
                    count = len(failed_slots)
                    request = _question_request(clean_user_message, count, existing)
                    kwargs = dict(
                        model=effective_model, api_key=effective_key,
                        blueprint=retry_blueprint, user_message=request,
                    )
                    raw = (generate_lecture_quiz(source_text, **kwargs) if lecture
                           else generate_quiz(source_text, num_questions=count, **kwargs))
                    existing_keys = {" ".join(question.casefold().split()) for question in existing}
                    replacements = []
                    for question in _normalize_quiz_items(raw, lecture=lecture):
                        key = " ".join(question["question"].casefold().split())
                        if key not in existing_keys:
                            replacements.append(question)
                            existing_keys.add(key)
                    return apply_blueprint_defaults(replacements[:count], retry_blueprint, source_ref={
                        "segment_index": idx,
                        "page_start": segment["page_start"],
                        "page_end": segment["page_end"],
                    })

                segment["quiz"], regenerated = verify_and_repair(
                    source_text, segment["quiz"], None, model=verifier["model"],
                    api_key=verifier["api_key"], regenerate_for_slots=regenerate,
                )
                regenerated_total += regenerated

        assessment_meta = summarize_assessment_meta(segments_out, assessment_cfg, quality_gate_tier, global_blueprint)

        covered_pages = set()
        if output_type == "lecture":
            expected_pages = set(range(start_p, end_p + 1))
            for segment in segments_out:
                covered_pages.update(range(int(segment["page_start"]), int(segment["page_end"]) + 1))
            missing_pages = sorted(expected_pages - covered_pages)
            if missing_pages:
                raise HTTPException(
                    status_code=502,
                    detail=(
                        "Lecture generation did not cover all selected PDF pages. "
                        f"Missing pages: {missing_pages[:20]}"
                    ),
                )

        elapsed = round(time.time() - start_time, 2)
        return {
            "file_name": first_filename,
            "source_count": source_count,
            "page_count": len(pages_data),
            "total_pdf_pages": total_doc_pages,
            "routing_summary": routing_summary,
            "ocr_pages_count": sum(1 for p in pages_data if p.get("ocr_applied")),
            "vision_pages_analyzed": len(vision_results),
            "processing_time_seconds": elapsed,
            "extracted_text": extracted_text[:450000],
            "content": {
                "summary": {
                    "short_summary": short_summary,
                    "main_points": summary_points,
                },
                "segments": segments_out,
                "output_type": "lecture" if output_type == "lecture" else "quiz",
                "coverage": {
                    "page_start": start_p,
                    "page_end": end_p,
                    "page_count": end_p - start_p + 1,
                    "covered_page_count": len(covered_pages) if output_type == "lecture" else None,
                },
                "assessment_meta": assessment_meta,
                "user_message": (user_message or "").strip()[:1000],
                **({"verification": summarize_verification(
                    [seg["quiz"] for seg in segments_out], verifier["model"], effective_model, regenerated_total,
                )} if verifier else {}),
            },
        }


async def _write_pdf_input(files: list[MultipartFile], path: Path, max_bytes: int) -> list[int]:
    """Validate each source and concatenate its pages in multipart order."""
    remaining = max_bytes
    total_pages = 0
    source_ends = []
    with fitz.open() as merged:
        for index, upload in enumerate(files, start=1):
            if not (upload.filename or "document.pdf").lower().endswith(".pdf"):
                raise HTTPException(status_code=400, detail=f"File {index} must have a .pdf extension.")
            data = await upload.read(remaining + 1)
            if len(data) > remaining:
                raise HTTPException(status_code=413, detail="Combined PDF files exceed the upload size limit.")
            remaining -= len(data)
            if len(data) < 5 or b"%PDF-" not in data[:1024]:
                raise HTTPException(status_code=400, detail=f"File {index} is not a valid PDF.")
            try:
                with fitz.open(stream=data, filetype="pdf") as document:
                    if document.needs_pass or not document.page_count:
                        raise HTTPException(status_code=422, detail=f"File {index} contains no readable PDF pages.")
                    total_pages += document.page_count
                    source_ends.append(total_pages)
                    if len(files) > 1:
                        merged.insert_pdf(document)
            except fitz.FileDataError as error:
                raise HTTPException(status_code=400, detail=f"File {index} is not a readable PDF.") from error
        if len(files) == 1:
            path.write_bytes(data)
        else:
            merged.save(str(path))
    return source_ends


class RefineRequest(BaseModel):
    extracted_text: str = Field(..., min_length=1)
    content: dict
    feedback: str = Field(..., min_length=1, max_length=1000)
    num_questions: int = Field(5, ge=1, le=30)
    model: str = ""
    api_key: str = ""
    output_type: str = "quiz"
    verify: int = 0
    verify_model: str = ""
    verify_api_key: str = ""


def _refine_blueprint(meta: dict, previous_segments: list, config: dict, count: int | None) -> list[dict]:
    stored = meta.get("blueprint_slots")
    slots = []
    if isinstance(stored, list):
        for index, slot in enumerate(stored[:30], start=1):
            if not isinstance(slot, dict) or slot.get("slot") != index:
                break
            bloom = normalize_bloom(slot.get("bloom_level"))
            skill = normalize_skill(slot.get("skill_id"))
            if not bloom or not skill:
                break
            slots.append({"slot": index, "bloom_level": bloom, "skill_id": skill,
                          "segment_index": slot.get("segment_index")})
        if slots and len(slots) == len(stored) and (count is None or len(slots) == count):
            return slots

    original_counts = [len(seg["quiz"]) if isinstance(seg, dict) and isinstance(seg.get("quiz"), list) else 0
                       for seg in previous_segments]
    plan = build_blueprint(count if count is not None else max(1, sum(original_counts)), config)
    if count is None:
        for index, group in enumerate(slice_blueprint(plan, original_counts), start=1):
            for slot in group:
                slot["segment_index"] = index
    return plan


def _refine_summary_and_questions(req: RefineRequest, is_lecture: bool, effective_model: str,
                                  effective_key: str) -> tuple[dict, list[dict]]:
    # Strip heavy/noisy fields so current_json fits all segments without mid-JSON truncation.
    orig_segs = req.content.get("segments") if isinstance(req.content.get("segments"), list) else []
    compact_segments = []
    for seg in orig_segs:
        if not isinstance(seg, dict):
            continue
        clean_quiz = [
            {
                k: v for k, v in q.items()
                if k in (
                    "question", "options", "correct_answer", "explanation",
                    "option_explanations", "bloom_level", "skill_id", "cognitive_rationale",
                )
            }
            for q in (seg.get("quiz") or [])
            if isinstance(q, dict)
        ]
        seg_summary_text = str(seg.get("segment_summary") or "").strip()
        compact_segments.append({
            "page_start": seg.get("page_start", 1),
            "page_end": seg.get("page_end", seg.get("page_start", 1)),
            "segment_summary": seg_summary_text[:500] if is_lecture else seg_summary_text[:800],
            "quiz": clean_quiz,
        })
    prompt_content = {
        "summary": req.content.get("summary") if isinstance(req.content.get("summary"), dict) else {},
        "segments": compact_segments,
    }
    existing_q_count = sum(len(seg["quiz"]) for seg in compact_segments)
    effective_num_questions = (
        min(30, max(req.num_questions, existing_q_count, len(compact_segments)))
        if is_lecture and compact_segments
        else req.num_questions
    )

    raw = refine_summary_and_quiz(
        source_text=req.extracted_text,
        current_content=prompt_content,
        feedback=req.feedback,
        num_questions=effective_num_questions,
        model=effective_model,
        api_key=effective_key,
        lecture=is_lecture,
    )
    if not isinstance(raw, dict) or raw.get("error") or raw.get("parse_error"):
        err_msg = (raw.get("error") if isinstance(raw, dict) else None) or "Invalid AI JSON response"
        raise HTTPException(status_code=502, detail=f"AI refinement failed: {err_msg}")

    raw_sum = raw.get("summary") if isinstance(raw.get("summary"), dict) else {}
    orig_sum = req.content.get("summary") if isinstance(req.content.get("summary"), dict) else {}
    short_summary = str(raw_sum.get("short_summary") or orig_sum.get("short_summary") or "").strip()
    raw_points = raw_sum.get("main_points") or raw_sum.get("summary_points") or orig_sum.get("main_points") or []
    main_points = [str(p).strip() for p in raw_points if str(p).strip()] if isinstance(raw_points, list) else []
    if not short_summary and main_points:
        short_summary = "; ".join(main_points[:3])
    if not main_points and short_summary:
        main_points = [short_summary]

    raw_segs = raw.get("segments") if isinstance(raw.get("segments"), list) else []
    if is_lecture and orig_segs:
        # Match the response to the original page ranges so a missing section does not shift later targets.
        revised_by_range = {(str(seg["page_start"]), str(seg.get("page_end") or seg["page_start"])): seg
                            for seg in raw_segs if isinstance(seg, dict) and seg.get("page_start")}
        if revised_by_range:
            raw_segs = [revised_by_range.get((str(seg.get("page_start")), str(seg.get("page_end") or seg.get("page_start"))), {})
                        if isinstance(seg, dict) else {} for seg in orig_segs]
        elif len(raw_segs) != len(orig_segs):
            raise HTTPException(status_code=502, detail="AI refinement did not preserve the lecture's page ranges.")
    segments_out = []
    for idx, seg in enumerate(raw_segs):
        if not isinstance(seg, dict):
            continue
        qs = _normalize_quiz_items({"questions": seg.get("quiz", [])}, lecture=is_lecture)
        if not qs and not is_lecture:
            continue
        orig_seg = orig_segs[idx] if idx < len(orig_segs) and isinstance(orig_segs[idx], dict) else {}
        p_start = int(orig_seg.get("page_start") or seg.get("page_start") or 1)
        p_end = int(orig_seg.get("page_end") or seg.get("page_end") or p_start)
        seg_summary = str(seg.get("segment_summary") or orig_seg.get("segment_summary") or f"Trang {p_start}–{p_end}").strip()
        segment_out = {
            "page_start": max(1, p_start),
            "page_end": max(1, p_end),
            "segment_summary": seg_summary,
            "quiz": qs,
        }
        if is_lecture:
            # Refinement revises summary and quiz, so preserve the exercises
            # already generated for the lecture instead of silently dropping them.
            lesson = orig_seg.get("lesson", {}) if isinstance(orig_seg, dict) else {}
            if isinstance(lesson, dict) and lesson:
                segment_out["lesson"] = lesson
            exercises = orig_seg.get("exercises", []) if isinstance(orig_seg, dict) else []
            if isinstance(exercises, list) and exercises:
                segment_out["exercises"] = exercises
        segments_out.append(segment_out)
    return {"short_summary": short_summary, "main_points": main_points}, segments_out


@app.post("/api/v1/refine-pdf")
def refine_pdf_endpoint(req: RefineRequest) -> dict:
    effective_key = (req.api_key or "").strip() or os.getenv("GEMINI_API_KEY", "").strip()
    if not effective_key:
        raise HTTPException(
            status_code=400,
            detail="Missing Gemini API key. Provide api_key in the form, Moodle Admin settings, or python_service/.env.",
        )
    effective_model = (req.model or "").strip() or os.getenv("PDFQUIZ_MODEL", TEXT_MODEL)
    start_time = time.time()
    is_lecture = (req.output_type or "quiz").strip().lower() == "lecture"
    orig_segs = req.content.get("segments") if isinstance(req.content.get("segments"), list) else []
    full_vietnamese = is_lecture and requests_vietnamese_lecture(req.feedback)
    if full_vietnamese:
        try:
            summary, segments_out = revise_lecture(req.content, req.feedback, effective_model, effective_key)
        except LectureRevisionError as error:
            raise HTTPException(status_code=502, detail=f"{error} Bản nháp cũ được giữ nguyên.") from error
        except (KeyError, TypeError, AttributeError, ValueError) as error:
            raise HTTPException(status_code=422, detail="Bản nháp bài giảng thiếu dữ liệu để chỉnh sửa.") from error
    else:
        summary, segments_out = _refine_summary_and_questions(req, is_lecture, effective_model, effective_key)

    if not any(seg["quiz"] for seg in segments_out):
        raise HTTPException(status_code=502, detail="AI refinement produced no valid 4-option questions. Please retry.")

    orig_meta = req.content.get("assessment_meta") if isinstance(req.content.get("assessment_meta"), dict) else {}
    saved_setting = orig_meta.get("quality_check_enabled")
    was_ai_gate = saved_setting if isinstance(saved_setting, bool) else orig_meta.get("quality_gate") in (
        "ai_verified", "ai_unavailable", "edited_unverified",
    )
    refine_cfg = normalize_config(
        preset=str(orig_meta.get("preset") or "balanced"),
        bloom_levels=orig_meta.get("target_blooms") or [],
        skill_ids=orig_meta.get("target_skills") or [],
        quality_check=was_ai_gate,
    )
    total_q = sum(len(s.get("quiz", [])) for s in segments_out)
    if not is_lecture and total_q != req.num_questions:
        raise HTTPException(status_code=502, detail=f"AI refinement supplied {total_q} of {req.num_questions} valid questions. Please retry.")
    bp = _refine_blueprint(orig_meta, orig_segs or segments_out, refine_cfg, None if is_lecture else req.num_questions)
    if is_lecture:
        bp_slices = [[slot for slot in bp if slot.get("segment_index") == index]
                     for index in range(1, len(segments_out) + 1)]
    else:
        bp_slices = slice_blueprint(bp, [len(seg["quiz"]) for seg in segments_out])
    for idx, seg in enumerate(segments_out):
        seg["quiz"] = apply_blueprint_defaults(
            seg.get("quiz", []),
            bp_slices[idx] if idx < len(bp_slices) else [],
            source_ref={
                "segment_index": idx + 1,
                "page_start": seg.get("page_start", 1),
                "page_end": seg.get("page_end", seg.get("page_start", 1)),
            },
        )
    refine_gate = "rule_checked"
    all_refined_qs = [q for seg in segments_out for q in seg.get("quiz", [])]
    if was_ai_gate and all_refined_qs:
        verified_qs, refine_gate = verify_and_repair_quiz_batch(
            source_text=req.extracted_text,
            questions=all_refined_qs,
            model=effective_model,
            api_key=effective_key,
            user_message=(
                "The requested language is Vietnamese even if the original PDF is in English. "
                "Assess clarity and write all repairs in Vietnamese. " + req.feedback
                if full_vietnamese else req.feedback
            ),
        )
        if full_vietnamese:
            if len(verified_qs) != len(all_refined_qs):
                raise HTTPException(status_code=502, detail="AI rà soát thiếu câu hỏi. Bản nháp cũ được giữ nguyên.")
            verified_qs = [reviewed_translation(q, checked) for q, checked in zip(all_refined_qs, verified_qs)]
        cursor = 0
        for seg in segments_out:
            cnt = len(seg.get("quiz", []))
            if cnt:
                seg["quiz"] = verified_qs[cursor : cursor + cnt]
                cursor += cnt
    verification = None
    verifier = _verify_settings(req.verify, req.verify_model, req.verify_api_key, effective_key)
    if verifier:
        # Refinement keeps only the full extracted text, not the per-segment text,
        # so each segment is checked against the whole source (larger window).
        for segment in segments_out:
            segment["quiz"], _ = verify_and_repair(
                req.extracted_text, segment["quiz"], lambda _count: [],
                model=verifier["model"], api_key=verifier["api_key"], source_limit=80000,
            )
        verification = summarize_verification(
            [segment["quiz"] for segment in segments_out], verifier["model"], effective_model, 0,
        )
    assessment_meta = summarize_assessment_meta(segments_out, refine_cfg, refine_gate, bp)

    orig_coverage = req.content.get("coverage") if isinstance(req.content.get("coverage"), dict) else None
    return {
        "processing_time_seconds": round(time.time() - start_time, 2),
        "content": {
            "output_type": "lecture" if is_lecture else "quiz",
            "summary": summary,
            "segments": segments_out,
            **({"coverage": orig_coverage} if orig_coverage else {}),
            "assessment_meta": assessment_meta,
            **({"verification": verification} if verification else {}),
        },
    }


class AdaptiveQuizRequest(BaseModel):
    source_text: str = Field(..., min_length=10)
    weak_skills: list[str] = Field(default_factory=list)
    weak_blooms: list[str] = Field(default_factory=list)
    previous_questions: list[str] = Field(default_factory=list)
    num_questions: int = Field(5, ge=1, le=15)
    enable_quality_check: bool = True
    model: str = ""
    api_key: str = ""


@app.post("/api/v1/adaptive-quiz")
def adaptive_quiz_endpoint(req: AdaptiveQuizRequest) -> dict:
    """Closed-loop personalized practice quiz generator targeting learner's weakest Bloom/Skill areas."""
    effective_key = (req.api_key or "").strip() or os.getenv("GEMINI_API_KEY", "").strip()
    if not effective_key:
        raise HTTPException(
            status_code=400,
            detail="Missing Gemini API key. Provide api_key in the request, Moodle Admin settings, or python_service/.env.",
        )
    effective_model = (req.model or "").strip() or os.getenv("PDFQUIZ_MODEL", TEXT_MODEL)
    start_time = time.time()

    cfg = normalize_config(
        preset="adaptive",
        weak_skills=req.weak_skills,
        weak_blooms=req.weak_blooms,
        quality_check=req.enable_quality_check,
    )
    blueprint = build_blueprint(req.num_questions, cfg)
    study_tip = ""

    def generate_batch(remaining, used, previous):
        nonlocal study_tip
        raw = generate_adaptive_quiz(
            source_text=req.source_text, blueprint=blueprint[used:used + remaining],
            weak_skills=cfg["weak_skills"], weak_blooms=cfg["weak_blooms"], num_questions=remaining,
            previous_questions=(previous + (req.previous_questions or [])), model=effective_model, api_key=effective_key,
        )
        if isinstance(raw, dict) and raw.get("study_tip"):
            study_tip = str(raw["study_tip"]).strip()
        return raw

    qs = _collect_questions(req.num_questions, generate_batch, lecture=True)

    qs = apply_blueprint_defaults(qs, blueprint)
    quality_gate_tier = "rule_checked"
    if cfg["quality_check"]:
        qs, quality_gate_tier = verify_and_repair_quiz_batch(
            source_text=req.source_text,
            questions=qs,
            model=effective_model,
            api_key=effective_key,
        )

    segments_out = [{
        "page_start": 1,
        "page_end": 1,
        "segment_summary": study_tip or "Bộ câu hỏi ôn tập cá nhân hóa theo điểm yếu năng lực.",
        "quiz": qs,
    }]
    assessment_meta = summarize_assessment_meta(segments_out, cfg, quality_gate_tier, blueprint)

    return {
        "processing_time_seconds": round(time.time() - start_time, 2),
        "study_tip": study_tip,
        "weak_skills": cfg["weak_skills"],
        "weak_blooms": cfg["weak_blooms"],
        "questions": qs,
        "assessment_meta": assessment_meta,
    }


class VerifyRequest(BaseModel):
    """On-demand cross-check of an already generated quiz (no regeneration, nothing is rewritten)."""
    content: dict
    # One source text per segment (e.g. the transcript of each audio part). When a segment has no
    # entry, `extracted_text` (whole document) is used instead.
    sources: list[str] = Field(default_factory=list)
    extracted_text: str = ""
    model: str = ""  # generator model, only used to warn when the verifier is the same model
    api_key: str = ""
    verify_model: str = ""
    verify_api_key: str = ""
    timeout_seconds: int = Field(300, ge=1)


@app.post("/api/v1/verify-quiz")
def verify_quiz_endpoint(req: VerifyRequest) -> dict:
    gemini_key = (req.api_key or "").strip() or os.getenv("GEMINI_API_KEY", "").strip()
    verifier = _verify_settings(1, req.verify_model, req.verify_api_key, gemini_key)
    segments = req.content.get("segments") if isinstance(req.content.get("segments"), list) else []
    if not segments:
        raise HTTPException(status_code=400, detail="Content has no segments to verify.")
    start_time = time.monotonic()
    # Leave room for PHP to receive a partial report even when a provider is slow.
    budget = VerificationBudget(deadline=start_time + max(1, req.timeout_seconds - 5))
    verified_segments = []
    by_source: dict[str, list[dict]] = {}
    for index, segment in enumerate(segments):
        if not isinstance(segment, dict):
            raise HTTPException(status_code=400, detail="Invalid verification segment.")
        quiz = segment.get("quiz") or []
        if not isinstance(quiz, list) or any(not isinstance(q, dict) for q in quiz):
            raise HTTPException(status_code=400, detail="Invalid quiz questions.")
        if not quiz:
            verified_segments.append(segment)
            continue
        source = req.sources[index] if index < len(req.sources) and req.sources[index].strip() else req.extracted_text
        if not source.strip():
            raise HTTPException(status_code=400, detail=f"No source text for segment {index + 1}.")
        clean = [{k: v for k, v in q.items() if k != "verification"} for q in quiz]
        verified_segments.append({**segment, "quiz": clean})
        # PDF cards share their source. Audio and recording transcripts stay separate.
        by_source.setdefault(source, []).extend(clean)

    for source, questions in by_source.items():
        verdicts = verify_questions(
            source, questions, model=verifier["model"], api_key=verifier["api_key"],
            source_limit=80000, budget=budget,
        )
        for question, verdict in zip(questions, verdicts, strict=True):
            question["verification"] = verdict
    summary = summarize_verification(
        [seg.get("quiz", []) for seg in verified_segments if isinstance(seg, dict)],
        verifier["model"], (req.model or os.getenv("PDFQUIZ_MODEL", TEXT_MODEL)), 0,
    )
    return {
        "processing_time_seconds": round(time.monotonic() - start_time, 2),
        "content": {**req.content, "segments": verified_segments, "verification": summary},
    }


if __name__ == "__main__":
    import uvicorn

    host = os.getenv("PDFQUIZ_HOST", "127.0.0.1")
    port = int(os.getenv("PDFQUIZ_PORT", "8002"))
    uvicorn.run(app, host=host, port=port)

