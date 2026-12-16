import { initFeedbackExport } from './feedback_export.js';
import './ipa_tooltips.js';
import './recorder.js';
import { initSpeechTeacher } from './speech_teacher.js';

window.currentTab = 'analysis';

window.switchTab = function switchTab(tabName) {
    const previousTab = window.currentTab;
    if (previousTab === 'comparison' && tabName !== 'comparison') {
        window.comparisonLab?.leave();
    }
    window.currentTab = tabName;

    document.querySelectorAll('.tab-btn').forEach((btn) => {
        btn.classList.remove('tab-btn-active', 'text-blue-600', 'border-b-2', 'border-blue-600');
        btn.classList.add('text-gray-500');
        btn.setAttribute('aria-selected', 'false');
    });
    const activeBtn = document.getElementById(`tab-btn-${tabName}`);
    if (activeBtn) {
        activeBtn.classList.add('tab-btn-active', 'text-blue-600', 'border-b-2', 'border-blue-600');
        activeBtn.classList.remove('text-gray-500');
        activeBtn.setAttribute('aria-selected', 'true');
    }

    document.querySelectorAll('.tab-panel').forEach((panel) => panel.classList.add('hidden'));
    const activePanel = document.getElementById(`tab-panel-${tabName}`);
    if (activePanel) activePanel.classList.remove('hidden');

    window.dispatchEvent(new CustomEvent('speechguider:tabchange', { detail: tabName }));

    if (previousTab === 'analysis' && tabName !== 'analysis') {
        void resetRecorderInput(window.recorder);
    }
    if (previousTab === 'prosody' && tabName !== 'prosody') {
        window.prosodyLabRecorder?.stopAllAudio();
        window.prosodyLabRecorder?.stopFlowLoop();
        void resetRecorderInput(window.prosodyLabRecorder);
    }
    if (tabName === 'prosody' && window.prosodyLabRecorder) {
        window.prosodyLabRecorder.renderFromStorage();
        void queueRecorderOp(window.prosodyLabRecorder, () => window.prosodyLabRecorder.init());
    }
    if (tabName === 'analysis' && window.recorder) {
        void queueRecorderOp(window.recorder, () => window.recorder.init());
    }
};

const recorderOpChains = new WeakMap();

function queueRecorderOp(recorder, operation) {
    if (!recorder || recorder.destroyed) return Promise.resolve();
    const prev = recorderOpChains.get(recorder) || Promise.resolve();
    const next = prev
        .catch(() => {})
        .then(() => (recorder.destroyed ? undefined : operation()));
    recorderOpChains.set(recorder, next);
    return next;
}

async function resetRecorderInput(recorder) {
    if (!recorder || recorder.destroyed) return;
    await queueRecorderOp(recorder, () => recorder.resetInput?.());
}

window.addEventListener('speechguider:settingschange', ({ detail: { previous, next } }) => {
    if (previous.microphone_enabled !== next.microphone_enabled ||
        previous.microphone_device_id !== next.microphone_device_id ||
        previous.microphone_label !== next.microphone_label) {
        void resetRecorderInput(window.recorder);
        void resetRecorderInput(window.prosodyLabRecorder);
        if (next.microphone_enabled === false) {
            window.comparisonLab?.cancelRecording?.();
            if (!window.comparisonLab?.cancelRecording) window.comparisonLab?.stopRecording?.({ cancel: true });
        }
    }
});

export function autoResizeTextarea(el) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    el.style.height = 'auto';
    if (el.scrollHeight <= 0) return;
    const style = typeof window !== 'undefined' ? window.getComputedStyle?.(el) : null;
    const borderY = style
        ? (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0)
        : 0;
    const needed = Math.ceil(el.scrollHeight + borderY);
    const viewportHeight = typeof window !== 'undefined' && Number.isFinite(window.innerHeight) && window.innerHeight > 0
        ? window.innerHeight
        : 800;
    const maxHeight = Math.max(200, Math.round(viewportHeight * 0.5));
    if (needed > maxHeight) {
        el.style.height = `${maxHeight}px`;
        el.style.overflowY = 'auto';
    } else {
        el.style.height = `${needed}px`;
        el.style.overflowY = 'hidden';
    }
}

export function bindTargetSentenceSync() {
    const inputIds = ['target_text', 'comparison-target-text', 'prosody-custom-text'];
    const inputs = inputIds
        .map((id) => document.getElementById(id))
        .filter(Boolean);
    const resizeAll = () => inputs.forEach((el) => autoResizeTextarea(el));

    inputs.forEach((el) => {
        if (el.tagName === 'TEXTAREA') {
            autoResizeTextarea(el);
            el.addEventListener('input', () => autoResizeTextarea(el));
            el.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    if (el.id === 'comparison-target-text') {
                        document.getElementById('comparison-reference-form')?.requestSubmit?.();
                    }
                }
            });
            if (typeof ResizeObserver === 'function') {
                let lastWidth = Math.round(el.clientWidth);
                const observer = new ResizeObserver(() => {
                    const width = Math.round(el.clientWidth);
                    if (width > 0 && width !== lastWidth) {
                        lastWidth = width;
                        autoResizeTextarea(el);
                    }
                });
                observer.observe(el);
            }
        }
    });

    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(resizeAll);
    }
    window.addEventListener('load', resizeAll);
    window.addEventListener('resize', resizeAll);
    document.fonts?.ready?.then?.(resizeAll);
    document.getElementById('analysis-input-panel')?.addEventListener('toggle', resizeAll);
    window.addEventListener('speechguider:tabchange', resizeAll);

    if (inputs.length < 2) return;

    let isSyncing = false;
    inputs.forEach((source) => {
        source.addEventListener('input', () => {
            if (isSyncing) return;
            isSyncing = true;
            try {
                const value = source.value;
                inputs.forEach((target) => {
                    if (target !== source && target.value !== value) {
                        target.value = value;
                        autoResizeTextarea(target);
                        if (target.id === 'comparison-target-text') {
                            target.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                    }
                });
            } finally {
                isSyncing = false;
            }
        });
    });
}

window.selectError = async function selectError(index, options = {}) {
    const errors = window.currentErrors;
    if (!errors || index < 0 || index >= errors.length) {
        console.error('[selectError] Invalid error index:', index);
        return;
    }
    const error = errors[index];
    if (!Number.isFinite(error.start_time)) return;
    const trajectory = window.recorder?.disposeTrajectory;
    if (trajectory?.getComparisonSnapshot?.()) {
        await window.recorder.reviewSyllable(
            error.word_context || error.target_phoneme,
            error.start_time,
            error.end_time,
            options,
        );
        if (Number.isFinite(trajectory.getComparisonSnapshot?.()?.context_start)) {
            document.getElementById('analysis-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        return;
    }
    trajectory?.seekTo?.(error.start_time, error.end_time, error.word_context);
};

document.addEventListener('DOMContentLoaded', () => {
    bindTargetSentenceSync();
    initFeedbackExport();
    initSpeechTeacher();
    window.switchTab(window.currentTab);
});

window.__testAnalyze__ = function __testAnalyze__(targetText, mockResult) {
    if (targetText) {
        const el = document.getElementById('target_text');
        if (el) el.value = targetText;
    }
    if (window.recorder && typeof window.recorder.displayResults === 'function' && mockResult) {
        const progressContainer = document.getElementById('progress-container');
        if (progressContainer) progressContainer.classList.remove('hidden');
        window.recorder.displayResults(mockResult);
        if (progressContainer) progressContainer.classList.add('hidden');
    }
};
