/**
 * "Send to Developer" interaction packet export modal & handlers.
 */

import { getSettings } from './microphone.js';

import { applyReportChange, buildReportFields, readSelections, renderSelections } from './feedback_form.js';
let removeOpenHandler = null;

function fallbackExaggeration() {
    return { enabled: false, showContactHighlight: false };
}

export function collectTabContext(tabName) {
    const clientTelemetry = window.__SPEECH_GUIDER_TELEMETRY__ || null;
    const micLabel = getSettings().microphone_label || '';

    if (tabName === 'analysis') {
        const targetText = window.recorder?.lastAnalysisResult?.target_text || document.getElementById('target_text')?.value || '';
        const res = window.recorder?.lastAnalysisResult || null;
        const snap = window.recorder?.getTelemetrySnapshot?.() || null;
        const compactPayload = res
            ? {
                analysis: res,
                reference: snap?.reference || null,
                comparison: snap?.comparison || null,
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
            reference: lab?.lastReferenceResult || null,
            student_analysis: lab?.lastStudentResult || null,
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

export function initFeedbackExport() {
    const modal = document.getElementById('dev-feedback-modal');
    const form = document.getElementById('dev-feedback-form');
    const fields = document.getElementById('dev-feedback-fields');
    if (!modal || !form || !fields) return;
    if (form.dataset.feedbackExportBound === 'true') return;
    form.dataset.feedbackExportBound = 'true';
    removeOpenHandler?.();
    buildReportFields(fields);
    const submit = document.getElementById('dev-feedback-submit');
    const status = document.getElementById('dev-feedback-status');
    const note = document.getElementById('dev-feedback-note');
    const cancel = document.getElementById('dev-feedback-cancel');
    let activeTab = 'analysis';
    let preferences = null;
    let saveQueue = Promise.resolve();
    let opener = null;
    let closeTimer = null;
    let noteTimer = null;
    let busy = false;
    let opening = false;

    const api = async (url, options) => {
        const response = await fetch(url, options);
        let data;
        try {
            data = await response.json();
        } catch {
            if (!response.ok) throw new Error(`Server error (HTTP ${response.status}).`);
            throw new Error('Unexpected response from server.');
        }
        if (!response.ok) throw new Error(typeof data?.detail === 'string' ? data.detail : 'Could not save report.');
        return data;
    };
    const close = () => {
        if (busy) return;
        clearTimeout(closeTimer);
        clearTimeout(noteTimer);
        if (!fields.disabled) retain();
        modal.classList.add('hidden');
        document.body.classList.remove('feedback-open');
        opener?.focus();
    };
    const retain = () => {
        if (!preferences || busy) return;
        const selections = readSelections(fields);
        preferences.selections = selections;
        saveQueue = saveQueue.then(() => api('/api/feedback-preferences', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(selections),
        })).catch(() => { status.textContent = 'Selections could not be retained. Saving the report will retry.'; });
    };
    fields.addEventListener('change', event => {
        applyReportChange(fields, event.target, preferences);
        retain();
    });
    fields.addEventListener('click', event => {
        if (event.target.name !== 'judgment' || preferences?.selections?.judgment !== event.target.value) return;
        applyReportChange(fields, event.target, preferences);
        retain();
    });
    fields.addEventListener('input', event => {
        if (event.target.name !== 'animation_note') return;
        clearTimeout(noteTimer);
        noteTimer = setTimeout(retain, 350);
    });
    const open = async button => {
        if (opening) return;
        opening = true;
        clearTimeout(closeTimer);
        opener = button;
        activeTab = button.getAttribute('data-dev-export-tab') || window.currentTab || 'analysis';
        document.getElementById('dev-feedback-tab-label').textContent = activeTab;
        const context = collectTabContext(activeTab);
        document.getElementById('dev-feedback-audio-badge').textContent = context.audioBlob ? 'Recording attached' : 'No recording available';
        status.textContent = preferences ? '' : 'Loading saved selections…';
        modal.classList.remove('hidden');
        document.body.classList.add('feedback-open');
        fields.disabled = true;
        submit.disabled = true;
        try {
            if (!preferences) preferences = await api('/api/feedback-preferences');
            renderSelections(fields, preferences);
            fields.disabled = false;
            submit.disabled = false;
            status.textContent = '';
            fields.querySelector('input')?.focus();
        } catch (error) {
            status.textContent = `${error.message} Close and reopen to retry.`;
        } finally {
            opening = false;
        }
    };
    const openHandler = event => {
        const button = event.target.closest?.('[data-dev-export-tab]');
        if (button) void open(button);
    };
    document.addEventListener('click', openHandler);
    removeOpenHandler = () => document.removeEventListener('click', openHandler);
    cancel?.addEventListener('click', close);
    modal.addEventListener('click', event => { if (event.target === modal) close(); });
    modal.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); close(); }
        if (event.key !== 'Tab') return;
        const focusable = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled)')]
            .filter(element => !element.closest('.hidden') && !element.closest('fieldset:disabled'))
            .filter(element => {
                if (element.type !== 'radio' || element.checked) return true;
                const group = [...form.querySelectorAll(`input[type="radio"][name="${element.name}"]`)];
                return !group.some(radio => radio.checked) && group[0] === element;
            });
        const first = focusable[0], last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    });
    form.addEventListener('submit', async event => {
        event.preventDefault();
        if (busy || !preferences) return;
        clearTimeout(noteTimer);
        const selections = readSelections(fields);
        busy = true;
        submit.disabled = true;
        fields.disabled = true;
        note.disabled = true;
        cancel.disabled = true;
        status.textContent = 'Saving report…';
        let success = false;
        try {
            await saveQueue;
            const context = collectTabContext(activeTab);
            const streams = context.parityStreams.map(stream => ({
                stream_id: stream.stream_id, view: stream.view, side: stream.side,
                display_meta: stream.displayMeta || {},
                display_trace_json: stream.displayTrace?.count?.() ? stream.displayTrace.attachment().text : null,
            }));
            if (!streams.length) streams.push({ unavailable_reason: context.parityUnavailableReason || 'No live animation trace is available in this view.' });
            const body = new FormData();
            body.append('tab', context.tab);
            body.append('note', note.value);
            body.append('target_text', context.targetText);
            body.append('report_json', JSON.stringify(selections));
            body.append('payload_file', new Blob([JSON.stringify({ ...context.payload, prompt_id: context.promptId })], { type: 'application/json' }), 'report_data.json');
            body.append('include_parity_trace', 'true');
            body.append('parity_streams_file', new Blob([JSON.stringify(streams)], { type: 'application/json' }), 'parity_streams.json');
            if (context.audioBlob) body.append('audio', context.audioBlob, context.audioFilename);
            const result = await api('/api/export-feedback', { method: 'POST', body });
            if (result.preferences) {
                preferences = result.preferences;
                renderSelections(fields, preferences);
            }
            note.value = '';
            const nextId = preferences?.selections?.speaker_id || selections.speaker_id;
            status.textContent = `Saved ${selections.speaker_id}. Next: ${nextId}.`;
            success = true;
            closeTimer = setTimeout(close, 900);
        } catch (error) {
            status.textContent = `Save failed: ${error.message}`;
        } finally {
            busy = false;
            submit.disabled = success;
            fields.disabled = success;
            note.disabled = false;
            cancel.disabled = false;
        }
    });
}
