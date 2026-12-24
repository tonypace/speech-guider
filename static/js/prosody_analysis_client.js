import { measureSpeech } from './comparison_timing.js';
import { setRoleId } from './prosody_history.js';
import { getPhraseById, setCustomPhrase } from './prosody_rhythm_views.js';

export async function measureWavSpeech(wavBlob) {
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const Ctor = OfflineCtx || AudioCtx;
    if (!Ctor || !wavBlob?.arrayBuffer) return null;
    let ctx;
    let timer = null;
    try {
        ctx = OfflineCtx ? new OfflineCtx(1, 1, 16000) : new AudioCtx();
        const raw = await wavBlob.arrayBuffer();
        const buffer = await Promise.race([
            ctx.decodeAudioData(raw),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('Decode timed out')), 10000);
            }),
        ]);
        return measureSpeech(buffer);
    } catch {
        return null;
    } finally {
        if (timer !== null) clearTimeout(timer);
        if (typeof ctx?.close === 'function') {
            void Promise.resolve(ctx.close()).catch(() => {});
        }
    }
}

export function pruneRecordedBlobs(lab, history) {
    const activeIds = new Set((history || []).map((item) => item.recording_id));
    for (const [id, entry] of lab.recordedBlobsById.entries()) {
        if (activeIds.has(id)) continue;
        if (entry?.url && entry.url !== lab.latestRecordedBlobUrl && typeof URL?.revokeObjectURL === 'function') {
            URL.revokeObjectURL(entry.url);
        }
        lab.recordedBlobsById.delete(id);
    }
}

export function getRecordingAudioEntry(lab, recordingId) {
    if (recordingId && lab.recordedBlobsById.has(recordingId)) {
        return lab.recordedBlobsById.get(recordingId);
    }
    const history = lab.loadHistory();
    const latestId = history[0]?.recording_id;
    if ((!recordingId || recordingId === latestId) && lab.latestRecordedBlobUrl) {
        return {
            blob: lab.latestRecordedBlob,
            url: lab.latestRecordedBlobUrl,
            speech: lab.latestRecordedSpeech,
        };
    }
    return null;
}

function _lastSyllableEndSec(details) {
    const last = details[details.length - 1];
    const startSec = Number(last?.p_center_time ?? last?.nucleus_time ?? 0);
    const vowelDur = Number(last?.vowel_duration || 0.14);
    return startSec + vowelDur + 0.08;
}

export function computeSpeechEndSec(analysis) {
    const durSec = Number(analysis?.summary?.duration_seconds) || null;
    const details = analysis?.syllable_details;
    if (!Array.isArray(details) || details.length === 0) return durSec;
    const end = _lastSyllableEndSec(details);
    if (!Number.isFinite(end) || end <= 0.3) return durSec;
    return Number(Math.max(0.6, durSec ? Math.min(durSec, end) : end).toFixed(3));
}

function _prepareRecordedBlobUrl(lab, wavBlob, speech) {
    const prevUrl = lab.latestRecordedBlobUrl;
    const prevStored = Array.from(lab.recordedBlobsById.values()).some((entry) => entry?.url === prevUrl);
    if (prevUrl && !prevStored && typeof URL?.revokeObjectURL === 'function') {
        URL.revokeObjectURL(prevUrl);
    }
    const blobUrl = typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(wavBlob) : null;
    lab.latestRecordedBlob = wavBlob;
    lab.latestRecordedSpeech = speech;
    lab.latestRecordedBlobUrl = blobUrl;
    return blobUrl;
}

async function _postProsodyAudio(wavBlob, controller) {
    const formData = new FormData();
    formData.append('audio', wavBlob, 'prosody-recording.wav');
    const response = await fetch('/api/prosody-lab/analyze', {
        method: 'POST',
        body: formData,
        ...(controller ? { signal: controller.signal } : {}),
    });
    if (!response.ok) {
        const payload = await response.json().catch(() => null);
        throw new Error(payload?.detail || payload?.error || `HTTP ${response.status}: ${response.statusText}`);
    }
    return response.json();
}

function _selectRecordedTake(lab) {
    lab.profileKey = 'recorded_take';
    if (lab.profileSelectEl) lab.profileSelectEl.value = 'recorded_take';
    lab.performer = 'recorded_take';
    if (lab.performerSelectEl) lab.performerSelectEl.value = 'recorded_take';
}

function _finalizeAnalysisUi(lab, result, stayInLiveFlow) {
    lab.flowAnalyzing = false;
    lab.flowPhase = 'idle';
    const sylCount = Number(result?.summary?.syllable_count || 0);
    if (sylCount === 0) {
        lab.flowBannerMessage = 'No speech detected — try speaking during Bar 2 or holding Record while talking.';
        lab.flowBannerIsError = true;
    }
    lab._pruneRecordedBlobs(lab.loadHistory());
    if (stayInLiveFlow) {
        lab.flowResponseBar = true;
        lab.flowBeat = 0.0;
    }
    lab.renderFromStorage(result.recording_id);
    const msg = sylCount === 0
        ? 'No speech detected in recording. Speak clearly and try again.'
        : (stayInLiveFlow ? 'Bar 2 captured and aligned to Ghost Trail.' : 'Analysis complete.');
    lab.setStatus(msg, sylCount === 0);
}

async function _applyAnalysisResult(lab, result, ctx) {
    if (result?.recording_id && ctx.blobUrl) {
        lab.recordedBlobsById.set(result.recording_id, { blob: ctx.wavBlob, url: ctx.blobUrl, speech: ctx.speech });
    }
    _selectRecordedTake(lab);
    await lab.storeRecord({ ...result, phrase_id: ctx.targetPhraseId, phrase_text: ctx.targetPhraseTitle, source: ctx.source });
    if (!ctx.isCurrent()) return;
    if (result?.recording_id) {
        setRoleId('student', result.recording_id, lab.historyStorage);
        await lab.historyStorage?.flush();
    }
    if (!ctx.isCurrent()) return;
    _finalizeAnalysisUi(lab, result, ctx.stayInLiveFlow);
}

function _handleAnalysisFailure(lab, error) {
    console.error('Prosody Lab analysis failed:', error);
    lab.flowAnalyzing = false;
    lab.flowPhase = 'error';
    lab.flowBannerMessage = `Analysis failed: ${error.message}`;
    lab.flowBannerIsError = true;
    lab.renderFlowMatrixStage(lab.loadHistory());
    lab.updateLiveFlowControls();
    lab.setStatus(`Analysis failed: ${error.message}`, true);
}

function _startAnalysisController(lab) {
    lab.analysisController?.abort();
    const requestId = ++lab.analysisRequestId;
    const isCurrent = () => !lab.destroyed && requestId === lab.analysisRequestId;
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    lab.analysisController = controller;
    const fetchTimer = controller ? setTimeout(() => controller.abort(), 120000) : null;
    return { isCurrent, controller, fetchTimer };
}

function _cleanupAnalysisRequest(lab, controller, fetchTimer) {
    if (fetchTimer !== null) clearTimeout(fetchTimer);
    if (lab.analysisController === controller) lab.analysisController = null;
    if (lab.recTimer) lab.recTimer.textContent = '00:00';
}

function _revokeBlobIfAvailable(blobUrl) {
    if (blobUrl && typeof URL?.revokeObjectURL === 'function') URL.revokeObjectURL(blobUrl);
}

async function _runProsodyUpload(lab, audioChunks, ctx) {
    const rawBlob = new Blob(audioChunks, { type: lab.mediaRecorder?.mimeType || audioChunks[0]?.type });
    const wavBlob = await lab.convertToWav(rawBlob);
    if (!ctx.isCurrent()) return;
    const speech = await lab._measureWavSpeech(wavBlob);
    if (!ctx.isCurrent()) return;
    const blobUrl = _prepareRecordedBlobUrl(lab, wavBlob, speech);
    const result = await _postProsodyAudio(wavBlob, ctx.controller);
    if (!ctx.isCurrent()) {
        _revokeBlobIfAvailable(blobUrl);
        return;
    }
    await _applyAnalysisResult(lab, result, { ...ctx, wavBlob, blobUrl, speech });
}

function _normalizeAnalysisOptions(lab, options) {
    const chunks = options.chunks ?? lab.audioChunks;
    return {
        source: options.source || 'user',
        stayInLiveFlow: Boolean(options.stayInLiveFlow),
        audioChunks: Array.isArray(chunks) ? chunks : [],
    };
}

export async function sendProsodyAnalysis(lab, options = {}) {
    if (lab.destroyed) return;
    const { source, stayInLiveFlow, audioChunks } = _normalizeAnalysisOptions(lab, options);
    if (!audioChunks.length) {
        if (lab.recTimer) lab.recTimer.textContent = '00:00';
        lab.setStatus('No audio recorded.', true);
        return;
    }
    const targetPhraseId = lab.phraseId;
    const targetPhraseTitle = getPhraseById(targetPhraseId)?.title || '';
    lab.resetFlowState({ flowAnalyzing: true, flowPhase: 'analyzing' });
    if (stayInLiveFlow) lab.updateLiveFlowControls();

    const { isCurrent, controller, fetchTimer } = _startAnalysisController(lab);
    const ctx = { targetPhraseId, targetPhraseTitle, source, stayInLiveFlow, isCurrent, controller };
    try {
        await _runProsodyUpload(lab, audioChunks, ctx);
    } catch (error) {
        if (error?.name !== 'AbortError' && isCurrent()) _handleAnalysisFailure(lab, error);
    } finally {
        _cleanupAnalysisRequest(lab, controller, fetchTimer);
    }
}

function _buildTtsEntry(lab, data) {
    return {
        audioBase64: data.audio_base64,
        mimeType: data.mime_type || 'audio/wav',
        durationSec: data.analysis?.summary?.duration_seconds || null,
        speechEndSec: lab._computeSpeechEndSec(data.analysis),
    };
}

function _setCustomGenerateBusy(btn, busy) {
    if (!btn) return;
    btn.disabled = busy;
    btn.textContent = busy ? 'Generating...' : 'Generate Reference (TTS)';
}

function _applyCustomReferenceData(lab, data) {
    lab.stopAllAudio();
    lab.stopFlowLoop();
    const ttsEntry = _buildTtsEntry(lab, data);
    setCustomPhrase({ ...data.phrase, audioBase64: ttsEntry.audioBase64, mimeType: ttsEntry.mimeType });
    lab.referenceTtsCache.custom = ttsEntry;
    lab.phraseId = 'custom';
    if (lab.phraseSelectEl) lab.phraseSelectEl.value = 'custom';
    lab.resetFlowState();
    lab.updateCustomSentenceBarVisibility();
    lab.renderFromStorage();
    lab.setStatus(`Reference ready (${data.phrase?.syllables?.length || 0} syllables).`);
}

export async function generateCustomSentenceReference(lab) {
    const rawText = (lab.customTextEl?.value || '').trim();
    if (!rawText) {
        lab.setStatus('Enter a custom sentence first.', true);
        return;
    }
    _setCustomGenerateBusy(lab.customGenerateBtnEl, true);
    lab.setStatus('Synthesizing reference & P-centers...');
    try {
        const response = await fetch('/api/prosody-lab/reference', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ target_text: rawText }),
        });
        if (!response.ok) {
            const payload = await response.json().catch(() => null);
            throw new Error(payload?.detail || payload?.error || `HTTP ${response.status}: ${response.statusText}`);
        }
        const data = await response.json();
        if (!lab.destroyed) _applyCustomReferenceData(lab, data);
    } catch (error) {
        console.error('Custom reference synthesis failed:', error);
        lab.setStatus(`Reference failed: ${error.message}`, true);
    } finally {
        _setCustomGenerateBusy(lab.customGenerateBtnEl, false);
    }
}

function _resolveCachedTts(lab, phrase, phraseId) {
    const cached = lab.referenceTtsCache[phraseId];
    if (!phrase.audioBase64) return cached;
    return {
        audioBase64: phrase.audioBase64,
        mimeType: phrase.mimeType || 'audio/wav',
        durationSec: cached?.durationSec || null,
        speechEndSec: cached?.speechEndSec || null,
    };
}

export async function getReferenceTts(lab, phraseId, isCurrent = () => !lab.destroyed) {
    const phrase = getPhraseById(phraseId);
    const existing = _resolveCachedTts(lab, phrase, phraseId);
    if (existing?.audioBase64) return existing;
    try {
        const cleanSentence = phrase.title.replace(/\.\.\./g, ',').replace(/-/g, '');
        const resp = await fetch('/api/prosody-lab/reference', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ target_text: cleanSentence }),
        });
        if (!resp.ok) return null;
        const payload = await resp.json();
        if (!isCurrent()) return null;
        const tts = _buildTtsEntry(lab, payload);
        lab.referenceTtsCache[phraseId] = tts;
        return tts;
    } catch {
        return null;
    }
}
