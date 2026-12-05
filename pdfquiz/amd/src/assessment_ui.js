/**
 * Reusable UI helpers for CodeLit-adapted Cognitive Assessment Framework
 * (09 Comprehension Skills x 06 Bloom Levels, 6-Criteria Quality Gate, Competency Profile).
 */
define([], function() {
    const BLOOM_LEVELS = [
        {id: 'remember', code: 'B1', labelVi: 'Nhớ', order: 1},
        {id: 'understand', code: 'B2', labelVi: 'Hiểu', order: 2},
        {id: 'apply', code: 'B3', labelVi: 'Vận dụng', order: 3},
        {id: 'analyze', code: 'B4', labelVi: 'Phân tích', order: 4},
        {id: 'evaluate', code: 'B5', labelVi: 'Đánh giá', order: 5},
        {id: 'create', code: 'B6', labelVi: 'Sáng tạo', order: 6},
    ];
    const BLOOM_BY_ID = Object.fromEntries(BLOOM_LEVELS.map(b => [b.id, b]));

    const SKILLS = [
        {id: 'S1', bloom: 'remember', labelVi: 'Định danh thuật ngữ & khái niệm'},
        {id: 'S2', bloom: 'remember', labelVi: 'Truy xuất chi tiết tường minh'},
        {id: 'S3', bloom: 'understand', labelVi: 'Tóm tắt & diễn giải ý chính'},
        {id: 'S4', bloom: 'understand', labelVi: 'Phân loại & so sánh khái niệm'},
        {id: 'S5', bloom: 'apply', labelVi: 'Vận dụng vào tình huống cụ thể'},
        {id: 'S6', bloom: 'analyze', labelVi: 'Phân tích quan hệ nhân quả & cấu trúc'},
        {id: 'S7', bloom: 'analyze', labelVi: 'Suy luận hàm ý & phát hiện sai lệch'},
        {id: 'S8', bloom: 'evaluate', labelVi: 'Đánh giá phương án & đánh đổi (Trade-off)'},
        {id: 'S9', bloom: 'create', labelVi: 'Tổng hợp & đề xuất cải tiến / thiết kế'},
    ];
    const SKILL_BY_ID = Object.fromEntries(SKILLS.map(s => [s.id, s]));

    const PRESETS = [
        {id: 'balanced', label: 'Cân bằng (B1–B6 · phủ đều 09 kỹ năng, mặc định)'},
        {id: 'foundational', label: 'Cơ bản — Nắm nền tảng (B1–B3 · S1–S5)'},
        {id: 'higher_order', label: 'Tư duy bậc cao (B3–B6 · S5–S9)'},
        {id: 'custom', label: 'Tùy chỉnh bậc Bloom & kỹ năng'},
    ];

    const RUBRIC_LABELS = {
        grounding: 'Bám sát học liệu',
        single_correct: '1 đáp án đúng',
        distractor_quality: 'Nhiễu hợp lý',
        clarity: 'Rõ ràng',
        bloom_alignment: 'Khớp Bloom',
        skill_alignment: 'Khớp kỹ năng',
    };

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML.replaceAll('"', '&quot;').replaceAll("'", '&#39;');
    }

    function normalizeBloom(val) {
        const clean = String(val || '').trim().toLowerCase();
        if (BLOOM_BY_ID[clean]) {
            return clean;
        }
        const upper = String(val || '').trim().toUpperCase();
        const hit = BLOOM_LEVELS.find(b => b.code === upper);
        return hit ? hit.id : '';
    }

    function normalizeSkill(val) {
        const upper = String(val || '').trim().toUpperCase();
        return SKILL_BY_ID[upper] ? upper : '';
    }

    /** Render form controls for Bloom preset, custom Bloom/Skill checkboxes, and AI Quality Gate toggle. */
    function renderSelectorHtml(prefix) {
        const options = PRESETS.map(p => `<option value="${p.id}">${escapeHtml(p.label)}</option>`).join('');
        const bloomChecks = BLOOM_LEVELS.map(b => `
            <div class="form-check form-check-inline">
                <input class="form-check-input ${prefix}-bloom-cb" type="checkbox" id="${prefix}-b-${b.id}" value="${b.id}" checked>
                <label class="form-check-label small" for="${prefix}-b-${b.id}">${escapeHtml(b.code + ' ' + b.labelVi)}</label>
            </div>`).join('');
        const skillChecks = SKILLS.map(s => `
            <div class="form-check form-check-inline">
                <input class="form-check-input ${prefix}-skill-cb" type="checkbox" id="${prefix}-s-${s.id}" value="${s.id}" checked>
                <label class="form-check-label small" for="${prefix}-s-${s.id}" title="${escapeHtml(s.labelVi)}">${escapeHtml(s.id + ' · ' + s.labelVi)}</label>
            </div>`).join('');
        return `
            <div class="card bg-light border-info-subtle mb-3 pq-framework-box">
                <div class="card-body py-3">
                    <div class="row g-3 align-items-end">
                        <div class="col-md-7">
                            <label class="form-label fw-bold mb-1" for="${prefix}-preset">Khung đánh giá nhận thức (09 kỹ năng × 06 bậc Bloom)</label>
                            <select id="${prefix}-preset" class="form-select">${options}</select>
                        </div>
                        <div class="col-md-5">
                            <div class="form-check mt-2">
                                <input class="form-check-input" type="checkbox" id="${prefix}-qcheck" checked>
                                <label class="form-check-label fw-semibold" for="${prefix}-qcheck">Bật kiểm định chất lượng AI (Rubric 6 tiêu chí)</label>
                                <div class="form-text mt-0">Kiểm tra bám học liệu, 1 đáp án đúng, chất lượng nhiễu, khớp Bloom & tự sửa lỗi.</div>
                            </div>
                        </div>
                    </div>
                    <div id="${prefix}-custom-wrap" class="mt-3 pt-2 border-top d-none">
                        <div class="mb-2">
                            <span class="small fw-semibold d-block mb-1">Chọn bậc nhận thức Bloom:</span>
                            <div>${bloomChecks}</div>
                        </div>
                        <div>
                            <span class="small fw-semibold d-block mb-1">Chọn kỹ năng đọc/nghe hiểu (S1–S9):</span>
                            <div>${skillChecks}</div>
                        </div>
                    </div>
                </div>
            </div>`;
    }

    /** Bind preset visibility toggle and return a reader function {preset, bloomLevels, skillIds, qualityCheck}. */
    function bindSelector(root, prefix) {
        const presetEl = root.querySelector(`#${prefix}-preset`);
        const customWrap = root.querySelector(`#${prefix}-custom-wrap`);
        const qcheckEl = root.querySelector(`#${prefix}-qcheck`);
        const sync = () => {
            if (customWrap && presetEl) {
                customWrap.classList.toggle('d-none', presetEl.value !== 'custom');
            }
        };
        presetEl?.addEventListener('change', sync);
        sync();
        return () => {
            const preset = presetEl ? presetEl.value : 'balanced';
            const bloomLevels = Array.from(root.querySelectorAll(`.${prefix}-bloom-cb:checked`)).map(el => el.value);
            const skillIds = Array.from(root.querySelectorAll(`.${prefix}-skill-cb:checked`)).map(el => el.value);
            return {
                preset,
                bloomLevels: preset === 'custom' ? bloomLevels : [],
                skillIds: preset === 'custom' ? skillIds : [],
                qualityCheck: qcheckEl ? qcheckEl.checked : true,
            };
        };
    }

    /** Render badges for a single question (Bloom level, Skill S1-S9, and Quality Gate status). */
    function renderQuestionBadgesHtml(q) {
        const bloom = normalizeBloom(q?.bloom_level);
        const skill = normalizeSkill(q?.skill_id);
        const quality = q?.quality && typeof q.quality === 'object' ? q.quality : null;
        if (!bloom && !skill && !quality) {
            return '';
        }
        const parts = [];
        if (bloom) {
            const b = BLOOM_BY_ID[bloom];
            parts.push(`<span class="badge pq-badge-bloom pq-bloom-${bloom}">${escapeHtml(b.code + ' · ' + b.labelVi)}</span>`);
        }
        if (skill) {
            const s = SKILL_BY_ID[skill];
            parts.push(`<span class="badge pq-badge-skill" title="${escapeHtml(s.labelVi)}">${escapeHtml(s.id + ' · ' + s.labelVi)}</span>`);
        }
        if (quality) {
            const tier = String(quality.tier || 'rule_checked');
            const isAi = tier === 'ai_verified';
            const isEdited = tier === 'edited_unverified';
            const score = Number(quality.score ?? 0);
            const passed = Boolean(quality.passed);
            const repaired = Boolean(quality.repaired);
            const issues = Array.isArray(quality.issues) && quality.issues.length ? quality.issues.join('; ') : '';
            if (isAi) {
                const hasFailedCheck = quality.checks && typeof quality.checks === 'object'
                    && Object.values(quality.checks).some(v => v === false);
                const hasMinorWarn = passed && (hasFailedCheck || Boolean(issues) || ((!quality.checks || !Object.keys(quality.checks).length) && score < 90));
                const cls = !passed
                    ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle'
                    : (hasMinorWarn
                        ? 'bg-info-subtle text-info-emphasis border border-info-subtle'
                        : 'bg-success-subtle text-success border border-success-subtle');
                const base = !passed
                    ? (quality.insufficient_source_context ? `⚠ Thiếu nguồn ${score}%` : `⚠ Cần duyệt ${score}%`)
                    : (hasMinorWarn ? `✓ Đạt cốt lõi ${score}% · còn cảnh báo` : `✓ AI rà soát ${score}%`);
                const label = base + (repaired ? ' · Đã tự sửa' : '');
                const checks = quality.checks && typeof quality.checks === 'object'
                    ? Object.entries(quality.checks).map(([k, v]) => `${v ? '✓' : '✗'} ${RUBRIC_LABELS[k] || k}`).join(' | ')
                    : '';
                const tip = checks + (issues ? ' — ' + issues : '');
                parts.push(`<span class="badge ${cls}" title="${escapeHtml(tip)}">${escapeHtml(label)}</span>`);
            } else if (isEdited) {
                const tip = issues || 'Câu hỏi đã được chỉnh sửa thủ công sau khi sinh — cần rà soát lại.';
                parts.push(`<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle" title="${escapeHtml(tip)}">✎ Đã sửa thủ công</span>`);
            } else {
                const cls = passed
                    ? 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle'
                    : 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
                const label = passed ? 'Kiểm tra cấu trúc' : '⚠ Lỗi cấu trúc';
                const tip = issues || 'Chưa bật rà soát ngữ nghĩa AI (chỉ kiểm tra cấu trúc cơ bản).';
                parts.push(`<span class="badge ${cls}" title="${escapeHtml(tip)}">${escapeHtml(label)}</span>`);
            }
        }
        const issuesList = Array.isArray(quality?.issues) && quality.issues.length && !quality.passed
            ? `<div class="small text-warning-emphasis mt-1">⚠ ${escapeHtml(quality.issues.join(' · '))}</div>`
            : '';
        return `<div class="pq-cognitive-badges d-flex flex-wrap gap-1 mb-2">${parts.join('')}</div>${issuesList}`;
    }

    /** Render top-level coverage and Quality Gate summary card for generated content. */
    function renderSummaryHtml(content) {
        const meta = content?.assessment_meta;
        if (!meta || typeof meta !== 'object') {
            return '';
        }
        const bloomCounts = meta.bloom_counts || {};
        const skillCounts = meta.skill_counts || {};
        const qsum = meta.quality_summary || {};
        const bloomPills = BLOOM_LEVELS
            .filter(b => Number(bloomCounts[b.id] || 0) > 0)
            .map(b => `<span class="badge pq-badge-bloom pq-bloom-${b.id}">${escapeHtml(`${b.code} ${b.labelVi}: ${bloomCounts[b.id]}`)}</span>`)
            .join('');
        const skillPills = SKILLS
            .filter(s => Number(skillCounts[s.id] || 0) > 0)
            .map(s => `<span class="badge pq-badge-skill" title="${escapeHtml(s.labelVi)}">${escapeHtml(`${s.id}: ${skillCounts[s.id]}`)}</span>`)
            .join('');
        if (!bloomPills && !skillPills) {
            return '';
        }
        const isAiGate = meta.quality_gate === 'ai_verified';
        const isAiUnavailable = meta.quality_gate === 'ai_unavailable';
        const isEditedGate = meta.quality_gate === 'edited_unverified';
        const total = Number(qsum.total || 0);
        const passed = Number(qsum.passed || 0);
        const repaired = Number(qsum.repaired || 0);
        const avg = Number(qsum.avg_score || 0);
        const aiCls = passed === total
            ? 'bg-success-subtle text-success border border-success-subtle'
            : 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
        const gateBadge = isAiGate
            ? (total ? `<span class="badge ${aiCls}">${escapeHtml(`${passed === total ? '✓' : '⚠'} AI rà soát (Rubric 6 tiêu chí): ${passed}/${total} đạt · TB ${avg}%${repaired ? ` · Tự sửa ${repaired}` : ''}`)}</span>` : '')
            : (isEditedGate
                ? `<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle">✎ Đã chỉnh sửa thủ công (cần rà soát AI lại)</span>`
                : (isAiUnavailable
                    ? `<span class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle" title="${escapeHtml(meta.quality_gate_reason || 'Gemini tạm quá tải khi rà soát; hệ thống vẫn đã kiểm tra cấu trúc câu hỏi.')}">⚠ Rà soát AI tạm gián đoạn — đang dùng kiểm tra cấu trúc</span>`
                    : `<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Chỉ kiểm tra cấu trúc (chưa bật rà soát AI)</span>`));
        const rubricRates = isAiGate && qsum.rubric_pass_rates && typeof qsum.rubric_pass_rates === 'object'
            ? Object.entries(qsum.rubric_pass_rates)
                .map(([k, v]) => `<span class="small text-muted me-2">${escapeHtml(RUBRIC_LABELS[k] || k)}: <strong>${escapeHtml(v)}%</strong></span>`)
                .join('')
            : '';
        const bpCov = meta.blueprint_coverage;
        const bpUnmet = bpCov ? Number(bpCov.unmet_count || bpCov.mismatched_target || 0) : 0;
        const bpMis = bpCov ? Number(bpCov.mismatched_target || 0) : 0;
        const bpDetail = bpMis > 0 ? ` (trong đó ${bpMis} câu lệch nhãn mục tiêu)` : '';
        const bpWarn = bpUnmet > 0
            ? `<div class="small text-warning-emphasis mt-1">${escapeHtml(`⚠ Có ${bpUnmet}/${bpCov.requested_total} mục tiêu Blueprint chưa được đáp ứng đầy đủ${bpDetail}; độ bao phủ chỉ tính các câu đạt chuẩn và khớp nhãn.`)}</div>`
            : '';
        const srcWarn = meta.source_truncated
            ? `<div class="small text-warning-emphasis mt-1">⚠ Học liệu nguồn vượt giới hạn ngữ cảnh ở một số phân đoạn — các câu thiếu căn cứ đã được đánh dấu chờ giảng viên duyệt thủ công.</div>`
            : '';
        const borderClass = isAiGate ? 'border-info' : (isAiUnavailable ? 'border-warning' : 'border-secondary-subtle');
        return `
            <div class="card mb-3 ${borderClass} pq-assessment-summary">
                <div class="card-body py-2 px-3">
                    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                        <strong class="small">Phân bố khung đánh giá (09 nhóm kỹ năng theo 06 bậc Bloom)</strong>
                        ${gateBadge}
                    </div>
                    ${bloomPills ? `<div class="d-flex flex-wrap gap-1 mb-1"><span class="small text-muted me-1">Bloom:</span>${bloomPills}</div>` : ''}
                    ${skillPills ? `<div class="d-flex flex-wrap gap-1 mb-1"><span class="small text-muted me-1">Kỹ năng:</span>${skillPills}</div>` : ''}
                    ${rubricRates ? `<div class="pt-1 border-top mt-1">${rubricRates}</div>` : ''}
                    ${bpWarn}
                    ${srcWarn}
                </div>
            </div>`;
    }

    function isStatsEligible(item, hasVerifiedInSet) {
        const tier = String(item.quality_tier || '').trim();
        const passed = item.quality_passed;
        if (tier === 'edited_unverified' || tier === 'ai_unavailable') {
            return false;
        }
        if (passed === false) {
            return false;
        }
        if (hasVerifiedInSet && tier && tier !== 'ai_verified') {
            return false;
        }
        return true;
    }

    /** Compute live learner skill/Bloom summary from in-memory questions and selected indices. */
    function computeProfile(items) {
        const MIN_EVIDENCE_STRONG = 2;
        const blooms = Object.fromEntries(BLOOM_LEVELS.map(b => [b.id, {...b, total: 0, answered: 0, correct: 0, accuracy: null, insufficientEvidence: true}]));
        const skills = Object.fromEntries(SKILLS.map(s => [s.id, {...s, total: 0, answered: 0, correct: 0, accuracy: null, insufficientEvidence: true}]));
        const hasVerified = items.some(it => String(it.quality_tier || '') === 'ai_verified' && it.quality_passed !== false);
        const hasOptOut = items.some(it => {
            const t = String(it.quality_tier || '');
            return (t === 'rule_checked' || t === '') && it.quality_passed !== false;
        });
        let total = 0;
        let untagged = 0;
        let excludedCount = 0;
        let answered = 0;
        let correct = 0;
        let eligibleAnswered = 0;
        let eligibleCorrect = 0;
        for (const item of items) {
            total++;
            const eligible = isStatsEligible(item, hasVerified);
            if (!eligible) {
                excludedCount++;
            }
            const s = normalizeSkill(item.skill_id);
            const b = normalizeBloom(item.bloom_level) || (s ? SKILL_BY_ID[s].bloom : '');
            if (!b && !s) {
                untagged++;
            }
            if (eligible) {
                if (b) {
                    blooms[b].total++;
                }
                if (s) {
                    skills[s].total++;
                }
            }
            if (Number.isInteger(item.selected) && item.selected >= 0) {
                answered++;
                const ok = item.selected === item.correctIndex;
                if (ok) {
                    correct++;
                }
                if (eligible) {
                    eligibleAnswered++;
                    if (ok) {
                        eligibleCorrect++;
                    }
                    if (b) {
                        blooms[b].answered++;
                        if (ok) {
                            blooms[b].correct++;
                        }
                    }
                    if (s) {
                        skills[s].answered++;
                        if (ok) {
                            skills[s].correct++;
                        }
                    }
                }
            }
        }
        const weakBlooms = [];
        const weakSkills = [];
        const strongSkills = [];
        Object.values(blooms).forEach(b => {
            b.insufficientEvidence = b.answered < MIN_EVIDENCE_STRONG;
            if (b.answered > 0) {
                b.accuracy = Math.round((b.correct / b.answered) * 100);
                if (b.accuracy < 70) {
                    weakBlooms.push(b.id);
                }
            }
        });
        Object.values(skills).forEach(s => {
            s.insufficientEvidence = s.answered < MIN_EVIDENCE_STRONG;
            if (s.answered > 0) {
                s.accuracy = Math.round((s.correct / s.answered) * 100);
                if (s.accuracy < 70) {
                    weakSkills.push(s.id);
                } else if (s.accuracy >= 80 && s.answered >= MIN_EVIDENCE_STRONG) {
                    strongSkills.push(s.id);
                }
            }
        });
        weakSkills.sort((a, b) => (skills[a].accuracy ?? 100) - (skills[b].accuracy ?? 100));
        weakBlooms.sort((a, b) => (blooms[a].accuracy ?? 100) - (blooms[b].accuracy ?? 100));
        const accuracy = eligibleAnswered > 0
            ? Math.round((eligibleCorrect / eligibleAnswered) * 100)
            : (answered > 0 && excludedCount === 0 ? Math.round((correct / answered) * 100) : null);
        return {
            total, untagged, excludedCount, statsProvisional: !hasVerified && hasOptOut,
            answered, correct, eligibleAnswered, eligibleCorrect, accuracy,
            blooms: Object.values(blooms),
            skills: Object.values(skills),
            weakBlooms, weakSkills, strongSkills,
        };
    }

    return {
        BLOOM_LEVELS,
        BLOOM_BY_ID,
        SKILLS,
        SKILL_BY_ID,
        PRESETS,
        RUBRIC_LABELS,
        escapeHtml,
        normalizeBloom,
        normalizeSkill,
        renderSelectorHtml,
        bindSelector,
        renderQuestionBadgesHtml,
        renderSummaryHtml,
        computeProfile,
    };
});
