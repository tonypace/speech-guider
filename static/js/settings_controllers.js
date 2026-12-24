import { releaseCapture } from './capture_resources.js';
import { getSettings, listMicrophones, microphoneError, openMicrophone } from './microphone.js';
import {
    REMOTE_ACTIONS,
    formatRemoteKeyLabel,
    normalizeRemoteKey,
} from './remote_controller.js';

export function applyRemoteSettingsLive({ remoteEnabled, remoteRecordMode, remoteBindings }) {
    const previous = getSettings();
    const next = {
        ...previous,
        remote_enabled: remoteEnabled ? remoteEnabled.checked : (previous.remote_enabled !== false),
        remote_record_mode: remoteRecordMode
            ? (remoteRecordMode.value === 'hold' ? 'hold' : 'toggle')
            : (previous.remote_record_mode === 'hold' ? 'hold' : 'toggle'),
        remote_bindings: { ...remoteBindings },
    };
    window.__SPEECH_GUIDER_SETTINGS__ = next;
    window.dispatchEvent(new CustomEvent('speechguider:settingschange', { detail: { previous, next } }));
    return { previous, next };
}

function _applyPersistSuccess(saveStatus, remoteStatus, previous, next, savedMessage) {
    window.__SPEECH_GUIDER_SETTINGS__ = next;
    window.dispatchEvent(new CustomEvent('speechguider:settingschange', { detail: { previous, next } }));
    if (saveStatus) saveStatus.textContent = 'Settings saved.';
    if (remoteStatus && savedMessage) remoteStatus.textContent = savedMessage;
}

function _applyPersistError(saveStatus, remoteStatus, error, { previousOverride, fallbackMessage, savedMessage }) {
    if (previousOverride) window.__SPEECH_GUIDER_SETTINGS__ = previousOverride;
    const message = error?.message || 'Could not save settings.';
    if (saveStatus) saveStatus.textContent = message;
    if (remoteStatus && (fallbackMessage || savedMessage)) {
        remoteStatus.textContent = fallbackMessage || message;
    }
}

export function createSettingsPersister({
    saveStatus,
    remoteStatus,
    draft,
    remoteEnabled,
    remoteRecordMode,
    remoteBindings,
}) {
    let persistSeq = 0;
    let inFlightPersist = null;
    let pendingPersist = null;

    const sendPersist = async (req) => {
        if (typeof fetch !== 'function') {
            if (remoteStatus && req.fallbackMessage) remoteStatus.textContent = req.fallbackMessage;
            return;
        }
        const previous = req.previousOverride || getSettings();
        if (saveStatus) saveStatus.textContent = 'Saving…';
        try {
            const response = await fetch('/api/settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(req.payload),
            });
            if (!response || !response.ok) throw new Error('Could not save settings.');
            const next = await response.json();
            if (req.seq === persistSeq) _applyPersistSuccess(saveStatus, remoteStatus, previous, next, req.savedMessage);
        } catch (error) {
            if (req.seq === persistSeq) _applyPersistError(saveStatus, remoteStatus, error, req);
        }
    };

    const runPersistLoop = async (initialRequest) => {
        let current = initialRequest;
        while (current) {
            await sendPersist(current);
            current = pendingPersist;
            pendingPersist = null;
        }
        inFlightPersist = null;
    };

    const persistSettings = ({ savedMessage = '', fallbackMessage = '', previousOverride = null } = {}) => {
        const request = { seq: ++persistSeq, payload: draft(), savedMessage, fallbackMessage, previousOverride };
        if (inFlightPersist) {
            pendingPersist = request;
            return inFlightPersist;
        }
        inFlightPersist = runPersistLoop(request);
        return inFlightPersist;
    };

    const persistRemoteSettings = (savedMessage = '', fallbackMessage = '') => {
        const { previous } = applyRemoteSettingsLive({ remoteEnabled, remoteRecordMode, remoteBindings });
        return persistSettings({ savedMessage, fallbackMessage, previousOverride: previous });
    };

    return { persistSettings, persistRemoteSettings };
}

function _renderMacosPermissionState(result, remoteMacosBox, remotePermissionStatus, remotePermissionBtn) {
    if (!result?.supported) { remoteMacosBox.classList.add('hidden'); return; }
    remoteMacosBox.classList.remove('hidden');
    if (result.permission_granted) {
        if (remotePermissionStatus) {
            remotePermissionStatus.textContent = result.tap_active
                ? 'macOS volume & media button capture is active while Speech Guider is focused.'
                : 'macOS Accessibility permission granted. Click Assign button and press a volume/media button to start capture.';
        }
        if (remotePermissionBtn) remotePermissionBtn.hidden = true;
        return;
    }
    if (remotePermissionStatus) {
        remotePermissionStatus.textContent = 'macOS Accessibility permission is not active for this app build. In System Settings → Privacy & Security → Accessibility, remove (−) and re-add (+) Speech Guider (toggling off/on is not enough after a rebuild), then click Re-check permission.';
    }
    if (remotePermissionBtn) remotePermissionBtn.hidden = false;
}

export function createRemoteBindingController({
    form,
    remoteEnabled,
    remoteRecordMode,
    remoteStatus,
    remoteMacosBox,
    remotePermissionStatus,
    remotePermissionBtn,
    remotePermissionRefresh,
    assignButtons,
    clearButtons,
    remoteBindings,
    persistRemoteSettings,
}) {
    let learningAction = null;
    let fallbackLearnListener = null;

    const renderRemoteBindings = () => {
        const isRemoteOn = remoteEnabled ? remoteEnabled.checked : true;
        if (remoteRecordMode) remoteRecordMode.disabled = !isRemoteOn;
        for (const action of REMOTE_ACTIONS) {
            const badge = form.querySelector(`[data-remote-binding="${action}"]`);
            if (badge) badge.textContent = formatRemoteKeyLabel(remoteBindings[action]);
        }
        assignButtons.forEach((btn) => {
            const isListening = learningAction === btn.getAttribute('data-remote-assign');
            btn.disabled = !isRemoteOn;
            btn.textContent = isListening ? 'Press remote button…' : 'Assign button';
            btn.classList.toggle('bg-blue-600', isListening);
            btn.classList.toggle('text-white', isListening);
            btn.classList.toggle('text-blue-600', !isListening);
        });
        clearButtons.forEach((btn) => {
            btn.disabled = !isRemoteOn || !remoteBindings[btn.getAttribute('data-remote-clear')];
        });
    };

    const stopLearning = (message = '', { syncNative = true } = {}) => {
        learningAction = null;
        if (fallbackLearnListener) {
            document.removeEventListener('keydown', fallbackLearnListener, true);
            fallbackLearnListener = null;
        }
        if (syncNative) window.remoteController?.setLearningCallback?.(null);
        if (remoteStatus && message) remoteStatus.textContent = message;
        renderRemoteBindings();
    };

    const refreshMacosPermission = async (requestPrompt = false) => {
        if (!remoteMacosBox || !window.remoteController) return;
        const result = requestPrompt
            ? await window.remoteController.requestMediaKeyPermission()
            : await window.remoteController.getMediaKeyStatus();
        _renderMacosPermissionState(result, remoteMacosBox, remotePermissionStatus, remotePermissionBtn);
    };

    const applyLearnedKey = (action, result) => {
        if (!result || result.cancelled) { stopLearning('Button assignment cancelled.'); return; }
        const key = normalizeRemoteKey(result.key);
        if (!key) { stopLearning('Button not recognized. Try another remote button.'); return; }
        let replacedAction = null;
        for (const other of REMOTE_ACTIONS) {
            if (other !== action && remoteBindings[other] === key) {
                remoteBindings[other] = '';
                replacedAction = other;
            }
        }
        remoteBindings[action] = key;
        const label = formatRemoteKeyLabel(key);
        const suffix = replacedAction ? ' (cleared previous binding)' : '';
        const fallbackNote = `Assigned ${label}${suffix}. Click Save settings to keep.`;
        const savedNote = `Assigned ${label}${suffix} and saved.`;
        stopLearning(fallbackNote);
        void persistRemoteSettings(savedNote, fallbackNote);
    };

    const startLearning = (action) => {
        if (learningAction === action) { stopLearning('Button assignment cancelled.'); return; }
        stopLearning('', { syncNative: false });
        learningAction = action;
        renderRemoteBindings();
        if (remoteStatus) remoteStatus.textContent = 'Press a button on your presenter remote (Esc to cancel)…';
        if (window.remoteController?.setLearningCallback) {
            void Promise.resolve(
                window.remoteController.setLearningCallback((result) => applyLearnedKey(action, result)),
            ).then((status) => {
                if (status?.supported && !status.permission_granted) void refreshMacosPermission(false);
            });
            return;
        }
        fallbackLearnListener = (event) => {
            const key = normalizeRemoteKey(event);
            if (!key || event.repeat) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            applyLearnedKey(action, key === 'Escape' ? { cancelled: true } : { key });
        };
        document.addEventListener('keydown', fallbackLearnListener, true);
    };

    const bindEvents = () => {
        remoteEnabled?.addEventListener('change', () => {
            if (!remoteEnabled.checked) stopLearning();
            renderRemoteBindings();
            void persistRemoteSettings();
        });
        remoteRecordMode?.addEventListener('change', () => void persistRemoteSettings());
        assignButtons.forEach((btn) => {
            btn.addEventListener('click', () => {
                const action = btn.getAttribute('data-remote-assign');
                if (action) startLearning(action);
            });
        });
        clearButtons.forEach((btn) => {
            btn.addEventListener('click', () => {
                const action = btn.getAttribute('data-remote-clear');
                if (!action) return;
                if (learningAction === action) stopLearning();
                remoteBindings[action] = '';
                renderRemoteBindings();
                if (remoteStatus) remoteStatus.textContent = 'Binding cleared. Click Save settings to keep.';
                void persistRemoteSettings('Binding cleared and saved.', 'Binding cleared. Click Save settings to keep.');
            });
        });
        remotePermissionBtn?.addEventListener('click', () => void refreshMacosPermission(true));
        remotePermissionRefresh?.addEventListener('click', () => void refreshMacosPermission(false));
    };

    return { renderRemoteBindings, stopLearning, refreshMacosPermission, bindEvents };
}

export function createMicTestController({ enabled, devices, refresh, test, player, level, status, getDraft, persistSettings }) {
    const capture = {};
    let inputs = [];
    let generation = 0;
    let timer;
    let animation;
    let url;
    let recorder;
    let refreshInFlight = false;

    const updateMicrophoneControls = () => {
        devices.disabled = !enabled.checked;
        refresh.disabled = !enabled.checked;
        test.disabled = !enabled.checked;
    };

    const renderDevices = async (id, label) => {
        inputs = await listMicrophones();
        const selected = inputs.find((device) => device.deviceId && device.deviceId === id);
        const matchingLabels = label ? inputs.filter((device) => device.deviceId && device.label === label) : [];
        const matchedId = selected?.deviceId || (matchingLabels.length === 1 ? matchingLabels[0].deviceId : id);
        devices.replaceChildren(new Option('System default', ''));
        inputs.filter((device) => device.deviceId).forEach((device, index) => {
            devices.add(new Option(device.label || `Microphone ${index + 1}`, device.deviceId));
        });
        if (matchedId && !Array.from(devices.options).some((option) => option.value === matchedId)) {
            devices.add(new Option(`${label || 'Saved microphone'} (unavailable)`, matchedId));
        }
        devices.value = matchedId || '';
    };

    const stopTest = () => {
        generation++;
        clearTimeout(timer);
        cancelAnimationFrame(animation);
        if (recorder?.state === 'recording') recorder.stop();
        recorder = null;
        releaseCapture(capture);
        level.value = 0;
        test.textContent = 'Test microphone';
    };

    const clearPlayback = () => {
        if (url) { player.pause(); player.removeAttribute('src'); URL.revokeObjectURL(url); url = null; }
        player.hidden = true;
    };

    const closeTest = () => { stopTest(); clearPlayback(); status.textContent = ''; };

    const refreshMicrophones = async () => {
        if (!enabled.checked || refreshInFlight) return;
        refreshInFlight = true;
        closeTest();
        const request = generation;
        refresh.disabled = true;
        status.textContent = 'Checking microphone permissions…';
        let stream;
        try {
            stream = await openMicrophone({ microphone_enabled: enabled.checked });
            if (request !== generation) return;
            const selection = getDraft();
            await renderDevices(selection.microphone_device_id, selection.microphone_label);
            if (request === generation) status.textContent = 'Microphone list refreshed.';
        } catch (error) {
            if (request === generation) status.textContent = microphoneError(error);
        } finally {
            stream?.getTracks().forEach((track) => track.stop());
            refreshInFlight = false;
            updateMicrophoneControls();
        }
    };

    const attachRecorder = (stream, request) => {
        recorder = new MediaRecorder(stream);
        const chunks = [];
        recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        const name = stream.getAudioTracks()[0]?.label || 'Selected microphone';
        const mimeType = recorder.mimeType;
        recorder.onstop = () => {
            if (request !== generation) return;
            stopTest();
            if (!chunks.length) { status.textContent = 'No test audio was captured.'; return; }
            url = URL.createObjectURL(new Blob(chunks, { type: mimeType || chunks[0].type }));
            player.src = url;
            player.hidden = false;
            status.textContent = `Test ready from ${name}. Play it back below.`;
        };
        recorder.onerror = () => {
            if (request !== generation) return;
            stopTest();
            status.textContent = 'Microphone test failed. Check the input and try again.';
        };
        return name;
    };

    const runTestClick = async () => {
        if (test.textContent === 'Cancel test') { closeTest(); return; }
        closeTest();
        const request = generation;
        test.textContent = 'Cancel test';
        status.textContent = 'Opening microphone…';
        try {
            const context = new (window.AudioContext || window.webkitAudioContext)();
            capture.audioContext = context;
            void context.resume().catch(() => {});
            const stream = await openMicrophone(getDraft());
            if (request !== generation) { stream.getTracks().forEach((track) => track.stop()); return; }
            capture.stream = stream;
            const source = context.createMediaStreamSource(stream);
            capture.visualizerSource = source;
            const analyser = context.createAnalyser();
            source.connect(analyser);
            const samples = new Float32Array(analyser.fftSize);
            const meter = () => {
                analyser.getFloatTimeDomainData(samples);
                const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
                level.value = Math.min(1, rms * 4);
                animation = requestAnimationFrame(meter);
            };
            const name = attachRecorder(stream, request);
            recorder.start();
            meter();
            status.textContent = `Recording from ${name}. Speak for three seconds.`;
            timer = setTimeout(() => recorder?.stop(), 3000);
        } catch (error) {
            if (request !== generation) return;
            stopTest();
            status.textContent = microphoneError(error);
        }
    };

    const bindEvents = () => {
        enabled.addEventListener('change', () => {
            if (!enabled.checked) closeTest();
            updateMicrophoneControls();
            void persistSettings();
        });
        devices.addEventListener('change', () => { closeTest(); void persistSettings(); });
        refresh.addEventListener('click', refreshMicrophones);
        window.addEventListener('speechguider:tabchange', (event) => {
            if (event.detail === 'settings' && enabled.checked) void refreshMicrophones();
        });
        test.addEventListener('click', runTestClick);
    };

    const resolveSelectedLabel = () => (
        inputs.find((device) => device.deviceId === devices.value)?.label
        || (devices.value && devices.value === getSettings().microphone_device_id ? getSettings().microphone_label : '')
        || ''
    );

    return { updateMicrophoneControls, renderDevices, closeTest, bindEvents, resolveSelectedLabel };
}
