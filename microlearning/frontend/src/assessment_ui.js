import { el } from './dom.js';
import {
  BLOOM_BY_ID,
  BLOOM_LEVELS,
  COMPREHENSION_SKILLS,
  PRESETS,
  SKILL_BY_ID,
  normalizeBloom,
  normalizeSkill,
} from './assessment_framework.js';

const RUBRIC_LABELS = {
  grounding: 'Bám sát học liệu',
  single_correct: '1 đáp án đúng',
  distractor_quality: 'Nhiễu hợp lý',
  clarity: 'Rõ ràng',
  bloom_alignment: 'Khớp Bloom',
  skill_alignment: 'Khớp kỹ năng',
};

/** Build DOM controls for selecting Bloom x 9-Skill preset & AI Quality Gate toggle in Audio/Record forms. */
export function createAssessmentSelector(idPrefix = 'ml-assess') {
  const presetSelect = el('select', { id: `${idPrefix}-preset`, class: 'form-select' },
    ['balanced', 'foundational', 'higher_order', 'custom'].map(id =>
      el('option', { value: id }, PRESETS[id].labelVi)));

  const qualityBox = el('input', {
    id: `${idPrefix}-qcheck`, type: 'checkbox', class: 'form-check-input', checked: '',
  });

  const bloomBoxes = BLOOM_LEVELS.map(b => {
    const input = el('input', {
      id: `${idPrefix}-b-${b.id}`, type: 'checkbox', class: 'form-check-input', value: b.id, checked: '',
    });
    return {
      input,
      node: el('div', { class: 'form-check form-check-inline' }, [
        input,
        el('label', { class: 'form-check-label small', for: input.id }, `${b.code} ${b.labelVi}`),
      ]),
    };
  });

  const skillBoxes = COMPREHENSION_SKILLS.map(s => {
    const input = el('input', {
      id: `${idPrefix}-s-${s.id}`, type: 'checkbox', class: 'form-check-input', value: s.id, checked: '',
    });
    return {
      input,
      node: el('div', { class: 'form-check form-check-inline' }, [
        input,
        el('label', { class: 'form-check-label small', for: input.id, title: s.labelVi }, `${s.id} · ${s.labelVi}`),
      ]),
    };
  });

  const customWrap = el('div', { class: 'mt-3 pt-2 border-top d-none' }, [
    el('div', { class: 'mb-2' }, [
      el('span', { class: 'small fw-semibold d-block mb-1' }, 'Chọn bậc nhận thức Bloom:'),
      el('div', {}, bloomBoxes.map(b => b.node)),
    ]),
    el('div', {}, [
      el('span', { class: 'small fw-semibold d-block mb-1' }, 'Chọn kỹ năng đọc/nghe hiểu (S1–S9):'),
      el('div', {}, skillBoxes.map(s => s.node)),
    ]),
  ]);

  const sync = () => customWrap.classList.toggle('d-none', presetSelect.value !== 'custom');
  presetSelect.addEventListener('change', sync);
  sync();

  const node = el('div', { class: 'card bg-light border-info-subtle mb-3 ml-framework-box' }, el('div', { class: 'card-body py-3' }, [
    el('div', { class: 'row g-3 align-items-end' }, [
      el('div', { class: 'col-md-7' }, [
        el('label', { class: 'form-label fw-bold mb-1', for: presetSelect.id }, 'Khung đánh giá nhận thức (09 kỹ năng × 06 bậc Bloom)'),
        presetSelect,
      ]),
      el('div', { class: 'col-md-5' }, [
        el('div', { class: 'form-check mt-2' }, [
          qualityBox,
          el('label', { class: 'form-check-label fw-semibold', for: qualityBox.id }, 'Bật kiểm định chất lượng AI (Rubric 6 tiêu chí)'),
          el('div', { class: 'form-text mt-0' }, 'Kiểm tra bám transcript, 1 đáp án đúng, chất lượng nhiễu, khớp Bloom & tự sửa lỗi.'),
        ]),
      ]),
    ]),
    customWrap,
  ]));

  const read = () => {
    const preset = presetSelect.value || 'balanced';
    return {
      preset,
      bloomLevels: preset === 'custom' ? bloomBoxes.filter(b => b.input.checked).map(b => b.input.value) : [],
      skillIds: preset === 'custom' ? skillBoxes.filter(s => s.input.checked).map(s => s.input.value) : [],
      qualityCheck: Boolean(qualityBox.checked),
    };
  };

  return { node, read };
}

/** Render DOM badge row for a single question (Bloom, Skill, Quality Gate). */
export function renderQuestionBadgesNode(question) {
  const bloom = normalizeBloom(question?.bloom_level);
  const skill = normalizeSkill(question?.skill_id);
  const quality = question?.quality && typeof question.quality === 'object' ? question.quality : null;
  if (!bloom && !skill && !quality) return null;

  const pills = [];
  if (bloom && BLOOM_BY_ID[bloom]) {
    const b = BLOOM_BY_ID[bloom];
    pills.push(el('span', { class: `badge ml-badge-bloom ml-bloom-${bloom}` }, `${b.code} · ${b.labelVi}`));
  }
  if (skill && SKILL_BY_ID[skill]) {
    const s = SKILL_BY_ID[skill];
    pills.push(el('span', { class: 'badge ml-badge-skill', title: s.labelVi }, `${s.id} · ${s.labelVi}`));
  }
  if (quality) {
    const isAi = quality.tier === 'ai_verified';
    const isEdited = quality.tier === 'edited_unverified';
    const score = Number(quality.score ?? 0);
    const passed = Boolean(quality.passed);
    const repaired = Boolean(quality.repaired);
    const issuesText = Array.isArray(quality.issues) && quality.issues.length ? quality.issues.join('; ') : '';
    if (isAi) {
      const hasFailedCheck = quality.checks && typeof quality.checks === 'object'
        && Object.values(quality.checks).some(v => v === false);
      const hasMinorWarn = passed && (hasFailedCheck || Boolean(issuesText) || (!quality.checks && score < 90));
      const cls = !passed
        ? 'badge bg-warning-subtle text-warning-emphasis border border-warning-subtle'
        : (hasMinorWarn
          ? 'badge bg-info-subtle text-info-emphasis border border-info-subtle'
          : 'badge bg-success-subtle text-success border border-success-subtle');
      const checksText = quality.checks && typeof quality.checks === 'object'
        ? Object.entries(quality.checks).map(([k, v]) => `${v ? '✓' : '✗'} ${RUBRIC_LABELS[k] || k}`).join(' | ')
        : '';
      const baseText = !passed
        ? (quality.insufficient_source_context ? `⚠ Thiếu nguồn ${score}%` : `⚠ Cần duyệt ${score}%`)
        : (hasMinorWarn ? `✓ Đạt cốt lõi ${score}% · còn cảnh báo` : `✓ AI rà soát ${score}%`);
      const text = baseText + (repaired ? ' · Đã tự sửa' : '');
      pills.push(el('span', { class: cls, title: checksText + (issuesText ? ' — ' + issuesText : '') }, text));
    } else if (isEdited) {
      pills.push(el('span', {
        class: 'badge bg-info-subtle text-info-emphasis border border-info-subtle',
        title: issuesText || 'Nội dung câu hỏi đã được chỉnh sửa thủ công sau khi sinh — cần rà soát lại.',
      }, '✎ Đã sửa thủ công (chưa rà soát AI lại)'));
    } else {
      const cls = passed
        ? 'badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle'
        : 'badge bg-warning-subtle text-warning-emphasis border border-warning-subtle';
      const text = passed ? 'Kiểm tra cấu trúc' : '⚠ Lỗi cấu trúc';
      const tip = issuesText || 'Chưa bật rà soát ngữ nghĩa AI (chỉ kiểm tra cấu trúc cơ bản).';
      pills.push(el('span', { class: cls, title: tip }, text));
    }
  }

  const wrap = el('div', { class: 'mb-1' }, [
    el('div', { class: 'd-flex flex-wrap gap-1' }, pills),
  ]);
  if (quality && !quality.passed && Array.isArray(quality.issues) && quality.issues.length) {
    wrap.append(el('div', { class: 'small text-warning-emphasis mt-1' }, '⚠ ' + quality.issues.join(' · ')));
  }
  return wrap;
}

/** Render DOM summary card of Bloom x Skill distribution and Quality Gate pass rates. */
export function renderAssessmentSummaryNode(content) {
  const meta = content?.assessment_meta;
  if (!meta || typeof meta !== 'object') return null;
  const bloomCounts = meta.bloom_counts || {};
  const skillCounts = meta.skill_counts || {};
  const qsum = meta.quality_summary || {};
  const bloomPills = BLOOM_LEVELS
    .filter(b => Number(bloomCounts[b.id] || 0) > 0)
    .map(b => el('span', { class: `badge ml-badge-bloom ml-bloom-${b.id}` }, `${b.code} ${b.labelVi}: ${bloomCounts[b.id]}`));
  const skillPills = COMPREHENSION_SKILLS
    .filter(s => Number(skillCounts[s.id] || 0) > 0)
    .map(s => el('span', { class: 'badge ml-badge-skill', title: s.labelVi }, `${s.id}: ${skillCounts[s.id]}`));
  if (!bloomPills.length && !skillPills.length) return null;

  const isAiGate = meta.quality_gate === 'ai_verified';
  const isAiUnavailable = meta.quality_gate === 'ai_unavailable';
  const total = Number(qsum.total || 0);
  const passed = Number(qsum.passed || 0);
  const repaired = Number(qsum.repaired || 0);
  const avg = Number(qsum.avg_score || 0);

  const gateNode = isAiGate
    ? (total ? el('span', {
      class: passed === total
        ? 'badge bg-success-subtle text-success border border-success-subtle'
        : 'badge bg-warning-subtle text-warning-emphasis border border-warning-subtle',
    }, `${passed === total ? '✓' : '⚠'} AI rà soát (Rubric 6 tiêu chí): ${passed}/${total} đạt · TB ${avg}%${repaired ? ` · Tự sửa ${repaired}` : ''}`) : null)
    : (isAiUnavailable
      ? el('span', {
        class: 'badge bg-warning-subtle text-warning-emphasis border border-warning-subtle',
        title: meta.quality_gate_reason || 'Gemini tạm quá tải khi rà soát; hệ thống vẫn đã kiểm tra cấu trúc câu hỏi.',
      }, '⚠ Rà soát AI tạm gián đoạn — đang dùng kiểm tra cấu trúc')
      : el('span', { class: 'badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle' },
        'Chỉ kiểm tra cấu trúc (chưa bật rà soát AI)'));

  const body = [
    el('div', { class: 'd-flex justify-content-between align-items-center flex-wrap gap-2 mb-2' }, [
      el('strong', { class: 'small' }, 'Phân bố khung đánh giá (09 kỹ năng theo 06 bậc Bloom)'),
      gateNode,
    ]),
  ];
  if (bloomPills.length) {
    body.push(el('div', { class: 'd-flex flex-wrap gap-1 mb-1 align-items-center' }, [
      el('span', { class: 'small text-muted me-1' }, 'Bloom:'), ...bloomPills,
    ]));
  }
  if (skillPills.length) {
    body.push(el('div', { class: 'd-flex flex-wrap gap-1 mb-1 align-items-center' }, [
      el('span', { class: 'small text-muted me-1' }, 'Kỹ năng:'), ...skillPills,
    ]));
  }
  if (isAiGate && qsum.rubric_pass_rates && typeof qsum.rubric_pass_rates === 'object') {
    const rateItems = Object.entries(qsum.rubric_pass_rates).map(([k, v]) =>
      el('span', { class: 'small text-muted me-2' }, [`${RUBRIC_LABELS[k] || k}: `, el('strong', {}, `${v}%`)]));
    body.push(el('div', { class: 'pt-1 border-top mt-1' }, rateItems));
  }
  const bpCov = meta.blueprint_coverage;
  if (bpCov && Number(bpCov.unmet_count || bpCov.mismatched_target || 0) > 0) {
    const unmet = Number(bpCov.unmet_count || bpCov.mismatched_target || 0);
    const mis = Number(bpCov.mismatched_target || 0);
    const detail = mis > 0 ? ` (trong đó ${mis} câu lệch nhãn mục tiêu)` : '';
    body.push(el('div', { class: 'small text-warning-emphasis mt-1' },
      `⚠ Có ${unmet}/${bpCov.requested_total} mục tiêu Blueprint chưa được đáp ứng đầy đủ${detail}; độ bao phủ chỉ tính các câu đạt chuẩn và khớp nhãn.`));
  }
  if (meta.source_truncated) {
    body.push(el('div', { class: 'small text-warning-emphasis mt-1' },
      '⚠ Học liệu nguồn vượt giới hạn ngữ cảnh ở một số phân đoạn — các câu thiếu căn cứ đã được đánh dấu chờ giảng viên duyệt thủ công.'));
  }
  const borderClass = isAiGate ? 'border-info' : (isAiUnavailable ? 'border-warning' : 'border-secondary-subtle');
  return el('div', { class: `card mb-3 ${borderClass}` },
    el('div', { class: 'card-body py-2 px-3' }, body));
}
