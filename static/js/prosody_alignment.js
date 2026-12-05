import { computeRampProgress, getPhraseById, recordMatchesPhrase } from './prosody_phrases.js';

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

export function annotateStressMismatches(natSyls, lrnSyls, summary = null) {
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

export function alignSyllablesMonotonicDP(natSyls, stuSyls) {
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
