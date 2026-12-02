const LEAD_PADDING = 0.04;
const TAIL_PADDING = 0.08;
const PAUSE_SECONDS = 0.28;

const validSpan = span => Number.isFinite(span?.start_time) && Number.isFinite(span?.end_time) && span.end_time > span.start_time;
const wordKey = word => String(word || '').toLowerCase().replaceAll('’', '\'').replace(/[^\p{L}\p{N}']/gu, '');

export function alignedSyllables(alignment) {
    return (alignment?.words || []).flatMap((word, wordIndex) => {
        if (word.not_reached || !validSpan(word)) return [];
        const syllables = word.syllables?.length ? word.syllables : [word];
        return syllables.map((syllable, syllableIndex) => ({
            ...syllable, wordIndex, syllableIndex, word: word.word,
        })).filter(validSpan);
    });
}

export function wholeContext(alignment) {
    const syllables = alignedSyllables(alignment);
    if (!syllables.length) throw new Error('Recording timing is unavailable.');
    const first = syllables[0];
    const last = syllables.at(-1);
    return { start: Math.max(0, first.start_time - LEAD_PADDING),
        end: Math.min(Number(alignment.total_duration) || last.end_time, last.end_time + TAIL_PADDING),
        selected: first, first, lastWord: last.wordIndex, label: 'Whole recording', phone: null,
        errorStart: null, errorEnd: null,
        text: alignment.words.slice(first.wordIndex, last.wordIndex + 1).map(word => word.word).join(' ') };
}

/** Keep two preceding syllables and stop at the next pause or sentence boundary. */
export function selectContext(alignment, start, end, label, phone = null) {
    const syllables = alignedSyllables(alignment);
    const selectedIndex = syllables.findIndex(syllable => start >= syllable.start_time - 0.015 && start < syllable.end_time + 0.001);
    if (selectedIndex < 0) throw new Error('Timing is unavailable for this syllable.');
    const selected = syllables[selectedIndex];
    const first = syllables[Math.max(0, selectedIndex - 2)];
    const words = alignment.words;
    let lastWord = selected.wordIndex;
    while (lastWord < words.length - 1) {
        const word = words[lastWord];
        const next = words[lastWord + 1];
        if (/[.!?;:]\s*$/.test(word.word) || next.not_reached || !validSpan(next) || next.start_time - word.end_time >= PAUSE_SECONDS) break;
        lastWord += 1;
    }
    const last = words[lastWord];
    const duration = Number(alignment.total_duration) || last.end_time;
    return {
        start: Math.max(0, first.start_time - LEAD_PADDING),
        end: Math.min(duration, last.end_time + TAIL_PADDING),
        errorStart: Math.max(selected.start_time, start),
        errorEnd: Math.min(selected.end_time, Math.max(start + 0.001, end)),
        selected, first, lastWord, label, phone,
        text: words.slice(first.wordIndex, lastWord + 1).map(word => word.word).join(' '),
    };
}

/** Match reference landmarks on its own clock; never reuse learner timestamps. */
export function referenceTimeMap(student, reference, context) {
    const refWords = reference?.words;
    if (!refWords?.length) throw new Error('Reference timing is unavailable.');
    const referenceWord = index => {
        const word = refWords[index];
        if (!validSpan(word) || word.not_reached || wordKey(word.word) !== wordKey(student.words[index]?.word)) {
            throw new Error('Reference words could not be matched. Try generating the reference again.');
        }
        return word;
    };
    const referenceSyllable = syllable => {
        const word = referenceWord(syllable.wordIndex);
        const span = word.syllables?.length ? word.syllables[syllable.syllableIndex] : word;
        if (!validSpan(span)) throw new Error('Reference syllable timing is unavailable.');
        return span;
    };
    const first = referenceSyllable(context.first);
    const selected = referenceSyllable(context.selected);
    const last = referenceWord(context.lastWord);
    const refStart = Math.max(0, first.start_time - LEAD_PADDING);
    const refEnd = Math.min(Number(reference.total_duration) || last.end_time, last.end_time + TAIL_PADDING);
    const points = new Map();
    for (let index = context.first.wordIndex; index <= context.lastWord; index++) {
        const word = student.words[index];
        const ref = referenceWord(index);
        if (word.start_time > context.start) points.set(word.start_time, ref.start_time);
        if (word.end_time < context.end) points.set(word.end_time, ref.end_time);
    }
    points.set(context.selected.start_time, selected.start_time);
    points.set(context.selected.end_time, selected.end_time);
    if (context.phone) {
        const studentWord = student.words[context.selected.wordIndex];
        const phoneIndex = studentWord.phonemes?.findIndex(phone => phone.phoneme === context.phone && phone.start_time <= context.errorStart + 0.015 && phone.end_time >= context.errorStart);
        const refPhone = referenceWord(context.selected.wordIndex).phonemes?.[phoneIndex];
        if (validSpan(refPhone) && refPhone.phoneme === context.phone) {
            points.set(context.errorStart, refPhone.start_time);
            points.set(context.errorEnd, refPhone.end_time);
        }
    }
    const anchors = [{ time: context.start, referenceTime: refStart }];
    for (const [time, referenceTime] of [...points].sort((a, b) => a[0] - b[0])) {
        if (time <= context.start + 0.001 || time >= context.end - 0.001) continue;
        if (referenceTime <= refStart + 0.001 || referenceTime >= refEnd - 0.001) continue;
        const previous = anchors.at(-1);
        if (time > previous.time + 0.001 && referenceTime > previous.referenceTime + 0.001) {
            anchors.push({ time, referenceTime });
        }
    }
    const lastAnchor = anchors.at(-1);
    if (context.end > lastAnchor.time + 0.001 && refEnd > lastAnchor.referenceTime + 0.001) {
        anchors.push({ time: context.end, referenceTime: refEnd });
    }
    if (anchors.length < 2 || anchors[0].time !== context.start || anchors.at(-1).time !== context.end) {
        throw new Error('Reference timing could not be matched safely. Try another word.');
    }
    return anchors;
}

export function mappedReferenceTime(anchors, time) {
    let index = anchors.findIndex((anchor, i) => i > 0 && time <= anchor.time);
    if (index < 1) index = anchors.length - 1;
    const left = anchors[index - 1];
    const right = anchors[index];
    const rate = (right.referenceTime - left.referenceTime) / (right.time - left.time);
    const bounded = Math.max(left.time, Math.min(time, right.time));
    return { time: left.referenceTime + (bounded - left.time) * rate, rate };
}
