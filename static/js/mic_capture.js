import { listen } from './capture_resources.js';

/**
 * Bind hold-to-record and click-to-toggle handlers plus blur/tab/F5 safeguards.
 */
export function bindRecordControls(
    owner,
    {
        recordBtn,
        tabName,
        usesHoldRecording,
        onStart,
        onReleaseHold,
        onToggle,
        onModeChange = null,
    },
) {
    let heldKey = null;
    let heldPointer = false;

    const releaseHold = () => {
        if (!heldKey && !heldPointer) return;
        heldKey = null;
        heldPointer = false;
        onReleaseHold?.();
    };

    listen(owner, window, 'blur', releaseHold);
    listen(owner, window, 'speechguider:tabchange', (event) => {
        if (event.detail !== tabName) releaseHold();
    });
    listen(owner, window, 'keyup', (event) => {
        if (event.key === heldKey) releaseHold();
    });
    listen(owner, window, 'speechguider:settingschange', (event) => {
        if (event.detail?.previous?.remote_record_mode !== event.detail?.next?.remote_record_mode) {
            releaseHold();
            onModeChange?.();
        }
    });

    // F5 remains available in browsers without the desktop shortcut bridge.
    if (!window.__SPEECH_GUIDER_TAURI__ && !window.__TAURI__) {
        listen(owner, document, 'keydown', (event) => {
            if (event.key === 'F5' && window.currentTab === tabName && !event.repeat) {
                event.preventDefault();
                if (usesHoldRecording()) {
                    heldKey = event.key;
                    onStart?.();
                } else {
                    onToggle?.();
                }
            }
        });
    }

    if (recordBtn) {
        listen(owner, recordBtn, 'click', () => {
            if (!usesHoldRecording()) onToggle?.();
        });
        listen(owner, recordBtn, 'pointerdown', (event) => {
            if (event.button !== 0 || !usesHoldRecording()) return;
            event.preventDefault();
            heldPointer = true;
            onStart?.();
        });
        listen(owner, window, 'pointerup', () => {
            if (heldPointer) releaseHold();
        });
        listen(owner, window, 'pointercancel', () => {
            if (heldPointer) releaseHold();
        });
        listen(owner, recordBtn, 'keydown', (event) => {
            if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
                event.preventDefault();
                if (usesHoldRecording()) {
                    heldKey = event.key;
                    onStart?.();
                } else {
                    onToggle?.();
                }
            }
        });
    }

    return { releaseHold };
}

export function clearStopWatchdog(owner) {
    if (!owner) return;
    clearTimeout(owner.stopWatchdogTimer);
    owner.stopWatchdogTimer = null;
}

export function armStopWatchdog(owner, { timeoutMs = 2500, onTimeout }) {
    clearStopWatchdog(owner);
    owner.stopWatchdogTimer = setTimeout(() => {
        owner.stopWatchdogTimer = null;
        onTimeout?.();
    }, timeoutMs);
}

/**
 * Stop an active MediaRecorder with a bounded watchdog timeout in case `onstop` stalls.
 */
export function safeStopMediaRecorder(
    owner,
    mediaRecorder,
    { timeoutMs = 2500, onTimeout, onError },
) {
    armStopWatchdog(owner, { timeoutMs, onTimeout });
    try {
        mediaRecorder.stop();
        return true;
    } catch (error) {
        clearStopWatchdog(owner);
        onError?.(error);
        return false;
    }
}

/**
 * Draw a single time-domain waveform frame onto a 2D canvas.
 */
export function drawWaveformFrame({ canvas, canvasCtx, analyser, dataArray }) {
    if (!analyser || !canvas || !canvasCtx || !dataArray) return;
    analyser.getByteTimeDomainData(dataArray);

    canvasCtx.fillStyle = 'rgb(240, 240, 240)';
    canvasCtx.fillRect(0, 0, canvas.width, canvas.height);
    canvasCtx.lineWidth = 2;
    canvasCtx.strokeStyle = 'rgb(220, 38, 38)';
    canvasCtx.beginPath();

    const sliceWidth = canvas.width / dataArray.length;
    let x = 0;
    for (let i = 0; i < dataArray.length; i += 1) {
        const y = (dataArray[i] / 128.0) * (canvas.height / 2);
        if (i === 0) {
            canvasCtx.moveTo(x, y);
        } else {
            canvasCtx.lineTo(x, y);
        }
        x += sliceWidth;
    }

    canvasCtx.lineTo(canvas.width, canvas.height / 2);
    canvasCtx.stroke();
}
