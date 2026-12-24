import {
    alignRecordPairToTetherItems,
    buildFlowPerformerTrails,
    getPhraseById,
    updateFlowMatrixFrame,
} from './prosody_rhythm_views.js';

function _playBlobWithSweep(lab, entry, fallbackDurSec, playbackRate, isCurrent) {
    const speech = entry.speech;
    const estDurMs = Math.round((Math.max(0.4, speech?.span || fallbackDurSec) / playbackRate) * 1000);
    lab.audioPlayer.playBlobUrl(entry.url, {
        playbackRate,
        trimStart: speech?.start ?? 0,
        trimEnd: speech?.end ?? null,
        onStart: (dur) => {
            if (isCurrent()) lab.startTetherPlayheadSweep(dur ? dur * 1000 : estDurMs, { maxBeat: 4.0 });
        },
    });
    lab.startTetherPlayheadSweep(estDurMs, { maxBeat: 4.0 });
}

async function _auditionRealTtsReference(lab, { teacherRecord, phraseId, aligned, bpm, defaultDurationMs, isCurrent }) {
    const teacherAudio = teacherRecord ? lab._getRecordingAudioEntry(teacherRecord.recording_id) : null;
    if (teacherAudio?.url) {
        const fallbackSec = Number(teacherRecord.summary?.duration_seconds) || 2.0;
        _playBlobWithSweep(lab, teacherAudio, fallbackSec, 1.0, isCurrent);
        return;
    }
    const tts = await lab.getReferenceTts(phraseId, isCurrent);
    if (!isCurrent()) return;
    if (tts?.audioBase64) {
        const estDurMs = Math.round((tts.durationSec || (defaultDurationMs / 1000)) * 1000);
        lab.audioPlayer.playBase64Audio(tts.audioBase64, tts.mimeType, {
            onStart: (dur) => {
                if (isCurrent()) lab.startTetherPlayheadSweep(dur ? dur * 1000 : estDurMs, { maxBeat: 4.0 });
            },
        });
        lab.startTetherPlayheadSweep(estDurMs, { maxBeat: 4.0 });
        return;
    }
    const seqMs = lab.audioPlayer.playSyllableSequence(aligned.natSyls, bpm, false) || defaultDurationMs;
    lab.startTetherPlayheadSweep(seqMs);
}

function _computeLearnerMatchRate(lab, teacherRecord, studentRecord, studentAudio, phraseId, bpm) {
    const cachedRefDur = lab.referenceTtsCache[phraseId]?.durationSec;
    const teacherDur = teacherRecord?.summary?.duration_seconds;
    const refDur = Math.max(0.4, Number(teacherDur || cachedRefDur) || (60 / bpm) * 4.0);
    const stuDur = Math.max(0.4, studentAudio.speech?.span || Number(studentRecord?.summary?.duration_seconds) || refDur);
    const matchRate = Math.max(0.5, Math.min(2.0, stuDur / refDur));
    return { stuDur, playbackRate: 1 + (matchRate - 1) * (lab.normFactor ?? 1.0) };
}

function _auditionRealTtsLearner(lab, { teacherRecord, studentRecord, phraseId, aligned, bpm, defaultDurationMs, isCurrent }) {
    if (lab.profileKey !== 'recorded_take') {
        const seqMs = lab.audioPlayer.playSyllableSequence(aligned.lrnSyls, bpm, false, { normFactor: lab.normFactor }) || defaultDurationMs;
        lab.startTetherPlayheadSweep(seqMs);
        return;
    }
    const studentAudio = lab._getRecordingAudioEntry(studentRecord?.recording_id);
    if (!studentAudio?.url) {
        const msg = studentRecord
            ? 'Audio for older saved takes is not kept across reloads. Record a new take to replay.'
            : 'Record a take first to play your voice.';
        lab.setStatus(msg, !studentRecord);
        return;
    }
    const { stuDur, playbackRate } = _computeLearnerMatchRate(lab, teacherRecord, studentRecord, studentAudio, phraseId, bpm);
    _playBlobWithSweep(lab, studentAudio, stuDur, playbackRate, isCurrent);
}

function _auditionSynthBeats(lab, which, aligned, bpm, defaultDurationMs) {
    if (which === 'learner' && lab.profileKey === 'recorded_take' && aligned.lrnSyls.length === 0) {
        lab.setStatus('Record a take first to play your timing.');
        return;
    }
    const syls = which === 'reference' ? aligned.natSyls : aligned.lrnSyls;
    const seqMs = lab.audioPlayer.playSyllableSequence(syls, bpm, true, {
        normFactor: which === 'learner' ? lab.normFactor : 1.0,
    }) || defaultDurationMs;
    lab.startTetherPlayheadSweep(seqMs);
}

export async function auditionTimingTrack(lab, which = 'reference') {
    if (lab.destroyed) return;
    lab.stopFlowLoop();
    lab.stopAllAudio();
    const requestId = lab.playbackRequestId;
    const phraseId = lab.phraseId;
    const isCurrent = () => !lab.destroyed && requestId === lab.playbackRequestId;
    const history = lab.loadHistory();
    const teacherRecord = lab.getTeacherRecord(history);
    const studentRecord = lab.getStudentRecord(history);
    const aligned = alignRecordPairToTetherItems(teacherRecord, studentRecord, lab.phraseId, lab.profileKey);
    const bpm = aligned.phrase.bpm || 88;
    const defaultDurationMs = Math.round((60 / bpm) * 4.4 * 1000);
    const ctx = { teacherRecord, studentRecord, phraseId, aligned, bpm, defaultDurationMs, isCurrent };

    if (lab.audioMode !== 'real_tts') {
        _auditionSynthBeats(lab, which, aligned, bpm, defaultDurationMs);
        return;
    }
    if (which === 'reference') {
        await _auditionRealTtsReference(lab, ctx);
        return;
    }
    _auditionRealTtsLearner(lab, ctx);
}

export function startTetherPlayheadSweep(lab, durationMs, { maxBeat = 4.65 } = {}) {
    if (lab.playheadRafId) {
        cancelAnimationFrame(lab.playheadRafId);
        lab.playheadRafId = null;
    }
    const playheadEl = document.getElementById('prosody-tether-playhead');
    if (!playheadEl) return;

    const targetX = 48 + (Math.max(0.5, Math.min(4.65, maxBeat)) / 4.65) * (928 - 48);
    playheadEl.style.opacity = '1';
    const startMs = performance.now();
    const step = (now) => {
        const frac = Math.min(1, Math.max(0, (now - startMs) / Math.max(400, durationMs)));
        const x = 48 + frac * (targetX - 48);
        playheadEl.setAttribute('transform', `translate(${x.toFixed(1)}, 0)`);
        if (frac < 1 && !lab.destroyed) {
            lab.playheadRafId = requestAnimationFrame(step);
        } else {
            playheadEl.style.opacity = '0';
            lab.playheadRafId = null;
        }
    };
    lab.playheadRafId = requestAnimationFrame(step);
}

export function stopAllAudio(lab) {
    lab.playbackRequestId += 1;
    lab.flowPreviewMode = null;
    lab.flowCountdownDots = 0;
    lab.audioPlayer.stop();
    if (lab.playheadRafId) {
        cancelAnimationFrame(lab.playheadRafId);
        lab.playheadRafId = null;
    }
    if (lab.previewAnimationId) {
        cancelAnimationFrame(lab.previewAnimationId);
        lab.previewAnimationId = null;
    }
    const playheadEl = document.getElementById('prosody-tether-playhead');
    if (playheadEl) playheadEl.style.opacity = '0';
    if (lab.flowPhase === 'listen_model' || lab.flowPhase === 'preview_bar2' || lab.flowPhase === 'count_in') {
        lab.flowPhase = 'idle';
        lab.updateLiveFlowControls();
    }
}

export function buildBotPerformerSequence(phrase, performer) {
    return buildFlowPerformerTrails(phrase, performer, null).map((t, idx) => ({
        index: idx,
        beat: t.perfBeat,
        rawBeat: t.perfBeat,
        normBeat: t.perfBeat,
        dur: t.perfDur,
        pitchST: t.pitchST,
        isGhost: t.isGhost,
        isMissing: t.isMissing,
    }));
}

function _animateFlowPreviewBar(lab, { targetDurMs, isResponseBar, hasCapturedTake, isCurrent, onComplete = null }) {
    const startMs = performance.now();
    const step = (now) => {
        if (!isCurrent() || lab.flowPlaying) return;
        const frac = Math.min(1, Math.max(0, (now - startMs) / Math.max(400, targetDurMs)));
        lab.flowBeat = frac * 3.98;
        updateFlowMatrixFrame(lab.flowStageEl, {
            phraseId: lab.phraseId,
            beat: lab.flowBeat,
            isResponseBar,
            performer: lab.performer,
            isAutoRecording: false,
            isAnalyzing: false,
            hasCapturedTake,
        });
        if (frac < 1) {
            lab.previewAnimationId = requestAnimationFrame(step);
        } else {
            lab.previewAnimationId = null;
            onComplete?.();
        }
    };
    if (lab.previewAnimationId) cancelAnimationFrame(lab.previewAnimationId);
    lab.previewAnimationId = requestAnimationFrame(step);
}

function _finishFlowPreview(lab, mode, isCurrent, statusMessage = '') {
    if (!isCurrent()) return;
    if (lab.flowPreviewMode === mode) lab.flowPreviewMode = null;
    const expectedPhase = mode === 'model' ? 'listen_model' : 'preview_bar2';
    if (lab.flowPhase === expectedPhase) lab.flowPhase = 'idle';
    if (lab.previewAnimationId) {
        cancelAnimationFrame(lab.previewAnimationId);
        lab.previewAnimationId = null;
    }
    lab.updateLiveFlowControls(lab.loadHistory());
    if (statusMessage) lab.setStatus(statusMessage);
}

function _playBlobModelAudio(lab, teacherAudio, teacherRecord, defaultDurMs, animateBar1, finishModel, isCurrent) {
    const speech = teacherAudio.speech;
    const fallbackSec = Number(teacherRecord?.summary?.duration_seconds) || (defaultDurMs / 1000);
    const estDurMs = Math.round(Math.max(0.4, speech?.span || fallbackSec) * 1000);
    lab.audioPlayer.playBlobUrl(teacherAudio.url, {
        playbackRate: 1.0,
        trimStart: speech?.start ?? 0,
        trimEnd: speech?.end ?? null,
        onStart: (dur) => { if (isCurrent() && dur) animateBar1(dur * 1000); },
        onEnd: finishModel,
    });
    animateBar1(estDurMs);
}

function _playTtsModelAudio(lab, tts, defaultDurMs, animateBar1, finishModel, isCurrent) {
    const activeSec = tts.speechEndSec || tts.durationSec || (defaultDurMs / 1000);
    lab.audioPlayer.playBase64Audio(tts.audioBase64, tts.mimeType, {
        onStart: (dur) => {
            if (!isCurrent()) return;
            const effectiveSec = (dur && tts.speechEndSec) ? Math.min(dur, tts.speechEndSec) : (dur || activeSec);
            animateBar1(effectiveSec * 1000);
        },
        onEnd: finishModel,
    });
    animateBar1(Math.round(activeSec * 1000));
}

async function _playModelRealTts(lab, { teacherRecord, phrase, phraseId, bpm, defaultDurMs, animateBar1, finishModel, isCurrent }) {
    const teacherAudio = teacherRecord ? lab._getRecordingAudioEntry(teacherRecord.recording_id) : null;
    if (teacherAudio?.url) {
        _playBlobModelAudio(lab, teacherAudio, teacherRecord, defaultDurMs, animateBar1, finishModel, isCurrent);
        return;
    }
    const tts = await lab.getReferenceTts(phraseId, isCurrent);
    if (!isCurrent()) return;
    if (tts?.audioBase64) {
        _playTtsModelAudio(lab, tts, defaultDurMs, animateBar1, finishModel, isCurrent);
        return;
    }
    const seqMs = lab.audioPlayer.playSyllableSequence(phrase.syllables, bpm, false, { onEnd: finishModel }) || defaultDurMs;
    animateBar1(seqMs);
}

export async function listenToFlowModel(lab) {
    if (lab.destroyed) return;
    if (lab.flowPreviewMode === 'model') {
        lab.stopAllAudio();
        return;
    }
    lab.stopFlowLoop();
    lab.stopAllAudio();
    const requestId = lab.playbackRequestId;
    const phraseId = lab.phraseId;
    const isCurrent = () => !lab.destroyed && requestId === lab.playbackRequestId;
    const history = lab.loadHistory();
    const teacherRecord = lab.getTeacherRecord(history);
    const phrase = getPhraseById(phraseId);
    const bpm = phrase.bpm || 88;
    const defaultDurMs = Math.round((60 / bpm) * 4.0 * 1000);

    lab.flowPreviewMode = 'model';
    lab.resetFlowState({ flowPhase: 'listen_model' });
    lab.renderFlowMatrixStage(history);
    lab.updateLiveFlowControls(history);
    lab.setStatus('Playing exemplar model (Bar 1)...');

    const finishModel = () => _finishFlowPreview(
        lab,
        'model',
        isCurrent,
        'Model finished. Click Listen & Speak (2-Bar) when ready to record.',
    );
    const hasCapturedTake = lab.performer === 'recorded_take' && Boolean(lab.getStudentRecord(history));
    const animateBar1 = (targetDurMs) => _animateFlowPreviewBar(lab, {
        targetDurMs,
        isResponseBar: false,
        hasCapturedTake,
        isCurrent,
    });

    if (lab.audioMode === 'real_tts') {
        await _playModelRealTts(lab, { teacherRecord, phrase, phraseId, bpm, defaultDurMs, animateBar1, finishModel, isCurrent });
        return;
    }
    const seqMs = lab.audioPlayer.playSyllableSequence(phrase.syllables, bpm, true, { onEnd: finishModel }) || defaultDurMs;
    animateBar1(seqMs);
}

function _beginBar2Preview(lab, history) {
    lab.flowPreviewMode = 'bar2';
    lab.resetFlowState({ flowPhase: 'preview_bar2', flowResponseBar: true });
    lab.renderFlowMatrixStage(history);
    lab.updateLiveFlowControls(history);
}

function _reportMissingBar2Take(lab, history, studentRecord) {
    const msg = studentRecord
        ? 'Audio for older saved takes is not kept across reloads. Click Listen & Speak (2-Bar) or Hold to Record again.'
        : 'No recording for this phrase yet — click Listen & Speak (2-Bar) or Hold to Record first.';
    lab.flowBannerMessage = msg;
    lab.flowBannerIsError = !studentRecord;
    lab.setStatus(msg, !studentRecord);
    lab.updateLiveFlowControls(history);
}

function _recordedBar2DurationMs(studentAudio, studentRecord, defaultDurMs) {
    const fallbackSec = Number(studentRecord?.summary?.duration_seconds) || (defaultDurMs / 1000);
    return Math.round(Math.max(0.4, studentAudio.speech?.span || fallbackSec) * 1000);
}

function _previewRecordedBar2(lab, { history, studentRecord, defaultDurMs, animateBar2, finishBar2, isCurrent }) {
    const studentAudio = lab._getRecordingAudioEntry(studentRecord?.recording_id);
    if (!studentAudio?.url) { _reportMissingBar2Take(lab, history, studentRecord); return; }
    _beginBar2Preview(lab, history);
    lab.setStatus('Playing your Bar 2 take...');
    const speech = studentAudio.speech;
    const durMs = _recordedBar2DurationMs(studentAudio, studentRecord, defaultDurMs);
    lab.audioPlayer.playBlobUrl(studentAudio.url, {
        playbackRate: 1.0,
        trimStart: speech?.start ?? 0,
        trimEnd: speech?.end ?? null,
        onStart: (actualDur) => { if (isCurrent() && actualDur) animateBar2(actualDur * 1000, true); },
        onEnd: finishBar2,
    });
    animateBar2(durMs, true);
}

export async function previewBar2Response(lab) {
    if (lab.destroyed) return;
    if (lab.flowPreviewMode === 'bar2') {
        lab.stopAllAudio();
        return;
    }
    lab.stopFlowLoop();
    lab.stopAllAudio();
    const requestId = lab.playbackRequestId;
    const isCurrent = () => !lab.destroyed && requestId === lab.playbackRequestId;
    const history = lab.loadHistory();
    const studentRecord = lab.getStudentRecord(history);
    const phrase = getPhraseById(lab.phraseId);
    const bpm = phrase.bpm || 88;
    const defaultDurMs = Math.round((60 / bpm) * 4.0 * 1000);
    const finishBar2 = () => _finishFlowPreview(lab, 'bar2', isCurrent);
    const animateBar2 = (targetDurMs, hasCapturedTake = false) => _animateFlowPreviewBar(lab, {
        targetDurMs,
        isResponseBar: true,
        hasCapturedTake,
        isCurrent,
        onComplete: () => { if (lab.performer !== 'recorded_take') finishBar2(); },
    });
    if (lab.performer === 'recorded_take') {
        _previewRecordedBar2(lab, { history, studentRecord, defaultDurMs, animateBar2, finishBar2, isCurrent });
        return;
    }
    _beginBar2Preview(lab, history);
    const botSyls = lab._buildBotPerformerSequence(phrase, lab.performer);
    const seqMs = lab.audioPlayer.playSyllableSequence(botSyls, bpm, lab.audioMode === 'synth_beats', { onEnd: finishBar2 }) || defaultDurMs;
    animateBar2(seqMs, false);
}
