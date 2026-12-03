import { DEFAULT_GEMINI_MODEL } from './config.js';
import { callGemini } from './gemini.js';
import { applyKnownTimes } from './segmenter.js';

const SYSTEM_PROMPT = `Bạn là chuyên gia thiết kế bài giảng vi mô bằng tiếng Việt.
Từ transcript được chia sẵn thành các phần, hãy tạo một bài giảng tự học có cấu trúc JSON.
Chỉ sử dụng thông tin trong transcript, không bịa thêm kiến thức.
Mỗi phần phải có lesson.title, lesson.teaching_text, lesson.key_takeaways và lesson.examples.
Mỗi phần phải có ít nhất một bài tập trong exercises, gồm instruction, expected_answer và solution.
Có thể thêm quiz ôn tập với 4 lựa chọn nếu nội dung phù hợp.
summary.short_summary dài 2-3 câu; summary.main_points gồm 3-7 ý chính.
Trả về đúng JSON, không có markdown bên ngoài:
{"output_type":"lecture","summary":{"short_summary":"...","main_points":["..."]},"segments":[{"segment_index":1,"segment_summary":"...","lesson":{"title":"...","teaching_text":"...","key_takeaways":["..."],"examples":[{"title":"...","explanation":"..."}]},"exercises":[{"instruction":"...","expected_answer":"...","solution":"..."}],"quiz":[{"question":"...","options":["...","...","...","..."],"correct_answer":"...","explanation":"...","option_explanations":["...","...","...","..."]}]}]}`;

const LECTURE_RULES = `Important generation rules:
- Exercises are mandatory, but they must be specific and useful. Write a clear task, a concrete expected answer, and a detailed solution. The solution should explain the reasoning step by step, connect the answer to the transcript, mention important assumptions or common mistakes, and be several sentences long when the topic requires it. Do not use a one-sentence restatement as the solution.
- Multiple-choice review questions are optional. Decide whether they add value for the topic. You may return zero, one, or several questions; do not force a question into every segment and do not create generic questions just to fill the schema. If included, every question must be grounded in the transcript and have exactly four options.
- Use the exact correct option text as correct_answer. In option_explanations, give a concise reason for each option in the same order as options, explaining why that choice is correct or what makes it incorrect. Base each reason on the transcript.
- Never add a quiz field when no suitable review question can be derived from the transcript.`;

const stripFences = text => text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
const hasText = value => typeof value === 'string' && value.trim() !== '';
const textList = values => Array.isArray(values) && values.length > 0 && values.every(hasText);

function validateLecture(content, partCount) {
  const errors = [];
  if (!content || content.output_type !== 'lecture') errors.push('output_type');
  if (!hasText(content?.summary?.short_summary)) errors.push('summary.short_summary');
  if (!textList(content?.summary?.main_points)) errors.push('summary.main_points');
  const segments = content?.segments;
  if (!Array.isArray(segments) || segments.length !== partCount) return [...errors, 'segments'];
  segments.forEach((segment, index) => {
    const prefix = `segments[${index}]`;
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

function buildPrompt(parts, {previous = null, feedback = ''} = {}) {
  const source = parts.map(part => `=== PHẦN ${part.index} ===\n${part.text}`).join('\n\n');
  let prompt = `Có ${parts.length} phần transcript. Hãy tạo đúng ${parts.length} segment theo đúng thứ tự.\n\n${source}`;
  if (previous) prompt += `\n\n=== BẢN TRƯỚC CẦN CHỈNH SỬA ===\n${JSON.stringify(previous)}\n\n=== PHẢN HỒI ===\n${String(feedback).slice(0, 2000)}`;
  else if (feedback) prompt += `\n\nYÊU CẦU THÊM:\n${String(feedback).slice(0, 2000)}`;
  return prompt;
}

export async function generateLecture({
  apiKey, model = DEFAULT_GEMINI_MODEL, parts, previous = null, feedback = '', attempts = 3,
  onRetry = () => {}, signal, fetchImpl, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
}) {
  if (!apiKey) throw new Error('Chưa nhập API key.');
  if (!parts?.length) throw new Error('Không có nội dung để tạo bài giảng.');
  const user = buildPrompt(parts, {previous, feedback});
  const usageTotal = {prompt: 0, output: 0, total: 0};
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await callGemini({apiKey, model, system: `${SYSTEM_PROMPT}\n${LECTURE_RULES}`, user, signal, fetchImpl});
      usageTotal.prompt += response.usage.prompt;
      usageTotal.output += response.usage.output;
      usageTotal.total += response.usage.total;
      let content;
      try { content = JSON.parse(stripFences(response.text)); }
      catch { throw new Error('Gemini trả về JSON không hợp lệ.'); }
      const errors = validateLecture(content, parts.length);
      if (errors.length) throw new Error('Kết quả bài giảng không hợp lệ: ' + errors.slice(0, 3).join('; '));
      return {content: applyKnownTimes(content, parts), usage: usageTotal};
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      lastError = error;
      if (attempt === attempts) throw error;
      onRetry(attempt, error);
      await sleep(1000 * attempt);
    }
  }
  throw lastError;
}
