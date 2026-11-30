/**
 * "Send to Developer" interaction packet export modal & handlers.
 */

import { getSettings } from './microphone.js';

const FEEDBACK_CATEGORIES = [
    'Bug report',
    'Dysfluent speech',
    '/t/ /d/ ends',
    '/r/ ends',
    'Timing',
    'Bad animation',
    'Missed / false cue',
    'Other',
];

function fallbackExaggeration() {
    return { enabled: false, showContactHighlight: false };
}

export function collectTabContext(tabName) {
    const clientTelemetry = window.__SPEECH_GUIDER_TELEMETRY__ || null;
    const micLabel = getSettings().microphone_label || '';

    if (tabName === 'analysis') {
        const targetText = document.getElementById('target_text')?.value || '';
        const res = window.recorder?.lastAnalysisResult || null;
        const snap = window.recorder?.getTelemetrySnapshot?.() || null;
        const compactPayload = res
            ? {
                status: res.status,
                integration_meta: res.integration_meta,
                alignment_meta: res.alignment_meta,
                prosody: res.prosody,
                alignment: res.alignment,
                pronunciation_diagnostics: res.pronunciation_diagnostics,
                errors: res.errors,
                audio_quality: snap?.audio_quality || res.audio_quality || null,
                telemetry: res.telemetry || clientTelemetry,
                contact_exaggeration: snap?.contact_exaggeration || fallbackExaggeration(),
                playback_rate: snap?.playback_rate ?? 1.0,
                mic_label: micLabel,
            }
            : {
                telemetry: clientTelemetry,
                contact_exaggeration: snap?.contact_exaggeration || fallbackExaggeration(),
                playback_rate: snap?.playback_rate ?? 1.0,
                mic_label: micLabel,
            };
        return {
            tab: 'analysis',
            targetText,
            promptId: snap?.prompt_id || document.getElementById('diagnostic-passage-select')?.value || 'custom',
            audioBlob: window.recorder?.lastAudioBlob || null,
            audioFilename: 'analysis_recording.wav',
            payload: compactPayload,
            parityStreams: snap?.parityStreams || [],
            parityUnavailableReason: snap?.parityUnavailableReason || null,
        };
    }

    if (tabName === 'prosody') {
        const prosody = window.prosodyLabRecorder;
        const customText = document.getElementById('prosody-custom-text')?.value || '';
        const phraseSelect = document.getElementById('prosody-phrase-select');
        const phraseLabel = phraseSelect?.selectedOptions?.[0]?.textContent || customText;
        const history = prosody?.loadHistory?.() || [];
        return {
            tab: 'prosody',
            targetText: prosody?.phraseId === 'custom' ? customText : phraseLabel,
            promptId: prosody?.phraseId || 'custom',
            audioBlob: prosody?.latestRecordedBlob || null,
            audioFilename: 'prosody_recording.wav',
            payload: {
                phrase_id: prosody?.phraseId,
                audio_mode: prosody?.audioMode,
                latest_record: history[0] || null,
                telemetry: clientTelemetry,
                mic_label: micLabel,
            },
            parityStreams: [],
            parityUnavailableReason: 'R5 parity capture applies to Analysis and Comparison Lab views.',
        };
    }

    const lab = window.comparisonLab;
    const snap = lab?.getTelemetrySnapshot?.() || null;
    return {
        tab: 'comparison',
        targetText: document.getElementById('comparison-target-text')?.value || lab?.currentTargetText || '',
        promptId: 'custom',
        audioBlob: lab?.lastStudentAudioBlob || null,
        audioFilename: 'comparison_student.wav',
        payload: {
            reference_loaded: Boolean(lab?.referenceLoaded),
            student_loaded: Boolean(lab?.studentLoaded),
            reference_source: snap?.reference_source ?? null,
            reference_cached: snap?.reference_cached ?? null,
            contact_exaggeration: snap?.contact_exaggeration || fallbackExaggeration(),
            reference_contact_exaggeration: snap?.reference_contact_exaggeration || fallbackExaggeration(),
            student_contact_exaggeration: snap?.student_contact_exaggeration || fallbackExaggeration(),
            playback_rate: snap?.playback_rate ?? 1.0,
            linked_playheads: snap?.linked_playheads ?? null,
            duration_matching: snap?.duration_matching ?? null,
            audio_quality: snap?.audio_quality || null,
            integration_meta: snap?.integration_meta || null,
            telemetry: clientTelemetry,
            mic_label: micLabel,
        },
        parityStreams: snap?.parityStreams || [],
        parityUnavailableReason: snap?.parityUnavailableReason || null,
    };
}

function renderAttachmentPreview(previewEl, ctx, includeParity) {
    if (!previewEl) return;
    const lines = ['Attachments: interaction.json, note.txt'];
    if (ctx.audioBlob) {
        lines[0] += `, ${ctx.audioFilename}`;
    }
    if (includeParity) {
        if (ctx.parityStreams.length > 0) {
            ctx.parityStreams.forEach((stream) => {
                const displayCount = stream.displayTrace?.count?.() ?? 0;
                const displayNote = displayCount > 0 ? `, display_frames.json (${displayCount} frames)` : '';
                lines.push(
                    `+ r5_parity/${stream.stream_id}/ (build.json, input_pcm.npy, raw_windows.npy, committed_11ch.npy, packet_index.json${displayNote})`,
                );
            });
        } else {
            lines.push(
                `R5 parity trace unavailable: ${ctx.parityUnavailableReason || 'Enable R5 parity trace in Settings and re-analyze to attach.'}`,
            );
        }
    }
    previewEl.textContent = '';
    lines.forEach((line) => {
        const row = document.createElement('div');
        row.textContent = line;
        previewEl.appendChild(row);
    });
}

export function initFeedbackExport() {
    const modal = document.getElementById('dev-feedback-modal');
    const form = document.getElementById('dev-feedback-form');
    const cancelBtn = document.getElementById('dev-feedback-cancel');
    const categoriesBox = document.getElementById('dev-feedback-categories');
    const noteInput = document.getElementById('dev-feedback-note');
    const statusEl = document.getElementById('dev-feedback-status');
    const tabLabel = document.getElementById('dev-feedback-tab-label');
    const audioBadge = document.getElementById('dev-feedback-audio-badge');
    const includeParityBox = document.getElementById('dev-feedback-include-parity');
    const attachmentsPreview = document.getElementById('dev-feedback-attachments-preview');
    const intakeEnabledBox = document.getElementById('dev-feedback-intake-enabled');
    const intakeSpeakerInput = document.getElementById('dev-feedback-intake-speaker');
    const intakeL1Input = document.getElementById('dev-feedback-intake-l1');
    const intakeMicSelect = document.getElementById('dev-feedback-intake-mic');
    const intakeJudgmentSelect = document.getElementById('dev-feedback-intake-judgment');
    const intakeRealizationSelect = document.getElementById('dev-feedback-intake-realization');
    const intakeAnimFlagSelect = document.getElementById('dev-feedback-intake-animflag');
    const intakePermReviewBox = document.getElementById('dev-feedback-intake-perm-review');
    const intakePermTrainingBox = document.getElementById('dev-feedback-intake-perm-training');
    const submitBtn = document.getElementById('dev-feedback-submit');
    if (!modal || !form || !categoriesBox) return;

    let activeTab = 'analysis';

    if (categoriesBox.children.length === 0) {
        FEEDBACK_CATEGORIES.forEach((label) => {
            const pill = document.createElement('label');
            pill.className = 'inline-flex items-center gap-1.5 rounded-full border border-gray-300 bg-gray-50 px-3 py-1 text-xs text-gray-700 cursor-pointer hover:bg-blue-50';
            const input = document.createElement('input');
            input.type = 'checkbox';
            input.value = label;
            input.className = 'rounded text-blue-600';
            const span = document.createElement('span');
            span.textContent = label;
            pill.append(input, span);
            categoriesBox.appendChild(pill);
        });
    }

    const refreshPreview = () => {
        const ctx = collectTabContext(activeTab);
        renderAttachmentPreview(attachmentsPreview, ctx, Boolean(includeParityBox?.checked));
        return ctx;
    };

    includeParityBox?.addEventListener('change', refreshPreview);

    const openModal = (tabName) => {
        activeTab = tabName || window.currentTab || 'analysis';
        const ctx = collectTabContext(activeTab);
        if (tabLabel) tabLabel.textContent = activeTab;
        if (audioBadge) {
            audioBadge.textContent = ctx.audioBlob ? 'Includes recorded audio' : 'No audio recorded yet (metadata/text only)';
            audioBadge.className = ctx.audioBlob
                ? 'inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800'
                : 'inline-flex items-center rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-600';
        }
        if (includeParityBox) {
            includeParityBox.checked = Boolean(
                getSettings().parity_trace_enabled && ctx.parityStreams.length > 0,
            );
        }
        if (intakeEnabledBox) intakeEnabledBox.checked = false;
        if (statusEl) statusEl.textContent = '';
        if (noteInput) noteInput.value = '';
        categoriesBox.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
            cb.checked = false;
        });
        renderAttachmentPreview(attachmentsPreview, ctx, Boolean(includeParityBox?.checked));
        modal.classList.remove('hidden');
        noteInput?.focus();
    };

    const closeModal = () => {
        modal.classList.add('hidden');
    };

    document.querySelectorAll('[data-dev-export-tab]').forEach((btn) => {
        btn.addEventListener('click', () => openModal(btn.getAttribute('data-dev-export-tab')));
    });

    cancelBtn?.addEventListener('click', closeModal);
    modal.addEventListener('click', (event) => {
        if (event.target === modal) closeModal();
    });

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const ctx = collectTabContext(activeTab);
        const includeParity = Boolean(includeParityBox?.checked);
        const intakeEnabled = Boolean(intakeEnabledBox?.checked);

        if (intakeEnabled) {
            if (!ctx.audioBlob) {
                if (statusEl) statusEl.textContent = 'Record or load audio before saving to R6 intake.';
                return;
            }
            if (!intakeSpeakerInput?.value?.trim()) {
                if (statusEl) statusEl.textContent = 'Enter a pseudonymous Speaker ID for R6 intake.';
                intakeSpeakerInput?.focus();
                return;
            }
        }

        if (submitBtn) submitBtn.disabled = true;
        if (statusEl) statusEl.textContent = 'Saving packet…';

        const selectedCats = Array.from(categoriesBox.querySelectorAll('input[type="checkbox"]:checked'))
            .map((cb) => cb.value);
        const formData = new FormData();
        formData.append('tab', ctx.tab);
        formData.append('categories', JSON.stringify(selectedCats));
        formData.append('note', noteInput?.value || '');
        formData.append('target_text', ctx.targetText);
        formData.append('payload_json', JSON.stringify(ctx.payload));
        formData.append('include_parity_trace', String(includeParity));

        if (includeParity) {
            const streamsPayload = ctx.parityStreams.map((stream) => {
                const hasDisplay = (stream.displayTrace?.count?.() ?? 0) > 0;
                const displayAtt = hasDisplay ? stream.displayTrace.attachment() : null;
                return {
                    stream_id: stream.stream_id,
                    view: stream.view,
                    side: stream.side,
                    display_meta: stream.displayMeta || {},
                    display_trace_json: displayAtt?.text || null,
                };
            });
            if (streamsPayload.length === 0 && ctx.parityUnavailableReason) {
                streamsPayload.push({ unavailable_reason: ctx.parityUnavailableReason });
            }
            // Display geometry can exceed the multipart parser's 1 MB text-field limit.
            formData.append('parity_streams_file', new Blob(
                [JSON.stringify(streamsPayload)], { type: 'application/json' },
            ), 'parity_streams.json');
        }

        if (intakeEnabled) {
            formData.append('intake_json', JSON.stringify({
                enabled: true,
                task_id: 'G2',
                speaker_id: intakeSpeakerInput?.value?.trim() || '',
                l1_background: intakeL1Input?.value?.trim() || 'unspecified',
                mic_profile: intakeMicSelect?.value || 'device_builtin',
                prompt_id: ctx.promptId || 'custom',
                permission_review: Boolean(intakePermReviewBox?.checked),
                permission_training: Boolean(intakePermTrainingBox?.checked),
                listener_judgment: intakeJudgmentSelect?.value || '',
                heard_realization: intakeRealizationSelect?.value || '',
                animation_flag: intakeAnimFlagSelect?.value || '',
            }));
        }

        if (ctx.audioBlob) {
            formData.append('audio', ctx.audioBlob, ctx.audioFilename);
        }

        try {
            const resp = await fetch('/api/export-feedback', {
                method: 'POST',
                body: formData,
            });
            if (!resp.ok) {
                const err = await resp.json().catch(() => null);
                throw new Error(err?.detail || `HTTP ${resp.status}`);
            }
            const data = await resp.json();
            if (statusEl) {
                const intakeNote = data.r6_intake?.recording_id
                    ? ` + R6 intake (${data.r6_intake.recording_id})`
                    : '';
                statusEl.textContent = `Saved to Builds folder (${data.folder_name})${intakeNote}.`;
            }
            setTimeout(closeModal, 900);
        } catch (err) {
            if (statusEl) {
                statusEl.textContent = `Export failed: ${err.message}`;
            }
        } finally {
            if (submitBtn) submitBtn.disabled = false;
        }
    });
}
