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

export function computeRampProgress(syllables) {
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
