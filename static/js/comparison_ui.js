import { getSettings } from './microphone.js';

export function formatComparisonTime(seconds) {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 100);
    return `${mins}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(2, '0')}`;
}

export function showReferenceStatus(status, errorMessage = null) {
    const statusEl = document.getElementById('comparison-ref-status');
    if (!statusEl) return;
    const statusMap = {
        empty: { text: 'Enter text to generate a reference.', class: 'text-gray-500' },
        idle: { text: 'Ready to generate a reference.', class: 'text-gray-500' },
        preparing: { text: 'Preparing reference...', class: 'text-amber-600' },
        ready: { text: 'Reference ready', class: 'text-green-600' },
        cached: { text: 'Reference ready (cached)', class: 'text-green-600' },
        error: { text: errorMessage ? `Error: ${errorMessage}` : 'Reference generation failed', class: 'text-red-600' },
    };
    const info = statusMap[status] || statusMap.error;
    statusEl.textContent = info.text;
    statusEl.className = `text-sm ${info.class}`;
}

export function showStudentStatus(status, errorMessage = '') {
    const statusEl = document.getElementById('comparison-student-status');
    if (!statusEl) return;
    const statusMap = {
        idle: { text: '', class: 'text-gray-500' },
        recording: { text: 'Recording. Click Stop when finished.', class: 'text-amber-600' },
        analyzing: { text: 'Analyzing pronunciation...', class: 'text-amber-600' },
        ready: { text: 'Student recording ready', class: 'text-green-600' },
        error: { text: errorMessage || 'Analysis failed', class: 'text-red-600' },
    };
    const info = statusMap[status] || statusMap.error;
    statusEl.textContent = info.text;
    statusEl.className = `text-sm ${info.class}`;
}

export function updateRecordButton(isRecording) {
    const btn = document.getElementById('comparison-record-btn');
    if (!btn) return;
    if (isRecording) {
        btn.textContent = '⏹ Stop';
        btn.classList.remove('bg-red-500');
        btn.classList.add('bg-amber-500');
    } else {
        btn.textContent = '🔴 Record';
        btn.classList.remove('bg-amber-500');
        btn.classList.add('bg-red-500');
    }
}

export function updateSpeedBadge(speed) {
    const badge = document.getElementById('comparison-speed-badge');
    if (!badge) return;
    const rate = Number(speed);
    if (rate < 1) {
        badge.textContent = `Slow Motion (${rate}x)`;
        badge.className = 'inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-medium text-amber-800';
    } else if (rate === 1) {
        badge.textContent = 'Normal (1.0x)';
        badge.className = 'inline-flex items-center rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800';
    } else {
        badge.textContent = `Fast (${rate}x)`;
        badge.className = 'inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-800';
    }
}

export function updateLoopDisplay(controller) {
    const rangeEl = document.getElementById('comparison-loop-range');
    const loop = controller?.loopRegion || { start: 0, end: 0, enabled: false };
    const hasBounds = loop.enabled || loop.start > 0 || loop.end > 0;
    if (rangeEl) {
        const active = loop.enabled ? ' (Active)' : '';
        rangeEl.textContent = hasBounds ? `${formatComparisonTime(loop.start)} – ${formatComparisonTime(loop.end)}${active}` : '';
    }
    for (const id of ['comparison-loop-in', 'comparison-loop-out']) {
        const btn = document.getElementById(id);
        if (!btn) continue;
        btn.classList.toggle('bg-blue-100', hasBounds);
        btn.classList.toggle('text-blue-700', hasBounds);
        btn.classList.toggle('bg-gray-200', !hasBounds);
    }
}

const TRANSPORT_CONTROLS = [
    'comparison-ref-play', 'comparison-student-play', 'comparison-ref-scrub',
    'comparison-student-scrub', 'comparison-speed', 'comparison-loop',
    'comparison-loop-in', 'comparison-loop-out', 'comparison-link',
];

function _updateTransportControls(lab, hasRef, hasStudent) {
    const recordingLocked = lab.isRecording || lab.isStartingRecording;
    for (const id of TRANSPORT_CONTROLS) {
        const el = document.getElementById(id);
        if (!el) continue;
        const isRef = id.includes('ref');
        const isStudent = id.includes('student');
        const canUse = isRef ? hasRef : (isStudent ? hasStudent : (hasRef || hasStudent));
        el.disabled = !canUse || recordingLocked;
    }
}

function _updateAnimationSurfaces(hasRef, hasStudent, lockInput) {
    for (const [id, loaded] of [['comparison-ref-animation', hasRef], ['comparison-student-animation', hasStudent]]) {
        const surface = document.getElementById(id);
        if (surface) surface.disabled = !loaded || lockInput;
    }
}

function _updateComparisonRecordBtn(busy, hasRef) {
    const recordBtn = document.getElementById('comparison-record-btn');
    if (!recordBtn) return;
    const microphoneDisabled = getSettings().microphone_enabled === false;
    recordBtn.disabled = busy || !hasRef || microphoneDisabled;
    recordBtn.title = microphoneDisabled ? 'Microphone is off in Settings' : '';
}

export function updateComparisonUIState(lab) {
    const busy = Boolean(lab.pendingRequestController || lab.isStartingRecording || lab.isAnalyzingRecording);
    const lockInput = busy || lab.isRecording;
    const target = document.getElementById('comparison-target-text');
    const textLimit = Number(target?.dataset.textLimit);
    // Python counts Unicode code points, while JavaScript string length counts UTF-16 units.
    const textTooLong = Array.from(lab.currentTargetText).length > textLimit;
    if (target) {
        target.disabled = lockInput;
        target.setAttribute('aria-invalid', String(textTooLong));
    }
    const generate = document.getElementById('comparison-generate');
    if (generate) generate.disabled = lockInput || !lab.currentTargetText || textTooLong;
    if (textTooLong) lab.showReferenceStatus('error', `Shorten the target text to ${textLimit} characters or fewer.`);
    lab.updateDurationMatching(lockInput);
    _updateTransportControls(lab, lab.referenceLoaded, lab.studentLoaded);
    lab.updateLoopDisplay();
    _updateAnimationSurfaces(lab.referenceLoaded, lab.studentLoaded, lockInput);
    _updateComparisonRecordBtn(busy, lab.referenceLoaded);
}

function _durationMatchUnavailableMessage(controller) {
    const refSpeech = controller.tracks?.reference?.speech;
    const stuSpeech = controller.tracks?.student?.speech;
    const minSpan = Math.min(refSpeech?.span ?? 0, stuSpeech?.span ?? 0);
    return (!refSpeech || !stuSpeech || minSpan < 0.35)
        ? 'Clip is too short (< 0.35 s of speech) for timing match; record a slightly longer phrase.'
        : 'Timing match unavailable. Check that the whole sentence was recorded at a similar pace.';
}

export function updateDurationMatching(lab, busy = false) {
    const toggle = document.getElementById('comparison-match-duration');
    if (!toggle) return;
    const status = document.getElementById('comparison-match-status');
    const hasBoth = lab.referenceLoaded && lab.studentLoaded;
    const rate = hasBoth ? lab.controller.getMatchRate() : null;
    toggle.disabled = busy || rate === null;
    toggle.checked = lab.controller.durationMatching;
    if (!status) return;
    if (!hasBoth) { status.textContent = 'Record the full target text to match durations.'; return; }
    if (rate === null) { status.textContent = _durationMatchUnavailableMessage(lab.controller); return; }
    status.textContent = toggle.checked
        ? `Recording plays at ${Math.round(rate * 100)}% of its original pace before the Speed setting.`
        : 'Turn on after confirming you recorded all the words.';
}

function _copyExaggeration(renderer) {
    return renderer?.contactExaggeration ? { ...renderer.contactExaggeration } : null;
}

function _appendParityStream(streams, reasons, { label, side, meta, displayTrace, playbackRate, contactExaggeration, referenceSource }) {
    if (meta?.parity_stream_id) {
        streams.push({
            stream_id: meta.parity_stream_id,
            view: 'Comparison',
            side,
            summary: meta.parity_trace_summary,
            displayTrace,
            displayMeta: { playback_rate: playbackRate, contact_exaggeration: contactExaggeration, reference_source: referenceSource },
        });
    } else if (meta?.parity_trace_unavailable_reason) {
        reasons.push(`${label}: ${meta.parity_trace_unavailable_reason}`);
    }
}

function _collectComparisonParity(lab, refEx, studentEx, playbackRate) {
    const refMeta = lab.lastReferenceMeta;
    const stuMeta = lab.lastStudentMeta;
    const refSource = refMeta?.reference_source ?? null;
    const parityStreams = [];
    const unavailableReasons = [];
    _appendParityStream(parityStreams, unavailableReasons, {
        label: 'Reference', side: 'reference', meta: refMeta, displayTrace: lab.refDisplayTrace,
        playbackRate, contactExaggeration: refEx, referenceSource: refMeta?.reference_source,
    });
    _appendParityStream(parityStreams, unavailableReasons, {
        label: 'Student', side: 'student', meta: stuMeta, displayTrace: lab.studentDisplayTrace,
        playbackRate, contactExaggeration: studentEx, referenceSource: refSource,
    });
    return { refMeta, stuMeta, refSource, parityStreams, unavailableReasons };
}

export function buildComparisonTelemetrySnapshot(lab) {
    const refEx = _copyExaggeration(lab.refRenderer);
    const studentEx = _copyExaggeration(lab.studentRenderer);
    const playbackRate = Number(lab.controller?.playbackSpeed) || 1;
    const { refMeta, stuMeta, refSource, parityStreams, unavailableReasons } = _collectComparisonParity(lab, refEx, studentEx, playbackRate);
    return {
        contact_exaggeration: studentEx || refEx,
        reference_contact_exaggeration: refEx,
        student_contact_exaggeration: studentEx,
        playback_rate: playbackRate,
        linked_playheads: Boolean(lab.controller?.linkedPlayheads),
        duration_matching: Boolean(lab.controller?.durationMatching),
        reference_source: refSource,
        reference_cached: refMeta ? Boolean(refMeta.cached) : null,
        audio_quality: stuMeta?.audio_quality ?? null,
        integration_meta: stuMeta?.integration_meta ?? null,
        parityStreams,
        parityUnavailableReason: unavailableReasons.join(' ') || null,
    };
}
