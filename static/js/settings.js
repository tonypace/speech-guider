import { getSettings, microphoneError } from './microphone.js';
import { DEFAULT_REMOTE_BINDINGS, REMOTE_ACTIONS, normalizeRemoteKey } from './remote_controller.js';
import {
    createMicTestController,
    createRemoteBindingController,
    createSettingsPersister,
} from './settings_controllers.js';

function initializeSettings() {
    const form = document.getElementById('settings-form');
    if (!form) return;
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
        saveStatus, remoteStatus, draft, remoteEnabled, remoteRecordMode, remoteBindings,
    });
    const remoteController = createRemoteBindingController({
        form, remoteEnabled, remoteRecordMode, remoteStatus, remoteMacosBox,
        remotePermissionStatus, remotePermissionBtn, remotePermissionRefresh,
        assignButtons, clearButtons, remoteBindings, persistRemoteSettings,
    });
    micController = createMicTestController({
        enabled, devices, refresh, test, player, level, status, getDraft: draft, persistSettings,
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

    const settings = getSettings();
    enabled.checked = settings.microphone_enabled !== false;
    if (remoteEnabled) remoteEnabled.checked = settings.remote_enabled !== false;
    if (remoteRecordMode) remoteRecordMode.value = settings.remote_record_mode === 'hold' ? 'hold' : 'toggle';
    for (const action of REMOTE_ACTIONS) {
        remoteBindings[action] = normalizeRemoteKey(settings.remote_bindings?.[action] || '');
    }
    micController.updateMicrophoneControls();
    remoteController.renderRemoteBindings();
    void remoteController.refreshMacosPermission(false);
    micController.renderDevices(settings.microphone_device_id, settings.microphone_label).catch((error) => {
        status.textContent = microphoneError(error);
    });
}

document.addEventListener('DOMContentLoaded', initializeSettings);
