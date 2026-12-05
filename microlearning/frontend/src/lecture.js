import { DEFAULT_GEMINI_MODEL } from './config.js';
import { balanceQuestionOptions, callGemini, verifyQuizQualityWithGemini } from './gemini.js';
import { applyKnownTimes } from './segmenter.js';
import { validateContent } from './validator.js';
import {
  buildBlueprint,
  enrichContentWithBlueprint,
  formatBlueprintPrompt,
  normalizeAssessmentConfig,
} from './assessment_framework.js';

const SYSTEM_PROMPT = `Bạn là chuyên gia thiết kế bài giảng vi mô bằng tiếng Việt.
Từ transcript được chia sẵn thành các phần, hãy tạo một bài giảng tự học có cấu trúc JSON.
Chỉ sử dụng thông tin trong transcript, không bịa thêm kiến thức.
Mỗi phần phải có lesson.title, lesson.teaching_text, lesson.key_takeaways và lesson.examples.
Mỗi phần phải có ít nhất một bài tập trong exercises, gồm instruction, expected_answer và solution.
Số câu hỏi ôn tập cho mỗi phần theo yêu cầu. Mỗi câu có 4 lựa chọn khác nhau và gắn nhãn khung CodeLit (bloom_level và skill_id).
summary.short_summary dài 2-3 câu; summary.main_points gồm 3-7 ý chính.
Trả về đúng JSON, không có markdown bên ngoài:
{"output_type":"lecture","summary":{"short_summary":"...","main_points":["..."]},"segments":[{"segment_index":1,"segment_summary":"...","lesson":{"title":"...","teaching_text":"...","key_takeaways":["..."],"examples":[{"title":"...","explanation":"..."}]},"exercises":[{"instruction":"...","expected_answer":"...","solution":"..."}],"quiz":[{"question":"...","options":["...","...","...","..."],"correct_answer":"...","explanation":"...","option_explanations":["...","...","...","..."],"bloom_level":"understand","skill_id":"S3","cognitive_rationale":"..."}]}]}`;

const LECTURE_RULES = `Important generation rules:
- Exercises are mandatory, but they must be specific and useful. Write a clear task, a concrete expected answer, and a detailed solution. The solution should explain the reasoning step by step, connect the answer to the transcript, mention important assumptions or common mistakes, and be several sentences long when the topic requires it. Do not use a one-sentence restatement as the solution.
- Multiple-choice review questions should evaluate deep comprehension across Revised Bloom's Taxonomy ("remember"|"understand"|"apply"|"analyze"|"evaluate"|"create") and the 9 comprehension skills ("S1".."S9"). Every review question must be grounded in the transcript, have exactly 4 distinct options, avoid "All/None of the above", and include "bloom_level", "skill_id", and "cognitive_rationale".
- Use the exact correct option text as correct_answer. In option_explanations, give a concise reason for each option in the same order as options, explaining why that choice is correct or what makes it incorrect. Base each reason on the transcript.
- Never add filler questions when no suitable review question can be derived from the transcript.`;

const stripFences = text => text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
const hasText = value => typeof value === 'string' && value.trim() !== '';
const textList = values => Array.isArray(values) && values.length > 0 && values.every(hasText);

function validateLecture(content, questionPlan) {
  const errors = validateContent(content, questionPlan.length);
  if (!content || content.output_type !== 'lecture') errors.push('output_type');
  if (!hasText(content?.summary?.short_summary)) errors.push('summary.short_summary');
  if (!textList(content?.summary?.main_points)) errors.push('summary.main_points');
  const segments = content?.segments;
  if (!Array.isArray(segments) || segments.length !== questionPlan.length || segments.some(segment => !segment)) return errors;
  segments.forEach((segment, index) => {
    const prefix = `segments[${index}]`;
    if (segment.quiz?.length !== questionPlan[index]) errors.push(`${prefix}.quiz cần đúng ${questionPlan[index]} câu`);
    if (!hasText(segment?.segment_summary)) errors.push(`${prefix}.segment_summary`);
    if (!hasText(segment?.lesson?.title) || !hasText(segment?.lesson?.teaching_text)) errors.push(`${prefix}.lesson`);
    if (!textList(segment?.lesson?.key_takeaways)) errors.push(`${prefix}.lesson.key_takeaways`);
    if (!Array.isArray(segment?.exercises) || !segment.exercises.length) {
      errors.push(`${prefix}.exercises`);
      return;
    }
    segment.exercises.forEach((exercise, j) => {
      if (!hasText(exercise?.instruction) || !hasText(exercise?.expected_answer) || !hasText(exercise?.solution)) {
        errors.push(`${prefix}.exercises[${j}]`);
      }
    });
  });
  return errors;
}

function buildPrompt(parts, { previous, feedback, blueprint, questionPlan, correction }) {
  const source = parts.map(part => `=== PHẦN ${part.index} ===\n${part.text}`).join('\n\n');
  let prompt = `Có ${parts.length} phần transcript. Hãy tạo đúng ${parts.length} segment theo đúng thứ tự.\n\n${source}`;
  prompt += `\n\nSố câu hỏi bắt buộc theo thứ tự các phần: ${questionPlan.join(', ')}.`;
  if (blueprint.length) prompt += `\n\n${formatBlueprintPrompt(blueprint)}`;
  if (previous) prompt += `\n\n=== BẢN TRƯỚC CẦN CHỈNH SỬA ===\n${JSON.stringify(previous)}\n\n=== PHẢN HỒI ===\n${String(feedback).slice(0, 2000)}`;
  else if (feedback) prompt += `\n\nYÊU CẦU THÊM:\n${String(feedback).slice(0, 2000)}`;
  if (correction) prompt += `\n\nCần sửa lỗi cấu trúc lần trước: ${correction}`;
  return prompt;
}

export async function generateLecture({
  apiKey, model = DEFAULT_GEMINI_MODEL, parts, previous = null, feedback = '', assessmentConfig = null,
  attempts = 3, onRetry = () => {}, onStage = () => {}, signal, fetchImpl,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  if (!apiKey) throw new Error('Chưa nhập API key.');
  if (!parts?.length) throw new Error('Không có nội dung để tạo bài giảng.');
  const cfg = normalizeAssessmentConfig(assessmentConfig ? assessmentConfig : { qualityCheck: false });
  const extraQuestions = Math.max(0, Math.min(parts.length, 30 - parts.length));
  const questionPlan = parts.map((_, index) => index < extraQuestions ? 2 : 1);
  const blueprint = buildBlueprint(parts.length + extraQuestions, cfg);
  const usageTotal = { prompt: 0, output: 0, total: 0 };
  let lastError;
  let correction = '';
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const user = buildPrompt(parts, { previous, feedback, blueprint, questionPlan, correction });
      const response = await callGemini({ apiKey, model, system: `${SYSTEM_PROMPT}\n${LECTURE_RULES}`, user, signal, fetchImpl });
      usageTotal.prompt += response.usage.prompt;
      usageTotal.output += response.usage.output;
      usageTotal.total += response.usage.total;
      let content;
      try { content = JSON.parse(stripFences(response.text)); }
      catch { throw new Error('Gemini trả về JSON không hợp lệ.'); }
      const errors = validateLecture(content, questionPlan);
      correction = errors.slice(0, 3).join('; ');
      if (errors.length) throw new Error('Kết quả bài giảng không hợp lệ: ' + errors.slice(0, 3).join('; '));
      let finalContent = enrichContentWithBlueprint(applyKnownTimes(content, parts), blueprint, cfg, 'rule_checked');
      if (cfg.qualityCheck && finalContent.segments.some(s => Array.isArray(s.quiz) && s.quiz.length)) {
        onStage('Đang kiểm định chất lượng câu hỏi ôn tập (Rubric 6 tiêu chí)');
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
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      lastError = error;
      if (attempt === attempts || error.retryable === false) throw error;
      onRetry(attempt, error);
      await sleep(Math.max(1000 * attempt, error.retryAfterMs || 0));
    }
  }
  throw lastError;
}
