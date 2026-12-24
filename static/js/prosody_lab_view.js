import { escapeHtml } from './ipa_tooltips.js';
import { formatRecordingLabel } from './prosody_history.js';
import {
    buildFlowPerformerTrails,
    getPhraseById,
    renderFlowMatrixTrainerSVG,
    renderVocAlignTetherDiagnosticSVG,
} from './prosody_rhythm_views.js';

export function formatStressContrastLabel(value) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) {
        return '—';
    }
    const num = Number(value);
    if (num < 0.28) return 'Flat';
    if (num < 0.52) return 'Moderate';
    return 'Strong';
}

export function formatMetricValue(value, suffix = '') {
    if (value === null || value === undefined || Number.isNaN(value)) {
        return '—';
    }
    if (typeof value === 'number') {
        return `${value.toFixed(value >= 100 ? 0 : 2)}${suffix}`;
    }
    return `${value}${suffix}`;
}

export function renderCurrent(lab, record) {
    if (lab.currentLabelEl) {
        const phraseTitle = getPhraseById(lab.phraseId)?.title || '';
        lab.currentLabelEl.textContent = record
            ? formatRecordingLabel(record, phraseTitle, 1)
            : 'No recording for this phrase yet';
    }

    const summary = record?.summary || {};
    if (lab.currentSummaryEl) {
        lab.currentSummaryEl.innerHTML = [
            ['Syllables', summary.syllable_count],
            ['Pauses', summary.pause_count],
            ['Rhythm balance', formatMetricValue(summary.rhythm_balance)],
            ['Vocalic nPVI', Number.isFinite(summary.npvi) ? summary.npvi.toFixed(1) : '—'],
            ['Mean note', summary.mean_note],
            ['Melody range', formatMetricValue(summary.pitch_range_st, ' st')],
            ['Stress contrast', formatStressContrastLabel(summary.stress_contrast)],
            ['Mean F0', formatMetricValue(summary.mean_f0_hz, ' Hz')],
            ['Rate', formatMetricValue(summary.speech_rate, ' syll/s')],
        ]
            .map(([label, value]) => `
          <div class="rounded-lg border border-gray-200 bg-white px-3 py-2">
            <div class="text-xs uppercase tracking-wide text-gray-500">${escapeHtml(label)}</div>
            <div class="text-sm font-semibold text-gray-800">${escapeHtml(value === undefined || value === null ? '—' : value)}</div>
          </div>`)
            .join('');
    }

    lab.renderFeedback(record || {});
}

export function renderFeedback(lab, record) {
    if (!lab.feedbackEl) return;

    const summary = record?.summary || {};
    const phrase = getPhraseById(lab.phraseId);
    lab.feedbackEl.innerHTML = `
      <p><strong>Phrase focus:</strong> ${escapeHtml(phrase.teacherNote || phrase.title)}</p>
      <p><strong>Syllables:</strong> ${escapeHtml(summary.syllable_count ?? '—')} acoustic P-center nuclei</p>
      <p><strong>Stress &amp; melody:</strong> ${escapeHtml(formatStressContrastLabel(summary.stress_contrast))} stress contrast · ${escapeHtml(formatMetricValue(summary.pitch_range_st, ' st'))} pitch range (nPVI: ${escapeHtml(formatMetricValue(summary.npvi))})</p>
      <p><strong>Pauses:</strong> ${escapeHtml(summary.pause_count ?? '—')} detected spans</p>
      <p><strong>Rhythm balance:</strong> ${escapeHtml(formatMetricValue(summary.rhythm_balance))}</p>
      <p><strong>Speaking rate:</strong> ${escapeHtml(formatMetricValue(summary.speech_rate, ' syll/s'))} (Articulation: ${escapeHtml(formatMetricValue(summary.articulation_rate, ' syll/s'))})</p>
      <p><strong>Mean speaking note:</strong> ${escapeHtml(summary.mean_note ?? '—')} (${escapeHtml(formatMetricValue(summary.mean_f0_hz, ' Hz'))})</p>
    `;
}

const ROLE_BTN_CLASSES = {
    teacher: {
        active: 'rounded bg-blue-600 px-3 py-1 font-medium text-white hover:bg-blue-700',
        inactive: 'rounded border border-blue-600 bg-white px-3 py-1 font-medium text-blue-700 hover:bg-blue-50',
    },
    student: {
        active: 'rounded bg-emerald-600 px-3 py-1 font-medium text-white hover:bg-emerald-700',
        inactive: 'rounded border border-emerald-600 bg-white px-3 py-1 font-medium text-emerald-700 hover:bg-emerald-50',
    },
};

function _historyCardMeta(lab, record, index, total) {
    const createdAt = record.created_at ? new Date(record.created_at).toLocaleTimeString() : 'Just now';
    const phraseTitle = getPhraseById(record.phrase_id || lab.phraseId)?.title || '';
    return {
        createdAt,
        recordingId: escapeHtml(record.recording_id || ''),
        label: formatRecordingLabel(record, phraseTitle, total - index),
        summary: record.summary || {},
    };
}

function _renderHistoryCard(lab, record, index, total, teacherId, studentId) {
    const isTeacher = record.recording_id === teacherId;
    const isStudent = record.recording_id === studentId;
    const { createdAt, recordingId, label, summary } = _historyCardMeta(lab, record, index, total);
    const teacherCls = isTeacher ? ROLE_BTN_CLASSES.teacher.active : ROLE_BTN_CLASSES.teacher.inactive;
    const studentCls = isStudent ? ROLE_BTN_CLASSES.student.active : ROLE_BTN_CLASSES.student.inactive;

    return `
          <div class="rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
            <div class="flex items-start justify-between gap-3">
              <div>
                <div class="font-medium text-gray-800">${escapeHtml(label)}</div>
                <div class="text-xs text-gray-500">${escapeHtml(createdAt)}</div>
                <div class="mt-2 text-sm text-gray-700">
                  <span class="mr-3">Syllables: ${escapeHtml(summary.syllable_count ?? '—')}</span>
                  <span class="mr-3">Pauses: ${escapeHtml(summary.pause_count ?? '—')}</span>
                  <span>Balance: ${escapeHtml(formatMetricValue(summary.rhythm_balance))}</span>
                </div>
              </div>
              <div class="flex flex-col gap-2 text-xs">
                <button type="button" class="${teacherCls}" data-role="teacher" data-recording-id="${recordingId}">
                  ${isTeacher ? '✓ Teacher sample (clear)' : 'Use as teacher'}
                </button>
                <button type="button" class="${studentCls}" data-role="student" data-recording-id="${recordingId}">
                  ${isStudent ? '✓ Active student take' : 'Select as student'}
                </button>
              </div>
            </div>
          </div>`;
}

export function renderHistory(lab, history) {
    if (!lab.historyEl) return;
    if (history.length === 0) {
        lab.historyEl.innerHTML = '<p class="text-sm text-gray-500">No recordings yet.</p>';
        return;
    }

    const teacherId = lab.getTeacherId();
    const studentId = lab.getStudentId();
    lab.historyEl.innerHTML = history
        .map((record, index) => _renderHistoryCard(lab, record, index, history.length, teacherId, studentId))
        .join('');

    lab.historyEl.querySelectorAll('button[data-role]').forEach((button) => {
        button.addEventListener('click', () => {
            lab.setRole(button.getAttribute('data-role') || '', button.getAttribute('data-recording-id') || '');
        });
    });
}

export function setRhythmTab(lab, tab) {
    lab.activeRhythmTab = tab === 'live' ? 'live' : 'review';
    const isReview = lab.activeRhythmTab === 'review';
    if (lab.reviewPanelEl) lab.reviewPanelEl.classList.toggle('hidden', !isReview);
    if (lab.livePanelEl) lab.livePanelEl.classList.toggle('hidden', isReview);
    const activeCls = 'rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm';
    const inactiveCls = 'rounded-md bg-gray-100 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-200';
    if (lab.reviewTabBtnEl) {
        lab.reviewTabBtnEl.setAttribute('aria-selected', String(isReview));
        lab.reviewTabBtnEl.className = isReview ? activeCls : inactiveCls;
    }
    if (lab.liveTabBtnEl) {
        lab.liveTabBtnEl.setAttribute('aria-selected', String(!isReview));
        lab.liveTabBtnEl.className = !isReview ? activeCls : inactiveCls;
    }
    if (isReview && lab.flowPlaying) lab.stopFlowLoop();
    lab.updateLiveFlowControls();
}

export function renderRhythmViews(lab, history = []) {
    const teacherRecord = lab.getTeacherRecord(history);
    const studentRecord = lab.getStudentRecord(history);
    if (lab.tetherStageEl) {
        lab.tetherStageEl.innerHTML = renderVocAlignTetherDiagnosticSVG({
            phraseId: lab.phraseId,
            profileKey: lab.profileKey,
            teacherRecord,
            studentRecord,
            normFactor: lab.normFactor,
        });
    }
    lab.renderFlowMatrixStage(history);
}

export function renderFlowMatrixStage(lab, history = []) {
    if (!lab.flowStageEl) return;
    const studentRecord = lab.getStudentRecord(history);
    lab.flowStageEl.innerHTML = renderFlowMatrixTrainerSVG({
        phraseId: lab.phraseId,
        beat: lab.flowBeat,
        isResponseBar: lab.flowResponseBar,
        performer: lab.performer,
        liveRecord: studentRecord,
        isAutoRecording: lab.flowAutoRecording,
        isAnalyzing: lab.flowAnalyzing,
        countdownDots: lab.flowCountdownDots,
    });
}

function _updateBar2Button(btn, lab, { studentRecord, isLiveMic, hasAudio }) {
    if (!isLiveMic) {
        btn.disabled = false;
        btn.textContent = lab.flowPreviewMode === 'bar2' ? '■ Stop Demo' : '▶ Play Demo Bar 2';
        btn.classList.remove('opacity-50', 'cursor-not-allowed');
        btn.title = 'Play only the selected demo performer Bar 2 response';
        return;
    }
    const isPreviewing = lab.flowPreviewMode === 'bar2';
    const disabled = !hasAudio && !isPreviewing;
    btn.disabled = disabled;
    btn.textContent = isPreviewing ? '■ Stop Take' : '▶ Play My Take';
    btn.classList.toggle('opacity-50', disabled);
    btn.classList.toggle('cursor-not-allowed', disabled);
    btn.title = disabled
        ? (studentRecord
            ? 'Audio for older saved takes is not kept across reloads.'
            : 'Record a take first with Listen & Speak (2-Bar) or Hold to Record.')
        : 'Play back your recorded Bar 2 take';
}

function _updateFlowActionButtons(lab, state) {
    if (lab.flowListenBtnEl) {
        lab.flowListenBtnEl.textContent = lab.flowPreviewMode === 'model' ? '■ Stop Model' : '🔊 Listen to Model';
    }
    if (lab.flowPlayBtnEl) {
        const idleLabel = state.isLiveMic ? '▶ Listen & Speak (2-Bar)' : '▶ Start 2-Bar Loop';
        lab.flowPlayBtnEl.textContent = lab.flowPlaying ? '■ Stop' : idleLabel;
    }
    if (lab.flowBar2BtnEl) _updateBar2Button(lab.flowBar2BtnEl, lab, state);
}

function _updateSendToReviewButton(lab, { isLiveMic, studentRecord }) {
    const btn = lab.sendToReviewBtnEl;
    if (!btn) return;
    if (isLiveMic && studentRecord) {
        btn.textContent = 'Review My Take in Timing Review →';
        btn.className = 'rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition';
        return;
    }
    btn.textContent = isLiveMic ? 'Open Timing Review →' : 'Review Demo in Timing Review →';
    btn.className = 'rounded-md bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-200 transition';
}

function _countdownBanner(lab) {
    const firstText = String(getPhraseById(lab.phraseId).syllables?.[0]?.text || 'phrase');
    const dotsDisplay = [1, 2, 3].map((idx) => (idx <= lab.flowCountdownDots ? '●' : '○')).join(' ');
    const rem = Math.max(1, 4 - lab.flowCountdownDots);
    return {
        toneClass: 'border-amber-300 bg-amber-50 text-amber-900',
        html: `<strong>Listening — get ready to say &quot;${escapeHtml(firstText)}&quot;</strong> — <span class="font-mono text-amber-700">${dotsDisplay}</span> (${rem})`,
    };
}

function _resolveActiveFlowBanner(lab, isLiveMic) {
    if (lab.flowAutoRecording || lab.flowPhase === 'bar2_record') {
        return {
            toneClass: 'border-red-300 bg-red-50 text-red-900',
            html: '<span class="inline-block w-2 h-2 rounded-full bg-red-600 animate-pulse mr-1.5 align-middle"></span><strong>Recording Bar 2 now — speak!</strong> Auto-stops when Bar 2 ends (no need to hold Record).',
        };
    }
    if (lab.flowPhase === 'count_in' && lab.flowCountdownDots > 0) return _countdownBanner(lab);
    if (lab.flowAnalyzing || lab.flowPhase === 'analyzing') {
        return {
            toneClass: 'border-amber-300 bg-amber-50 text-amber-900',
            html: '<strong>Recording captured — analyzing timing, stress, and melody…</strong>',
        };
    }
    const staticBanners = {
        listen_model: {
            toneClass: 'border-sky-200 bg-sky-50 text-sky-900',
            html: '<strong>Listening to exemplar (Bar 1)…</strong> Notice where the beat markers and stressed syllables land.',
        },
        preparing: {
            toneClass: 'border-sky-200 bg-sky-50 text-sky-900',
            html: isLiveMic
                ? '<strong>Bar 1 — Listen to model…</strong> 3-dot countdown follows before Bar 2 auto-records.'
                : '<strong>Bar 1 — Model Call…</strong> Demo response follows in Bar 2.',
        },
        preview_bar2: {
            toneClass: 'border-emerald-200 bg-emerald-50 text-emerald-900',
            html: isLiveMic
                ? '<strong>Playing your Bar 2 take…</strong> Watch how your captured syllables line up against the Ghost Trail.'
                : '<strong>Playing Demo Bar 2 response…</strong>',
        },
    };
    const key = lab.flowPhase === 'bar1_listen' ? 'preparing' : lab.flowPhase;
    return staticBanners[key] || null;
}

function _resolveFlowBannerSpec(lab, { isLiveMic, studentRecord, hasAudio }) {
    const active = _resolveActiveFlowBanner(lab, isLiveMic);
    if (active) return active;
    if (lab.flowBannerMessage) {
        return {
            toneClass: lab.flowBannerIsError
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-amber-200 bg-amber-50 text-amber-900',
            html: escapeHtml(lab.flowBannerMessage),
        };
    }
    if (isLiveMic && studentRecord) {
        const phrase = getPhraseById(lab.phraseId);
        const sum = studentRecord.summary || {};
        const matchedCount = buildFlowPerformerTrails(phrase, 'recorded_take', studentRecord).filter((t) => !t.isMissing).length;
        const stressLabel = formatStressContrastLabel(sum.stress_contrast);
        const npviText = formatMetricValue(sum.npvi);
        const replayHint = hasAudio ? 'Click <strong>Play My Take</strong> to hear yourself, or ' : '';
        return {
            toneClass: 'border-emerald-200 bg-emerald-50 text-emerald-900',
            html: `<strong>✓ Take captured (${matchedCount}/${phrase.syllables.length} syllables aligned · Stress: ${escapeHtml(stressLabel)} · nPVI ${escapeHtml(npviText)}).</strong> ${replayHint}click <strong>Review My Take in Timing Review →</strong> for the full comparison.`,
        };
    }
    if (isLiveMic) {
        return {
            toneClass: 'border-indigo-200 bg-indigo-50 text-indigo-900',
            html: '1. Click <strong>Listen to Model</strong> to hear the exemplar. 2. Click <strong>Listen &amp; Speak (2-Bar)</strong> — Bar 1 plays the model with an in-tempo 3-dot countdown, then Bar 2 auto-records seamlessly.',
        };
    }
    return {
        toneClass: 'border-slate-200 bg-slate-50 text-slate-800',
        html: '<strong>Demo Performer Mode:</strong> Click <strong>Listen to Model</strong>, <strong>Start 2-Bar Loop</strong>, or <strong>Play Demo Bar 2</strong> to inspect how this timing pattern sounds.',
    };
}

export function updateLiveFlowControls(lab, history = lab.loadHistory()) {
    const studentRecord = lab.getStudentRecord(history);
    const isLiveMic = lab.performer === 'recorded_take';
    const hasAudio = Boolean(studentRecord && lab._getRecordingAudioEntry(studentRecord.recording_id)?.url);
    const state = { studentRecord, isLiveMic, hasAudio };

    _updateFlowActionButtons(lab, state);
    _updateSendToReviewButton(lab, state);
    if (!lab.flowBannerEl) return;

    const { toneClass, html } = _resolveFlowBannerSpec(lab, state);
    lab.flowBannerEl.className = `rounded-lg border px-3.5 py-2.5 text-xs ${toneClass}`;
    lab.flowBannerEl.innerHTML = html;
}
