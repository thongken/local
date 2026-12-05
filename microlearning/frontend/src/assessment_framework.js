/**
 * Unified CodeLit-adapted Cognitive Assessment Framework (09 Comprehension Skills x 06 Bloom Levels)
 * plus Blueprint Planner and 2-Tier Quality Assurance Gate (CMU ACE 2024 6-Criteria Rubric).
 *
 * Synchronized with:
 * - local/pdfquiz/python_service/src/core/assessment_framework.py
 * - local/pdfquiz/classes/local/assessment_framework.php
 */

export const BLOOM_LEVELS = [
  { id: 'remember', code: 'B1', order: 1, labelVi: 'Nhớ', labelEn: 'Remember', color: '#64748b' },
  { id: 'understand', code: 'B2', order: 2, labelVi: 'Hiểu', labelEn: 'Understand', color: '#2563eb' },
  { id: 'apply', code: 'B3', order: 3, labelVi: 'Vận dụng', labelEn: 'Apply', color: '#0d9488' },
  { id: 'analyze', code: 'B4', order: 4, labelVi: 'Phân tích', labelEn: 'Analyze', color: '#d97706' },
  { id: 'evaluate', code: 'B5', order: 5, labelVi: 'Đánh giá', labelEn: 'Evaluate', color: '#9333ea' },
  { id: 'create', code: 'B6', order: 6, labelVi: 'Sáng tạo', labelEn: 'Create', color: '#dc2626' },
];

export const BLOOM_BY_ID = Object.fromEntries(BLOOM_LEVELS.map(b => [b.id, b]));
export const BLOOM_CODE_TO_ID = Object.fromEntries(BLOOM_LEVELS.map(b => [b.code, b.id]));
export const VALID_BLOOM_IDS = BLOOM_LEVELS.map(b => b.id);

export const COMPREHENSION_SKILLS = [
  {
    id: 'S1', defaultBloom: 'remember', questionKind: 'literal',
    labelVi: 'Định danh thuật ngữ & khái niệm', labelEn: 'Concept & Term Identification',
    directive: 'Kiểm tra khả năng nhận diện đúng định nghĩa, thuật ngữ hoặc khái niệm trọng tâm trong bài nói.',
  },
  {
    id: 'S2', defaultBloom: 'remember', questionKind: 'literal',
    labelVi: 'Truy xuất chi tiết tường minh', labelEn: 'Explicit Detail Retrieval',
    directive: 'Kiểm tra khả năng xác định chính xác dữ kiện, điều kiện, bước thực hiện hoặc thông số nêu trực tiếp.',
  },
  {
    id: 'S3', defaultBloom: 'understand', questionKind: 'literal',
    labelVi: 'Tóm tắt & diễn giải ý chính', labelEn: 'Main Idea & Paraphrasing',
    directive: 'Yêu cầu nhận diện diễn giải đúng của ý cốt lõi bằng cách diễn đạt khác (không chép nguyên văn câu chữ).',
  },
  {
    id: 'S4', defaultBloom: 'understand', questionKind: 'inferential',
    labelVi: 'Phân loại & so sánh khái niệm', labelEn: 'Classification & Comparison',
    directive: 'Yêu cầu đối chiếu sự khác biệt, điểm tương đồng hoặc phân loại chính xác các khái niệm/phương pháp.',
  },
  {
    id: 'S5', defaultBloom: 'apply', questionKind: 'inferential',
    labelVi: 'Vận dụng vào tình huống cụ thể', labelEn: 'Scenario Application',
    directive: 'Đưa một tình huống/ví dụ ngắn cụ thể và yêu cầu áp dụng nguyên lý, quy trình hoặc công thức trong bài để xử lý.',
  },
  {
    id: 'S6', defaultBloom: 'analyze', questionKind: 'inferential',
    labelVi: 'Phân tích quan hệ nhân quả & cấu trúc', labelEn: 'Cause-Effect & Structural Analysis',
    directive: 'Yêu cầu phân tích nguyên nhân – hệ quả, sự phụ thuộc hoặc vai trò của một thành phần trong toàn bộ cơ chế.',
  },
  {
    id: 'S7', defaultBloom: 'analyze', questionKind: 'inferential',
    labelVi: 'Suy luận hàm ý & phát hiện sai lệch', labelEn: 'Inference & Misconception Detection',
    directive: 'Yêu cầu suy luận hệ quả không nói thẳng hoặc phát hiện nhận định sai/hiểu nhầm phổ biến so với bài giảng.',
  },
  {
    id: 'S8', defaultBloom: 'evaluate', questionKind: 'inferential',
    labelVi: 'Đánh giá phương án & đánh đổi (Trade-off)', labelEn: 'Critical Evaluation & Trade-offs',
    directive: 'Yêu cầu đánh giá ưu/nhược điểm, giới hạn áp dụng hoặc chọn phương án tối ưu dựa trên tiêu chí trong bài.',
  },
  {
    id: 'S9', defaultBloom: 'create', questionKind: 'inferential',
    labelVi: 'Tổng hợp & đề xuất cải tiến / thiết kế', labelEn: 'Synthesis & Solution Design',
    directive: 'Yêu cầu kết hợp nhiều ý trong bài giảng để đề xuất phương án thiết kế, mở rộng hoặc khắc phục phù hợp nhất.',
  },
];

export const SKILL_BY_ID = Object.fromEntries(COMPREHENSION_SKILLS.map(s => [s.id, s]));
export const VALID_SKILL_IDS = COMPREHENSION_SKILLS.map(s => s.id);

export const SKILLS_BY_BLOOM = {
  remember: ['S1', 'S2'],
  understand: ['S3', 'S4'],
  apply: ['S5'],
  analyze: ['S6', 'S7'],
  evaluate: ['S8'],
  create: ['S9'],
};

export const PRESETS = {
  balanced: {
    id: 'balanced',
    labelVi: 'Cân bằng (B1–B6, mặc định)',
    blooms: [...VALID_BLOOM_IDS],
    skills: [...VALID_SKILL_IDS],
    weights: { remember: 0.15, understand: 0.25, apply: 0.20, analyze: 0.20, evaluate: 0.12, create: 0.08 },
  },
  foundational: {
    id: 'foundational',
    labelVi: 'Cơ bản — Nắm nền tảng (B1–B3)',
    blooms: ['remember', 'understand', 'apply'],
    skills: ['S1', 'S2', 'S3', 'S4', 'S5'],
    weights: { remember: 0.35, understand: 0.40, apply: 0.25 },
  },
  higher_order: {
    id: 'higher_order',
    labelVi: 'Tư duy bậc cao (B3–B6)',
    blooms: ['apply', 'analyze', 'evaluate', 'create'],
    skills: ['S5', 'S6', 'S7', 'S8', 'S9'],
    weights: { apply: 0.20, analyze: 0.35, evaluate: 0.25, create: 0.20 },
  },
  custom: {
    id: 'custom',
    labelVi: 'Tùy chỉnh bậc Bloom & Kỹ năng',
    blooms: [...VALID_BLOOM_IDS],
    skills: [...VALID_SKILL_IDS],
    weights: Object.fromEntries(VALID_BLOOM_IDS.map(b => [b, 1 / VALID_BLOOM_IDS.length])),
  },
  adaptive: {
    id: 'adaptive',
    labelVi: 'Cá nhân hóa theo điểm yếu',
    blooms: [...VALID_BLOOM_IDS],
    skills: [...VALID_SKILL_IDS],
    weights: Object.fromEntries(VALID_BLOOM_IDS.map(b => [b, 1 / VALID_BLOOM_IDS.length])),
  },
};

export const RUBRIC_CRITERIA = [
  'grounding',
  'single_correct',
  'distractor_quality',
  'clarity',
  'bloom_alignment',
  'skill_alignment',
];

const LAZY_OPTION_RE = /^\s*(?:tất cả\s+(?:(?:các\s+)?(?:đáp án|phương án|lựa chọn|ý|câu)(?:\s+trên)?\s+)?đều\s+(?:đúng|sai)|cả\s+[a-d](?:\s*(?:,|và)\s*[a-d])+\s+đều\s+(?:đúng|sai)|không có (?:đáp án|phương án|lựa chọn) nào đúng|all of the above|none of the above|both [a-d] and [a-d])\s*[.!]?\s*$/i;

export function normalizeBloom(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.trim().toLowerCase();
  if (BLOOM_BY_ID[cleaned]) return cleaned;
  const upper = value.trim().toUpperCase();
  if (BLOOM_CODE_TO_ID[upper]) return BLOOM_CODE_TO_ID[upper];
  const aliases = {
    remembering: 'remember', 'nhớ': 'remember',
    understanding: 'understand', 'hiểu': 'understand',
    applying: 'apply', 'vận dụng': 'apply', 'áp dụng': 'apply',
    analyzing: 'analyze', analysing: 'analyze', analyse: 'analyze', 'phân tích': 'analyze',
    evaluating: 'evaluate', 'đánh giá': 'evaluate',
    creating: 'create', 'sáng tạo': 'create',
  };
  if (aliases[cleaned]) return aliases[cleaned];
  for (const id of VALID_BLOOM_IDS) {
    if (cleaned.includes(id)) return id;
  }
  return fallback;
}

export function normalizeSkill(value, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const upper = value.trim().toUpperCase();
  if (SKILL_BY_ID[upper]) return upper;
  const m = upper.match(/\bS([1-9])\b/);
  return m ? `S${m[1]}` : fallback;
}

function dedupe(arr) {
  return [...new Set(arr.filter(Boolean))];
}

export function normalizeAssessmentConfig({
  preset = 'balanced',
  bloomLevels = [],
  skillIds = [],
  weakSkills = [],
  weakBlooms = [],
  qualityCheck = true,
} = {}) {
  const presetId = PRESETS[String(preset || 'balanced').toLowerCase()] ? String(preset).toLowerCase() : 'balanced';
  let blooms = dedupe((Array.isArray(bloomLevels) ? bloomLevels : []).map(b => normalizeBloom(b)));
  let skills = dedupe((Array.isArray(skillIds) ? skillIds : []).map(s => normalizeSkill(s)));
  let wSkills = dedupe((Array.isArray(weakSkills) ? weakSkills : []).map(s => normalizeSkill(s)));
  let wBlooms = dedupe((Array.isArray(weakBlooms) ? weakBlooms : []).map(b => normalizeBloom(b)));

  if (presetId === 'custom') {
    if (!blooms.length && skills.length) blooms = dedupe(skills.map(s => SKILL_BY_ID[s].defaultBloom));
    if (!blooms.length) blooms = [...PRESETS.balanced.blooms];
    if (!skills.length) skills = blooms.flatMap(b => SKILLS_BY_BLOOM[b]);
  } else if (presetId === 'adaptive') {
    if (!wSkills.length && wBlooms.length) wSkills = wBlooms.flatMap(b => SKILLS_BY_BLOOM[b]);
    if (!wBlooms.length && wSkills.length) wBlooms = dedupe(wSkills.map(s => SKILL_BY_ID[s].defaultBloom));
    if (!wSkills.length) {
      wSkills = ['S5', 'S6', 'S7', 'S8'];
      wBlooms = ['apply', 'analyze', 'evaluate'];
    }
    blooms = wBlooms;
    skills = wSkills;
  } else {
    blooms = [...PRESETS[presetId].blooms];
    skills = [...PRESETS[presetId].skills];
  }

  return {
    preset: presetId,
    bloomLevels: blooms,
    skillIds: skills,
    weakSkills: wSkills,
    weakBlooms: wBlooms,
    qualityCheck: Boolean(qualityCheck),
  };
}

function allocateCounts(total, keys, weights) {
  if (total <= 0 || !keys.length) return {};
  const raw = keys.map(k => Math.max(0.01, Number(weights[k] ?? 1)));
  const sum = raw.reduce((a, b) => a + b, 0);
  const exact = keys.map((k, i) => [k, (total * raw[i]) / sum]);
  const counts = Object.fromEntries(exact.map(([k, v]) => [k, Math.floor(v)]));
  let rem = total - Object.values(counts).reduce((a, b) => a + b, 0);
  const ranked = [...exact].sort((a, b) => (b[1] - Math.floor(b[1])) - (a[1] - Math.floor(a[1])) || b[1] - a[1]);
  for (let i = 0; i < rem; i++) {
    counts[ranked[i % ranked.length][0]] += 1;
  }
  return counts;
}

export function buildBlueprint(numQuestions, config = null) {
  const total = Math.max(1, Math.min(30, Number(numQuestions) || 5));
  const cfg = config?.preset ? config : normalizeAssessmentConfig(config || {});
  if (cfg.preset === 'adaptive') {
    const targetPool = cfg.weakSkills.length ? cfg.weakSkills : ['S5', 'S6', 'S7'];
    const weakCount = total < 4 ? total : Math.max(1, Math.round(total * 0.75));
    const reinforcePool = VALID_SKILL_IDS.filter(s => !targetPool.includes(s));
    const slotSkills = [];
    for (let i = 0; i < weakCount; i++) slotSkills.push(targetPool[i % targetPool.length]);
    for (let i = 0; i < total - weakCount; i++) {
      const pool = reinforcePool.length ? reinforcePool : targetPool;
      slotSkills.push(pool[i % pool.length]);
    }
    return slotSkills.map((sid, idx) => {
      const skill = SKILL_BY_ID[sid];
      const bloom = BLOOM_BY_ID[skill.defaultBloom];
      return {
        slot: idx + 1,
        bloomLevel: bloom.id,
        bloomCode: bloom.code,
        bloomLabel: bloom.labelVi,
        skillId: sid,
        skillLabel: skill.labelVi,
        questionKind: skill.questionKind,
        directive: skill.directive,
        isWeakTarget: targetPool.includes(sid),
      };
    });
  }

  const blooms = cfg.bloomLevels.length ? cfg.bloomLevels : PRESETS.balanced.blooms;
  const skillSet = new Set(cfg.skillIds.length ? cfg.skillIds : VALID_SKILL_IDS);
  const weights = cfg.preset === 'custom'
    ? Object.fromEntries(blooms.map(b => [b, 1]))
    : (PRESETS[cfg.preset]?.weights || PRESETS.balanced.weights);
  const counts = allocateCounts(total, blooms, weights);
  const ordered = [...blooms].sort((a, b) => BLOOM_BY_ID[a].order - BLOOM_BY_ID[b].order);
  const cursors = Object.fromEntries(ordered.map(b => [b, 0]));
  const blueprint = [];
  let slot = 1;
  for (const bid of ordered) {
    const count = counts[bid] || 0;
    const candidates = SKILLS_BY_BLOOM[bid].filter(s => skillSet.has(s));
    const pool = candidates.length ? candidates : SKILLS_BY_BLOOM[bid];
    for (let i = 0; i < count; i++) {
      const sid = pool[cursors[bid] % pool.length];
      cursors[bid] += 1;
      const skill = SKILL_BY_ID[sid];
      const bloom = BLOOM_BY_ID[bid];
      blueprint.push({
        slot: slot++,
        bloomLevel: bid,
        bloomCode: bloom.code,
        bloomLabel: bloom.labelVi,
        skillId: sid,
        skillLabel: skill.labelVi,
        questionKind: skill.questionKind,
        directive: skill.directive,
        isWeakTarget: false,
      });
    }
  }
  return blueprint;
}

export function formatBlueprintPrompt(blueprint) {
  if (!Array.isArray(blueprint) || !blueprint.length) return '';
  const lines = [
    'KHUNG ĐÁNH GIÁ NHẬN THỨC (CodeLit 09 kỹ năng đọc/nghe hiểu × 06 bậc Bloom cải tiến):',
    'Hãy phân bổ từng câu hỏi bám đúng bậc Bloom và kỹ năng được giao dưới đây:',
    ...blueprint.map((item, idx) =>
      `- Câu ${idx + 1}: bloom_level="${item.bloomLevel}" (${item.bloomCode} - ${item.bloomLabel}), skill_id="${item.skillId}" (${item.skillLabel}). Mục tiêu: ${item.directive}`),
    '',
    'QUY TẮC THIẾT KẾ ĐÁP ÁN NHIỄU & CHẤT LƯỢNG (Rubric CMU ACE 2024):',
    '- Chỉ có ĐÚNG 1 đáp án đúng không gây tranh cãi và 3 phương án nhiễu hợp lý dựa trên các lỗi hiểu nhầm phổ biến khác nhau.',
    '- TUYỆT ĐỐI KHÔNG dùng phương án kiểu "Tất cả đều đúng", "Không có đáp án nào đúng", "Cả A và B đều đúng".',
    '- Giữ độ dài và cấu trúc ngữ pháp của cả 4 phương án tương đương nhau để không làm lộ đáp án đúng.',
    '- Mỗi câu PHẢI có thêm các trường: "bloom_level", "skill_id", "cognitive_rationale" (1 câu ngắn nêu lý do gắn bậc Bloom/kỹ năng) và "option_explanations" (mảng 4 chuỗi ngắn giải thích vì sao từng phương án đúng hoặc sai dựa trên transcript).',
  ];
  return lines.join('\n');
}

export function evaluateRuleQuality(question) {
  const issues = [];
  const qtext = typeof question?.question === 'string' ? question.question.trim() : '';
  const options = Array.isArray(question?.options) ? question.options.map(o => String(o || '').trim()).filter(Boolean) : [];
  const correct = typeof question?.correct_answer === 'string' ? question.correct_answer.trim() : '';
  const explanation = typeof question?.explanation === 'string' ? question.explanation.trim() : '';
  const bloom = normalizeBloom(question?.bloom_level);
  const skill = normalizeSkill(question?.skill_id);

  const clarity = qtext.length >= 12 && explanation.length >= 10;
  if (qtext.length < 12) issues.push('Câu hỏi quá ngắn hoặc thiếu ngữ cảnh.');
  if (explanation.length < 10) issues.push('Giải thích quá ngắn.');

  const singleCorrect = options.length === 4 && new Set(options).size === 4 && options.includes(correct);
  if (!singleCorrect) issues.push('Cần đúng 4 phương án khác nhau và 1 đáp án đúng khớp nguyên văn.');

  let distractorQuality = true;
  if (singleCorrect) {
    if (options.some(o => LAZY_OPTION_RE.test(o))) {
      distractorQuality = false;
      issues.push('Tránh phương án kiểu "Tất cả đều đúng / Không có đáp án nào đúng".');
    }
    const distractors = options.filter(o => o !== correct);
    const avgLen = distractors.reduce((sum, d) => sum + d.length, 0) / Math.max(1, distractors.length);
    if (avgLen >= 8 && correct.length > avgLen * 2.4 && (correct.length - avgLen) > 35) {
      distractorQuality = false;
      issues.push('Đáp án đúng dài hơn nhiều so với phương án nhiễu (dễ bị lộ đáp án).');
    }
  }

  const bloomAlignment = Boolean(bloom) && bloom !== 'create';
  const skillAlignment = Boolean(skill) && (!bloom || SKILL_BY_ID[skill].defaultBloom === bloom);
  if (!bloom) issues.push('Thiếu hoặc sai nhãn bậc nhận thức Bloom.');
  if (bloom === 'create') issues.push('Cần giảng viên duyệt bằng chứng sáng tạo của câu hỏi trắc nghiệm.');
  if (!skill) issues.push('Thiếu hoặc sai nhãn kỹ năng (S1–S9).');
  else if (!skillAlignment) issues.push('Nhãn kỹ năng và bậc Bloom không khớp nhau.');

  const checks = {
    grounding: true,
    single_correct: singleCorrect,
    distractor_quality: distractorQuality,
    clarity,
    bloom_alignment: bloomAlignment,
    skill_alignment: skillAlignment,
  };
  const passedCount = Object.values(checks).filter(Boolean).length;
  const score = Math.round((passedCount / RUBRIC_CRITERIA.length) * 100);
  const passed = singleCorrect && clarity && bloomAlignment && skillAlignment && score >= 75;

  return {
    score,
    passed,
    tier: 'rule_checked',
    checks,
    issues,
    repaired: Boolean(question?.quality?.repaired),
  };
}

export function enrichContentWithBlueprint(content, blueprint, config, qualityGate = 'rule_checked') {
  if (!content || !Array.isArray(content.segments)) return content;
  let globalIdx = 0;
  content.segments.forEach((seg, segIdx) => {
    if (!Array.isArray(seg?.quiz)) return;
    const sourceRef = {
      segment_index: Number(seg.segment_index) || (segIdx + 1),
      start_time: String(seg.start_time || ''),
      end_time: String(seg.end_time || ''),
    };
    seg.quiz = seg.quiz.map((q) => {
      const slot = Array.isArray(blueprint) ? blueprint[globalIdx] : null;
      globalIdx += 1;
      let skill = normalizeSkill(q?.skill_id);
      let bloom = normalizeBloom(q?.bloom_level);
      if (!skill && slot) skill = slot.skillId;
      if (!bloom) {
        if (skill && SKILL_BY_ID[skill]) bloom = SKILL_BY_ID[skill].defaultBloom;
        else if (slot) bloom = slot.bloomLevel;
        else bloom = 'understand';
      }
      if (!skill) skill = SKILLS_BY_BLOOM[bloom][0];
      const enriched = {
        ...q,
        bloom_level: bloom,
        skill_id: skill,
        ...(slot ? { requested_slot: slot.slot, requested_bloom_level: slot.bloomLevel, requested_skill_id: slot.skillId } : {}),
        source_ref: (q?.source_ref && typeof q.source_ref === 'object') ? q.source_ref : sourceRef,
        cognitive_rationale: (typeof q?.cognitive_rationale === 'string' && q.cognitive_rationale.trim())
          ? q.cognitive_rationale.trim()
          : `${BLOOM_BY_ID[bloom].code} (${BLOOM_BY_ID[bloom].labelVi}) · ${skill}: ${SKILL_BY_ID[skill].labelVi}`,
      };
      if (!enriched.quality || typeof enriched.quality !== 'object') {
        enriched.quality = evaluateRuleQuality(enriched);
      }
      return enriched;
    });
  });

  const slots = blueprint?.map(slot => ({slot: slot.slot, bloom_level: slot.bloomLevel, skill_id: slot.skillId}));
  content.assessment_meta = summarizeAssessmentMeta(content.segments, config, qualityGate, slots);
  return content;
}

export function summarizeAssessmentMeta(segments, config = null, qualityGate = 'rule_checked', blueprint = null) {
  const cfg = config?.preset ? config : normalizeAssessmentConfig(config || {});
  const bloomCounts = Object.fromEntries(VALID_BLOOM_IDS.map(b => [b, 0]));
  const skillCounts = Object.fromEntries(VALID_SKILL_IDS.map(s => [s, 0]));
  const rubricPasses = Object.fromEntries(RUBRIC_CRITERIA.map(c => [c, 0]));
  let total = 0;
  let passed = 0;
  let repaired = 0;
  let scoreSum = 0;
  const planned = new Map((blueprint || []).map(slot => [slot.slot, slot]));
  const bySlot = new Map();
  let sourceTruncated = false;

  for (const seg of (Array.isArray(segments) ? segments : [])) {
    for (const q of (Array.isArray(seg?.quiz) ? seg.quiz : [])) {
      total += 1;
      const b = normalizeBloom(q?.bloom_level);
      if (b && b in bloomCounts) bloomCounts[b] += 1;
      const s = normalizeSkill(q?.skill_id);
      if (s && s in skillCounts) skillCounts[s] += 1;
      const qual = (q?.quality && typeof q.quality === 'object') ? q.quality : evaluateRuleQuality(q);
      scoreSum += Number(qual.score || 0);
      const qPassed = Boolean(qual.passed);
      if (qPassed) passed += 1;
      if (qual.repaired) repaired += 1;
      if (qual.insufficient_source_context || qual.source_truncated) sourceTruncated = true;
      const checks = qual.checks || {};
      for (const crit of RUBRIC_CRITERIA) {
        if (checks[crit] !== false) rubricPasses[crit] += 1;
      }
      const reqB = normalizeBloom(q?.requested_bloom_level);
      const reqS = normalizeSkill(q?.requested_skill_id);
      const slot = q?.requested_slot || total;
      if (reqB || reqS || q?.requested_slot) {
        if (blueprint === null && !planned.has(slot)) planned.set(slot, {slot, bloom_level: reqB, skill_id: reqS});
        if (!bySlot.has(slot)) bySlot.set(slot, {bloom: b, skill: s, quality: qual});
      }
    }
  }

  let matchedTarget = 0;
  let mismatchedTarget = 0;
  const unmetTargets = [];
  for (const [slot, target] of planned) {
    const q = bySlot.get(slot);
    const mismatch = q && ((target.bloom_level && target.bloom_level !== q.bloom) || (target.skill_id && target.skill_id !== q.skill));
    if (mismatch) mismatchedTarget++;
    if (q && !mismatch && q.quality.tier === 'ai_verified' && q.quality.passed) {
      matchedTarget++;
      continue;
    }
    const reason = !q ? 'missing_question' : mismatch ? 'label_mismatch' : q.quality.tier !== 'ai_verified' ? 'unverified' : 'not_passed';
    unmetTargets.push({slot, requested_bloom: target.bloom_level, requested_skill: target.skill_id,
      actual_bloom: q?.bloom || '', actual_skill: q?.skill || '', reason});
  }

  return {
    framework: 'codelit_bloom_v1',
    preset: cfg.preset,
    target_blooms: cfg.bloomLevels,
    target_skills: cfg.skillIds,
    weak_skills: cfg.weakSkills,
    weak_blooms: cfg.weakBlooms,
    quality_check_enabled: Boolean(cfg.qualityCheck),
    quality_gate: qualityGate,
    source_truncated: sourceTruncated,
    bloom_counts: bloomCounts,
    skill_counts: skillCounts,
    blueprint_slots: [...planned.values()],
    blueprint_coverage: {
      requested_total: planned.size,
      matched_target: matchedTarget,
      mismatched_target: mismatchedTarget,
      unmet_count: unmetTargets.length,
      unmet_targets: unmetTargets.slice(0, 10),
    },
    quality_summary: {
      total,
      passed,
      repaired,
      avg_score: total ? Math.round((scoreSum / total) * 10) / 10 : 0,
      rubric_pass_rates: Object.fromEntries(
        RUBRIC_CRITERIA.map(c => [c, total ? Math.round((rubricPasses[c] / total) * 1000) / 10 : 0]),
      ),
    },
  };
}
