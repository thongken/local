import { DEFAULT_GEMINI_MODEL } from './config.js';
import { SYSTEM_PROMPT, buildUserPrompt } from './prompt.js';
import { validateContent } from './validator.js';
import { applyKnownTimes } from './segmenter.js';
import {
  RUBRIC_CRITERIA,
  buildBlueprint,
  enrichContentWithBlueprint,
  evaluateRuleQuality,
  normalizeAssessmentConfig,
  normalizeBloom,
  normalizeSkill,
  summarizeAssessmentMeta,
} from './assessment_framework.js';

export class GeminiError extends Error {
  constructor(message, { retryable = false, status = 0, retryAfterMs = 0 } = {}) {
    super(message);
    this.name = 'GeminiError';
    this.retryable = retryable;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));

function stripFences(t) {
  return t.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
}

const QUALITY_VERIFY_SYSTEM = `Bạn là chuyên gia rà soát chất lượng câu hỏi trắc nghiệm theo Rubric 6 tiêu chí (tham khảo nguyên tắc chất lượng MCQ của Doughty et al., ACE 2024 và mở rộng kiểm tra bám sát học liệu, khớp bậc Bloom và kỹ năng S1–S9).
Kiểm tra từng câu hỏi trên 6 tiêu chí boolean:
1. grounding: mọi dữ kiện và suy luận đều có căn cứ hoặc suy ra hợp lý từ transcript nguồn (cho phép vận dụng/suy luận có căn cứ, không bịa đặt kiến thức ngoài nguồn).
2. single_correct: chỉ có ĐÚNG 1 đáp án đúng duy nhất.
3. distractor_quality: 3 đáp án nhiễu hợp lý, khác nhau, không dùng "Tất cả đều đúng/Không có đáp án nào đúng", không lộ đáp án.
4. clarity: rõ ràng, đủ ngữ cảnh, đúng tiếng Việt.
5. bloom_alignment: khớp bậc Bloom đã gán ("remember"|"understand"|"apply"|"analyze"|"evaluate"|"create"). Đặc biệt, nếu câu gán B6 ("create") nhưng thực chất chỉ đánh giá/chọn giữa các phương án có sẵn thì đặt bloom_alignment=false.
6. skill_alignment: khớp kỹ năng S1–S9 đã gán ("S1".."S9").
Quy tắc:
- CHỈ đặt "passed": true khi CẢ 4 tiêu chí cốt lõi grounding=true, single_correct=true, bloom_alignment=true, skill_alignment=true VÀ score >= 75.
- CHỈ khi câu hỏi không đạt (passed=false), cung cấp "revised_question" dạng object {"question":"...","options":["...","...","...","..."],"correct_answer":"...","explanation":"...","option_explanations":["...","...","...","..."],"bloom_level":"...","skill_id":"..."}. Nếu đạt thì BẮT BUỘC đặt "revised_question": null và "issues": [].
- Giữ "issues" ngắn gọn (1 câu ngắn mỗi lỗi).
Chỉ trả về JSON hợp lệ: {"reviews":[{"index":0,"score":95,"passed":true,"checks":{"grounding":true,"single_correct":true,"distractor_quality":true,"clarity":true,"bloom_alignment":true,"skill_alignment":true},"issues":[],"revised_question":null}]}`;

/** Một lần gọi API. Khóa chỉ nằm trong header, không bao giờ vào URL hay thông báo lỗi. */
export async function callGemini({ apiKey, model = DEFAULT_GEMINI_MODEL, system, user, signal, fetchImpl = fetch }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
      }),
      signal,
    });
  } catch (e) {
    if (e && e.name === 'AbortError') throw e;
    throw new GeminiError('Không kết nối được tới Gemini. Kiểm tra mạng.', { retryable: true });
  }
  if (!res.ok) {
    const s = res.status;
    let reason = '';
    let retrySeconds = 0;
    try {
      const body = await res.json();
      reason = (body && body.error && body.error.message) || '';
      const retryInfo = body?.error?.details?.find(detail => typeof detail?.retryDelay === 'string');
      retrySeconds = parseFloat(retryInfo?.retryDelay || reason.match(/retry in ([\d.]+)s/i)?.[1]) || 0;
    } catch { /* body không phải JSON hoặc rỗng */ }
    const suffix = reason ? ` Chi tiết từ Google: ${reason}` : '';
    if (s === 429) {
      const headerSeconds = Number(res.headers?.get('Retry-After')) || 0;
      const retryAfterMs = Math.min(60000, Math.ceil(Math.max(retrySeconds, headerSeconds, 0) * 1000));
      throw new GeminiError(`Gemini đang giới hạn tốc độ hoặc hết hạn mức (429).${suffix}`, { retryable: true, status: s, retryAfterMs });
    }
    if (s >= 500) throw new GeminiError(`Gemini đang lỗi (${s}).${suffix}`, { retryable: true, status: s });
    if (s === 400 || s === 401 || s === 403) throw new GeminiError(`API key không hợp lệ hoặc không được phép dùng model này.${suffix}`, { status: s });
    if (s === 404) throw new GeminiError(`Không tìm thấy model. Hãy kiểm tra tên model trong phần Nâng cao.${suffix}`, { status: s });
    throw new GeminiError(`Gemini trả về lỗi ${s}.${suffix}`, { status: s });
  }
  let data;
  try { data = await res.json(); } catch { throw new GeminiError('Phản hồi Gemini không đọc được.', { retryable: true }); }
  const cand = data && data.candidates && data.candidates[0];
  const text = cand && cand.content && Array.isArray(cand.content.parts)
    ? cand.content.parts.map((p) => p.text || '').join('') : '';
  if (!text) {
    const why = (data && data.promptFeedback && data.promptFeedback.blockReason) || (cand && cand.finishReason) || '';
    throw new GeminiError(`Gemini không trả về nội dung${why ? ' (' + why + ')' : ''}.`, { retryable: true });
  }
  if (cand.finishReason && cand.finishReason !== 'STOP') {
    throw new GeminiError(`Gemini dừng sớm (${cand.finishReason}).`, { retryable: true });
  }
  const u = data.usageMetadata || {};
  return { text, usage: { prompt: u.promptTokenCount || 0, output: u.candidatesTokenCount || 0, total: u.totalTokenCount || 0 } };
}

function applyRevisedQuestion(original, revised) {
  if (!revised || typeof revised !== 'object') return null;
  const qtext = typeof revised.question === 'string' ? revised.question.trim() : '';
  const opts = Array.isArray(revised.options)
    ? revised.options.map(o => String(o || '').trim()).filter(Boolean)
    : [];
  let correct = typeof revised.correct_answer === 'string' ? revised.correct_answer.trim() : '';
  if (/^[A-D]$/i.test(correct) && opts[correct.toUpperCase().charCodeAt(0) - 65]) {
    correct = opts[correct.toUpperCase().charCodeAt(0) - 65];
  }
  const explanation = typeof revised.explanation === 'string' ? revised.explanation.trim() : '';
  if (!qtext || opts.length !== 4 || new Set(opts).size !== 4 || !opts.includes(correct) || !explanation) {
    return null;
  }
  const bloom = normalizeBloom(revised.bloom_level, original.bloom_level || 'understand');
  const skill = normalizeSkill(revised.skill_id, original.skill_id || 'S3');
  const updated = {
    ...original,
    question: qtext,
    options: opts,
    correct_answer: correct,
    explanation,
    bloom_level: bloom,
    skill_id: skill,
  };
  if (Array.isArray(revised.option_explanations) && revised.option_explanations.length === 4) {
    updated.option_explanations = revised.option_explanations.map(x => String(x || '').trim());
  }
  if (typeof revised.cognitive_rationale === 'string' && revised.cognitive_rationale.trim()) {
    updated.cognitive_rationale = revised.cognitive_rationale.trim();
  }
  return updated;
}

const VERIFY_BATCH_SIZE = 6;
const VERIFY_SOURCE_MAX_CHARS = 36000;

/**
 * Keep transcript excerpts evenly balanced across all segments when very long (>36k chars),
 * preventing late-segment questions from being falsely marked ungrounded.
 */
function buildBalancedTranscriptExcerpt(sourceText, maxChars = VERIFY_SOURCE_MAX_CHARS) {
  const full = String(sourceText || '').trim();
  if (!full) return { text: '', truncated: true };
  if (full.length <= maxChars) return { text: full, truncated: false };
  const blocks = full.split(/\n{2,}/).map(b => b.trim()).filter(Boolean);
  if (blocks.length <= 1) return { text: full.slice(0, maxChars), truncated: true };
  let remaining = maxChars - 2 * (blocks.length - 1);
  const excerpts = [];
  for (let i = 0; i < blocks.length; i++) {
    const budget = Math.max(200, Math.floor(remaining / (blocks.length - i)));
    const slice = blocks[i].slice(0, budget);
    excerpts.push(slice);
    remaining -= slice.length;
  }
  return { text: excerpts.join('\n\n'), truncated: true };
}

function extractVerifyReviews(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (!parsed || typeof parsed !== 'object') return null;
  for (const key of ['reviews', 'results', 'evaluations', 'questions']) {
    if (Array.isArray(parsed[key])) return parsed[key];
  }
  return null;
}

function matchBatchReviews(reviews, batch) {
  const byLocal = new Map();
  const byGlobal = new Map();
  reviews.forEach((rev) => {
    if (!rev || typeof rev !== 'object') return;
    const rawIdx = rev.index;
    const num = typeof rawIdx === 'number' ? rawIdx : (typeof rawIdx === 'string' && /^\d+$/.test(rawIdx.trim()) ? Number(rawIdx.trim()) : NaN);
    if (Number.isInteger(num)) {
      byLocal.set(num, rev);
      byGlobal.set(num, rev);
    }
  });
  const matched = batch.map((entry, localIdx) =>
    byLocal.get(localIdx) || byGlobal.get(entry.globalIdx) || null);
  if (matched.some(Boolean)) {
    // Handle 1-based indices (1..N) if index 0 was missed while 1..batch.length were returned.
    if (!matched[0] && byLocal.has(batch.length) && !byLocal.has(0)) {
      return batch.map((_, localIdx) => byLocal.get(localIdx + 1) || null);
    }
    return matched;
  }
  // Positional fallback when Gemini omits `index` but returns exact review count.
  if (reviews.length === batch.length) {
    return reviews.map(r => (r && typeof r === 'object' ? r : null));
  }
  return matched;
}

function evaluateReviewEntry(q, rev, { sourceTruncated = false } = {}) {
  const rule = evaluateRuleQuality(q);
  const rawChecks = rev.checks && typeof rev.checks === 'object' ? rev.checks : {};
  const checks = Object.fromEntries(
    RUBRIC_CRITERIA.map(c => [c, rawChecks[c] === undefined ? rule.checks[c] : Boolean(rawChecks[c])]),
  );
  // Deterministic Tier-1 structural failures cannot be overridden by LLM review.
  checks.single_correct = checks.single_correct && rule.checks.single_correct;
  checks.distractor_quality = checks.distractor_quality && rule.checks.distractor_quality;
  checks.clarity = checks.clarity && rule.checks.clarity;
  checks.bloom_alignment = checks.bloom_alignment && rule.checks.bloom_alignment;
  checks.skill_alignment = checks.skill_alignment && rule.checks.skill_alignment;

  const aiIssues = Array.isArray(rev.issues) ? rev.issues.map(x => String(x || '').trim()).filter(Boolean) : [];
  const issues = [...new Set([...rule.issues, ...aiIssues])];

  const insufficientSource = Boolean(sourceTruncated && !checks.grounding);
  if (insufficientSource) {
    const note = 'Ngữ cảnh nguồn bị rút gọn do vượt giới hạn; chưa đủ căn cứ để kết luận — cần giảng viên duyệt thủ công.';
    if (!issues.includes(note)) issues.push(note);
  }

  const checkRatioScore = Math.round((Object.values(checks).filter(Boolean).length / RUBRIC_CRITERIA.length) * 100);
  const rawScore = Number(rev.score);
  const score = Number.isFinite(rawScore)
    ? Math.max(0, Math.min(100, Math.min(Math.round(rawScore), checkRatioScore)))
    : checkRatioScore;

  // Strict core pass rule: grounding + single_correct + bloom_alignment + skill_alignment + score >= 75 + full source context.
  const coreOk = checks.grounding && checks.single_correct && checks.bloom_alignment && checks.skill_alignment && !insufficientSource;
  const passed = Boolean(rev.passed ?? (score >= 75)) && coreOk && score >= 75;

  return {
    score,
    passed,
    tier: 'ai_verified',
    checks,
    issues,
    repaired: Boolean(q?.quality?.repaired),
    reverified: Boolean(q?.quality?.reverified),
    source_truncated: Boolean(sourceTruncated),
    insufficient_source_context: insufficientSource,
  };
}

async function auditFlatEntries({
  entries, apiKey, model, sourceText, parts, verifyAttempts, allowRepair, signal, fetchImpl, sleep,
}) {
  const usageTotal = { prompt: 0, output: 0, total: 0 };
  let verifiedCount = 0;
  let lastError = '';
  const repairedEntries = [];
  const results = new Map();
  const partSources = Array.isArray(parts) && parts.length
    ? new Map(parts.map((p, i) => [Number(p?.index) || (i + 1), String(p?.text || '').trim()]))
    : null;

  for (let start = 0; start < entries.length; start += VERIFY_BATCH_SIZE) {
    if (start > 0) await sleep(300);
    const batch = [];
    const sources = new Map();
    const fallback = String(sourceText || '').trim();
    for (const entry of entries.slice(start, start + VERIFY_BATCH_SIZE)) {
      const segment = Number(entry.q.source_ref?.segment_index) || (entry.segIdx + 1);
      const text = partSources ? partSources.get(segment) : fallback;
      if (!text) {
        const rule = evaluateRuleQuality(entry.q);
        const checks = { ...rule.checks, grounding: false };
        const checkRatioScore = Math.round((Object.values(checks).filter(Boolean).length / RUBRIC_CRITERIA.length) * 100);
        verifiedCount += 1;
        results.set(entry.globalIdx, {
          ...entry.q,
          quality: {
            ...rule,
            score: Math.min(rule.score, checkRatioScore),
            tier: 'ai_verified',
            passed: false,
            checks,
            source_truncated: true,
            insufficient_source_context: true,
            issues: [...new Set([...rule.issues, 'Thiếu học liệu nguồn bắt buộc để rà soát ngữ nghĩa.'])],
          },
        });
        continue;
      }
      batch.push(entry);
      if (partSources) sources.set(segment, text);
    }
    if (!batch.length) continue;
    const excerpt = partSources ? [...sources].map(([id, text]) => `=== PHẦN ${id} ===\n${text}`).join('\n\n') : fallback;
    const { text: batchSource, truncated: sourceTruncated } = buildBalancedTranscriptExcerpt(excerpt, VERIFY_SOURCE_MAX_CHARS);
    const auditItems = batch.map((item, localIdx) => ({
      index: localIdx,
      question: String(item.q.question || '').slice(0, 800),
      options: (Array.isArray(item.q.options) ? item.q.options : []).map(o => String(o || '').slice(0, 400)),
      correct_answer: String(item.q.correct_answer || '').slice(0, 400),
      explanation: String(item.q.explanation || '').slice(0, 800),
      bloom_level: item.q.bloom_level,
      skill_id: item.q.skill_id,
      ...(item.q.source_ref ? { source_ref: item.q.source_ref } : {}),
    }));
    const userPrompt = `TRANSCRIPT NGUỒN:\n${batchSource}\n\nDANH SÁCH CÂU HỎI CẦN KIỂM ĐỊNH (index 0..${batch.length - 1}):\n${JSON.stringify(auditItems)}`;

    let matchedReviews = null;
    for (let attempt = 1; attempt <= verifyAttempts; attempt++) {
      try {
        const { text, usage } = await callGemini({
          apiKey, model, system: QUALITY_VERIFY_SYSTEM, user: userPrompt, signal, fetchImpl,
        });
        usageTotal.prompt += usage.prompt;
        usageTotal.output += usage.output;
        usageTotal.total += usage.total;

        let parsed;
        try {
          parsed = JSON.parse(stripFences(text));
        } catch {
          throw new GeminiError('Phản hồi rà soát AI không phải JSON hợp lệ.', { retryable: true });
        }
        const reviews = extractVerifyReviews(parsed);
        if (!reviews || !reviews.length) {
          throw new GeminiError('Phản hồi rà soát AI thiếu danh sách reviews.', { retryable: true });
        }
        const matched = matchBatchReviews(reviews, batch);
        if (!matched.some(Boolean)) {
          throw new GeminiError('Không khớp được chỉ số câu hỏi trong kết quả rà soát AI.', { retryable: true });
        }
        matchedReviews = matched;
        break;
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        lastError = (e && e.message) ? String(e.message) : String(e || 'Lỗi rà soát AI');
        if (typeof console !== 'undefined' && console.warn) {
          console.warn(`[CodeLit Quality Gate] Batch ${start + 1}-${start + batch.length} attempt ${attempt}/${verifyAttempts} failed:`, lastError);
        }
        const retryable = !(e instanceof GeminiError) || e.retryable;
        if (!retryable || attempt === verifyAttempts) break;
        await sleep(Math.max(1200 * attempt, e.retryAfterMs || 0));
      }
    }

    if (!matchedReviews) {
      batch.forEach((entry) => {
        results.set(entry.globalIdx, { ...entry.q, quality: { ...evaluateRuleQuality(entry.q), tier: 'ai_unavailable' } });
      });
      continue;
    }

    batch.forEach((entry, localIdx) => {
      const rev = matchedReviews[localIdx];
      if (!rev) {
        results.set(entry.globalIdx, { ...entry.q, quality: { ...evaluateRuleQuality(entry.q), tier: 'ai_unavailable' } });
        return;
      }
      verifiedCount += 1;
      const quality = evaluateReviewEntry(entry.q, rev, { sourceTruncated });
      let finalQ = { ...entry.q, quality };

      if (allowRepair && !quality.passed && !quality.insufficient_source_context && rev.revised_question && typeof rev.revised_question === 'object') {
        const patched = applyRevisedQuestion(finalQ, rev.revised_question);
        if (patched) {
          const pRule = evaluateRuleQuality(patched);
          if (pRule.checks.single_correct && pRule.checks.clarity) {
            // Queue for bounded 1-pass semantic re-verification instead of blindly forcing passed=true.
            finalQ = { ...patched, quality: { ...pRule, repaired: true, reverified: false, passed: false } };
            repairedEntries.push({ ...entry, q: finalQ });
          }
        }
      }
      results.set(entry.globalIdx, finalQ);
    });
  }

  return { results, repairedEntries, verifiedCount, lastError, usageTotal };
}

/**
 * Step 6 Tier-2 AI Quality Review Gate (chunked, retried, with bounded 1-pass semantic re-verification after repair).
 * Never breaks generation: falls back cleanly with explicit `ai_unavailable` status if Gemini stays unavailable.
 */
export async function verifyQuizQualityWithGemini({
  apiKey, model = DEFAULT_GEMINI_MODEL, sourceText, parts = null, content, config = null,
  verifyAttempts = 3, signal, fetchImpl = fetch, sleep = sleepDefault,
}) {
  const flat = [];
  (content?.segments || []).forEach((seg, segIdx) => {
    (seg?.quiz || []).forEach((q, qIdx) => {
      flat.push({ segIdx, qIdx, q, globalIdx: flat.length });
    });
  });
  if (!flat.length) return { content, usage: { prompt: 0, output: 0, total: 0 } };

  const firstPass = await auditFlatEntries({
    entries: flat, apiKey, model, sourceText, parts, verifyAttempts, allowRepair: true, signal, fetchImpl, sleep,
  });
  const totalUsage = { ...firstPass.usageTotal };

  flat.forEach((entry) => {
    const updated = firstPass.results.get(entry.globalIdx);
    if (updated) content.segments[entry.segIdx].quiz[entry.qIdx] = updated;
  });

  // Bounded 1-pass semantic re-verification for auto-repaired questions only.
  if (firstPass.repairedEntries.length) {
    const recheck = await auditFlatEntries({
      entries: firstPass.repairedEntries,
      apiKey, model, sourceText, parts, verifyAttempts, allowRepair: false, signal, fetchImpl, sleep,
    });
    totalUsage.prompt += recheck.usageTotal.prompt;
    totalUsage.output += recheck.usageTotal.output;
    totalUsage.total += recheck.usageTotal.total;

    firstPass.repairedEntries.forEach((entry) => {
      const rechecked = recheck.results.get(entry.globalIdx) || entry.q;
      const qmeta = { ...(rechecked.quality || evaluateRuleQuality(rechecked)) };
      qmeta.repaired = true;
      qmeta.reverified = recheck.verifiedCount > 0 && qmeta.tier === 'ai_verified';
      if (!qmeta.reverified) {
        qmeta.passed = false;
        const note = 'Câu hỏi sau khi tự sửa chưa được rà soát ngữ nghĩa lại; cần giảng viên duyệt.';
        const issues = Array.isArray(qmeta.issues) ? [...qmeta.issues] : [];
        if (!issues.includes(note)) issues.push(note);
        qmeta.issues = issues;
      }
      content.segments[entry.segIdx].quiz[entry.qIdx] = { ...rechecked, quality: qmeta };
    });
  }

  const blueprint = content.assessment_meta?.blueprint_slots || null;
  if (firstPass.verifiedCount > 0) {
    content.assessment_meta = summarizeAssessmentMeta(content.segments, config, 'ai_verified', blueprint);
  } else {
    content.assessment_meta = summarizeAssessmentMeta(content.segments, config, 'ai_unavailable', blueprint);
    if (firstPass.lastError) {
      content.assessment_meta.quality_gate_reason = firstPass.lastError.slice(0, 300);
    }
  }
  return { content, usage: totalUsage };
}

/**
 * Sinh summary + quiz. Thử tối đa `attempts` lần với lỗi mạng/5xx/429/JSON hỏng.
 * parts: kết quả groupParts(). Trả về { content, usage }.
 */
export async function generateQuiz({
  apiKey, model, parts, previous = null, feedback = '', questionCount = null, assessmentConfig = null,
  attempts = 3, onRetry = () => {}, onStage = () => {}, signal, fetchImpl, sleep = sleepDefault,
}) {
  if (!apiKey) throw new GeminiError('Chưa nhập API key.');
  if (!parts.length) throw new GeminiError('Không có nội dung để tạo quiz.');
  const cfg = normalizeAssessmentConfig(assessmentConfig ? assessmentConfig : { qualityCheck: false });
  const plannedTotal = questionCount !== null
    ? questionCount
    : parts.reduce((sum, p) => sum + ((p.end - p.start) < 30 ? 1 : 3), 0);
  const blueprint = buildBlueprint(Math.max(1, Math.min(30, plannedTotal)), cfg);
  const user = buildUserPrompt(parts, { previous, feedback, questionCount, assessmentConfig: cfg });
  let lastErr;
  const usageTotal = { prompt: 0, output: 0, total: 0 };
  for (let n = 1; n <= attempts; n++) {
    try {
      const { text, usage } = await callGemini({ apiKey, model, system: SYSTEM_PROMPT, user, signal, fetchImpl });
      usageTotal.prompt += usage.prompt;
      usageTotal.output += usage.output;
      usageTotal.total += usage.total;
      let obj;
      try { obj = JSON.parse(stripFences(text)); }
      catch { throw new GeminiError('Gemini trả về JSON không hợp lệ.', { retryable: true }); }
      const errs = validateContent(obj, parts.length);
      if (questionCount !== null && !errs.length &&
          obj.segments.reduce((total, segment) => total + segment.quiz.length, 0) !== questionCount) {
        errs.push(`Cần đúng ${questionCount} câu hỏi.`);
      }
      if (errs.length) throw new GeminiError('Kết quả không đúng cấu trúc: ' + errs.slice(0, 3).join('; '), { retryable: true });
      let finalContent = enrichContentWithBlueprint(applyKnownTimes(obj, parts), blueprint, cfg, 'rule_checked');
      if (cfg.qualityCheck) {
        onStage('Đang kiểm định chất lượng câu hỏi (Rubric 6 tiêu chí)');
        const sourceText = parts.map(p => p.text).join('\n\n');
        const verified = await verifyQuizQualityWithGemini({
          apiKey, model, sourceText, parts, content: finalContent, config: cfg, signal, fetchImpl, sleep,
        });
        finalContent = verified.content;
        usageTotal.prompt += verified.usage.prompt;
        usageTotal.output += verified.usage.output;
        usageTotal.total += verified.usage.total;
      }
      return { content: balanceQuestionOptions(finalContent), usage: usageTotal };
    } catch (e) {
      if (e && e.name === 'AbortError') throw e;
      lastErr = e;
      if (!(e instanceof GeminiError) || !e.retryable || n === attempts) throw e;
      onRetry(n, e);
      await sleep(Math.max(1000 * n, e.retryAfterMs || 0));
    }
  }
  throw lastErr;
}

export function balanceQuestionOptions(content) {
  function shuffle(values) {
    for (let index = values.length - 1; index > 0; index--) {
      const random = Math.floor(Math.random() * (index + 1));
      [values[index], values[random]] = [values[random], values[index]];
    }
    return values;
  }

  const questions = content.segments.flatMap(segment => segment.quiz || []);
  const slots = shuffle([0, 1, 2, 3]);
  const positions = shuffle(Array.from({ length: questions.length }, (_, index) => slots[index % 4]));
  questions.forEach((question, index) => {
    const correct = question.options.findIndex(option => option.trim() === question.correct_answer.trim());
    if (correct < 0) return;
    const order = shuffle([0, 1, 2, 3].filter(option => option !== correct));
    order.splice(positions[index], 0, correct);
    question.options = order.map(option => question.options[option]);
    if (Array.isArray(question.option_explanations)) {
      question.option_explanations = order.map(option => question.option_explanations[option] ?? '');
    }
  });
  return content;
}
