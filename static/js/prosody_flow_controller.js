import { hasLiveAudioTrack } from './capture_resources.js';
import { getPhraseById, updateFlowMatrixFrame } from './prosody_rhythm_views.js';

/**
 * Coordinates the Live Flow 2-bar (Call & Response) timing loop and phase transitions.
 */
export class FlowLoopController {
    constructor(host) {
        this.host = host;
    }

    async startLoop() {
        const host = this.host;
        if (host.flowPlaying || host.destroyed) return;
        host.stopAllAudio();
        const sessionId = ++host.flowSessionId;
        host.flowPlaying = true;
        host.lastLoopBarIndex = -1;
        host.lastStageKey = '';
        host.flowAutoRecording = false;
        host.resetFlowState({ flowPhase: 'preparing' });
        host.updateLiveFlowControls();
        const isCurrent = () => host.flowPlaying && !host.destroyed && sessionId === host.flowSessionId;

        let tts = null;
        if (host.audioMode === 'real_tts') {
            host.setStatus('Preparing reference voice...');
            tts = await host.getReferenceTts(host.phraseId, isCurrent);
            if (!isCurrent()) return;
        }

        if (host.performer === 'recorded_take' && !host.mediaRecorder) {
            await host.init();
            if (!isCurrent()) return;
            if (!host.mediaRecorder) {
                host.flowBannerMessage = 'Microphone unavailable — visual guide running without auto-recording.';
                host.flowBannerIsError = true;
                host.setStatus('Microphone unavailable — running visual guide without auto-recording.', true);
            }
        }

        const phrase = getPhraseById(host.phraseId);
        const bpm = phrase.bpm || 88;
        const ttsSpeechSec = tts?.speechEndSec || tts?.durationSec;
        const bar1SpeechMs = host.audioMode === 'real_tts' && ttsSpeechSec
            ? Math.round(Math.max(1400, Math.min(8000, ttsSpeechSec * 1000)))
            : Math.round((60 / bpm) * 4.0 * 1000);
        const ttsFullMs = host.audioMode === 'real_tts' && tts?.durationSec
            ? Math.round(tts.durationSec * 1000)
            : bar1SpeechMs;
        const bar1TotalMs = host.audioMode === 'real_tts' && tts?.speechEndSec
            ? Math.max(bar1SpeechMs + 120, Math.min(ttsFullMs, bar1SpeechMs + 320))
            : bar1SpeechMs;
        const beatDurMs = bar1SpeechMs / 4.0;
        const dotStepMs = Math.round(Math.max(580, Math.min(780, bar1TotalMs / 4.0)));
        const countInDurMs = dotStepMs * 3;
        const countdownStartMs = Math.max(Math.round(bar1TotalMs * 0.20), bar1TotalMs - countInDurMs);
        const bar2StartMs = Math.max(bar1TotalMs, countdownStartMs + countInDurMs);
        const bar2DurMs = Math.max(bar1TotalMs + 350, 2200);
        const firstText = phrase.syllables?.[0]?.text || 'phrase';
        const cachedHistory = host.loadHistory();
        const hasCapturedTake = host.performer === 'recorded_take' && Boolean(host.getStudentRecord(cachedHistory));
        const state = { bar1Started: false };
        host.flowStartMs = performance.now();

        const timing = {
            phrase,
            bpm,
            tts,
            bar1SpeechMs,
            beatDurMs,
            dotStepMs,
            countdownStartMs,
            bar2StartMs,
            bar2DurMs,
            firstText,
            cachedHistory,
            hasCapturedTake,
        };

        const step = (now) => {
            if (!isCurrent()) return;
            const elapsedMs = Math.max(0, now - host.flowStartMs);
            const includeBeats = host.audioMode === 'synth_beats';
            const keepLoop = host.performer === 'recorded_take'
                ? this._stepRecordedTake(elapsedMs, includeBeats, timing, state)
                : this._stepDemoPerformer(elapsedMs, includeBeats, timing);
            if (keepLoop) {
                host.flowAnimationId = requestAnimationFrame(step);
            }
        };
        host.flowAnimationId = requestAnimationFrame(step);
    }

    _stepRecordedTake(elapsedMs, includeBeats, timing, state) {
        const host = this.host;
        const {
            phrase,
            bpm,
            tts,
            bar1SpeechMs,
            dotStepMs,
            countdownStartMs,
            bar2StartMs,
            bar2DurMs,
            firstText,
            cachedHistory,
            hasCapturedTake,
        } = timing;

        if (elapsedMs >= bar2StartMs + bar2DurMs) {
            if (host.flowAutoRecording && host.mediaRecorder && host.mediaRecorder.state !== 'inactive') {
                this.stopLoop({ keepRecording: true });
                host._stopRecordingIndicators();
                host.isRecording = false;
                host.flowAutoRecording = false;
                host.flowCountdownDots = 0;
                host.flowAnalyzing = true;
                host.flowPhase = 'analyzing';
                host.flowResponseBar = true;
                host.flowBeat = 0.0;
                host.pendingAnalysisSource = 'auto';
                host.pendingStayInLiveFlow = true;
                host.renderFlowMatrixStage(cachedHistory);
                host.updateLiveFlowControls(cachedHistory);
                host.setStatus('Analyzing Bar 2 recording...');
                host.mediaRecorder.stop();
            } else {
                this.stopLoop();
                host.setStatus('2-bar cycle complete.');
            }
            return false;
        }

        let stageKey;
        if (elapsedMs < bar2StartMs) {
            host.flowResponseBar = false;
            host.flowAutoRecording = false;
            host.flowBeat = Math.min(3.99, (elapsedMs / bar1SpeechMs) * 4.0);
            const dots = elapsedMs >= countdownStartMs
                ? Math.min(3, Math.floor((elapsedMs - countdownStartMs) / dotStepMs) + 1)
                : 0;
            host.flowCountdownDots = dots;
            stageKey = dots > 0 ? `bar1_cd_${dots}` : 'bar1';
        } else {
            stageKey = 'bar2';
            host.flowResponseBar = true;
            host.flowCountdownDots = 0;
            host.flowBeat = ((elapsedMs - bar2StartMs) / bar2DurMs) * 4.0;
        }

        if (stageKey !== host.lastStageKey) {
            host.lastStageKey = stageKey;
            if (stageKey !== 'bar2') {
                if (!state.bar1Started) {
                    state.bar1Started = true;
                    if (host.audioMode === 'real_tts' && tts?.audioBase64) {
                        host.audioPlayer.playBase64Audio(tts.audioBase64, tts.mimeType);
                    } else {
                        host.audioPlayer.playSyllableSequence(phrase.syllables, bpm, includeBeats);
                    }
                }
                if (host.flowCountdownDots === 0) {
                    host.flowPhase = 'bar1_listen';
                    host.setStatus('Bar 1: Listen to model...');
                } else {
                    host.flowPhase = 'count_in';
                    if (includeBeats) {
                        const dotIdx = Math.max(0, host.flowCountdownDots - 1);
                        const ctx = host.audioPlayer.ensureAudioContext();
                        if (ctx) {
                            host.audioPlayer.scheduleBeatClick(dotIdx, ctx.currentTime + 0.01);
                        }
                    }
                    host.setStatus(`Get ready to say "${firstText}" (${Math.max(1, 4 - host.flowCountdownDots)})...`);
                }
            } else {
                host.audioPlayer.stop();
                if (host.mediaRecorder && host.mediaRecorder.state === 'inactive' && (!host.stream || hasLiveAudioTrack(host.stream))) {
                    host.flowAutoRecording = true;
                    host.flowPhase = 'bar2_record';
                    host.audioChunks = [];
                    host.cancelOnStop = false;
                    host.pendingAnalysisSource = 'auto';
                    host.pendingStayInLiveFlow = true;
                    try {
                        host.mediaRecorder.start(100);
                        host.isRecording = true;
                        host._startRecordingIndicators('Auto-Recording…');
                        host.setStatus('Bar 2: Speak now — auto-recording...');
                    } catch (error) {
                        console.error('Live Flow failed to start recording:', error);
                        host.isRecording = false;
                        host.flowAutoRecording = false;
                        host._stopRecordingIndicators({ resetTimer: true });
                        host.flowBannerMessage = 'Microphone failed to start — please try again.';
                        host.flowBannerIsError = true;
                        host.setStatus('Microphone failed to start.', true);
                        this.stopLoop();
                        return false;
                    }
                } else {
                    host.flowPhase = 'preview_bar2';
                    if (includeBeats) {
                        for (let b = 0; b < 4; b += 1) {
                            const ctx = host.audioPlayer.ensureAudioContext();
                            if (ctx) {
                                host.audioPlayer.scheduleBeatClick(b, ctx.currentTime + 0.02 + b * (60 / bpm));
                            }
                        }
                    }
                }
            }
            host.renderFlowMatrixStage(cachedHistory);
            host.updateLiveFlowControls(cachedHistory);
        } else {
            const updated = updateFlowMatrixFrame(host.flowStageEl, {
                phraseId: host.phraseId,
                beat: host.flowBeat,
                isResponseBar: host.flowResponseBar,
                performer: host.performer,
                isAutoRecording: host.flowAutoRecording,
                isAnalyzing: host.flowAnalyzing,
                hasCapturedTake,
                countdownDots: host.flowCountdownDots,
            });
            if (!updated) host.renderFlowMatrixStage(cachedHistory);
        }
        return true;
    }

    _stepDemoPerformer(elapsedMs, includeBeats, timing) {
        const host = this.host;
        const { phrase, bpm, tts, beatDurMs, cachedHistory } = timing;
        const totalBeats = elapsedMs / beatDurMs;
        const barIdx = Math.floor(totalBeats / 4.0);
        const elapsedBeats = totalBeats % 8.0;
        host.flowResponseBar = elapsedBeats >= 4.0;
        host.flowBeat = elapsedBeats % 4.0;
        host.flowCountdownDots = 0;

        if (barIdx !== host.lastLoopBarIndex) {
            host.lastLoopBarIndex = barIdx;
            if (!host.flowResponseBar) {
                host.flowAutoRecording = false;
                host.flowPhase = 'bar1_listen';
                if (host.audioMode === 'real_tts' && tts?.audioBase64) {
                    host.audioPlayer.playBase64Audio(tts.audioBase64, tts.mimeType);
                } else {
                    host.audioPlayer.playSyllableSequence(phrase.syllables, bpm, includeBeats);
                }
                host.setStatus('Bar 1: Model Call...');
            } else {
                host.flowPhase = 'preview_bar2';
                const botSyls = host._buildBotPerformerSequence(phrase, host.performer);
                host.audioPlayer.playSyllableSequence(botSyls, bpm, includeBeats);
                host.setStatus('Bar 2: Playing demo response...');
            }
            host.renderFlowMatrixStage(cachedHistory);
            host.updateLiveFlowControls(cachedHistory);
        } else {
            const updated = updateFlowMatrixFrame(host.flowStageEl, {
                phraseId: host.phraseId,
                beat: host.flowBeat,
                isResponseBar: host.flowResponseBar,
                performer: host.performer,
                isAutoRecording: false,
                isAnalyzing: false,
                hasCapturedTake: false,
                countdownDots: 0,
            });
            if (!updated) host.renderFlowMatrixStage(cachedHistory);
        }
        return true;
    }

    stopLoop({ keepRecording = false } = {}) {
        const host = this.host;
        host.flowSessionId += 1;
        host.flowPlaying = false;
        host.flowCountdownDots = 0;
        if (host.flowAnimationId) {
            cancelAnimationFrame(host.flowAnimationId);
            host.flowAnimationId = null;
        }
        if (host.previewAnimationId) {
            cancelAnimationFrame(host.previewAnimationId);
            host.previewAnimationId = null;
        }
        if (!keepRecording && host.flowAutoRecording) {
            host.cancelOnStop = true;
            host.isRecording = false;
            host.flowAutoRecording = false;
            host._stopRecordingIndicators({ resetTimer: true });
            if (host.mediaRecorder && host.mediaRecorder.state !== 'inactive') {
                host.mediaRecorder.stop();
            }
        } else if (!keepRecording) {
            host.flowAutoRecording = false;
        }
        host.audioPlayer.stop();
        if (!keepRecording && host.flowPhase !== 'listen_model' && host.flowPhase !== 'preview_bar2') {
            host.flowPhase = 'idle';
        } else if (keepRecording) {
            host.flowPhase = 'analyzing';
        }
        host.updateLiveFlowControls();
    }
}
