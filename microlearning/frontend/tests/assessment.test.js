import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BLOOM_LEVELS,
  COMPREHENSION_SKILLS,
  buildBlueprint,
  evaluateRuleQuality,
  normalizeAssessmentConfig,
  normalizeBloom,
  normalizeSkill,
  summarizeAssessmentMeta,
} from '../src/assessment_framework.js';
import { balanceQuestionOptions, generateQuiz, verifyQuizQualityWithGemini } from '../src/gemini.js';
import { generateLecture } from '../src/lecture.js';
import { validateContent } from '../src/validator.js';

const countFixture = {
  question: 'What does a stub return?',
  options: ['Predefined data', 'Live network data', 'A course grade', 'A browser cookie'],
  correct_answer: 'Predefined data',
  explanation: 'The course defines a stub as a dependency with predefined responses.',
  option_explanations: ['Predefined data', 'Live network data', 'A course grade', 'A browser cookie'],
  bloom_level: 'remember', skill_id: 'S1',
};

function geminiResponse(value) {
  return {ok: true, json: async () => ({candidates: [{finishReason: 'STOP', content: {parts: [{text: JSON.stringify(value)}]}}]})};
}

test('T05 counts an unfilled slot, a failed question and a rule-only question as unmet', () => {
  const plan = [1, 2, 3].map(slot => ({slot, bloom_level: 'remember', skill_id: 'S1'}));
  const quiz = [
    {...countFixture, requested_slot: 2, quality: {tier: 'ai_verified', passed: false}},
    {...countFixture, requested_slot: 3, quality: {tier: 'rule_checked', passed: true}},
  ];
  const coverage = summarizeAssessmentMeta([{quiz}], null, 'ai_verified', plan).blueprint_coverage;
  assert.equal(coverage.requested_total, 3);
  assert.equal(coverage.matched_target, 0);
  assert.deepEqual(coverage.unmet_targets.map(target => target.reason), ['missing_question', 'not_passed', 'unverified']);
});

test('T06 a verified B5/S8 repair keeps the original B6/S9 target unmet', async () => {
  const checks = Object.fromEntries(['grounding', 'single_correct', 'clarity', 'distractor_quality', 'bloom_alignment', 'skill_alignment'].map(key => [key, true]));
  const original = {...countFixture, bloom_level: 'create', skill_id: 'S9', requested_slot: 1,
    requested_bloom_level: 'create', requested_skill_id: 'S9'};
  const revised = {...countFixture, bloom_level: 'evaluate', skill_id: 'S8'};
  const responses = [
    {reviews: [{index: 0, checks: {...checks, bloom_alignment: false}, score: 80, passed: false, revised_question: revised}]},
    {reviews: [{index: 0, checks, score: 100, passed: true}]},
  ];
  const result = await verifyQuizQualityWithGemini({apiKey: 'mock', sourceText: 'A stub returns predefined data to make offline tests repeatable.',
    content: {segments: [{quiz: [original]}], assessment_meta: {blueprint_slots: [{slot: 1, bloom_level: 'create', skill_id: 'S9'}]}},
    fetchImpl: async () => geminiResponse(responses.shift()), sleep: async () => {}});
  const q = result.content.segments[0].quiz[0];
  assert.equal(q.quality.passed, true);
  assert.equal(q.quality.reverified, true);
  assert.equal(q.skill_id, 'S8');
  assert.equal(q.requested_skill_id, 'S9');
  assert.equal(result.content.assessment_meta.skill_counts.S8, 1);
  assert.equal(result.content.assessment_meta.blueprint_coverage.matched_target, 0);
  assert.equal(result.content.assessment_meta.blueprint_coverage.unmet_targets[0].reason, 'label_mismatch');
});

test('option balancing distributes correct answers and preserves all option feedback', () => {
  const quiz = Array.from({length: 10}, () => structuredClone(countFixture));
  balanceQuestionOptions({segments: [{quiz}]});
  const counts = [0, 0, 0, 0];
  for (const question of quiz) {
    counts[question.options.indexOf(question.correct_answer)]++;
    assert.deepEqual(question.option_explanations, question.options);
  }
  assert.deepEqual(counts.sort(), [2, 2, 3, 3]);
});

test('lecture generation retries a short response before accepting two review questions per section', async () => {
  const part = {index: 1, start: 0, end: 60, text: 'A stub returns predefined data.'};
  const lecture = {
    output_type: 'lecture', summary: {short_summary: 'Test doubles', main_points: ['Stubs']},
    segments: [{segment_summary: 'A stub returns predefined data.', lesson: {title: 'Stubs', teaching_text: part.text, key_takeaways: [part.text]},
      exercises: [{instruction: 'Design a stub.', expected_answer: 'Return a fixed value.', solution: part.text}], quiz: [countFixture]}],
  };
  const fixed = structuredClone(lecture);
  fixed.segments[0].quiz.push({...countFixture, question: 'Which result would a stub supply?'});
  const responses = [lecture, fixed];
  const result = await generateLecture({apiKey: 'mock', parts: [part], fetchImpl: async () => geminiResponse(responses.shift()), sleep: async () => {}});
  assert.equal(responses.length, 0);
  assert.equal(result.content.segments[0].quiz.length, 2);
});

test('a mixed audit validates each source independently and reserves the create label for manual review', async () => {
  const checks = Object.fromEntries(['grounding', 'single_correct', 'clarity', 'distractor_quality', 'bloom_alignment', 'skill_alignment'].map(key => [key, true]));
  const result = await verifyQuizQualityWithGemini({
    apiKey: 'mock', sourceText: 'A stub returns predefined data.', parts: [{index: 1, text: 'A stub returns predefined data.'}, {index: 2, text: ''}],
    content: {segments: [{quiz: [{...countFixture, bloom_level: 'create', skill_id: 'S9', source_ref: {segment_index: 1}}]},
      {quiz: [{...countFixture, source_ref: {segment_index: 2}}]}]},
    fetchImpl: async (_url, init) => {
      const prompt = JSON.parse(init.body).contents[0].parts[0].text;
      assert.match(prompt, /index 0\.\.0/);
      return geminiResponse({reviews: [{index: 0, checks, score: 100, passed: true}]});
    },
    sleep: async () => {},
  });
  assert.equal(result.content.segments[0].quiz[0].quality.checks.bloom_alignment, false);
  assert.equal(result.content.segments[1].quiz[0].quality.insufficient_source_context, true);
});

test('framework defines exactly 6 Bloom levels and 9 comprehension skills', () => {
  assert.equal(BLOOM_LEVELS.length, 6);
  assert.equal(COMPREHENSION_SKILLS.length, 9);
  assert.equal(normalizeBloom('B5'), 'evaluate');
  assert.equal(normalizeBloom('Đánh giá'), 'evaluate');
  assert.equal(normalizeSkill('s8'), 'S8');
});

test('blueprints enforce higher_order and adaptive weak skill constraints', () => {
  const ho = buildBlueprint(6, normalizeAssessmentConfig({ preset: 'higher_order' }));
  assert.equal(ho.length, 6);
  assert.ok(ho.every(s => ['apply', 'analyze', 'evaluate', 'create'].includes(s.bloomLevel)));
  assert.ok(ho.every(s => ['S5', 'S6', 'S7', 'S8', 'S9'].includes(s.skillId)));

  const adaptive = buildBlueprint(6, normalizeAssessmentConfig({ preset: 'adaptive', weakSkills: ['S7', 'S8'] }));
  const targeted = adaptive.filter(s => ['S7', 'S8'].includes(s.skillId));
  assert.ok(targeted.length >= 4);
});

test('tier-1 rule check detects lazy distractors and validator accepts backward-compatible items', () => {
  const q = {
    question: 'Kỹ thuật chia tập train và validation có tác dụng chính là gì?',
    options: ['Đánh giá khả năng tổng quát hóa', 'Tăng tốc độ đọc đĩa', 'Giảm kích thước tệp nguồn', 'Tất cả đều đúng'],
    correct_answer: 'Đánh giá khả năng tổng quát hóa',
    explanation: 'Tập validation giúp theo dõi quá khớp và chọn siêu tham số phù hợp.',
    bloom_level: 'understand',
    skill_id: 'S3',
  };
  const quality = evaluateRuleQuality(q);
  assert.equal(quality.checks.distractor_quality, false);
  assert.ok(quality.issues.some(i => i.includes('Tất cả đều đúng')));

  const legacy = {
    summary: { short_summary: 'Tóm tắt', main_points: ['Ý 1'] },
    segments: [{
      segment_summary: 'Phần 1',
      quiz: [{ question: 'Câu hỏi cũ?', options: ['A', 'B', 'C', 'D'], correct_answer: 'A', explanation: 'Giải thích' }],
    }],
  };
  assert.deepEqual(validateContent(legacy, 1), []);
  const invalidTag = structuredClone(legacy);
  invalidTag.segments[0].quiz[0].skill_id = 'S99';
  assert.ok(validateContent(invalidTag, 1).some(e => e.includes('skill_id')));
});

test('tier-2 AI quality gate audits and auto-repairs failed Audio/Record questions', async () => {
  const parts = [{ index: 1, start: 0, end: 60, text: 'Overfitting là hiện tượng mô hình học quá sát dữ liệu huấn luyện.' }];
  const generatedRaw = {
    summary: { short_summary: 'Tóm tắt', main_points: ['Overfitting'] },
    segments: [{
      segment_index: 1,
      segment_summary: 'Giải thích overfitting',
      quiz: [{
        question: 'Overfitting là gì?',
        options: ['Học quá sát tập train', 'Dữ liệu nhỏ', 'Tất cả đều đúng', 'Không có đáp án nào đúng'],
        correct_answer: 'Học quá sát tập train',
        explanation: 'Mô hình khớp quá sát tập huấn luyện nên kém tổng quát.',
        bloom_level: 'remember',
        skill_id: 'S1',
      }],
    }],
  };
  const reviewRaw = {
    reviews: [{
      index: 0,
      score: 50,
      passed: false,
      checks: { grounding: true, single_correct: true, distractor_quality: false, clarity: true, bloom_alignment: true, skill_alignment: true },
      issues: ['Dùng phương án Tất cả đều đúng / Không có đáp án nào đúng.'],
      revised_question: {
        question: 'Hiện tượng overfitting xảy ra khi mô hình học máy có biểu hiện nào sau đây?',
        options: [
          'Khớp quá sát dữ liệu huấn luyện nên dự đoán kém trên dữ liệu mới',
          'Quá đơn giản nên không nắm được xu hướng cơ bản trên tập huấn luyện',
          'Tập kiểm thử chứa nhiều đặc trưng hơn tập huấn luyện ban đầu',
          'Hàm mất mát giảm đều trên cả tập huấn luyện và tập kiểm thử',
        ],
        correct_answer: 'Khớp quá sát dữ liệu huấn luyện nên dự đoán kém trên dữ liệu mới',
        explanation: 'Overfitting làm mô hình học cả nhiễu của tập train và giảm độ chính xác khi tổng quát hóa.',
        option_explanations: ['Đúng theo bài giảng.', 'Đây là underfitting.', 'Không liên quan overfitting.', 'Đây là trạng thái huấn luyện tốt.'],
        bloom_level: 'understand',
        skill_id: 'S3',
      },
    }],
  };
  const recheckRaw = {
    reviews: [{
      index: 0,
      score: 100,
      passed: true,
      checks: { grounding: true, single_correct: true, distractor_quality: true, clarity: true, bloom_alignment: true, skill_alignment: true },
      issues: [],
      revised_question: null,
    }],
  };
  const responses = [generatedRaw, reviewRaw, recheckRaw];
  let idx = 0;
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(responses[idx++]) }] } }],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 15, totalTokenCount: 35 },
    }),
  });

  const res = await generateQuiz({
    apiKey: 'DUMMY-KEY',
    parts,
    questionCount: 1,
    assessmentConfig: { preset: 'balanced', qualityCheck: true },
    fetchImpl,
    sleep: async () => {},
  });
  assert.equal(idx, 3); // 1 generate + 1 initial audit + 1 bounded semantic re-verification after repair
  assert.equal(res.content.assessment_meta.quality_gate, 'ai_verified');
  assert.equal(res.content.assessment_meta.quality_summary.repaired, 1);
  assert.equal(res.content.segments[0].quiz[0].quality.passed, true);
  assert.equal(res.content.segments[0].quiz[0].quality.repaired, true);
  assert.equal(res.content.segments[0].quiz[0].quality.reverified, true);
  assert.ok(!res.content.segments[0].quiz[0].options.includes('Tất cả đều đúng'));
  assert.ok(res.content.segments[0].quiz[0].source_ref && res.content.segments[0].quiz[0].requested_bloom_level);
});

test('strict core pass rule rejects bloom/skill misalignment even when score is 83%', async () => {
  const parts = [{ index: 1, start: 0, end: 60, text: 'Static scope xác định phạm vi biến theo cấu trúc lồng nhau của mã nguồn.' }];
  const generatedRaw = {
    summary: { short_summary: 'Tóm tắt', main_points: ['Static scope'] },
    segments: [{
      segment_index: 1,
      segment_summary: 'Giải thích static scope',
      quiz: [{
        question: 'Static scope xác định phạm vi hiệu lực của biến dựa trên yếu tố nào?',
        options: ['Cấu trúc lồng nhau của mã nguồn', 'Chuỗi gọi hàm lúc thực thi', 'Dung lượng bộ nhớ đệm CPU', 'Thứ tự tải tệp cấu hình'],
        correct_answer: 'Cấu trúc lồng nhau của mã nguồn',
        explanation: 'Static scope dựa vào cấu trúc từ vựng lồng nhau trong mã nguồn.',
        bloom_level: 'evaluate',
        skill_id: 'S8',
      }],
    }],
  };
  const misalignedReview = {
    reviews: [{
      index: 0,
      score: 90, // Inflated LLM score despite bloom_alignment=false
      passed: true, // LLM incorrectly tried to pass it
      checks: { grounding: true, single_correct: true, distractor_quality: true, clarity: true, bloom_alignment: false, skill_alignment: true },
      issues: ['Câu hỏi chỉ kiểm tra mức Nhớ/Hiểu, không phải bậc Đánh giá (B5).'],
      revised_question: null,
    }],
  };
  const responses = [generatedRaw, misalignedReview];
  let idx = 0;
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(responses[idx++]) }] } }],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 15, totalTokenCount: 35 },
    }),
  });
  const res = await generateQuiz({
    apiKey: 'DUMMY-KEY',
    parts,
    questionCount: 1,
    assessmentConfig: { preset: 'higher_order', qualityCheck: true },
    fetchImpl,
    sleep: async () => {},
  });
  const qual = res.content.segments[0].quiz[0].quality;
  assert.equal(qual.passed, false);
  assert.ok(qual.score <= 83);
});

test('tier-2 AI verifier retries past transient 503/429 and batches 10 questions cleanly', async () => {
  const parts = [
    { index: 1, start: 0, end: 240, text: 'Phần 1 về Name và Binding trong ngôn ngữ lập trình. '.repeat(200) },
    { index: 2, start: 240, end: 480, text: 'Phần 2 về Static Scope và Dynamic Scope cuối bài giảng. '.repeat(200) },
  ];
  const makeQ = (i) => ({
    question: `Câu hỏi kiểm tra số ${i + 1} về kiến thức trong bài giảng?`,
    options: [`Đáp án đúng ${i + 1}`, `Nhiễu A ${i + 1}`, `Nhiễu B ${i + 1}`, `Nhiễu C ${i + 1}`],
    correct_answer: `Đáp án đúng ${i + 1}`,
    explanation: `Giải thích chi tiết cho câu hỏi số ${i + 1} theo nội dung bài giảng.`,
    bloom_level: ['remember', 'remember', 'understand', 'understand', 'apply', 'analyze', 'analyze', 'evaluate'][i % 8],
    skill_id: `S${(i % 8) + 1}`,
  });
  const generatedRaw = {
    summary: { short_summary: 'Tóm tắt 2 phần', main_points: ['Name/Binding', 'Scope'] },
    segments: [
      { segment_index: 1, segment_summary: 'Phần 1', quiz: Array.from({ length: 5 }, (_, i) => makeQ(i)) },
      { segment_index: 2, segment_summary: 'Phần 2', quiz: Array.from({ length: 5 }, (_, i) => makeQ(i + 5)) },
    ],
  };
  const makeRevBatch = (n, oneBased = false) => Array.from({ length: n }, (_, i) => ({
    index: oneBased ? String(i + 1) : i,
    score: 95,
    passed: true,
    checks: { grounding: true, single_correct: true, distractor_quality: true, clarity: true, bloom_alignment: true, skill_alignment: true },
    issues: [],
    revised_question: null,
  }));

  const okJson = (payload) => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(payload) }] } }],
      usageMetadata: { promptTokenCount: 25, candidatesTokenCount: 20, totalTokenCount: 45 },
    }),
  });
  const fail503 = { ok: false, status: 503, json: async () => ({ error: { message: 'High demand' } }) };

  // Call 1: generateQuiz; Call 2: batch 1 (6Q) hits 503; Call 3: batch 1 succeeds (bare array + 1-based string index);
  // Call 4: batch 2 (4Q) succeeds; ensure transcript prompt retains BOTH Segment 1 AND Segment 2!
  const seq = [okJson(generatedRaw), fail503, okJson(makeRevBatch(6, true)), okJson({ reviews: makeRevBatch(4, false) })];
  const verifyPrompts = [];
  let callIdx = 0;
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    if (callIdx >= 1) verifyPrompts.push(body.contents[0].parts[0].text);
    return seq[callIdx++];
  };

  const res = await generateQuiz({
    apiKey: 'DUMMY-KEY',
    parts,
    questionCount: 10,
    assessmentConfig: {
      preset: 'custom',
      bloomLevels: ['remember', 'understand', 'apply', 'analyze', 'evaluate', 'create'],
      skillIds: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'S9'],
      qualityCheck: true,
    },
    fetchImpl,
    sleep: async () => {},
  });
  assert.equal(callIdx, 4);
  assert.equal(res.content.assessment_meta.quality_gate, 'ai_verified');
  assert.equal(res.content.assessment_meta.quality_summary.total, 10);
  assert.equal(res.content.assessment_meta.quality_summary.passed, 10);
  // Batch 1 (Q0..Q5: Seg 1 + Seg 2) gets both segments; Batch 2 (Q6..Q9: Seg 2 only) gets targeted Seg 2 source!
  assert.ok(verifyPrompts[0].includes('Phần 1 về Name') && verifyPrompts[0].includes('Phần 2 về Static Scope'));
  assert.ok(verifyPrompts[verifyPrompts.length - 1].includes('Phần 2 về Static Scope'));
});

test('tier-2 AI verifier reports ai_unavailable instead of rule_checked if all retries fail', async () => {
  const parts = [{ index: 1, start: 0, end: 60, text: 'Nội dung về kiểm thử phần mềm.' }];
  const generatedRaw = {
    summary: { short_summary: 'Tóm tắt', main_points: ['Kiểm thử'] },
    segments: [{
      segment_index: 1,
      segment_summary: 'Kiểm thử',
      quiz: [{
        question: 'Mục đích chính của kiểm thử đơn vị trong phát triển phần mềm là gì?',
        options: ['Xác minh từng hàm độc lập', 'Thay thế hoàn toàn thiết kế', 'Loại bỏ biên dịch mã nguồn', 'Tăng dung lượng bộ nhớ'],
        correct_answer: 'Xác minh từng hàm độc lập',
        explanation: 'Unit test kiểm tra từng đơn vị mã riêng lẻ để phát hiện lỗi sớm.',
        bloom_level: 'understand',
        skill_id: 'S3',
      }],
    }],
  };
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    if (calls === 1) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(generatedRaw) }] } }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
        }),
      };
    }
    return { ok: false, status: 503, json: async () => ({ error: { message: 'Service unavailable' } }) };
  };
  const res = await generateQuiz({
    apiKey: 'DUMMY-KEY',
    parts,
    questionCount: 1,
    assessmentConfig: { preset: 'balanced', qualityCheck: true },
    fetchImpl,
    sleep: async () => {},
  });
  assert.equal(calls, 4); // 1 generate + 3 verify attempts
  assert.equal(res.content.assessment_meta.quality_gate, 'ai_unavailable');
  assert.ok(res.content.assessment_meta.quality_gate_reason.includes('503'));
  assert.equal(res.content.segments[0].quiz[0].quality.tier, 'ai_unavailable');
  assert.equal(res.content.assessment_meta.blueprint_coverage.matched_target, 0);
  assert.equal(res.content.assessment_meta.blueprint_coverage.unmet_count, 1);
});

test('REVIEW_3 T02: empty required source forces insufficient_source_context & passed=false independently of LLM', async () => {
  const parts = [{ index: 1, start: 0, end: 10, text: '   ' }];
  const generatedRaw = {
    summary: { short_summary: 'Tóm tắt', main_points: ['Ý 1'] },
    segments: [{
      segment_index: 1,
      segment_summary: 'Phần 1',
      quiz: [{
        question: 'Câu hỏi kiểm tra khi nguồn rỗng hoàn toàn?',
        options: ['A1', 'B2', 'C3', 'D4'],
        correct_answer: 'A1',
        explanation: 'Giải thích cho câu hỏi khi nguồn rỗng.',
        bloom_level: 'understand',
        skill_id: 'S3',
      }],
    }],
  };
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(calls === 1 ? generatedRaw : { reviews: [{ index: 0, score: 100, passed: true, checks: { grounding: true, single_correct: true, distractor_quality: true, clarity: true, bloom_alignment: true, skill_alignment: true }, issues: [] }] }) }] } }],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
      }),
    };
  };
  const res = await generateQuiz({
    apiKey: 'DUMMY-KEY',
    parts,
    questionCount: 1,
    assessmentConfig: { preset: 'balanced', qualityCheck: true },
    fetchImpl,
    sleep: async () => {},
  });
  const q0 = res.content.segments[0].quiz[0];
  assert.equal(calls, 1); // Did NOT trust LLM grounding=true on empty source!
  assert.equal(q0.quality.insufficient_source_context, true);
  assert.equal(q0.quality.passed, false);
  assert.equal(q0.quality.checks.grounding, false);
});

test('REVIEW_2 scenarios: failed recheck stays unpassed, label mismatch tracked in blueprint_coverage, and truncated source marks insufficient_source_context', async () => {
  // Scenario 2 & 5: Blueprint asks for B4/S6 (higher_order/custom), repair reclassifies to B1/S1 and recheck still fails!
  const parts = [{ index: 1, start: 0, end: 60, text: 'Static scope dựa trên cấu trúc mã nguồn. '.repeat(1200) }]; // > 36k chars -> truncated!
  const generatedRaw = {
    summary: { short_summary: 'Tóm tắt', main_points: ['Scope'] },
    segments: [{
      segment_index: 1,
      segment_summary: 'Scope',
      quiz: [{
        question: 'Định nghĩa của static scope trong ngôn ngữ lập trình là gì?',
        options: ['Xác định theo cấu trúc mã nguồn', 'Xác định lúc chạy', 'Không có phạm vi', 'Chỉ dùng cho biến toàn cục'],
        correct_answer: 'Xác định theo cấu trúc mã nguồn',
        explanation: 'Static scope dựa trên cấu trúc từ vựng lồng nhau.',
        bloom_level: 'remember',
        skill_id: 'S1',
      }],
    }],
  };
  const truncatedUngroundedReview = {
    reviews: [{
      index: 0,
      score: 60,
      passed: false,
      checks: { grounding: false, single_correct: true, distractor_quality: true, clarity: true, bloom_alignment: true, skill_alignment: true },
      issues: ['Không thấy chi tiết trong phần trích đoạn.'],
      revised_question: null,
    }],
  };
  let idx = 0;
  const seq = [generatedRaw, truncatedUngroundedReview];
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(seq[idx++]) }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 },
    }),
  });
  const res = await generateQuiz({
    apiKey: 'DUMMY-KEY',
    parts,
    questionCount: 1,
    assessmentConfig: { preset: 'custom', bloomLevels: ['analyze'], skillIds: ['S6'], qualityCheck: true },
    fetchImpl,
    sleep: async () => {},
  });
  const q0 = res.content.segments[0].quiz[0];
  assert.equal(q0.requested_bloom_level, 'analyze');
  assert.equal(q0.requested_skill_id, 'S6');
  assert.equal(q0.bloom_level, 'remember');
  assert.equal(q0.quality.passed, false);
  assert.equal(q0.quality.insufficient_source_context, true);
  assert.equal(res.content.assessment_meta.source_truncated, true);
  assert.equal(res.content.assessment_meta.blueprint_coverage.mismatched_target, 1);
  assert.equal(res.content.assessment_meta.blueprint_coverage.matched_target, 0);
});
