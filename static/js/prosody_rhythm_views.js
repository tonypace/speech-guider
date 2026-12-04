import { escapeHtml } from './ipa_tooltips.js';

export const PROSODY_PHRASES = [
    {
        id: 'prepared',
        title: 'We NEED to focus on the CORE... PROBLEMs first',
        vibeLabel: 'Prepared Presentation',
        bpm: 84,
        teacherNote: 'Balanced stress feet lead into "CORE...", which receives phrase-final lengthening plus a deliberate 350ms pause gate. Then the /pr/ cluster on "PROB-" launches early so its vowel P-center locks onto the post-pause beat.',
        pauseGate: { startBeat: 2.34, endBeat: 2.82, label: '|| 350ms Pause Gate' },
        feet: [
            { label: 'Pickup: We', startBeat: 0.0, endBeat: 0.34 },
            { label: 'Foot 1: NEED to', startBeat: 0.34, endBeat: 0.90 },
            { label: 'Foot 2: FO-cus on the', startBeat: 0.90, endBeat: 1.84 },
            { label: 'Foot 3: CORE... ||', startBeat: 1.84, endBeat: 2.84 },
            { label: 'Foot 4: PROB-lems FIRST', startBeat: 2.84, endBeat: 4.0 },
        ],
        syllables: [
            { index: 0, text: 'We', pre: 'w', preDur: 0.04, vowel: 'e', beat: 0.16, dur: 0.13, stress: 0.22, pitchST: -1.0, isGhost: true, isFinal: false },
            { index: 1, text: 'NEED', pre: 'n', preDur: 0.05, vowel: 'EED', beat: 0.38, dur: 0.34, stress: 0.88, pitchST: 3.2, isGhost: false, isFinal: false },
            { index: 2, text: 'to', pre: 't', preDur: 0.03, vowel: 'o', beat: 0.76, dur: 0.11, stress: 0.16, pitchST: -1.5, isGhost: true, isFinal: false },
            { index: 3, text: 'FO-', pre: 'f', preDur: 0.06, vowel: 'O', beat: 0.94, dur: 0.30, stress: 0.84, pitchST: 2.8, isGhost: false, isFinal: false },
            { index: 4, text: 'cus', pre: 'c', preDur: 0.03, vowel: 'us', beat: 1.28, dur: 0.13, stress: 0.22, pitchST: -0.5, isGhost: true, isFinal: false },
            { index: 5, text: 'on', pre: '', preDur: 0.0, vowel: 'on', beat: 1.48, dur: 0.12, stress: 0.18, pitchST: -1.8, isGhost: true, isFinal: false },
            { index: 6, text: 'the', pre: 'th', preDur: 0.04, vowel: 'e', beat: 1.65, dur: 0.11, stress: 0.15, pitchST: -2.2, isGhost: true, isFinal: false },
            { index: 7, text: 'CORE...', pre: 'c', preDur: 0.07, vowel: 'ORE', beat: 1.86, dur: 0.48, stress: 1.00, pitchST: 4.6, isGhost: false, isFinal: true },
            { index: 8, text: 'PROB-', pre: 'pr', preDur: 0.11, vowel: 'OB', beat: 2.86, dur: 0.32, stress: 0.90, pitchST: 3.4, isGhost: false, isFinal: false },
            { index: 9, text: 'lems', pre: 'l', preDur: 0.04, vowel: 'ems', beat: 3.24, dur: 0.14, stress: 0.24, pitchST: -0.8, isGhost: true, isFinal: false },
            { index: 10, text: 'FIRST', pre: 'f', preDur: 0.06, vowel: 'IRST', beat: 3.46, dur: 0.44, stress: 0.94, pitchST: 2.4, isGhost: false, isFinal: true },
        ],
    },
    {
        id: 'spontaneous',
        title: 'Well if you AC-tually THINK a-bout the PLAN',
        vibeLabel: 'Spontaneous Discussion',
        bpm: 92,
        teacherNote: 'Fast 3-syllable anacrusis pickup ("Well if you") and phonetic compression on "AC-tually" (/æk.tʃli/) launching into conversational stress anchors.',
        pauseGate: { startBeat: 2.15, endBeat: 2.48, label: '|| Turn-Hold Breath' },
        feet: [
            { label: 'Anacrusis: Well if you', startBeat: 0.0, endBeat: 0.72 },
            { label: 'Foot 1: AC-chlee', startBeat: 0.72, endBeat: 1.54 },
            { label: 'Foot 2: THINK ||', startBeat: 1.54, endBeat: 2.50 },
            { label: 'Foot 3: a-bout the PLAN', startBeat: 2.50, endBeat: 4.0 },
        ],
        syllables: [
            { index: 0, text: 'Well', pre: 'w', preDur: 0.04, vowel: 'ell', beat: 0.16, dur: 0.12, stress: 0.24, pitchST: -1.2, isGhost: true, isFinal: false },
            { index: 1, text: 'if', pre: '', preDur: 0.0, vowel: 'if', beat: 0.34, dur: 0.11, stress: 0.18, pitchST: -1.6, isGhost: true, isFinal: false },
            { index: 2, text: 'you', pre: 'y', preDur: 0.03, vowel: 'ou', beat: 0.52, dur: 0.11, stress: 0.16, pitchST: -2.0, isGhost: true, isFinal: false },
            { index: 3, text: 'AC-', pre: '', preDur: 0.0, vowel: 'AC', beat: 0.76, dur: 0.34, stress: 0.90, pitchST: 3.5, isGhost: false, isFinal: false },
            { index: 4, text: 'tually', pre: 'tʃl', preDur: 0.07, vowel: 'ee', beat: 1.18, dur: 0.14, stress: 0.20, pitchST: -0.6, isGhost: true, isFinal: false },
            { index: 5, text: 'THINK', pre: 'th', preDur: 0.07, vowel: 'INK', beat: 1.58, dur: 0.48, stress: 0.96, pitchST: 4.2, isGhost: false, isFinal: true },
            { index: 6, text: 'a-', pre: '', preDur: 0.0, vowel: 'a', beat: 2.54, dur: 0.10, stress: 0.14, pitchST: -2.2, isGhost: true, isFinal: false },
            { index: 7, text: 'bout', pre: 'b', preDur: 0.04, vowel: 'out', beat: 2.72, dur: 0.14, stress: 0.26, pitchST: -1.0, isGhost: true, isFinal: false },
            { index: 8, text: 'the', pre: 'th', preDur: 0.04, vowel: 'e', beat: 2.94, dur: 0.11, stress: 0.15, pitchST: -2.0, isGhost: true, isFinal: false },
            { index: 9, text: 'PLAN', pre: 'pl', preDur: 0.10, vowel: 'AN', beat: 3.22, dur: 0.52, stress: 0.98, pitchST: 3.0, isGhost: false, isFinal: true },
        ],
    },
    {
        id: 'contrastive',
        title: 'I said FIF-TEEN per-CENT... not FIF-ty',
        vibeLabel: 'Contrastive Argument',
        bpm: 88,
        teacherNote: 'Contrastive stress shifts onto "-TEEN" vs. "FIF-ty" with a sharp caesura pause gate after "per-CENT...".',
        pauseGate: { startBeat: 2.22, endBeat: 2.74, label: '|| Contrastive Caesura' },
        feet: [
            { label: 'Pickup: I said', startBeat: 0.0, endBeat: 0.58 },
            { label: 'Foot 1: FIF-TEEN', startBeat: 0.58, endBeat: 1.56 },
            { label: 'Foot 2: per-CENT ||', startBeat: 1.56, endBeat: 2.74 },
            { label: 'Foot 3: not FIF-ty', startBeat: 2.74, endBeat: 4.0 },
        ],
        syllables: [
            { index: 0, text: 'I', pre: '', preDur: 0.0, vowel: 'I', beat: 0.16, dur: 0.11, stress: 0.18, pitchST: -1.8, isGhost: true, isFinal: false },
            { index: 1, text: 'said', pre: 's', preDur: 0.05, vowel: 'aid', beat: 0.36, dur: 0.13, stress: 0.24, pitchST: -1.2, isGhost: true, isFinal: false },
            { index: 2, text: 'FIF-', pre: 'f', preDur: 0.06, vowel: 'IF', beat: 0.62, dur: 0.26, stress: 0.78, pitchST: 2.2, isGhost: false, isFinal: false },
            { index: 3, text: 'TEEN', pre: 't', preDur: 0.06, vowel: 'EEN', beat: 0.98, dur: 0.44, stress: 1.00, pitchST: 5.2, isGhost: false, isFinal: false },
            { index: 4, text: 'per-', pre: 'p', preDur: 0.04, vowel: 'er', beat: 1.52, dur: 0.11, stress: 0.16, pitchST: -1.8, isGhost: true, isFinal: false },
            { index: 5, text: 'CENT...', pre: 's', preDur: 0.07, vowel: 'ENT', beat: 1.74, dur: 0.46, stress: 0.90, pitchST: 3.4, isGhost: false, isFinal: true },
            { index: 6, text: 'not', pre: 'n', preDur: 0.04, vowel: 'ot', beat: 2.78, dur: 0.14, stress: 0.30, pitchST: -0.8, isGhost: true, isFinal: false },
            { index: 7, text: 'FIF-', pre: 'f', preDur: 0.07, vowel: 'IF', beat: 3.08, dur: 0.46, stress: 0.98, pitchST: 4.8, isGhost: false, isFinal: false },
            { index: 8, text: 'ty', pre: 't', preDur: 0.04, vowel: 'y', beat: 3.62, dur: 0.16, stress: 0.20, pitchST: -2.4, isGhost: true, isFinal: true },
        ],
    },
    {
        id: 'narrative',
        title: 'And then the WHOLE ROOM... went com-PLETE-ly SI-lent',
        vibeLabel: 'Expressive Storytelling',
        bpm: 78,
        teacherNote: 'Expressive narrative pacing: drawn-out emphasis on "WHOLE ROOM...", dramatic suspension pause, and rapid acceleration through "went com-PLETE-ly SI-lent".',
        pauseGate: { startBeat: 1.98, endBeat: 2.48, label: '|| Suspense Gate' },
        feet: [
            { label: 'Anacrusis: And then the', startBeat: 0.0, endBeat: 0.74 },
            { label: 'Foot 1: WHOLE ROOM ||', startBeat: 0.74, endBeat: 2.48 },
            { label: 'Foot 2: went com-PLETE-ly', startBeat: 2.48, endBeat: 3.38 },
            { label: 'Foot 3: SI-lent', startBeat: 3.38, endBeat: 4.0 },
        ],
        syllables: [
            { index: 0, text: 'And', pre: '', preDur: 0.0, vowel: 'And', beat: 0.14, dur: 0.11, stress: 0.18, pitchST: -1.8, isGhost: true, isFinal: false },
            { index: 1, text: 'then', pre: 'th', preDur: 0.04, vowel: 'en', beat: 0.32, dur: 0.11, stress: 0.20, pitchST: -1.4, isGhost: true, isFinal: false },
            { index: 2, text: 'the', pre: 'th', preDur: 0.04, vowel: 'e', beat: 0.50, dur: 0.10, stress: 0.14, pitchST: -2.2, isGhost: true, isFinal: false },
            { index: 3, text: 'WHOLE', pre: 'wh', preDur: 0.06, vowel: 'OLE', beat: 0.76, dur: 0.42, stress: 0.92, pitchST: 3.8, isGhost: false, isFinal: false },
            { index: 4, text: 'ROOM...', pre: 'r', preDur: 0.06, vowel: 'OOM', beat: 1.32, dur: 0.58, stress: 1.00, pitchST: 4.6, isGhost: false, isFinal: true },
            { index: 5, text: 'went', pre: 'w', preDur: 0.04, vowel: 'ent', beat: 2.52, dur: 0.12, stress: 0.22, pitchST: -1.4, isGhost: true, isFinal: false },
            { index: 6, text: 'com-', pre: 'k', preDur: 0.04, vowel: 'om', beat: 2.70, dur: 0.10, stress: 0.16, pitchST: -2.0, isGhost: true, isFinal: false },
            { index: 7, text: 'PLETE-', pre: 'pl', preDur: 0.09, vowel: 'ETE', beat: 2.92, dur: 0.30, stress: 0.88, pitchST: 3.2, isGhost: false, isFinal: false },
            { index: 8, text: 'ly', pre: 'l', preDur: 0.03, vowel: 'y', beat: 3.26, dur: 0.11, stress: 0.18, pitchST: -1.2, isGhost: true, isFinal: false },
            { index: 9, text: 'SI-', pre: 's', preDur: 0.07, vowel: 'I', beat: 3.46, dur: 0.30, stress: 0.94, pitchST: 2.6, isGhost: false, isFinal: false },
            { index: 10, text: 'lent', pre: 'l', preDur: 0.04, vowel: 'ent', beat: 3.80, dur: 0.16, stress: 0.20, pitchST: -2.6, isGhost: true, isFinal: true },
        ],
    },
];

let customPhraseStore = null;

function computeRampProgress(syllables) {
    const out = (syllables || []).map((s) => ({ ...s }));
    let ghostRun = [];
    for (let i = 0; i < out.length; i += 1) {
        if (out[i].isGhost) {
            ghostRun.push(i);
        } else {
            const len = ghostRun.length;
            ghostRun.forEach((gIdx, pos) => {
                out[gIdx].rampProgress = len > 1 ? (pos + 1) / (len + 1) : 0.45;
            });
            ghostRun = [];
            out[i].rampProgress = 1.0;
        }
    }
    ghostRun.forEach((gIdx, pos) => {
        out[gIdx].rampProgress = (pos + 1) / (ghostRun.length + 1);
    });
    return out;
}

export function setCustomPhrase(phraseObj) {
    if (!phraseObj || !Array.isArray(phraseObj.syllables) || phraseObj.syllables.length === 0) return null;
    customPhraseStore = {
        id: 'custom',
        title: phraseObj.title || 'Custom Target Sentence',
        vibeLabel: phraseObj.vibeLabel || 'Custom Target Sentence',
        bpm: Number(phraseObj.bpm) || 88,
        teacherNote: phraseObj.teacherNote || 'Custom sentence synthesized via Reference TTS and segmented into acoustic P-centers.',
        pauseGate: phraseObj.pauseGate || null,
        feet: Array.isArray(phraseObj.feet) && phraseObj.feet.length > 0
            ? phraseObj.feet
            : [{ label: phraseObj.title || 'Custom Phrase', startBeat: 0.0, endBeat: 4.0 }],
        syllables: computeRampProgress(phraseObj.syllables),
        audioBase64: phraseObj.audioBase64 || null,
        mimeType: phraseObj.mimeType || 'audio/wav',
    };
    return customPhraseStore;
}

export function getPhraseById(phraseId) {
    if (phraseId === 'custom' && customPhraseStore) {
        return customPhraseStore;
    }
    const found = PROSODY_PHRASES.find((p) => p.id === phraseId) || PROSODY_PHRASES[0];
    return {
        ...found,
        syllables: computeRampProgress(found.syllables),
    };
}

export function recordToSyllableItems(record, targetBeats = 4.0) {
    if (!record) return [];
    const totalDur = Math.max(0.4, Number(record.summary?.duration_seconds) || 2.0);
    const details = Array.isArray(record.syllable_details) && record.syllable_details.length > 0
        ? record.syllable_details
        : null;

    if (details) {
        const firstT = Math.max(0, Number(details[0].p_center_time ?? details[0].nucleus_time) - 0.12);
        const lastDetail = details[details.length - 1];
        const lastEndT = Math.max(
            firstT + 0.35,
            Number(lastDetail.p_center_time ?? lastDetail.nucleus_time) + Number(lastDetail.vowel_duration || 0.15) + 0.08,
        );
        const spanT = Math.max(0.35, lastEndT - firstT);
        const scale = (targetBeats - 0.28) / spanT;

        return computeRampProgress(details.map((d, idx) => {
            const pTime = Number(d.p_center_time ?? d.nucleus_time ?? 0);
            const cTime = Number(d.consonant_onset_time ?? pTime);
            const preSec = Math.max(0, Number(d.pre_duration ?? (pTime - cTime)));
            const vSec = Math.max(0.04, Number(d.vowel_duration ?? 0.12));
            const prom = Number(d.prominence ?? 0.55);
            const isStressed = Boolean(d.is_stressed);
            const beat = Math.max(0.12, Math.min(targetBeats - 0.12, 0.16 + (pTime - firstT) * scale));
            const dur = Math.max(0.09, Math.min(0.95, vSec * scale));
            const preDur = Math.max(0, Math.min(0.22, preSec * scale));

            return {
                index: idx,
                text: `S${idx + 1}`,
                pre: preDur >= 0.025 ? 'c' : '',
                preDur: Number(preDur.toFixed(3)),
                vowel: `S${idx + 1}`,
                beat: Number(beat.toFixed(3)),
                dur: Number(dur.toFixed(3)),
                stress: Number(prom.toFixed(3)),
                pitchST: Number(d.pitch_st ?? 0),
                pitchSlope: Number(d.pitch_slope ?? 0),
                isGhost: !isStressed,
                isFinal: idx === details.length - 1,
                timeSec: pTime,
                vowelSec: vSec,
                preSec,
            };
        }));
    }

    const onsets = Array.isArray(record.syllable_p_centers) && record.syllable_p_centers.length > 0
        ? record.syllable_p_centers
        : (Array.isArray(record.syllable_onsets) ? record.syllable_onsets : []);
    if (!onsets.length) return [];

    const firstT = Math.max(0, Number(onsets[0]) - 0.10);
    const lastT = Math.max(firstT + 0.35, Number(onsets[onsets.length - 1]) + 0.22, totalDur);
    const spanT = Math.max(0.35, lastT - firstT);
    const scale = (targetBeats - 0.28) / spanT;

    return computeRampProgress(onsets.map((t, idx) => {
        const nextT = idx + 1 < onsets.length ? Number(onsets[idx + 1]) : lastT;
        const ioiSec = Math.max(0.06, nextT - Number(t));
        const isStressed = idx % 3 === 0 || ioiSec >= 0.24;
        const vSec = Math.min(0.38, Math.max(0.05, ioiSec * (isStressed ? 0.68 : 0.42)));
        const preSec = isStressed ? 0.045 : 0.015;
        const beat = Math.max(0.12, Math.min(targetBeats - 0.12, 0.16 + (Number(t) - firstT) * scale));
        const dur = Math.max(0.09, Math.min(0.85, vSec * scale));
        return {
            index: idx,
            text: `S${idx + 1}`,
            pre: isStressed ? 'c' : '',
            preDur: Number((preSec * scale).toFixed(3)),
            vowel: `S${idx + 1}`,
            beat: Number(beat.toFixed(3)),
            dur: Number(dur.toFixed(3)),
            stress: isStressed ? 0.85 : 0.24,
            pitchST: isStressed ? 2.5 : -1.2,
            pitchSlope: 0,
            isGhost: !isStressed,
            isFinal: idx === onsets.length - 1,
            timeSec: Number(t),
            vowelSec: vSec,
            preSec,
        };
    }));
}

function computeSylMetricsFallback(syls) {
    const active = (syls || []).filter((s) => s && !s.isMissing);
    if (active.length < 2) {
        return { stressContrast: null, pitchRangeST: null, npvi: null };
    }
    const stresses = active.map((s) => Number(s.stress ?? 0.5));
    const pitches = active.map((s) => Number(s.pitchST ?? 0));
    const durs = active.map((s) => Math.max(0.01, Number(s.dur ?? 0.1)));
    const stressContrast = Number(Math.min(1, (Math.max(...stresses) - Math.min(...stresses)) / 0.70).toFixed(3));
    const pitchRangeST = Number((Math.max(...pitches) - Math.min(...pitches)).toFixed(2));
    let npviSum = 0;
    for (let i = 0; i < durs.length - 1; i += 1) {
        const d1 = durs[i];
        const d2 = durs[i + 1];
        npviSum += Math.abs(d1 - d2) / (0.5 * (d1 + d2));
    }
    const npvi = Number(((100 * npviSum) / (durs.length - 1)).toFixed(1));
    return { stressContrast, pitchRangeST, npvi };
}

function annotateStressMismatches(natSyls, lrnSyls, summary = null) {
    const fallback = computeSylMetricsFallback(lrnSyls);
    const rawSC = Number(summary?.stress_contrast);
    const rawPR = Number(summary?.pitch_range_st);
    const rawNpvi = Number(summary?.npvi);
    const stressContrast = Number.isFinite(rawSC) && summary?.stress_contrast !== null ? rawSC : fallback.stressContrast;
    const pitchRangeST = Number.isFinite(rawPR) && summary?.pitch_range_st !== null ? rawPR : fallback.pitchRangeST;
    const npvi = Number.isFinite(rawNpvi) && summary?.npvi !== null ? rawNpvi : fallback.npvi;

    const annotated = lrnSyls.map((lrn, idx) => {
        if (lrn.isMissing) {
            return { ...lrn, isWeakStress: false, isUnreduced: false };
        }
        const nat = natSyls[idx] || lrn;
        const stress = Number(lrn.stress ?? 0.5);
        const isWeakStress = Boolean(
            !nat.isGhost &&
            (stress < 0.58 || (stressContrast !== null && stressContrast < 0.25 && stress < 0.64)),
        );
        const isUnreduced = Boolean(nat.isGhost && (stress >= 0.44 || lrn.isProlonged));
        return { ...lrn, isWeakStress, isUnreduced };
    });

    return {
        lrnSyls: annotated,
        prosodyMetrics: { stressContrast, pitchRangeST, npvi },
    };
}

export function buildProfileComparison(phraseId, profileKey = 'dysfluent_hesitation') {
    const phrase = getPhraseById(phraseId);
    const natSyls = phrase.syllables;
    const midIdx = Math.max(1, Math.floor(natSyls.length * 0.6));

    const rawLrnSyls = natSyls.map((nat, idx) => {
        let rawBeat;
        let normBeat = nat.beat;
        let dur = nat.dur;
        let stress = nat.stress;
        let pitchST = nat.pitchST;
        let hasBlockBefore = false;
        let blockMs = 0;
        let isProlonged = false;
        let isStuttered = false;
        let stutterPrefix = '';
        let isClipped = false;
        let crashedPause = false;

        if (profileKey === 'dysfluent_hesitation') {
            rawBeat = Number((nat.beat / 0.78).toFixed(3));
            if (nat.isGhost && idx >= Math.max(1, midIdx - 3) && idx < midIdx) {
                dur = Number((nat.dur * 2.35).toFixed(3));
                stress = Math.min(0.85, nat.stress + 0.45);
                isProlonged = true;
            }
            if (!nat.isGhost && idx >= midIdx) {
                hasBlockBefore = idx === midIdx;
                blockMs = hasBlockBefore ? 440 : 0;
                normBeat = Number((nat.beat + 0.34).toFixed(3));
            }
        } else if (profileKey === 'syllable_timed_choppy') {
            rawBeat = Number((nat.beat / 0.84).toFixed(3));
            stress = 0.55;
            pitchST = Number((idx % 2 === 0 ? 0.3 : -0.3).toFixed(1));
            if (nat.isGhost) {
                dur = Number((nat.dur * 2.15).toFixed(3));
                isProlonged = true;
                normBeat = Number((nat.beat + 0.08).toFixed(3));
            } else if (nat.pre && nat.pre.length >= 2) {
                normBeat = Number((nat.beat + 0.15).toFixed(3));
            }
        } else if (profileKey === 'cluttered_runon') {
            rawBeat = Number((nat.beat / 1.16).toFixed(3));
            if (nat.isFinal) {
                dur = Number((nat.dur * 0.48).toFixed(3));
                isClipped = true;
            }
            if (idx >= midIdx) {
                normBeat = Number(Math.max(0.2, nat.beat - 0.24).toFixed(3));
                crashedPause = idx === midIdx + 1;
            }
        } else if (profileKey === 'dysfluent_stutter') {
            rawBeat = Number((nat.beat / 0.82).toFixed(3));
            if (!nat.isGhost && idx >= Math.min(2, natSyls.length - 1)) {
                isStuttered = true;
                stutterPrefix = `[${(nat.pre || nat.text.slice(0, 1)).toLowerCase()}-]`;
                normBeat = Number((nat.beat + 0.19).toFixed(3));
            }
        } else {
            // native_expressive
            rawBeat = Number((nat.beat / 0.92).toFixed(3));
            normBeat = Number((nat.beat + (nat.isGhost ? -0.01 : 0.02)).toFixed(3));
            dur = Number((nat.dur * (nat.isGhost ? 0.92 : 1.05)).toFixed(3));
        }

        return {
            ...nat,
            rawBeat,
            normBeat,
            dur,
            stress,
            pitchST,
            hasBlockBefore,
            blockMs,
            isProlonged,
            isStuttered,
            stutterPrefix,
            isClipped,
            crashedPause,
        };
    });

    const { lrnSyls, prosodyMetrics } = annotateStressMismatches(natSyls, rawLrnSyls, null);
    return {
        phrase,
        natSyls,
        lrnSyls,
        prosodyMetrics,
        studentPitchTrack: null,
        studentMeanMidi: null,
        activeWindowSec: null,
    };
}

function computeActiveSpeechDuration(record, fallbackDur = 2.0) {
    const details = Array.isArray(record?.syllable_details) ? record.syllable_details : [];
    if (details.length >= 2) {
        const firstT = Number(details[0].p_center_time ?? details[0].nucleus_time ?? 0);
        const last = details[details.length - 1];
        const lastT = Number(last.p_center_time ?? last.nucleus_time ?? firstT) + Number(last.vowel_duration || 0.15);
        return Math.max(0.25, lastT - firstT);
    }
    const onsets = Array.isArray(record?.syllable_p_centers) && record.syllable_p_centers.length >= 2
        ? record.syllable_p_centers
        : (Array.isArray(record?.syllable_onsets) ? record.syllable_onsets : []);
    if (onsets.length >= 2) {
        return Math.max(0.25, Number(onsets[onsets.length - 1]) - Number(onsets[0]) + 0.15);
    }
    return Math.max(0.4, Number(record?.summary?.duration_seconds) || fallbackDur);
}

function alignSyllablesMonotonicDP(natSyls, stuSyls) {
    const n = natSyls.length;
    const m = stuSyls.length;
    const mapping = new Array(n).fill(null);
    if (n === 0 || m === 0) return mapping;
    if (n === m) {
        for (let i = 0; i < n; i += 1) mapping[i] = stuSyls[i];
        return mapping;
    }

    const natStart = natSyls[0].beat;
    const natSpan = Math.max(0.01, natSyls[n - 1].beat - natStart);
    const stuStart = stuSyls[0].beat;
    const stuSpan = Math.max(0.01, stuSyls[m - 1].beat - stuStart);
    const cost = (i, j) => {
        const u = n > 1 ? (natSyls[i].beat - natStart) / natSpan : 0;
        const v = m > 1 ? (stuSyls[j].beat - stuStart) / stuSpan : 0;
        const sDiff = Math.abs(Number(natSyls[i].stress ?? 0.5) - Number(stuSyls[j].stress ?? 0.5));
        return Math.abs(u - v) + 0.15 * sDiff;
    };

    if (m < n) {
        // Match all M student syllables strictly monotonically onto M of N reference slots.
        const dp = Array.from({ length: m }, () => new Array(n).fill(Infinity));
        const prev = Array.from({ length: m }, () => new Array(n).fill(-1));
        for (let i = 0; i <= n - m; i += 1) dp[0][i] = cost(i, 0);
        for (let j = 1; j < m; j += 1) {
            let bestPrev = Infinity;
            let bestPrevIdx = -1;
            for (let i = j; i <= n - (m - j); i += 1) {
                if (dp[j - 1][i - 1] < bestPrev) {
                    bestPrev = dp[j - 1][i - 1];
                    bestPrevIdx = i - 1;
                }
                dp[j][i] = bestPrev + cost(i, j);
                prev[j][i] = bestPrevIdx;
            }
        }
        let bestLast = Infinity;
        let curI = m - 1;
        for (let i = m - 1; i < n; i += 1) {
            if (dp[m - 1][i] < bestLast) {
                bestLast = dp[m - 1][i];
                curI = i;
            }
        }
        for (let j = m - 1; j >= 0; j -= 1) {
            mapping[curI] = stuSyls[j];
            curI = prev[j][curI];
        }
        return mapping;
    }

    // m > n: Match all N reference slots strictly monotonically onto N of M student syllables.
    const dp = Array.from({ length: n }, () => new Array(m).fill(Infinity));
    const prev = Array.from({ length: n }, () => new Array(m).fill(-1));
    for (let j = 0; j <= m - n; j += 1) dp[0][j] = cost(0, j);
    for (let i = 1; i < n; i += 1) {
        let bestPrev = Infinity;
        let bestPrevIdx = -1;
        for (let j = i; j <= m - (n - i); j += 1) {
            if (dp[i - 1][j - 1] < bestPrev) {
                bestPrev = dp[i - 1][j - 1];
                bestPrevIdx = j - 1;
            }
            dp[i][j] = bestPrev + cost(i, j);
            prev[i][j] = bestPrevIdx;
        }
    }
    let bestLast = Infinity;
    let curJ = n - 1;
    for (let j = n - 1; j < m; j += 1) {
        if (dp[n - 1][j] < bestLast) {
            bestLast = dp[n - 1][j];
            curJ = j;
        }
    }
    for (let i = n - 1; i >= 0; i -= 1) {
        mapping[i] = stuSyls[curJ];
        curJ = prev[i][curJ];
    }
    return mapping;
}

export function normalizePhraseText(text) {
    return String(text || '')
        .replace(/^\d+\.\s*/, '')
        .replace(/["'“”]/g, '')
        .replace(/\.\.\./g, ' ')
        .replace(/[^a-zA-Z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

export function recordMatchesPhrase(record, phraseId, phraseTitle = '') {
    if (!record) return false;
    if (!record.phrase_id) return true;
    if (record.phrase_id !== phraseId) return false;
    if (phraseId === 'custom' && record.phrase_text && phraseTitle) {
        return normalizePhraseText(record.phrase_text) === normalizePhraseText(phraseTitle);
    }
    return true;
}

export function alignRecordPairToTetherItems(teacherRecord, studentRecord, phraseId = 'prepared', profileKey = undefined) {
    const base = getPhraseById(phraseId);
    const wantsRecorded = profileKey === 'recorded_take' || profileKey === undefined || profileKey === null || profileKey === '';

    if (!wantsRecorded) {
        return {
            ...buildProfileComparison(phraseId, profileKey),
            sourceMode: 'preset',
            hasExplicitTeacher: false,
            phraseMismatch: false,
        };
    }

    const teacherSylsFromRecord = teacherRecord ? recordToSyllableItems(teacherRecord, 4.0) : [];
    const hasExplicitTeacher = Boolean(teacherRecord && teacherSylsFromRecord.length >= 2);
    const rawTeacherSyls = (teacherSylsFromRecord.length >= 2 || base.syllables.length < 2)
        ? (teacherSylsFromRecord.length > 0 ? teacherSylsFromRecord : base.syllables)
        : base.syllables;

    const count = Math.max(1, rawTeacherSyls.length);
    const natSyls = rawTeacherSyls.slice(0, count).map((s, idx) => ({
        ...s,
        index: idx,
        text: base.syllables[idx]?.text || s.text || `S${idx + 1}`,
        pre: base.syllables[idx]?.pre ?? s.pre ?? '',
        vowel: base.syllables[idx]?.vowel || s.vowel || `S${idx + 1}`,
    }));

    const phraseMismatch = Boolean(
        studentRecord && !hasExplicitTeacher && !recordMatchesPhrase(studentRecord, phraseId, base.title),
    );
    if (phraseMismatch) {
        return {
            phrase: base,
            natSyls,
            lrnSyls: [],
            sourceMode: 'awaiting_recording',
            hasExplicitTeacher: false,
            phraseMismatch: true,
            prosodyMetrics: { stressContrast: null, pitchRangeST: null, npvi: null },
            studentPitchTrack: null,
            studentMeanMidi: null,
            activeWindowSec: null,
        };
    }

    const hasStudentSyllables = Boolean(
        studentRecord &&
        ((Array.isArray(studentRecord.syllable_details) && studentRecord.syllable_details.length > 0) ||
            (Array.isArray(studentRecord.syllable_onsets) && studentRecord.syllable_onsets.length > 0)),
    );

    if (!hasStudentSyllables) {
        return {
            phrase: base,
            natSyls,
            lrnSyls: [],
            sourceMode: 'awaiting_recording',
            hasExplicitTeacher,
            phraseMismatch: false,
            prosodyMetrics: { stressContrast: null, pitchRangeST: null, npvi: null },
            studentPitchTrack: null,
            studentMeanMidi: null,
            activeWindowSec: null,
        };
    }

    const rawStudentSyls = recordToSyllableItems(studentRecord, 4.0);
    if (rawStudentSyls.length === 0) {
        return {
            phrase: base,
            natSyls,
            lrnSyls: [],
            sourceMode: 'awaiting_recording',
            hasExplicitTeacher,
            phraseMismatch: false,
            prosodyMetrics: { stressContrast: null, pitchRangeST: null, npvi: null },
            studentPitchTrack: null,
            studentMeanMidi: null,
            activeWindowSec: null,
        };
    }

    const studentDur = computeActiveSpeechDuration(studentRecord, 2.0);
    const teacherDur = hasExplicitTeacher
        ? computeActiveSpeechDuration(teacherRecord, (60 / base.bpm) * 4.0)
        : (60 / base.bpm) * 4.0;
    const rateRatio = teacherDur / studentDur;

    const matchedStu = alignSyllablesMonotonicDP(natSyls, rawStudentSyls);
    const matchedIndices = matchedStu.map((s, idx) => (s ? idx : -1)).filter((idx) => idx >= 0);
    const firstMatchedIdx = matchedIndices[0] ?? 0;
    const lastMatchedIdx = matchedIndices[matchedIndices.length - 1] ?? 0;
    const firstNat = natSyls[firstMatchedIdx].beat;
    const lastNat = natSyls[lastMatchedIdx].beat;
    const firstStu = matchedStu[firstMatchedIdx]?.beat ?? rawStudentSyls[0].beat;
    const lastStu = matchedStu[lastMatchedIdx]?.beat ?? rawStudentSyls[rawStudentSyls.length - 1].beat;
    const natSpan = Math.max(0.25, lastNat - firstNat);
    const stuSpan = Math.max(0.25, lastStu - firstStu);

    let lastMatchedStu = null;
    let lastMatchedNat = null;
    const rawLrnSyls = natSyls.map((nat, idx) => {
        const stu = matchedStu[idx];
        if (!stu) {
            return {
                ...nat,
                rawBeat: nat.beat,
                normBeat: nat.beat,
                dur: Math.max(0.08, nat.dur * 0.55),
                stress: 0.15,
                isMissing: true,
                hasBlockBefore: false,
                blockMs: 0,
                isProlonged: false,
                isClipped: false,
                crashedPause: false,
                isStuttered: false,
            };
        }
        const normBeat = matchedIndices.length <= 1
            ? nat.beat
            : Number((firstNat + ((stu.beat - firstStu) / stuSpan) * natSpan).toFixed(3));
        const rawBeat = Number(Math.max(0.08, Math.min(4.55, normBeat / Math.max(0.5, Math.min(2.0, rateRatio)))).toFixed(3));
        const durRatio = stu.dur / Math.max(0.05, nat.dur);
        const prevStuEnd = lastMatchedStu ? lastMatchedStu.beat + lastMatchedStu.dur : 0;
        const prevNatEnd = lastMatchedNat ? lastMatchedNat.beat + lastMatchedNat.dur : 0;
        const gapExcessBeats = lastMatchedStu ? (stu.beat - prevStuEnd) - (nat.beat - prevNatEnd) : 0;
        const hasBlockBefore = Boolean(lastMatchedStu) && gapExcessBeats > 0.24;
        const blockMs = hasBlockBefore ? Math.round(gapExcessBeats * (60 / base.bpm) * 1000) : 0;
        const isProlonged = nat.isGhost && durRatio >= 1.42;
        const isClipped = !nat.isGhost && durRatio <= 0.64;
        const crashedPause = Boolean(lastMatchedStu) && (nat.beat - prevNatEnd) >= 0.30 && (stu.beat - prevStuEnd) <= 0.14;
        lastMatchedStu = stu;
        lastMatchedNat = nat;

        return {
            ...nat,
            rawBeat,
            normBeat,
            dur: stu.dur,
            stress: stu.stress,
            pitchST: stu.pitchST,
            isMissing: false,
            hasBlockBefore,
            blockMs,
            isProlonged,
            isStuttered: false,
            stutterPrefix: '',
            isClipped,
            crashedPause,
        };
    });

    const { lrnSyls, prosodyMetrics } = annotateStressMismatches(natSyls, rawLrnSyls, studentRecord?.summary);

    const firstMatchedStuObj = matchedStu[firstMatchedIdx];
    const lastMatchedStuObj = matchedStu[lastMatchedIdx];
    const activeWindowSec = firstMatchedStuObj && lastMatchedStuObj
        ? {
            startSec: Math.max(0, Number(firstMatchedStuObj.timeSec ?? 0) - 0.05),
            endSec: Math.max(
                Number(firstMatchedStuObj.timeSec ?? 0) + 0.1,
                Number(lastMatchedStuObj.timeSec ?? 0) + Number(lastMatchedStuObj.vowelSec ?? 0.15),
            ),
        }
        : null;

    return {
        phrase: base,
        natSyls,
        lrnSyls,
        sourceMode: hasExplicitTeacher ? 'recorded_pair' : 'recorded_vs_phrase',
        hasExplicitTeacher,
        phraseMismatch: false,
        prosodyMetrics,
        studentPitchTrack: Array.isArray(studentRecord?.pitch_track) ? studentRecord.pitch_track : null,
        studentMeanMidi: Number.isFinite(Number(studentRecord?.summary?.mean_midi))
            ? Number(studentRecord.summary.mean_midi)
            : null,
        activeWindowSec,
    };
}

function buildPitchCurveSegments(points, topY, height) {
    const mapY = (st) => {
        const clamped = Math.max(-6, Math.min(6, Number(st) || 0));
        return topY + height * (0.5 - clamped / 12.0);
    };
    return points
        .map((segment) => {
            if (!segment || segment.length < 2) return '';
            let d = `M ${segment[0].x.toFixed(1)} ${mapY(segment[0].st).toFixed(1)}`;
            for (let i = 1; i < segment.length; i += 1) {
                d += ` L ${segment[i].x.toFixed(1)} ${mapY(segment[i].st).toFixed(1)}`;
            }
            return d;
        })
        .filter(Boolean)
        .join(' ');
}

function buildStudentPitchSegments({ studentPitchTrack, studentMeanMidi, activeWindowSec, startX, endX, learnerFallbackPoints }) {
    const voiced = (studentPitchTrack || []).filter(
        (pt) => pt && pt.voiced && Number.isFinite(Number(pt.midi)) && Number.isFinite(Number(pt.time)),
    );
    if (voiced.length < 2) {
        return learnerFallbackPoints.length >= 2 ? [learnerFallbackPoints] : [];
    }
    const minT = activeWindowSec ? activeWindowSec.startSec : Number(voiced[0].time);
    const maxT = activeWindowSec ? Math.max(minT + 0.1, activeWindowSec.endSec) : Math.max(minT + 0.1, Number(voiced[voiced.length - 1].time));
    const filtered = voiced.filter((pt) => Number(pt.time) >= minT - 0.05 && Number(pt.time) <= maxT + 0.05);
    const source = filtered.length >= 2 ? filtered : voiced;
    const midis = source.map((pt) => Number(pt.midi)).sort((a, b) => a - b);
    const refMidi = Number.isFinite(studentMeanMidi) ? studentMeanMidi : midis[Math.floor(midis.length / 2)];
    const step = Math.max(1, Math.ceil(source.length / 40));
    const sampled = source.filter((_, idx) => idx % step === 0 || idx === source.length - 1);
    const spanT = Math.max(0.1, maxT - minT);
    const spanX = Math.max(20, endX - startX);

    const segments = [];
    let current = [];
    let prevT = null;
    for (const pt of sampled) {
        const t = Number(pt.time);
        const x = startX + Math.max(0, Math.min(1, (t - minT) / spanT)) * spanX;
        const st = Number(pt.midi) - refMidi;
        if (prevT !== null && (t - prevT) > 0.14 && current.length >= 1) {
            if (current.length >= 2) segments.push(current);
            current = [];
        }
        current.push({ x, st });
        prevT = t;
    }
    if (current.length >= 2) segments.push(current);
    if (segments.length === 0) {
        return learnerFallbackPoints.length >= 2 ? [learnerFallbackPoints] : [];
    }
    return segments;
}

function renderSummaryPill(x, y, width, label, valueText, tone) {
    const tones = {
        good: { fill: 'rgba(16, 185, 129, 0.14)', stroke: '#10b981', text: '#6ee7b7' },
        warn: { fill: 'rgba(245, 158, 11, 0.16)', stroke: '#f59e0b', text: '#fcd34d' },
        mid: { fill: 'rgba(56, 189, 248, 0.14)', stroke: '#38bdf8', text: '#7dd3fc' },
    };
    const palette = tones[tone] || tones.mid;
    return `
      <rect x="${x}" y="${y}" width="${width}" height="20" rx="10" fill="${palette.fill}" stroke="${palette.stroke}" stroke-width="1" />
      <text x="${x + width / 2}" y="${y + 13.5}" text-anchor="middle" fill="${palette.text}" font-size="9.5" font-family="monospace" font-weight="700">${escapeHtml(label)}: ${escapeHtml(valueText)}</text>
    `;
}

/**
 * Timing Review Winner: Render VocAlign Elastic Tethers & Beat Bins SVG (Option D hybrid: stress height + melody curve + mismatch tags).
 */
export function renderVocAlignTetherDiagnosticSVG({
    phraseId = 'prepared',
    profileKey = 'recorded_take',
    normFactor = 1.0,
    teacherRecord = null,
    studentRecord = null,
} = {}) {
    const parsedNorm = Number(normFactor);
    const nf = Math.max(0, Math.min(1, Number.isFinite(parsedNorm) ? parsedNorm : 1.0));
    const aligned = alignRecordPairToTetherItems(teacherRecord, studentRecord, phraseId, profileKey);
    const {
        natSyls,
        lrnSyls,
        sourceMode,
        hasExplicitTeacher,
        phraseMismatch,
        prosodyMetrics = { stressContrast: null, pitchRangeST: null, npvi: null },
        studentPitchTrack = null,
        studentMeanMidi = null,
        activeWindowSec = null,
    } = aligned;
    const hasLearnerTake = lrnSyls.length > 0 && sourceMode !== 'awaiting_recording';

    const maxBeat = 4.65;
    const leftPad = 48;
    const rightPad = 928;
    const spanW = rightPad - leftPad;
    const beatToX = (b) => leftPad + (Math.max(0, Math.min(maxBeat, b)) / maxBeat) * spanW;

    const items = natSyls.map((nat, idx) => {
        const lrn = hasLearnerTake ? (lrnSyls[idx] || nat) : null;
        if (!lrn) {
            return { ...nat, lrn: null, displayBeat: nat.beat, inBeatBin: false, strokeColor: '#64748b', ribbonFill: 'rgba(100, 116, 139, 0.14)' };
        }
        const displayBeat = lrn.rawBeat * (1 - nf) + lrn.normBeat * nf;
        const offsetBeats = displayBeat - nat.beat;
        const inBeatBin = Math.abs(offsetBeats) <= 0.095 && !lrn.hasBlockBefore && !lrn.isStuttered;

        let strokeColor = '#10b981';
        let ribbonFill = 'rgba(16, 185, 129, 0.22)';

        if (lrn.isMissing) {
            strokeColor = '#64748b';
            ribbonFill = 'rgba(100, 116, 139, 0.14)';
        } else if (lrn.hasBlockBefore) {
            strokeColor = '#f43f5e';
            ribbonFill = 'rgba(244, 63, 94, 0.30)';
        } else if (lrn.isStuttered) {
            strokeColor = '#c084fc';
            ribbonFill = 'rgba(192, 132, 252, 0.28)';
        } else if (lrn.isProlonged) {
            strokeColor = '#f59e0b';
            ribbonFill = 'rgba(245, 158, 11, 0.32)';
        } else if (lrn.crashedPause || lrn.isClipped) {
            strokeColor = '#fb923c';
            ribbonFill = 'rgba(249, 115, 22, 0.28)';
        } else if (!inBeatBin) {
            strokeColor = offsetBeats > 0 ? '#a855f7' : '#fb923c';
            ribbonFill = offsetBeats > 0 ? 'rgba(168, 85, 247, 0.24)' : 'rgba(249, 115, 22, 0.24)';
        }

        return {
            ...nat,
            lrn,
            displayBeat,
            inBeatBin,
            strokeColor,
            ribbonFill,
        };
    });

    const natTrackY = 34;
    const natTrackH = 90;
    const gutterY = 124;
    const lrnTrackY = 216;
    const lrnTrackH = 130;
    const topLabel = hasExplicitTeacher ? 'TEACHER TAKE' : 'REFERENCE';
    const learnerLabel = 'LEARNER TAKE';

    let svg = `
    <svg data-prosody-tether-svg="true" data-source-mode="${escapeHtml(sourceMode)}" viewBox="0 0 960 376" class="w-full h-auto rounded-lg bg-slate-950 shadow-inner">
      <defs>
        <pattern id="pl-hatch-pre" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="rgba(245, 158, 11, 0.18)" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#f59e0b" stroke-width="2.2" />
        </pattern>
        <pattern id="pl-hatch-tear" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
          <rect width="10" height="10" fill="rgba(244, 63, 94, 0.30)" />
          <line x1="0" y1="0" x2="0" y2="10" stroke="#fb7185" stroke-width="3" />
        </pattern>
        <linearGradient id="pl-beatbin-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#10b981" stop-opacity="0.02" />
          <stop offset="50%" stop-color="#10b981" stop-opacity="0.24" />
          <stop offset="100%" stop-color="#10b981" stop-opacity="0.02" />
        </linearGradient>
      </defs>
    `;

    // Summary Contrast Pills (Stress, Melody, Rhythm) — target-aware & timing-aware
    if (hasLearnerTake) {
        const matchedItems = items.filter((it) => it.lrn && !it.lrn.isMissing);
        const mismatchCount = matchedItems.filter((it) => it.lrn.isWeakStress || it.lrn.isUnreduced).length;
        const mismatchRatio = matchedItems.length ? mismatchCount / matchedItems.length : 0;
        const stressedGroup = matchedItems.filter((it) => !it.isGhost);
        const ghostGroup = matchedItems.filter((it) => it.isGhost);
        const meanStress = (arr) => arr.reduce((sum, it) => sum + Number(it.lrn.stress ?? 0.5), 0) / arr.length;
        const targetGap = (stressedGroup.length && ghostGroup.length)
            ? meanStress(stressedGroup) - meanStress(ghostGroup)
            : null;
        const timingIssueCount = matchedItems.filter(
            (it) => !it.inBeatBin || it.lrn.isClipped || it.lrn.isProlonged || it.lrn.hasBlockBefore || it.lrn.crashedPause,
        ).length;
        const timingIssueRatio = matchedItems.length ? timingIssueCount / matchedItems.length : 0;

        const sc = prosodyMetrics.stressContrast;
        let scLabel = '—';
        let scTone = 'mid';
        if (sc !== null || matchedItems.length >= 2) {
            if (sc !== null && sc < 0.28) {
                scLabel = 'Flat';
                scTone = 'warn';
            } else if ((targetGap !== null && targetGap <= 0.10) || mismatchRatio >= 0.35) {
                scLabel = `Off-target (${mismatchCount}/${matchedItems.length})`;
                scTone = 'warn';
            } else if ((sc !== null && sc < 0.52) || mismatchRatio >= 0.18) {
                scLabel = 'Moderate';
                scTone = 'mid';
            } else {
                scLabel = 'Strong';
                scTone = 'good';
            }
        }

        const pr = prosodyMetrics.pitchRangeST;
        const prLabel = pr === null ? '—' : (pr < 3.0 ? `Monotone (${pr.toFixed(1)} st)` : (pr < 6.0 ? `Moderate (${pr.toFixed(1)} st)` : `Expressive (${pr.toFixed(1)} st)`));
        const prTone = pr === null ? 'mid' : (pr < 3.0 ? 'warn' : (pr < 6.0 ? 'mid' : 'good'));

        const np = prosodyMetrics.npvi;
        let npLabel = '—';
        let npTone = 'mid';
        if (np !== null) {
            if (np < 28) {
                npLabel = `Monotimed (nPVI ${Math.round(np)})`;
                npTone = 'warn';
            } else if (timingIssueRatio >= 0.45) {
                npLabel = `Off-beat / Clipped (nPVI ${Math.round(np)})`;
                npTone = 'warn';
            } else if (np < 45 || timingIssueRatio >= 0.25) {
                npLabel = `Mixed (nPVI ${Math.round(np)})`;
                npTone = 'mid';
            } else {
                npLabel = `Stress-timed (nPVI ${Math.round(np)})`;
                npTone = 'good';
            }
        }

        svg += renderSummaryPill(16, 6, 260, 'Stress', scLabel, scTone);
        svg += renderSummaryPill(292, 6, 320, 'Melody', prLabel, prTone);
        svg += renderSummaryPill(628, 6, 316, 'Rhythm', npLabel, npTone);
    }

    svg += `
      <!-- Track Containers -->
      <rect x="14" y="${natTrackY}" width="932" height="${natTrackH}" rx="7" fill="rgba(15, 23, 42, 0.90)" stroke="rgba(56, 189, 248, 0.35)" />
      <text x="24" y="${natTrackY + 16}" fill="#38bdf8" font-size="10.5" font-weight="800">
        ${escapeHtml(topLabel)}
      </text>

      <rect x="14" y="${gutterY}" width="932" height="${lrnTrackY - gutterY}" fill="rgba(2, 6, 23, 0.82)" />

      <rect x="14" y="${lrnTrackY}" width="932" height="${lrnTrackH}" rx="7" fill="rgba(15, 23, 42, 0.90)" stroke="rgba(244, 63, 94, 0.35)" />
      <text x="24" y="${lrnTrackY + 16}" fill="#f8fafc" font-size="10.5" font-weight="800">
        ${escapeHtml(learnerLabel)}
      </text>
    `;

    // Beat Grid Lines
    for (let b = 0; b <= 4.5; b += 0.5) {
        const gx = beatToX(b);
        const isWhole = Math.abs(b - Math.round(b)) < 0.01 && b >= 1 && b <= 4;
        svg += `<line x1="${gx}" y1="${natTrackY}" x2="${gx}" y2="${lrnTrackY + lrnTrackH}" stroke="${isWhole ? 'rgba(99, 102, 241, 0.35)' : 'rgba(148, 163, 184, 0.08)'}" stroke-width="${isWhole ? 1.5 : 1}" stroke-dasharray="${isWhole ? '4 3' : ''}" />`;
        if (isWhole) {
            svg += `<text x="${gx}" y="${lrnTrackY + lrnTrackH + 18}" text-anchor="middle" fill="#818cf8" font-size="10" font-family="monospace" font-weight="700">Beat ${Math.round(b)}</text>`;
        }
    }

    // Danielsen Beat Bins around Stressed Native P-Centers
    items.forEach((it) => {
        if (!it.isGhost) {
            const nx = beatToX(it.beat);
            const binHalfW = Math.max(16, (0.095 / maxBeat) * spanW);
            svg += `
              <rect x="${nx - binHalfW}" y="${natTrackY + 20}" width="${binHalfW * 2}" height="${lrnTrackY + lrnTrackH - natTrackY - 24}" fill="url(#pl-beatbin-grad)" />
              <line x1="${nx}" y1="${natTrackY + 20}" x2="${nx}" y2="${lrnTrackY + lrnTrackH - 4}" stroke="#10b981" stroke-width="1.2" stroke-opacity="0.55" stroke-dasharray="3 2" />
            `;
        }
    });

    if (!hasLearnerTake) {
        const emptyHint = phraseMismatch
            ? 'No recording for this phrase yet — hold Record or use Live Flow Guide'
            : 'Hold Record (or use Live Flow Guide) to capture your take — or choose a Demo profile above';
        svg += `
          <text x="480" y="${lrnTrackY + 72}" text-anchor="middle" fill="#94a3b8" font-size="12" font-weight="600">
            ${emptyHint}
          </text>
        `;
    }

    // Melody Midlines + Reference Pitch Curve
    const natCurveTop = natTrackY + 22;
    const natCurveH = 22;
    const lrnCurveTop = lrnTrackY + 22;
    const lrnCurveH = 26;
    svg += `<line x1="24" y1="${natCurveTop + natCurveH / 2}" x2="936" y2="${natCurveTop + natCurveH / 2}" stroke="rgba(56, 189, 248, 0.16)" stroke-width="1" stroke-dasharray="2 3" />`;
    svg += `<line x1="24" y1="${lrnCurveTop + lrnCurveH / 2}" x2="936" y2="${lrnCurveTop + lrnCurveH / 2}" stroke="rgba(148, 163, 184, 0.16)" stroke-width="1" stroke-dasharray="2 3" />`;

    const refPitchPts = items.map((it) => {
        const nx = beatToX(it.beat);
        const nw = Math.min(Math.max(22, (it.dur / maxBeat) * spanW), Math.max(22, rightPad - nx));
        return { x: nx + nw / 2, st: Number(it.pitchST ?? 0) };
    });
    const refPitchPath = buildPitchCurveSegments([refPitchPts], natCurveTop, natCurveH);
    if (refPitchPath) {
        svg += `<path data-prosody-pitch-curve="reference" d="${refPitchPath}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-opacity="0.82" stroke-linecap="round" stroke-linejoin="round" />`;
    }

    // Pre-compute non-overlapping learner capsule positions
    const learnerLayout = [];
    let prevRightX = leftPad - 12;
    items.forEach((it, idx) => {
        if (!it.lrn) {
            learnerLayout.push(null);
            return;
        }
        const remainingSyls = Math.max(0, items.length - 1 - idx);
        const maxRightThis = rightPad - remainingSyls * 22;
        const minStart = idx === 0 ? leftPad - 8 : prevRightX + 3;
        const desiredStart = Math.max(beatToX(it.displayBeat), minStart + (it.lrn.hasBlockBefore ? 28 : 0));
        const lx = Math.max(minStart, Math.min(maxRightThis - 18, desiredStart));
        const lw = Math.min(Math.max(18, (it.lrn.dur / maxBeat) * spanW), Math.max(18, maxRightThis - lx));
        learnerLayout.push({ lx, lw, prevRight: prevRightX });
        prevRightX = lx + lw;
    });

    // Syllables, Clean Direct Elastic Tethers, Stress-Scaled Capsules & Gutter-Bounded Tear Zones
    const learnerPitchFallback = [];
    const natBaseY = natTrackY + 84;
    const lrnBaseY = lrnTrackY + 108;

    items.forEach((it, idx) => {
        const nx = beatToX(it.beat);
        const nw = Math.min(Math.max(22, (it.dur / maxBeat) * spanW), Math.max(22, rightPad - nx));
        const showPre = !it.isGhost && (it.pre || '').length >= 2 && it.preDur > 0;
        const nPreW = showPre ? Math.max(14, (it.preDur / maxBeat) * spanW) : 0;

        const natH = it.isGhost ? 24 : 38;
        const natTop = natBaseY - natH;
        const natBot = natBaseY;

        // Native Pre-Beat Consonant + Capsule + ♦ P-Center
        if (nPreW > 0 && !it.isGhost) {
            svg += `
              <rect x="${nx - nPreW}" y="${natTop + 5}" width="${nPreW}" height="${natH - 10}" rx="4" fill="url(#pl-hatch-pre)" stroke="#f59e0b" stroke-width="1.2" />
            `;
        }
        svg += `
          <rect x="${nx}" y="${natTop}" width="${nw}" height="${natH}" rx="${it.isGhost ? 12 : 7}" fill="${it.isGhost ? 'rgba(30, 41, 59, 0.85)' : 'rgba(14, 116, 144, 0.45)'}" stroke="${it.isGhost ? '#64748b' : '#38bdf8'}" stroke-width="1.6" />
          <polygon points="${nx},${natTop + natH / 2 - 5} ${nx + 5},${natTop + natH / 2} ${nx},${natTop + natH / 2 + 5} ${nx - 5},${natTop + natH / 2}" fill="#fbbf24" />
          <text x="${nx + nw / 2}" y="${natTop + natH / 2 + 4}" text-anchor="middle" fill="#f8fafc" font-size="${it.isGhost ? 10 : 11.5}" font-weight="800">${escapeHtml(it.text)}</text>
        `;

        const layout = learnerLayout[idx];
        if (!it.lrn || !layout) return;

        const { lx, lw, prevRight } = layout;
        const lrnStress = it.lrn.isMissing ? 0.2 : Math.max(0.12, Math.min(1.0, Number(it.lrn.stress ?? 0.5)));
        const lrnH = Math.round(20 + lrnStress * 26);
        const lrnTop = lrnBaseY - lrnH;
        const lrnRx = lrnStress < 0.42 ? 12 : 7;

        if (!it.lrn.isMissing) {
            learnerPitchFallback.push({ x: lx + lw / 2, st: Number(it.lrn.pitchST ?? 0) });
        }

        if (it.lrn.hasBlockBefore) {
            const tearEnd = Math.max(leftPad + 16, lx - 2);
            const tearStart = idx > 0 ? Math.max(prevRight + 2, tearEnd - 48) : Math.max(24, tearEnd - 48);
            const tearW = Math.max(14, tearEnd - tearStart);
            const tearMid = tearStart + 0.5 * tearW;
            const tearH = lrnTrackY - gutterY - 12;
            const badgeX = Math.max(18, Math.min(rightPad - 96, tearMid - 46));
            svg += `
              <rect data-prosody-pause-tear="true" x="${tearStart}" y="${gutterY + 6}" width="${tearW}" height="${tearH}" fill="url(#pl-hatch-tear)" stroke="#f43f5e" stroke-width="1.8" stroke-dasharray="4 2" />
              <rect x="${badgeX}" y="${gutterY + 34}" width="92" height="18" rx="4" fill="#881337" stroke="#fb7185" />
              <text x="${badgeX + 46}" y="${gutterY + 46}" text-anchor="middle" fill="#ffe4e6" font-size="9" font-family="monospace" font-weight="800">⚡ ${it.lrn.blockMs}ms Pause</text>
            `;
        }

        if (!it.lrn.isMissing) {
            // Elastic Tether Ribbon (Timing)
            svg += `
              <polygon points="${nx},${natBot} ${nx + nw},${natBot} ${lx + lw},${lrnTop} ${lx},${lrnTop}" fill="${it.ribbonFill}" />
              <line x1="${nx}" y1="${natBot}" x2="${lx}" y2="${lrnTop}" stroke="${it.strokeColor}" stroke-width="2.2" />
              <line x1="${nx + nw}" y1="${natBot}" x2="${lx + lw}" y2="${lrnTop}" stroke="${it.strokeColor}" stroke-width="1.4" stroke-dasharray="3 2" />
            `;
        }

        // Learner Capsule + Stress/Reduction Fill & Mismatch Callouts
        if (it.lrn.isClipped) {
            const nextLeft = idx + 1 < learnerLayout.length && learnerLayout[idx + 1]
                ? learnerLayout[idx + 1].lx - 2
                : rightPad;
            const fullW = Math.min(Math.max(lw + 14, nw), Math.max(lw, nextLeft - lx));
            if (fullW > lw) {
                svg += `
                  <rect x="${lx + lw}" y="${lrnTop}" width="${fullW - lw}" height="${lrnH}" rx="4" fill="rgba(249, 115, 22, 0.15)" stroke="#fb923c" stroke-dasharray="3 2" />
                  <line x1="${lx + lw}" y1="${lrnTop - 6}" x2="${lx + lw}" y2="${lrnTop + lrnH + 6}" stroke="#f43f5e" stroke-width="2.2" />
                `;
            }
        }

        let lrnFill = 'rgba(51, 65, 85, 0.72)';
        let lrnDash = '';
        if (it.lrn.isMissing) {
            lrnFill = 'rgba(30, 41, 59, 0.35)';
            lrnDash = 'stroke-dasharray="4 3"';
        } else if (it.lrn.isWeakStress) {
            lrnFill = 'rgba(30, 41, 59, 0.45)';
            lrnDash = 'stroke-dasharray="4 2"';
        } else if (it.lrn.isUnreduced) {
            lrnFill = 'rgba(245, 158, 11, 0.28)';
        } else if (lrnStress >= 0.58) {
            lrnFill = 'rgba(14, 116, 144, 0.46)';
        } else if (lrnStress < 0.44) {
            lrnFill = 'rgba(30, 41, 59, 0.72)';
        }

        const lrnText = it.lrn.isStuttered
            ? `${it.lrn.stutterPrefix}${it.text}`
            : (lrnStress >= 0.58 ? it.text.toUpperCase() : it.text.toLowerCase());
        const fontSize = lrnStress < 0.44 ? 10 : 11.5;

        svg += `
          <rect data-learner-stress="${lrnStress.toFixed(2)}" data-learner-height="${lrnH}" x="${lx}" y="${lrnTop}" width="${lw}" height="${lrnH}" rx="${lrnRx}" fill="${lrnFill}" stroke="${it.strokeColor}" stroke-width="2" ${lrnDash} />
          <polygon points="${lx},${lrnTop + lrnH / 2 - 5} ${lx + 5},${lrnTop + lrnH / 2} ${lx},${lrnTop + lrnH / 2 + 5} ${lx - 5},${lrnTop + lrnH / 2}" fill="${it.strokeColor}" />
          <text x="${lx + lw / 2}" y="${lrnTop + lrnH / 2 + 4}" text-anchor="middle" fill="#f8fafc" font-size="${fontSize}" font-weight="800">${escapeHtml(lrnText)}</text>
        `;
        if (it.lrn.isWeakStress) {
            svg += `<text data-stress-tag="flat" x="${lx + lw / 2}" y="${lrnBaseY + 12}" text-anchor="middle" fill="#fbbf24" font-size="8.5" font-family="monospace" font-weight="700">flat</text>`;
        } else if (it.lrn.isUnreduced) {
            svg += `<text data-stress-tag="strong" x="${lx + lw / 2}" y="${lrnBaseY + 12}" text-anchor="middle" fill="#fcd34d" font-size="8.5" font-family="monospace" font-weight="700">strong</text>`;
        }
    });

    if (hasLearnerTake) {
        const startX = learnerPitchFallback[0]?.x ?? leftPad;
        const endX = learnerPitchFallback[learnerPitchFallback.length - 1]?.x ?? rightPad;
        const lrnSegments = buildStudentPitchSegments({
            studentPitchTrack,
            studentMeanMidi,
            activeWindowSec,
            startX,
            endX,
            learnerFallbackPoints: learnerPitchFallback,
        });
        const lrnPitchPath = buildPitchCurveSegments(lrnSegments, lrnCurveTop, lrnCurveH);
        if (lrnPitchPath) {
            const isMono = prosodyMetrics.pitchRangeST !== null && prosodyMetrics.pitchRangeST < 3.0;
            const curveColor = isMono ? '#f59e0b' : '#34d399';
            svg += `<path data-prosody-pitch-curve="learner" d="${lrnPitchPath}" fill="none" stroke="${curveColor}" stroke-width="2.2" stroke-opacity="0.88" stroke-linecap="round" stroke-linejoin="round" />`;
        }
    }

    svg += `
      <g id="prosody-tether-playhead" transform="translate(-40, 0)" style="opacity: 0; pointer-events: none;">
        <line x1="0" y1="${natTrackY}" x2="0" y2="${lrnTrackY + lrnTrackH}" stroke="#38bdf8" stroke-width="2.8" />
        <polygon points="-7,${natTrackY} 7,${natTrackY} 0,${natTrackY + 10}" fill="#38bdf8" />
      </g>
    </svg>`;
    return svg;
}

export function computeFlowArcApexY(s1, s2) {
    const y1 = s1.isGhost ? 206 - s1.rampProgress * 40 : 120;
    const y2 = s2.isGhost ? 206 - s2.rampProgress * 40 : 120;
    const ioi = Math.max(0.12, s2.beat - s1.beat);
    const apexLift = s2.isGhost ? Math.min(32, 14 + ioi * 30) : Math.min(82, 46 + ioi * 60);
    const apexY = Math.max(62, Math.min(y1, y2) - apexLift);
    return { y1, y2, apexY };
}

function computeFlowBallPosition(syls, clampedBeat) {
    if (!Array.isArray(syls) || syls.length === 0) return 120;
    const yFor = (s) => (s.isGhost ? 206 - s.rampProgress * 40 : 120);
    if (clampedBeat <= syls[0].beat) return yFor(syls[0]);
    const last = syls[syls.length - 1];
    if (clampedBeat >= last.beat) return yFor(last);
    for (let i = 0; i < syls.length - 1; i += 1) {
        const s1 = syls[i];
        const s2 = syls[i + 1];
        if (clampedBeat >= s1.beat && clampedBeat <= s2.beat) {
            const u = (clampedBeat - s1.beat) / Math.max(0.05, s2.beat - s1.beat);
            const { y1, y2, apexY } = computeFlowArcApexY(s1, s2);
            return (1 - u) * (1 - u) * y1 + 2 * (1 - u) * u * apexY + u * u * y2;
        }
    }
    return yFor(last);
}

export function buildFlowPerformerTrails(phrase, performer = 'bot_native', liveRecord = null) {
    const syls = phrase?.syllables || [];
    let rawTrails;

    if (performer === 'recorded_take') {
        if (!liveRecord || !recordMatchesPhrase(liveRecord, phrase?.id, phrase?.title)) return [];
        const recordedItems = recordToSyllableItems(liveRecord, 4.0);
        if (recordedItems.length === 0) return [];
        const matched = alignSyllablesMonotonicDP(syls, recordedItems);
        rawTrails = syls.map((s, idx) => {
            const stu = matched[idx];
            if (!stu) {
                return {
                    perfBeat: s.beat,
                    perfDur: s.dur,
                    beat: s.beat,
                    dur: s.dur,
                    kind: 'missing',
                    label: s.text,
                    stress: 0.2,
                    pitchST: s.pitchST,
                    isGhost: s.isGhost,
                    isMissing: true,
                    isProlonged: false,
                };
            }
            return {
                perfBeat: stu.beat,
                perfDur: stu.dur,
                beat: stu.beat,
                dur: stu.dur,
                kind: 'recorded',
                label: s.text,
                stress: Number(stu.stress ?? 0.5),
                pitchST: stu.pitchST,
                isGhost: s.isGhost,
                isMissing: false,
                isProlonged: false,
            };
        });
    } else {
        rawTrails = syls.map((s, idx) => {
            if (performer === 'bot_dysfluent') {
                const bloat = s.isGhost && idx >= 4 && idx <= 6;
                const block = !s.isGhost && idx >= Math.floor(syls.length * 0.6);
                const perfBeat = Number(Math.min(3.85, s.beat + (block ? 0.20 : 0)).toFixed(3));
                const perfDur = Number((s.dur * (bloat ? 2.2 : 1.0)).toFixed(3));
                return {
                    perfBeat,
                    perfDur,
                    beat: perfBeat,
                    dur: perfDur,
                    kind: block ? 'hesitation_block' : (bloat ? 'prolongation' : 'fluent'),
                    label: s.text,
                    stress: bloat ? 0.72 : s.stress,
                    pitchST: s.pitchST,
                    isGhost: s.isGhost,
                    isMissing: false,
                    isProlonged: bloat,
                };
            }
            if (performer === 'bot_choppy') {
                const perfBeat = Number(Math.min(3.88, s.beat + (s.pre && s.pre.length >= 2 ? 0.14 : 0.04)).toFixed(3));
                const perfDur = Number((s.dur * (s.isGhost ? 1.95 : 0.78)).toFixed(3));
                return {
                    perfBeat,
                    perfDur,
                    beat: perfBeat,
                    dur: perfDur,
                    kind: s.isGhost ? 'prolongation' : 'choppy',
                    label: s.text,
                    stress: 0.55,
                    pitchST: Number((idx % 2 === 0 ? 0.3 : -0.3).toFixed(1)),
                    isGhost: s.isGhost,
                    isMissing: false,
                    isProlonged: s.isGhost,
                };
            }
            return {
                perfBeat: s.beat,
                perfDur: s.dur,
                beat: s.beat,
                dur: s.dur,
                kind: 'fluent',
                label: s.text,
                stress: s.stress,
                pitchST: s.pitchST,
                isGhost: s.isGhost,
                isMissing: false,
                isProlonged: false,
            };
        });
    }

    const { lrnSyls } = annotateStressMismatches(
        syls,
        rawTrails,
        performer === 'recorded_take' ? (liveRecord?.summary || null) : null,
    );
    return lrnSyls;
}

function formatFlowBar2Label(
    performer,
    isAutoRecording = false,
    isAnalyzing = false,
    hasCapturedTake = false,
    countdownDots = 0,
) {
    if (isAutoRecording) return 'BAR 2: LIVE RESPONSE (● RECORDING — SPEAK NOW)';
    if (countdownDots > 0) return `BAR 2: GET READY… (${Math.max(1, 4 - countdownDots)})`;
    if (isAnalyzing) return 'BAR 2: LIVE RESPONSE (ANALYZING CAPTURE…)';
    if (performer === 'recorded_take' && hasCapturedTake) return 'BAR 2: LIVE RESPONSE (✓ TAKE CAPTURED)';
    const labels = {
        recorded_take: 'LIVE MIC TAKE',
        bot_native: 'DEMO: FLUENT',
        bot_dysfluent: 'DEMO: DYSFLUENT',
        bot_choppy: 'DEMO: CHOPPY',
    };
    return `BAR 2: LIVE RESPONSE (${labels[performer] || String(performer).toUpperCase()})`;
}

export function updateFlowMatrixFrame(stageEl, {
    phraseId = 'prepared',
    beat = 0.0,
    isResponseBar = false,
    performer = 'recorded_take',
    isAutoRecording = false,
    isAnalyzing = false,
    hasCapturedTake = false,
    countdownDots = 0,
} = {}) {
    const svg = stageEl?.querySelector?.('[data-prosody-flow-svg="true"]');
    if (!svg) return false;
    const phrase = getPhraseById(phraseId);
    const syls = phrase.syllables;
    const clampedBeat = ((Number(beat) % 4.0) + 4.0) % 4.0;
    const leftX = 48;
    const rightX = 932;
    const width = rightX - leftX;
    const beatToX = (b) => leftX + (Math.max(0, Math.min(4.0, b)) / 4.0) * width;
    const inCountdown = countdownDots > 0;
    const freezeSweep = inCountdown && isResponseBar;

    const bar1Box = svg.querySelector('[data-flow-bar1-box]');
    const bar1Fill = svg.querySelector('[data-flow-bar1-fill]');
    const bar1Label = svg.querySelector('[data-flow-bar1-label]');
    const bar2Box = svg.querySelector('[data-flow-bar2-box]');
    const bar2Fill = svg.querySelector('[data-flow-bar2-fill]');
    const bar2Label = svg.querySelector('[data-flow-bar2-label]');
    if (bar1Box) {
        bar1Box.setAttribute('stroke', !isResponseBar ? '#38bdf8' : '#475569');
        bar1Box.setAttribute('stroke-width', !isResponseBar ? '1.6' : '1');
    }
    if (bar1Fill) bar1Fill.setAttribute('width', String(!isResponseBar ? (440 * clampedBeat) / 4.0 : 440));
    if (bar1Label) {
        bar1Label.setAttribute('fill', !isResponseBar ? '#7dd3fc' : '#94a3b8');
        bar1Label.textContent = `BAR 1: NATIVE MODEL CALL ${!isResponseBar && clampedBeat >= 3.35 ? '· 🌬️ INHALE PICKUP!' : `(Beat ${(clampedBeat + 1).toFixed(1)})`}`;
    }
    const bar2Stroke = isAutoRecording
        ? '#ef4444'
        : ((inCountdown || isAnalyzing) ? '#fbbf24' : ((isResponseBar || hasCapturedTake) ? '#10b981' : '#475569'));
    if (bar2Box) {
        bar2Box.setAttribute('stroke', bar2Stroke);
        bar2Box.setAttribute('stroke-width', (isResponseBar || inCountdown || isAnalyzing || hasCapturedTake) ? '1.8' : '1');
    }
    if (bar2Fill) {
        bar2Fill.setAttribute('width', String((isResponseBar && !inCountdown) ? (476 * clampedBeat) / 4.0 : 0));
        bar2Fill.setAttribute(
            'fill',
            isAutoRecording
                ? 'rgba(239, 68, 68, 0.28)'
                : ((inCountdown || isAnalyzing) ? 'rgba(245, 158, 11, 0.22)' : 'rgba(16, 185, 129, 0.25)'),
        );
    }
    if (bar2Label) {
        bar2Label.setAttribute(
            'fill',
            isAutoRecording
                ? '#fca5a5'
                : ((inCountdown || isAnalyzing) ? '#fcd34d' : ((isResponseBar || hasCapturedTake) ? '#6ee7b7' : '#94a3b8')),
        );
        bar2Label.textContent = formatFlowBar2Label(performer, isAutoRecording, isAnalyzing, hasCapturedTake, countdownDots);
    }

    const laneBox = svg.querySelector('[data-flow-lane-box]');
    if (laneBox) {
        laneBox.setAttribute(
            'stroke',
            isAutoRecording
                ? '#ef4444'
                : ((inCountdown || isAnalyzing) ? '#fbbf24' : ((isResponseBar || hasCapturedTake) ? '#10b981' : 'rgba(148, 163, 184, 0.25)')),
        );
    }

    const countdownGroup = svg.querySelector('[data-flow-countdown]');
    if (countdownGroup) {
        countdownGroup.style.opacity = inCountdown ? '1' : '0';
        for (let d = 1; d <= 3; d += 1) {
            const dotEl = countdownGroup.querySelector(`[data-flow-countdown-dot="${d}"]`);
            if (dotEl) {
                const lit = d <= countdownDots;
                dotEl.setAttribute('fill', lit ? '#fbbf24' : '#334155');
                dotEl.setAttribute('stroke', lit ? '#fef3c7' : '#475569');
            }
        }
        const numEl = countdownGroup.querySelector('[data-flow-countdown-num]');
        if (numEl && inCountdown) {
            numEl.textContent = String(Math.max(1, 4 - countdownDots));
        }
    }

    const arcEl = svg.querySelector('[data-flow-arc]');
    if (arcEl) {
        arcEl.setAttribute('stroke', isResponseBar ? 'rgba(16, 185, 129, 0.45)' : 'rgba(56, 189, 248, 0.45)');
    }

    phrase.feet.forEach((f, idx) => {
        const active = !freezeSweep && clampedBeat >= f.startBeat && clampedBeat < f.endBeat;
        const rect = svg.querySelector(`[data-flow-foot-rect="${idx}"]`);
        const text = svg.querySelector(`[data-flow-foot-text="${idx}"]`);
        if (rect) {
            rect.setAttribute('fill', active ? 'rgba(99, 102, 241, 0.26)' : 'rgba(30, 41, 59, 0.75)');
            rect.setAttribute('stroke', active ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)');
        }
        if (text) text.setAttribute('fill', active ? '#f8fafc' : '#94a3b8');
    });

    syls.forEach((s, idx) => {
        const isActive = !freezeSweep && clampedBeat >= s.beat - 0.03 && clampedBeat <= s.beat + s.dur;
        const isReadyCue = inCountdown && idx === 0;
        const wipePct = freezeSweep ? 0 : Math.max(0, Math.min(1, (clampedBeat - s.beat) / Math.max(0.05, s.dur)));
        const rect = svg.querySelector(`[data-flow-syl-rect="${idx}"]`);
        const wipe = svg.querySelector(`[data-flow-syl-wipe="${idx}"]`);
        if (rect) {
            rect.setAttribute('stroke', (isReadyCue && !isActive) ? '#fbbf24' : (isActive ? '#34d399' : (s.isGhost ? '#64748b' : '#38bdf8')));
            rect.setAttribute('stroke-width', (isReadyCue && !isActive) ? '2.6' : (s.isGhost ? '1.5' : (isActive ? '2.4' : '1.7')));
        }
        if (wipe) {
            const fullW = Number(wipe.dataset.fullWidth || 0);
            wipe.setAttribute('width', String((fullW * wipePct).toFixed(2)));
            wipe.setAttribute('fill', isResponseBar ? 'url(#fm-warm-wipe)' : 'url(#fm-call-wipe)');
        }
    });

    const sweepBeat = freezeSweep ? (syls[0]?.beat ?? 0.16) : clampedBeat;
    const playX = beatToX(sweepBeat);
    const ballY = computeFlowBallPosition(syls, sweepBeat);
    const playhead = svg.querySelector('[data-flow-playhead]');
    const ball = svg.querySelector('[data-flow-ball]');
    if (playhead) {
        playhead.setAttribute('x1', String(playX));
        playhead.setAttribute('x2', String(playX));
        playhead.setAttribute('stroke', isAutoRecording ? '#f87171' : (freezeSweep ? '#fbbf24' : (isResponseBar ? '#34d399' : '#38bdf8')));
    }
    if (ball) {
        ball.setAttribute('cx', String(playX));
        ball.setAttribute('cy', String(ballY));
        ball.setAttribute('fill', isAutoRecording ? '#ef4444' : (freezeSweep ? '#fbbf24' : (isResponseBar ? '#10b981' : '#38bdf8')));
    }
    return true;
}

/**
 * Live Flow Guide Winner: Render Stationary 16-Slot Prosodic Flow Matrix + Bouncing Ball + Bar 2 Ghost Trail SVG.
 */
export function renderFlowMatrixTrainerSVG({
    phraseId = 'prepared',
    beat = 0.0,
    isResponseBar = false,
    performer = 'recorded_take',
    liveRecord = null,
    isAutoRecording = false,
    isAnalyzing = false,
    countdownDots = 0,
} = {}) {
    const phrase = getPhraseById(phraseId);
    const syls = phrase.syllables;
    const inCountdown = countdownDots > 0;
    const freezeSweep = inCountdown && isResponseBar;
    const rawBeat = freezeSweep ? (syls[0]?.beat ?? 0.16) : beat;
    const clampedBeat = ((Number(rawBeat) % 4.0) + 4.0) % 4.0;
    const leftX = 48;
    const rightX = 932;
    const width = rightX - leftX;
    const beatToX = (b) => leftX + (Math.max(0, Math.min(4.0, b)) / 4.0) * width;
    const subLabels = ['1', 'e', '&', 'a', '2', 'e', '&', 'a', '3', 'e', '&', 'a', '4', 'e', '&', 'a'];
    const perfTrails = buildFlowPerformerTrails(phrase, performer, liveRecord);
    const hasCapturedTake = performer === 'recorded_take' && perfTrails.length > 0;

    const bar2Stroke = isAutoRecording
        ? '#ef4444'
        : ((inCountdown || isAnalyzing) ? '#fbbf24' : ((isResponseBar || hasCapturedTake) ? '#10b981' : '#475569'));
    const bar2FillColor = isAutoRecording
        ? 'rgba(239, 68, 68, 0.28)'
        : ((inCountdown || isAnalyzing) ? 'rgba(245, 158, 11, 0.22)' : 'rgba(16, 185, 129, 0.25)');
    const bar2TextColor = isAutoRecording
        ? '#fca5a5'
        : ((inCountdown || isAnalyzing) ? '#fcd34d' : ((isResponseBar || hasCapturedTake) ? '#6ee7b7' : '#94a3b8'));

    let svg = `
    <svg data-prosody-flow-svg="true" data-performer="${escapeHtml(performer)}" viewBox="0 0 960 412" class="w-full h-auto rounded-lg bg-slate-950 shadow-inner">
      <defs>
        <pattern id="fm-amber-hatch" width="8" height="8" patternTransform="rotate(-45 0 0)" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="rgba(245, 158, 11, 0.18)" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(251, 191, 36, 0.65)" stroke-width="2.5" />
        </pattern>
        <pattern id="fm-pause-gate" width="6" height="6" patternUnits="userSpaceOnUse">
          <rect width="6" height="6" fill="rgba(139, 92, 246, 0.10)" />
          <circle cx="3" cy="3" r="1" fill="rgba(192, 132, 252, 0.40)" />
        </pattern>
        <linearGradient id="fm-warm-wipe" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#10b981" stop-opacity="0.72" />
          <stop offset="100%" stop-color="#fbbf24" stop-opacity="0.55" />
        </linearGradient>
        <linearGradient id="fm-call-wipe" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#0284c7" stop-opacity="0.68" />
          <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.48" />
        </linearGradient>
      </defs>

      <!-- Top 2-Bar Call-and-Response HUD -->
      <rect data-flow-bar1-box="true" x="16" y="6" width="440" height="22" rx="5" fill="rgba(15, 23, 42, 0.92)" stroke="${!isResponseBar ? '#38bdf8' : '#475569'}" stroke-width="${!isResponseBar ? 1.6 : 1}" />
      <rect data-flow-bar1-fill="true" x="16" y="6" width="${!isResponseBar ? (440 * clampedBeat) / 4.0 : 440}" height="22" rx="5" fill="rgba(56, 189, 248, 0.22)" />
      <text data-flow-bar1-label="true" x="26" y="21" fill="${!isResponseBar ? '#7dd3fc' : '#94a3b8'}" font-size="10" font-weight="800" font-family="monospace">
        BAR 1: NATIVE MODEL CALL ${!isResponseBar && clampedBeat >= 3.35 ? '· 🌬️ INHALE PICKUP!' : `(Beat ${(clampedBeat + 1).toFixed(1)})`}
      </text>

      <rect data-flow-bar2-box="true" x="468" y="6" width="476" height="22" rx="5" fill="rgba(15, 23, 42, 0.92)" stroke="${bar2Stroke}" stroke-width="${(isResponseBar || inCountdown || isAnalyzing || hasCapturedTake) ? 1.8 : 1}" />
      <rect data-flow-bar2-fill="true" x="468" y="6" width="${(isResponseBar && !inCountdown) ? (476 * clampedBeat) / 4.0 : 0}" height="22" rx="5" fill="${bar2FillColor}" />
      <text data-flow-bar2-label="true" x="478" y="21" fill="${bar2TextColor}" font-size="10" font-weight="800" font-family="monospace">
        ${escapeHtml(formatFlowBar2Label(performer, isAutoRecording, isAnalyzing, hasCapturedTake, countdownDots))}
      </text>
    `;

    // Stress-Foot Brackets
    phrase.feet.forEach((f, idx) => {
        const fx1 = beatToX(f.startBeat);
        const fx2 = beatToX(f.endBeat);
        const fw = Math.max(24, fx2 - fx1 - 3);
        const active = !freezeSweep && clampedBeat >= f.startBeat && clampedBeat < f.endBeat;
        svg += `
          <rect data-flow-foot-rect="${idx}" x="${fx1 + 1.5}" y="32" width="${fw}" height="17" rx="4" fill="${active ? 'rgba(99, 102, 241, 0.26)' : 'rgba(30, 41, 59, 0.75)'}" stroke="${active ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)'}" />
          <text data-flow-foot-text="${idx}" x="${fx1 + fw / 2}" y="44" text-anchor="middle" fill="${active ? '#f8fafc' : '#94a3b8'}" font-size="9" font-family="monospace" font-weight="700">${escapeHtml(f.label)}</text>
        `;
    });

    // 16-Slot Grid & 4 Primary Beat Pillars
    for (let slot = 0; slot < 16; slot += 1) {
        const slotBeat = slot * 0.25;
        const x = beatToX(slotBeat);
        const slotW = width / 16;
        const isMain = slot % 4 === 0;
        const beatNum = Math.floor(slot / 4) + 1;
        const isCur = !freezeSweep && clampedBeat >= slotBeat && clampedBeat < slotBeat + 0.25;
        svg += `<rect x="${x}" y="53" width="${slotW - 2}" height="313" rx="3" fill="${isCur ? 'rgba(56, 189, 248, 0.08)' : slot % 2 === 0 ? 'rgba(30, 41, 59, 0.28)' : 'rgba(15, 23, 42, 0.28)'}" />`;
        if (isMain) {
            svg += `
              <line x1="${x}" y1="53" x2="${x}" y2="366" stroke="#818cf8" stroke-width="1.8" stroke-dasharray="5 3" />
              <rect x="${x - 34}" y="55" width="68" height="16" rx="4" fill="rgba(30, 27, 75, 0.92)" stroke="#818cf8" />
              <text x="${x}" y="66" text-anchor="middle" fill="#e0e7ff" font-size="9.5" font-weight="800" font-family="monospace">BEAT ${beatNum}</text>
            `;
        }
        svg += `<text x="${x + (isMain ? 0 : slotW * 0.15)}" y="386" text-anchor="middle" fill="${isMain ? '#a5b4fc' : '#64748b'}" font-size="${isMain ? 11 : 9.5}" font-family="monospace" font-weight="700">${subLabels[slot]}</text>`;
    }

    // Thought-Group Pause Gate (||)
    if (phrase.pauseGate) {
        const gx1 = beatToX(phrase.pauseGate.startBeat);
        const gx2 = beatToX(phrase.pauseGate.endBeat);
        const gw = Math.max(18, gx2 - gx1);
        const gMid = 0.5 * (gx1 + gx2);
        svg += `
          <rect x="${gx1}" y="74" width="${gw}" height="180" rx="5" fill="url(#fm-pause-gate)" stroke="#c084fc" stroke-dasharray="4 3" />
          <text x="${gMid}" y="88" text-anchor="middle" fill="#e9d5ff" font-size="8.5" font-family="monospace" font-weight="800">|| PAUSE GATE</text>
        `;
    }

    // Karaoke 3-Dot Count-In Overlay anchored above the first expected spoken syllable
    const firstSyl = syls[0] || { text: 'GO', beat: 0.16 };
    const firstSylLabel = String(firstSyl.text || 'GO').slice(0, 8);
    const cdX = Math.max(54, Math.min(680, beatToX(firstSyl.beat) - 10));
    const cdY = 78;
    const remCount = Math.max(1, 4 - countdownDots);
    svg += `
      <g data-flow-countdown="true" style="opacity: ${inCountdown ? 1 : 0}; pointer-events: none;">
        <rect x="${cdX}" y="${cdY}" width="224" height="30" rx="15" fill="rgba(15, 23, 42, 0.96)" stroke="#fbbf24" stroke-width="1.8" />
        <text x="${cdX + 14}" y="${cdY + 19}" fill="#fde68a" font-size="10" font-family="monospace" font-weight="800">SPEAK &quot;${escapeHtml(firstSylLabel)}&quot;</text>
        <circle data-flow-countdown-dot="1" cx="${cdX + 140}" cy="${cdY + 15}" r="6" fill="${countdownDots >= 1 ? '#fbbf24' : '#334155'}" stroke="${countdownDots >= 1 ? '#fef3c7' : '#475569'}" stroke-width="1.4" />
        <circle data-flow-countdown-dot="2" cx="${cdX + 160}" cy="${cdY + 15}" r="6" fill="${countdownDots >= 2 ? '#fbbf24' : '#334155'}" stroke="${countdownDots >= 2 ? '#fef3c7' : '#475569'}" stroke-width="1.4" />
        <circle data-flow-countdown-dot="3" cx="${cdX + 180}" cy="${cdY + 15}" r="6" fill="${countdownDots >= 3 ? '#fbbf24' : '#334155'}" stroke="${countdownDots >= 3 ? '#fef3c7' : '#475569'}" stroke-width="1.4" />
        <text data-flow-countdown-num="true" x="${cdX + 203}" y="${cdY + 19}" text-anchor="middle" fill="#fef3c7" font-size="11.5" font-family="monospace" font-weight="900">${remCount}</text>
      </g>
    `;

    // Parabolic Bouncing Ball Arcs + Anacrusis Ramps
    let arcD = '';
    for (let i = 0; i < syls.length - 1; i += 1) {
        const s1 = syls[i];
        const s2 = syls[i + 1];
        const x1 = beatToX(s1.beat);
        const x2 = beatToX(s2.beat);
        const { y1, y2, apexY } = computeFlowArcApexY(s1, s2);
        arcD += `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${(0.5 * (x1 + x2)).toFixed(1)} ${apexY.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)} `;
    }
    svg += `<path data-flow-arc="true" d="${arcD}" fill="none" stroke="${isResponseBar ? 'rgba(16, 185, 129, 0.45)' : 'rgba(56, 189, 248, 0.45)'}" stroke-width="2" stroke-dasharray="6 4" />`;

    // Target Syllables (Anacrusis Ghost Beads + Stressed Capsules with Hatched Pre-Beat Consonant Runway & ♦ P-Center)
    syls.forEach((s, idx) => {
        const pCenterX = beatToX(s.beat);
        const fullLabel = s.text || s.vowel || '';
        const vowelW = s.isGhost
            ? Math.min(Math.max(32, (s.dur / 4.0) * width), Math.max(32, rightX - pCenterX))
            : Math.min(
                Math.max(44, (s.dur / 4.0) * width, fullLabel.length * 9 + 16),
                Math.max(44, rightX - pCenterX),
            );
        const preW = !s.isGhost && s.pre && s.pre.length >= 2
            ? Math.max(20, (s.preDur / 4.0) * width, s.pre.length * 9 + 6)
            : 0;
        const isActive = !freezeSweep && clampedBeat >= s.beat - 0.03 && clampedBeat <= s.beat + s.dur;
        const isReadyCue = inCountdown && idx === 0;
        const wipePct = freezeSweep ? 0 : Math.max(0, Math.min(1, (clampedBeat - s.beat) / Math.max(0.05, s.dur)));

        if (s.isGhost) {
            const beadW = Math.min(Math.max(32, vowelW * 0.88), Math.max(32, rightX - pCenterX + 2));
            const beadH = 25;
            const beadY = 206 - s.rampProgress * 40;
            svg += `
              <rect data-flow-syl-rect="${idx}" x="${pCenterX - 2}" y="${beadY}" width="${beadW}" height="${beadH}" rx="12" fill="rgba(30, 41, 59, 0.85)" stroke="${(isReadyCue && !isActive) ? '#fbbf24' : (isActive ? '#34d399' : '#64748b')}" stroke-width="${(isReadyCue && !isActive) ? 2.6 : 1.5}" />
              <rect data-flow-syl-wipe="${idx}" data-full-width="${beadW.toFixed(2)}" x="${pCenterX - 2}" y="${beadY}" width="${beadW * wipePct}" height="${beadH}" rx="12" fill="${isResponseBar ? 'url(#fm-warm-wipe)' : 'url(#fm-call-wipe)'}" />
              <text x="${pCenterX - 2 + beadW / 2}" y="${beadY + 16}" text-anchor="middle" fill="#e2e8f0" font-size="11" font-weight="700">${escapeHtml(fullLabel)}</text>
            `;
        } else {
            const capY = 118;
            const capH = 48;
            if (preW > 0) {
                svg += `
                  <rect x="${pCenterX - preW}" y="${capY + 6}" width="${preW}" height="${capH - 12}" rx="5" fill="url(#fm-amber-hatch)" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="3 2" />
                `;
            }
            svg += `
              <rect data-flow-syl-rect="${idx}" x="${pCenterX}" y="${capY}" width="${vowelW}" height="${capH}" rx="9" fill="rgba(15, 23, 42, 0.92)" stroke="${(isReadyCue && !isActive) ? '#fbbf24' : (isActive ? '#34d399' : '#38bdf8')}" stroke-width="${(isReadyCue && !isActive) ? 2.6 : (isActive ? 2.4 : 1.7)}" />
              <rect data-flow-syl-wipe="${idx}" data-full-width="${vowelW.toFixed(2)}" x="${pCenterX}" y="${capY}" width="${vowelW * wipePct}" height="${capH}" rx="9" fill="${isResponseBar ? 'url(#fm-warm-wipe)' : 'url(#fm-call-wipe)'}" />
              <polygon points="${pCenterX},${capY + capH / 2 - 6} ${pCenterX + 6},${capY + capH / 2} ${pCenterX},${capY + capH / 2 + 6} ${pCenterX - 6},${capY + capH / 2}" fill="#fbbf24" />
              <text x="${pCenterX + vowelW / 2}" y="${capY + 29}" text-anchor="middle" fill="#f8fafc" font-size="13" font-weight="900">${escapeHtml(fullLabel)}</text>
              <text x="${pCenterX}" y="${capY + capH + 13}" text-anchor="middle" fill="#a5b4fc" font-size="9.5" font-family="monospace" font-weight="700">♦ P-Center</text>
            `;
        }
    });

    // Bar 2 Live Performer Ghost Trail Lane (taller + stress-color-highlighted)
    const laneY = 258;
    const laneH = 104;
    const baseY = 342;
    const laneStroke = isAutoRecording
        ? '#ef4444'
        : ((inCountdown || isAnalyzing) ? '#fbbf24' : ((isResponseBar || hasCapturedTake) ? '#10b981' : 'rgba(148, 163, 184, 0.25)'));
    const matchedCount = perfTrails.filter((t) => !t.isMissing).length;
    const laneTitle = hasCapturedTake
        ? `BAR 2 GHOST TRAIL · ✓ YOUR CAPTURED TAKE (${matchedCount}/${syls.length} syllables)`
        : 'BAR 2 GHOST TRAIL';
    const laneTitleColor = hasCapturedTake ? '#6ee7b7' : '#cbd5e1';
    svg += `
      <rect data-flow-lane-box="true" x="${leftX - 8}" y="${laneY}" width="${width + 16}" height="${laneH}" rx="7" fill="rgba(15, 23, 42, 0.94)" stroke="${laneStroke}" />
      <text x="${leftX}" y="${laneY + 15}" fill="${laneTitleColor}" font-size="9.5" font-family="monospace" font-weight="800">
        ${escapeHtml(laneTitle)}
      </text>
    `;

    if (perfTrails.length > 0) {
        svg += `
          <g data-flow-trail-legend="true" font-size="9" font-family="monospace" font-weight="700">
            <rect x="${rightX - 246}" y="${laneY + 6}" width="8" height="8" rx="2" fill="rgba(14, 165, 233, 0.44)" stroke="#38bdf8" stroke-width="1.2" />
            <text x="${rightX - 234}" y="${laneY + 13.5}" fill="#7dd3fc">Strong</text>
            <rect x="${rightX - 186}" y="${laneY + 6}" width="8" height="8" rx="2" fill="rgba(51, 65, 85, 0.80)" stroke="#64748b" stroke-width="1.2" />
            <text x="${rightX - 174}" y="${laneY + 13.5}" fill="#cbd5e1">Reduced</text>
            <rect x="${rightX - 118}" y="${laneY + 6}" width="8" height="8" rx="2" fill="rgba(245, 158, 11, 0.36)" stroke="#f59e0b" stroke-width="1.2" />
            <text x="${rightX - 106}" y="${laneY + 13.5}" fill="#fcd34d">Off-target</text>
          </g>
        `;
    }

    if (perfTrails.length === 0) {
        syls.forEach((s) => {
            const tx = beatToX(s.beat);
            const targetH = s.isGhost ? 22 : 42;
            const targetY = baseY - targetH;
            const tw = Math.min(Math.max(24, (s.dur / 4.0) * width), Math.max(24, rightX - tx));
            svg += `<rect x="${tx}" y="${targetY}" width="${tw}" height="${targetH}" rx="${s.isGhost ? 10 : 6}" fill="none" stroke="rgba(148, 163, 184, 0.24)" stroke-dasharray="3 2" />`;
        });
        const laneEmptyText = isAnalyzing
            ? 'Analyzing your Bar 2 capture…'
            : 'Click Listen & Speak (2-Bar) to auto-record in Bar 2 — or hold Record';
        const laneEmptyColor = isAnalyzing ? '#fcd34d' : '#94a3b8';
        svg += `
          <text x="${leftX + width / 2}" y="${laneY + 58}" text-anchor="middle" fill="${laneEmptyColor}" font-size="10.5" font-weight="600">
            ${escapeHtml(laneEmptyText)}
          </text>
        `;
    } else {
        let minTrailX = leftX;
        perfTrails.forEach((t, idx) => {
            const s = syls[idx];
            const tx = beatToX(s.beat);
            const targetH = s.isGhost ? 22 : 42;
            const targetY = baseY - targetH;
            const tw = Math.min(Math.max(24, (s.dur / 4.0) * width), Math.max(24, rightX - tx));
            svg += `<rect x="${tx}" y="${targetY}" width="${tw}" height="${targetH}" rx="${s.isGhost ? 10 : 6}" fill="none" stroke="rgba(148, 163, 184, 0.28)" stroke-dasharray="3 2" />`;
            if (t.isMissing) return;

            const remaining = Math.max(0, perfTrails.length - 1 - idx);
            const maxPx = Math.max(leftX, rightX - 24 - remaining * 26);
            const px = Math.min(maxPx, Math.max(beatToX(t.perfBeat), minTrailX));
            const maxPw = Math.max(22, rightX - px - remaining * 3);
            const pw = Math.min(maxPw, Math.max(24, (t.perfDur / 4.0) * width));
            minTrailX = px + pw + 3;

            const stress = Math.max(0.08, Math.min(1.0, Number(t.stress ?? 0.5)));
            const trailH = Math.round(20 + stress * 30);
            const trailY = baseY - trailH;
            const trailRx = stress < 0.42 ? 11 : 7;

            let tone = 'mid';
            let trailFill = 'rgba(16, 185, 129, 0.30)';
            let trailStroke = '#34d399';
            let trailDash = '';
            if (t.isWeakStress) {
                tone = 'weak';
                trailFill = 'rgba(30, 41, 59, 0.50)';
                trailStroke = '#f59e0b';
                trailDash = 'stroke-dasharray="4 2"';
            } else if (t.isUnreduced) {
                tone = 'unreduced';
                trailFill = 'rgba(245, 158, 11, 0.36)';
                trailStroke = '#fbbf24';
            } else if (!t.isGhost && stress >= 0.52) {
                tone = 'strong';
                trailFill = 'rgba(14, 165, 233, 0.44)';
                trailStroke = '#38bdf8';
            } else if (t.isGhost && stress < 0.44) {
                tone = 'reduced';
                trailFill = 'rgba(51, 65, 85, 0.80)';
                trailStroke = '#10b981';
            }

            const capsuleLabel = stress >= 0.55 ? String(t.label || '').toUpperCase() : String(t.label || '').toLowerCase();
            const fontSize = stress < 0.44 ? 10 : 11;
            svg += `
              <rect data-flow-trail-tone="${tone}" data-flow-trail-height="${trailH}" data-flow-trail-stress="${stress.toFixed(2)}" x="${px}" y="${trailY}" width="${pw}" height="${trailH}" rx="${trailRx}" fill="${trailFill}" stroke="${trailStroke}" stroke-width="1.8" ${trailDash} />
              <text x="${px + pw / 2}" y="${trailY + trailH / 2 + 3.5}" text-anchor="middle" fill="#f8fafc" font-size="${fontSize}" font-weight="800">${escapeHtml(capsuleLabel)}</text>
            `;
            if (t.isWeakStress) {
                svg += `<text data-flow-stress-tag="flat" x="${px + pw / 2}" y="${baseY + 13}" text-anchor="middle" fill="#fbbf24" font-size="8.5" font-family="monospace" font-weight="700">flat</text>`;
            } else if (t.isUnreduced) {
                svg += `<text data-flow-stress-tag="strong" x="${px + pw / 2}" y="${baseY + 13}" text-anchor="middle" fill="#fcd34d" font-size="8.5" font-family="monospace" font-weight="700">strong</text>`;
            }
        });
    }

    // Playhead + Bouncing Ball
    const playX = beatToX(clampedBeat);
    const ballY = computeFlowBallPosition(syls, clampedBeat);
    svg += `
      <line data-flow-playhead="true" x1="${playX}" y1="53" x2="${playX}" y2="366" stroke="${isAutoRecording ? '#f87171' : (freezeSweep ? '#fbbf24' : (isResponseBar ? '#34d399' : '#38bdf8'))}" stroke-width="2" stroke-opacity="0.75" />
      <circle data-flow-ball="true" cx="${playX}" cy="${ballY}" r="9" fill="${isAutoRecording ? '#ef4444' : (freezeSweep ? '#fbbf24' : (isResponseBar ? '#10b981' : '#38bdf8'))}" stroke="#ffffff" stroke-width="2" />
    </svg>`;

    return svg;
}

/**
 * Dual-mode audio engine supporting both:
 * - 'synth_beats': Formant voice + rhythmic beat pulse synthesis
 * - 'real_tts': Real recorded / OmniVoice TTS playback without synthetic beats
 */
export class ProsodyAudioPlayer {
    constructor() {
        this.ctx = null;
        this.activeNodes = [];
        this.activeAudioEl = null;
        this.playGen = 0;
        this.seqEndTimer = null;
    }

    get isPlaying() {
        return Boolean(
            this.activeNodes.length > 0 ||
            (this.activeAudioEl && !this.activeAudioEl.paused && !this.activeAudioEl.ended),
        );
    }

    _ensureCtx() {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        if (!this.ctx || this.ctx.state === 'closed') {
            this.ctx = new AudioCtx();
        }
        if (this.ctx.state === 'suspended') {
            void this.ctx.resume();
        }
        return this.ctx;
    }

    stop() {
        this.playGen += 1;
        if (this.seqEndTimer) {
            clearTimeout(this.seqEndTimer);
            this.seqEndTimer = null;
        }
        this.activeNodes.forEach((node) => {
            try {
                node.stop?.();
                node.disconnect?.();
            } catch {
                // Ignore already-stopped nodes
            }
        });
        this.activeNodes = [];
        if (this.activeAudioEl) {
            try {
                this.activeAudioEl.pause();
                this.activeAudioEl.currentTime = 0;
            } catch {
                // Ignore audio element cleanup error
            }
            this.activeAudioEl = null;
        }
    }

    destroy() {
        this.stop();
        if (this.ctx) {
            try {
                void this.ctx.close?.();
            } catch {
                // Ignore AudioContext close error
            }
            this.ctx = null;
        }
    }

    _pruneNodes(...nodes) {
        this.activeNodes = this.activeNodes.filter((n) => !nodes.includes(n));
        nodes.forEach((node) => {
            try {
                node.disconnect?.();
            } catch {
                // Ignore disconnect error
            }
        });
    }

    playBase64Audio(base64, mimeType = 'audio/wav', { onStart, onEnd } = {}) {
        this.stop();
        if (!base64 || typeof Audio === 'undefined') return false;
        const gen = this.playGen;
        try {
            const audio = new Audio(`data:${mimeType};base64,${base64}`);
            this.activeAudioEl = audio;
            let endedCalled = false;
            const finish = () => {
                if (endedCalled) return;
                endedCalled = true;
                if (this.activeAudioEl === audio) this.activeAudioEl = null;
                if (gen === this.playGen) onEnd?.();
            };
            audio.addEventListener?.('playing', () => {
                if (gen !== this.playGen) return;
                const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null;
                onStart?.(dur);
            }, { once: true });
            audio.addEventListener?.('ended', finish, { once: true });
            void audio.play().catch(() => {
                finish();
            });
            return true;
        } catch {
            return false;
        }
    }

    playBlobUrl(blobUrl, { playbackRate = 1.0, trimStart = 0, trimEnd = null, onStart, onEnd } = {}) {
        this.stop();
        if (!blobUrl || typeof Audio === 'undefined') return false;
        const gen = this.playGen;
        try {
            const audio = new Audio(blobUrl);
            audio.preload = 'auto';
            if ('preservesPitch' in audio) audio.preservesPitch = true;
            if ('mozPreservesPitch' in audio) audio.mozPreservesPitch = true;
            if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = true;
            const rate = Math.max(0.5, Math.min(2.0, Number(playbackRate) || 1.0));
            audio.playbackRate = rate;
            this.activeAudioEl = audio;

            let endedCalled = false;
            const finish = () => {
                if (endedCalled) return;
                endedCalled = true;
                if (this.activeAudioEl === audio) this.activeAudioEl = null;
                if (gen === this.playGen) onEnd?.();
            };

            const safeTrimStart = Math.max(0, Number(trimStart) || 0);
            const hasTrimEnd = trimEnd !== null && Number.isFinite(trimEnd) && trimEnd > safeTrimStart;

            audio.addEventListener?.('playing', () => {
                if (gen !== this.playGen) return;
                const rawDur = hasTrimEnd
                    ? (trimEnd - safeTrimStart)
                    : (Number.isFinite(audio.duration) && audio.duration > safeTrimStart
                        ? audio.duration - safeTrimStart
                        : null);
                onStart?.(rawDur ? rawDur / rate : null);
            }, { once: true });
            audio.addEventListener?.('ended', finish, { once: true });
            if (hasTrimEnd) {
                audio.addEventListener?.('timeupdate', () => {
                    if (gen === this.playGen && audio.currentTime >= trimEnd) {
                        try {
                            audio.pause();
                        } catch {
                            // Ignore pause error
                        }
                        finish();
                    }
                });
            }

            const beginPlayback = () => {
                if (gen !== this.playGen) return;
                if (safeTrimStart > 0) {
                    try {
                        audio.currentTime = safeTrimStart;
                    } catch {
                        // Ignore seek error before metadata
                    }
                }
                void audio.play().catch(() => {
                    finish();
                });
            };

            if ((audio.readyState ?? 0) >= 1 || typeof audio.addEventListener !== 'function') {
                beginPlayback();
            } else {
                audio.addEventListener('loadedmetadata', beginPlayback, { once: true });
                audio.load?.();
            }
            return true;
        } catch {
            return false;
        }
    }

    scheduleBeatClick(beatIndex, whenSec) {
        const ctx = this._ensureCtx();
        if (!ctx) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(beatIndex % 4 === 0 ? 190 : 420, whenSec);
        gain.gain.setValueAtTime(0.001, whenSec);
        gain.gain.linearRampToValueAtTime(beatIndex % 4 === 0 ? 0.14 : 0.08, whenSec + 0.005);
        gain.gain.exponentialRampToValueAtTime(0.0001, whenSec + 0.055);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.onended = () => this._pruneNodes(osc, gain);
        osc.start(whenSec);
        osc.stop(whenSec + 0.06);
        this.activeNodes.push(osc, gain);
    }

    playSyllableSequence(syllables, bpm = 88, includeBeats = true, { normFactor = 1.0, onEnd } = {}) {
        this.stop();
        const ctx = this._ensureCtx();
        if (!ctx || !Array.isArray(syllables) || syllables.length === 0) return 0;

        const gen = this.playGen;
        const nf = Math.max(0, Math.min(1, Number.isFinite(Number(normFactor)) ? Number(normFactor) : 1.0));
        const secPerBeat = 60 / Math.max(60, bpm);
        const now = ctx.currentTime + 0.03;

        if (includeBeats) {
            for (let b = 0; b < 4; b += 1) {
                this.scheduleBeatClick(b, now + b * secPerBeat);
            }
        }

        let maxEndSec = includeBeats ? 4 * secPerBeat : 0.5;
        syllables.forEach((s) => {
            if (s.isMissing) return;
            const raw = s.rawBeat ?? s.beat ?? 0;
            const norm = s.normBeat ?? s.beat ?? 0;
            const beatPos = Number(raw) * (1 - nf) + Number(norm) * nf;
            const durSec = Math.max(0.05, Number(s.dur ?? 0.2) * secPerBeat);
            const startSec = now + beatPos * secPerBeat;
            maxEndSec = Math.max(maxEndSec, beatPos * secPerBeat + durSec + 0.05);
            const pitchST = Number(s.pitchST ?? (s.isGhost ? -1.5 : 3.0));
            const f0 = 145 * (2 ** (pitchST / 12));

            const osc = ctx.createOscillator();
            const filter = ctx.createBiquadFilter();
            const gain = ctx.createGain();

            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(f0, startSec);
            osc.frequency.linearRampToValueAtTime(f0 * (s.isGhost ? 0.96 : 0.90), startSec + durSec);

            filter.type = 'bandpass';
            filter.frequency.setValueAtTime(s.isGhost ? 560 : 720, startSec);
            filter.Q.setValueAtTime(3.2, startSec);

            const peakGain = s.isGhost ? 0.07 : 0.15;
            gain.gain.setValueAtTime(0.0001, startSec);
            gain.gain.linearRampToValueAtTime(peakGain, startSec + Math.min(0.02, durSec * 0.25));
            gain.gain.exponentialRampToValueAtTime(0.0001, startSec + durSec);

            osc.connect(filter);
            filter.connect(gain);
            gain.connect(ctx.destination);
            osc.onended = () => this._pruneNodes(osc, filter, gain);
            osc.start(startSec);
            osc.stop(startSec + durSec + 0.01);
            this.activeNodes.push(osc, filter, gain);
        });

        const totalMs = Math.round(Math.max(4.4 * secPerBeat, maxEndSec) * 1000);
        if (onEnd) {
            this.seqEndTimer = setTimeout(() => {
                this.seqEndTimer = null;
                if (gen === this.playGen) onEnd();
            }, totalMs);
        }
        return totalMs;
    }
}
