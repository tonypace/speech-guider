import { convertAudioToWav, encodePcmWav } from './audio_conversion.js';
import { hasLiveAudioTrack, watchStreamTracks } from './capture_resources.js';
import { clearStopWatchdog, safeStopMediaRecorder } from './mic_capture.js';
import { microphoneError, openMicrophone } from './microphone.js';
import { createDisplayTrace } from './parity_display_trace.js';

export function releaseStudentMic(lab) {
    lab._unwatchTracks?.();
    lab._unwatchTracks = null;
    lab.stream?.getTracks().forEach((track) => track.stop());
    lab.stream = null;
}

function _handleStudentTrackEnded(lab, stream) {
    if (lab.destroyed || lab.stream !== stream) return;
    const wasRecording = lab.isRecording;
    lab.isRecording = false;
    lab.isStopping = false;
    clearStopWatchdog(lab);
    lab._releaseStudentMic();
    lab.updateRecordButton();
    lab.updateUIState();
    if (wasRecording) lab.showStudentStatus('error', 'Microphone disconnected during recording.');
}

function _handleStudentRecorderError(lab, event) {
    if (lab.destroyed) return;
    console.error('[ComparisonLab] MediaRecorder error:', event?.error || event);
    lab.isRecording = false;
    lab.isStopping = false;
    lab.cancelOnStop = false;
    lab.isAnalyzingRecording = false;
    lab.recordedChunks = [];
    clearStopWatchdog(lab);
    lab._releaseStudentMic();
    lab.updateRecordButton();
    lab.showStudentStatus('error', 'Recording failed due to a microphone error.');
    lab.updateUIState();
}

function _handleStudentRecorderStop(lab) {
    clearStopWatchdog(lab);
    const chunks = lab.recordedChunks;
    const shouldCancel = lab.cancelOnStop;
    lab.recordedChunks = [];
    lab.isStopping = false;
    lab.cancelOnStop = false;
    lab._releaseStudentMic();
    lab.updateRecordButton();
    if (shouldCancel || lab.destroyed) {
        lab.isAnalyzingRecording = false;
        lab.updateUIState();
        return;
    }
    void lab.processRecording(chunks);
}

function _attachStudentRecorderHandlers(lab, stream) {
    lab._unwatchTracks?.();
    lab.stream = stream;
    lab._unwatchTracks = watchStreamTracks(stream, () => _handleStudentTrackEnded(lab, stream));
    lab.mediaRecorder = new MediaRecorder(stream);
    lab.recordedChunks = [];
    lab.cancelOnStop = false;
    lab.mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) lab.recordedChunks.push(event.data);
    };
    lab.mediaRecorder.onerror = (event) => _handleStudentRecorderError(lab, event);
    lab.mediaRecorder.onstop = () => _handleStudentRecorderStop(lab);
}

function _canStartStudentRecording(lab) {
    return !lab.destroyed && !lab.isRecording && !lab.isStartingRecording && !lab.isStopping && !lab.isAnalyzingRecording;
}

function _isStalePermission(lab, permission) {
    return lab.destroyed || permission !== lab.permissionRequestId || !lab.isStartingRecording || lab.isRecording;
}

export async function startStudentRecording(lab) {
    if (!_canStartStudentRecording(lab)) return;
    lab.isStartingRecording = true;
    lab.updateUIState();
    const permission = ++lab.permissionRequestId;
    try {
        const stream = await openMicrophone();
        if (_isStalePermission(lab, permission)) {
            stream.getTracks().forEach((track) => track.stop());
            return;
        }
        if (!hasLiveAudioTrack(stream)) {
            stream.getTracks().forEach((track) => track.stop());
            throw new Error('Microphone stream has no live audio track.');
        }
        lab.isStartingRecording = false;
        lab.controller?.pause('reference');
        lab.controller?.pause('student');
        lab.clearParityTraces('student');
        _attachStudentRecorderHandlers(lab, stream);
        lab.mediaRecorder.start(100);
        lab.isRecording = true;
        lab.updateRecordButton();
        lab.updateUIState();
        lab.showStudentStatus('recording');
    } catch (error) {
        if (permission !== lab.permissionRequestId) return;
        lab.isStartingRecording = false;
        lab.isRecording = false;
        lab._releaseStudentMic();
        if (lab.destroyed) return;
        console.error('[ComparisonLab] Recording error:', error);
        lab.showStudentStatus('error', microphoneError(error));
        lab.updateUIState();
    }
}

function _handleStudentStopTimeout(lab) {
    if (!lab.isStopping || lab.destroyed) return;
    lab.isStopping = false;
    const chunks = lab.recordedChunks;
    const shouldCancel = lab.cancelOnStop;
    lab.recordedChunks = [];
    lab.cancelOnStop = false;
    lab._releaseStudentMic();
    if (!shouldCancel && chunks.length > 0) {
        void lab.processRecording(chunks);
        return;
    }
    lab.isAnalyzingRecording = false;
    lab.showStudentStatus(shouldCancel ? 'idle' : 'error', shouldCancel ? '' : 'Recording did not finalize cleanly.');
    lab.updateUIState();
}

function _handleStudentStopError(lab, error) {
    lab.isStopping = false;
    lab.isAnalyzingRecording = false;
    lab.cancelOnStop = false;
    lab.recordedChunks = [];
    lab._releaseStudentMic();
    console.error('[ComparisonLab] Failed to stop recording:', error);
    lab.showStudentStatus('error', 'Failed to finalize recording.');
}

export function stopStudentRecording(lab, { cancel = false } = {}) {
    if (cancel) lab.cancelOnStop = true;
    lab.permissionRequestId++;
    lab.isStartingRecording = false;
    if (!lab.isRecording || lab.isStopping) {
        lab.updateUIState();
        return;
    }
    lab.isRecording = false;
    lab.updateRecordButton();
    if (lab.mediaRecorder && lab.mediaRecorder.state !== 'inactive') {
        lab.isStopping = true;
        if (!lab.cancelOnStop) lab.isAnalyzingRecording = true;
        safeStopMediaRecorder(lab, lab.mediaRecorder, {
            onTimeout: () => _handleStudentStopTimeout(lab),
            onError: (error) => _handleStudentStopError(lab, error),
        });
    }
    lab.updateUIState();
}

function _studentUploadError(response, data) {
    if (!response.ok) {
        const msg = (data && (data.error || data.detail)) || `HTTP ${response.status}`;
        return `Analysis failed: ${msg}`;
    }
    const frames = data?.ssl_trajectory?.frames;
    if (Array.isArray(frames) && frames.length > 0) return null;
    return (data && (data.ssl_warning || data.error)) || 'No mouth movement was returned. Try recording again.';
}

async function _uploadStudentRecording(wav, targetText, controller) {
    const formData = new FormData();
    formData.append('audio', wav, 'recording.wav');
    formData.append('target_text', targetText);
    formData.append('capture_parity', 'true');
    formData.append('view', 'Comparison');
    formData.append('side', 'student');
    const init = { method: 'POST', body: formData, ...(controller ? { signal: controller.signal } : {}) };
    const response = await fetch('/api/analyze', init);
    const data = await response.json().catch(() => null);
    const error = _studentUploadError(response, data);
    if (error) throw new Error(error);
    return data;
}

function _buildStudentMeta(data) {
    const centers = data.ssl_trajectory?.center_samples;
    return {
        integration_meta: data.integration_meta || null,
        audio_quality: data.audio_quality || null,
        telemetry: data.telemetry || null,
        center_samples: Array.isArray(centers) ? centers : null,
        parity_stream_id: data.parity_stream_id || null,
        parity_trace_summary: data.parity_trace_summary || null,
        parity_trace_unavailable_reason: data.parity_trace_unavailable_reason || null,
    };
}

async function _applyStudentAnalysisResult(lab, data, wav, isCurrent) {
    lab.studentDisplayTrace?.stop();
    lab.lastStudentFrameIdx = -1;
    lab.studentDisplayTrace = data.parity_stream_id
        ? createDisplayTrace({ streamId: data.parity_stream_id, view: 'Comparison', side: 'student', maxFrames: 3000 })
        : null;
    lab.lastStudentMeta = _buildStudentMeta(data);
    lab.lastStudentResult = data;
    const loaded = await lab.controller.loadStudent(data.ssl_trajectory.frames, wav, isCurrent);
    if (!loaded || !isCurrent()) return;
    lab.studentLoaded = true;
    lab.showStudentStatus('ready');
}

function _beginStudentUpload(lab) {
    lab.studentRequestController?.abort();
    const generation = ++lab.studentRequestId;
    const isCurrent = () => !lab.destroyed && generation === lab.studentRequestId;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    lab.studentRequestController = controller;
    const fetchTimer = controller ? setTimeout(() => controller.abort(), 120000) : null;
    lab.isAnalyzingRecording = true;
    lab.updateUIState();
    return { targetText: lab.currentTargetText, isCurrent, controller, fetchTimer };
}

function _finishStudentUpload(lab, controller, fetchTimer, isCurrent) {
    if (fetchTimer !== null) clearTimeout(fetchTimer);
    if (lab.studentRequestController === controller) lab.studentRequestController = null;
    if (isCurrent()) { lab.isAnalyzingRecording = false; lab.updateUIState(); }
}

async function _runStudentAnalysis(lab, blob, targetText, controller, isCurrent) {
    lab.showStudentStatus('analyzing');
    // The packaged backend can analyze these recordings without ffmpeg.
    const wav = await convertAudioToWav(blob, 16000, (audio, length) => encodePcmWav(audio, length, true));
    if (!isCurrent()) return;
    lab.lastStudentAudioBlob = wav;
    const data = await _uploadStudentRecording(wav, targetText, controller);
    if (isCurrent()) await _applyStudentAnalysisResult(lab, data, wav, isCurrent);
}

export async function processStudentRecording(lab, chunks = lab.recordedChunks) {
    if (lab.destroyed) return;
    const audioChunks = Array.isArray(chunks) ? chunks : [];
    if (audioChunks.length === 0) {
        lab.isAnalyzingRecording = false;
        lab.showStudentStatus('error', 'No audio was captured.');
        lab.updateUIState();
        return;
    }
    const blob = new Blob(audioChunks, { type: lab.mediaRecorder?.mimeType || audioChunks[0]?.type });
    const { targetText, isCurrent, controller, fetchTimer } = _beginStudentUpload(lab);
    try {
        await _runStudentAnalysis(lab, blob, targetText, controller, isCurrent);
    } catch (error) {
        if (error?.name !== 'AbortError' && isCurrent()) {
            console.error('[ComparisonLab] Analysis error:', error);
            lab.showStudentStatus('error', error.message);
        }
    } finally {
        _finishStudentUpload(lab, controller, fetchTimer, isCurrent);
    }
}
