import { releaseCapture } from './capture_resources.js';
import { getSettings, listMicrophones, microphoneError, openMicrophone } from './microphone.js';
import {
    DEFAULT_REMOTE_BINDINGS,
    REMOTE_ACTIONS,
    formatRemoteKeyLabel,
    normalizeRemoteKey,
} from './remote_controller.js';

function applyRemoteSettingsLive({ remoteEnabled, remoteRecordMode, remoteBindings }) {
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

function createSettingsPersister({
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

    const sendPersist = async ({ seq, payload, savedMessage, fallbackMessage, previousOverride }) => {
        if (typeof fetch !== 'function') {
            if (remoteStatus && fallbackMessage) remoteStatus.textContent = fallbackMessage;
            return;
        }
        const previous = previousOverride || getSettings();
        if (saveStatus) saveStatus.textContent = 'Saving…';
        try {
            const response = await fetch('/api/settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            if (!response || !response.ok) throw new Error('Could not save settings.');
            const next = await response.json();
            if (seq === persistSeq) {
                window.__SPEECH_GUIDER_SETTINGS__ = next;
                window.dispatchEvent(new CustomEvent('speechguider:settingschange', { detail: { previous, next } }));
                if (saveStatus) saveStatus.textContent = 'Settings saved.';
                if (remoteStatus && savedMessage) remoteStatus.textContent = savedMessage;
            }
        } catch (error) {
            if (seq === persistSeq) {
                if (previousOverride) window.__SPEECH_GUIDER_SETTINGS__ = previousOverride;
                const message = error?.message || 'Could not save settings.';
                if (saveStatus) saveStatus.textContent = message;
                if (remoteStatus && (fallbackMessage || savedMessage)) {
                    remoteStatus.textContent = fallbackMessage || message;
                }
            }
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
        const seq = ++persistSeq;
        const request = { seq, payload: draft(), savedMessage, fallbackMessage, previousOverride };
        if (inFlightPersist) {
            pendingPersist = request;
            return inFlightPersist;
        }
        inFlightPersist = runPersistLoop(request);
        return inFlightPersist;
    };

    const persistRemoteSettings = (savedMessage = '', fallbackMessage = '') => {
        const { previous } = applyRemoteSettingsLive({
            remoteEnabled,
            remoteRecordMode,
            remoteBindings,
        });
        return persistSettings({ savedMessage, fallbackMessage, previousOverride: previous });
    };

    return { persistSettings, persistRemoteSettings };
}

function createRemoteBindingController({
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
            const action = btn.getAttribute('data-remote-assign');
            const isListening = learningAction === action;
            btn.disabled = !isRemoteOn;
            btn.textContent = isListening ? 'Press remote button…' : 'Assign button';
            btn.classList.toggle('bg-blue-600', isListening);
            btn.classList.toggle('text-white', isListening);
            btn.classList.toggle('text-blue-600', !isListening);
        });
        clearButtons.forEach((btn) => {
            const action = btn.getAttribute('data-remote-clear');
            btn.disabled = !isRemoteOn || !remoteBindings[action];
        });
    };

    const stopLearning = (message = '', { syncNative = true } = {}) => {
        learningAction = null;
        if (fallbackLearnListener) {
            document.removeEventListener('keydown', fallbackLearnListener, true);
            fallbackLearnListener = null;
        }
        if (syncNative) {
            window.remoteController?.setLearningCallback?.(null);
        }
        if (remoteStatus && message) remoteStatus.textContent = message;
        renderRemoteBindings();
    };

    const refreshMacosPermission = async (requestPrompt = false) => {
        if (!remoteMacosBox || !window.remoteController) return;
        const result = requestPrompt
            ? await window.remoteController.requestMediaKeyPermission()
            : await window.remoteController.getMediaKeyStatus();
        if (!result?.supported) {
            remoteMacosBox.classList.add('hidden');
            return;
        }
        remoteMacosBox.classList.remove('hidden');
        if (result.permission_granted) {
            if (remotePermissionStatus) {
                remotePermissionStatus.textContent = result.tap_active
                    ? 'macOS volume & media button capture is active while Speech Guider is focused.'
                    : 'macOS Accessibility permission granted. Click Assign button and press a volume/media button to start capture.';
            }
            if (remotePermissionBtn) remotePermissionBtn.hidden = true;
        } else {
            if (remotePermissionStatus) {
                remotePermissionStatus.textContent = 'macOS Accessibility permission is not active for this app build. In System Settings → Privacy & Security → Accessibility, remove (−) and re-add (+) Speech Guider (toggling off/on is not enough after a rebuild), then click Re-check permission.';
            }
            if (remotePermissionBtn) remotePermissionBtn.hidden = false;
        }
    };

    const applyLearnedKey = (action, result) => {
        if (!result || result.cancelled) {
            stopLearning('Button assignment cancelled.');
            return;
        }
        const key = normalizeRemoteKey(result.key);
        if (!key) {
            stopLearning('Button not recognized. Try another remote button.');
            return;
        }
        let replacedAction = null;
        for (const other of REMOTE_ACTIONS) {
            if (other !== action && remoteBindings[other] === key) {
                remoteBindings[other] = '';
                replacedAction = other;
            }
        }
        remoteBindings[action] = key;
        const label = formatRemoteKeyLabel(key);
        const fallbackNote = replacedAction
            ? `Assigned ${label} (cleared previous binding). Click Save settings to keep.`
            : `Assigned ${label}. Click Save settings to keep.`;
        const savedNote = replacedAction
            ? `Assigned ${label} (cleared previous binding) and saved.`
            : `Assigned ${label} and saved.`;
        stopLearning(fallbackNote);
        void persistRemoteSettings(savedNote, fallbackNote);
    };

    const startLearning = (action) => {
        if (learningAction === action) {
            stopLearning('Button assignment cancelled.');
            return;
        }
        stopLearning('', { syncNative: false });
        learningAction = action;
        renderRemoteBindings();
        if (remoteStatus) {
            remoteStatus.textContent = 'Press a button on your presenter remote (Esc to cancel)…';
        }
        if (window.remoteController?.setLearningCallback) {
            void Promise.resolve(
                window.remoteController.setLearningCallback((result) => applyLearnedKey(action, result)),
            ).then((status) => {
                if (status?.supported && !status.permission_granted) {
                    void refreshMacosPermission(false);
                }
            });
        } else {
            fallbackLearnListener = (event) => {
                const key = normalizeRemoteKey(event);
                if (!key || event.repeat) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                applyLearnedKey(action, key === 'Escape' ? { cancelled: true } : { key });
            };
            document.addEventListener('keydown', fallbackLearnListener, true);
        }
    };

    const bindEvents = () => {
        remoteEnabled?.addEventListener('change', () => {
            if (!remoteEnabled.checked) stopLearning();
            renderRemoteBindings();
            void persistRemoteSettings();
        });
        remoteRecordMode?.addEventListener('change', () => {
            void persistRemoteSettings();
        });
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
        remotePermissionBtn?.addEventListener('click', () => {
            void refreshMacosPermission(true);
        });
        remotePermissionRefresh?.addEventListener('click', () => {
            void refreshMacosPermission(false);
        });
    };

    return {
        renderRemoteBindings,
        stopLearning,
        refreshMacosPermission,
        bindEvents,
    };
}

function createMicTestController({
    enabled,
    devices,
    refresh,
    test,
    player,
    level,
    status,
    getDraft,
    persistSettings,
}) {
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
        if (url) {
            player.pause();
            player.removeAttribute('src');
            URL.revokeObjectURL(url);
            url = null;
        }
        player.hidden = true;
    };

    const closeTest = () => {
        stopTest();
        clearPlayback();
        status.textContent = '';
    };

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

    const runTestClick = async () => {
        if (test.textContent === 'Cancel test') {
            closeTest();
            return;
        }
        closeTest();
        const request = generation;
        test.textContent = 'Cancel test';
        status.textContent = 'Opening microphone…';
        try {
            const context = new (window.AudioContext || window.webkitAudioContext)();
            capture.audioContext = context;
            void context.resume().catch(() => {});
            const stream = await openMicrophone(getDraft());
            if (request !== generation) {
                stream.getTracks().forEach((track) => track.stop());
                return;
            }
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
            recorder = new MediaRecorder(stream);
            const chunks = [];
            recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
            const name = stream.getAudioTracks()[0]?.label || 'Selected microphone';
            const mimeType = recorder.mimeType;
            recorder.onstop = () => {
                if (request !== generation) return;
                stopTest();
                if (!chunks.length) {
                    status.textContent = 'No test audio was captured.';
                    return;
                }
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
        devices.addEventListener('change', () => {
            closeTest();
            void persistSettings();
        });
        refresh.addEventListener('click', refreshMicrophones);
        window.addEventListener('speechguider:tabchange', (event) => {
            if (event.detail === 'settings' && enabled.checked) {
                void refreshMicrophones();
            }
        });
        test.addEventListener('click', runTestClick);
    };

    const resolveSelectedLabel = () => (
        inputs.find((device) => device.deviceId === devices.value)?.label
        || (devices.value && devices.value === getSettings().microphone_device_id ? getSettings().microphone_label : '')
        || ''
    );

    return {
        updateMicrophoneControls,
        renderDevices,
        closeTest,
        bindEvents,
        resolveSelectedLabel,
    };
}

function initializeSettings() {
    const form = document.getElementById('settings-form');
    if (!form) return;
    const contact = document.getElementById('settings-contact');
    const lip = document.getElementById('settings-lip');
    const calibrate = document.getElementById('settings-calibrate');
    const labiodental = document.getElementById('settings-labiodental');
    const dental = document.getElementById('settings-dental');
    const silenceMode = document.getElementById('settings-silence-mode');
    const enabled = document.getElementById('settings-mic-enabled');
    const devices = document.getElementById('settings-mic-device');
    const refresh = document.getElementById('settings-refresh-devices');
    const test = document.getElementById('settings-mic-test');
    const player = document.getElementById('settings-test-playback');
    const level = document.getElementById('settings-mic-level');
    const status = document.getElementById('settings-mic-status');
    const saveStatus = document.getElementById('settings-save-status');
    const save = document.getElementById('settings-save');
    const remoteEnabled = document.getElementById('settings-remote-enabled');
    const remoteRecordMode = document.getElementById('settings-remote-record-mode');
    const remoteStatus = document.getElementById('settings-remote-status');
    const remoteMacosBox = document.getElementById('settings-remote-macos-box');
    const remotePermissionStatus = document.getElementById('settings-remote-permission-status');
    const remotePermissionBtn = document.getElementById('settings-remote-permission-btn');
    const remotePermissionRefresh = document.getElementById('settings-remote-permission-refresh');
    const assignButtons = Array.from(form.querySelectorAll('[data-remote-assign]'));
    const clearButtons = Array.from(form.querySelectorAll('[data-remote-clear]'));
    const remoteBindings = { ...DEFAULT_REMOTE_BINDINGS };

    let micController;
    const draft = () => ({
        contact_enabled: contact.checked,
        lip_enabled: lip ? lip.checked : (getSettings().lip_enabled !== false),
        calibrate_enabled: calibrate ? calibrate.checked : (getSettings().calibrate_enabled !== false),
        labiodental_enabled: labiodental ? labiodental.checked : (getSettings().labiodental_enabled !== false),
        dental_enabled: dental ? dental.checked : Boolean(getSettings().dental_enabled),
        silence_mode: silenceMode
            ? (['off', 'reviewed', 'expanded'].includes(silenceMode.value) ? silenceMode.value : 'reviewed')
            : (getSettings().silence_mode || 'reviewed'),
        microphone_enabled: enabled.checked,
        microphone_device_id: devices.value,
        microphone_label: micController.resolveSelectedLabel(),
        remote_enabled: remoteEnabled ? remoteEnabled.checked : (getSettings().remote_enabled !== false),
        remote_record_mode: remoteRecordMode
            ? (remoteRecordMode.value === 'hold' ? 'hold' : 'toggle')
            : (getSettings().remote_record_mode === 'hold' ? 'hold' : 'toggle'),
        remote_bindings: { ...remoteBindings },
        parity_trace_enabled: true,
    });

    const { persistSettings, persistRemoteSettings } = createSettingsPersister({
        saveStatus,
        remoteStatus,
        draft,
        remoteEnabled,
        remoteRecordMode,
        remoteBindings,
    });
    const remoteController = createRemoteBindingController({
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
    });
    micController = createMicTestController({
        enabled,
        devices,
        refresh,
        test,
        player,
        level,
        status,
        getDraft: draft,
        persistSettings,
    });

    window.addEventListener('beforeunload', () => {
        micController.closeTest();
        remoteController.stopLearning();
    });
    window.addEventListener('speechguider:tabchange', (event) => {
        if (event.detail !== 'settings') {
            micController.closeTest();
            remoteController.stopLearning();
        } else {
            void remoteController.refreshMacosPermission(false);
        }
    });

    remoteController.bindEvents();
    micController.bindEvents();

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (save.disabled) return;
        micController.closeTest();
        save.disabled = true;
        try {
            await persistSettings();
        } finally {
            save.disabled = false;
        }
    });

    const updateArticulationControls = () => {
        const disabled = !contact.checked;
        if (lip) lip.disabled = disabled;
        if (calibrate) calibrate.disabled = disabled;
        if (labiodental) labiodental.disabled = disabled;
        if (dental) dental.disabled = disabled;
        if (silenceMode) silenceMode.disabled = disabled;
    };
    contact.addEventListener('change', () => {
        updateArticulationControls();
        void persistSettings();
    });
    for (const control of [lip, calibrate, labiodental, dental, silenceMode]) {
        control?.addEventListener('change', () => {
            void persistSettings();
        });
    }

    const settings = getSettings();
    contact.checked = Boolean(settings.contact_enabled);
    if (lip) lip.checked = settings.lip_enabled !== false;
    if (calibrate) calibrate.checked = settings.calibrate_enabled !== false;
    if (labiodental) labiodental.checked = settings.labiodental_enabled !== false;
    if (dental) dental.checked = Boolean(settings.dental_enabled);
    if (silenceMode) {
        silenceMode.value = ['off', 'reviewed', 'expanded'].includes(settings.silence_mode)
            ? settings.silence_mode
            : 'reviewed';
    }
    enabled.checked = settings.microphone_enabled !== false;
    if (remoteEnabled) remoteEnabled.checked = settings.remote_enabled !== false;
    if (remoteRecordMode) remoteRecordMode.value = settings.remote_record_mode === 'hold' ? 'hold' : 'toggle';
    for (const action of REMOTE_ACTIONS) {
        remoteBindings[action] = normalizeRemoteKey(settings.remote_bindings?.[action] || '');
    }
    updateArticulationControls();
    micController.updateMicrophoneControls();
    remoteController.renderRemoteBindings();
    void remoteController.refreshMacosPermission(false);
    micController.renderDevices(settings.microphone_device_id, settings.microphone_label).catch((error) => {
        status.textContent = microphoneError(error);
    });
}

document.addEventListener('DOMContentLoaded', initializeSettings);
