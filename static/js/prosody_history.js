/** Persist only bounded, structurally valid recording history. */
const HISTORY_KEY = 'prosodyLabHistory';
const ROLE_KEYS = { teacher: 'prosodyLabTeacherId', student: 'prosodyLabStudentId' };

export function formatRecordingLabel(record, fallbackPhrase = '', indexHint = 1) {
    const rawPhrase = record?.phrase_text || fallbackPhrase || '';
    const cleaned = String(rawPhrase)
        .replace(/^\d+\.\s*/, '')
        .replace(/["'“”]/g, '')
        .replace(/\.\.\./g, ' ')
        .replace(/-/g, '')
        .trim();
    const words = cleaned.split(/\s+/).filter(Boolean).slice(0, 3);
    const prefix = words.length > 0 ? words.join(' ') : 'Recording';
    const num = Number.isFinite(Number(record?.take_number)) && Number(record.take_number) > 0
        ? Number(record.take_number)
        : Math.max(1, Number(indexHint) || 1);
    const isAuto = record?.source === 'auto' || record?.is_auto === true;
    return isAuto ? `${prefix} · ${num} · Auto` : `${prefix} · ${num}`;
}

export function trimProsodyHistory(history, maxItems = 3) {
    return history.slice(0, maxItems);
}

export function loadHistory(storage = localStorage) {
    try {
        const history = JSON.parse(storage.getItem(HISTORY_KEY) || '[]');
        return Array.isArray(history) ? trimProsodyHistory(history.filter((record) => record &&
            typeof record.recording_id === 'string' && record.summary &&
            typeof record.summary === 'object' && Array.isArray(record.pitch_track) &&
            Array.isArray(record.syllable_onsets))) : [];
    } catch (error) {
        console.warn('Ignoring unreadable prosody history', error);
        return [];
    }
}

export function getRoleId(role, storage = localStorage) {
    if (!ROLE_KEYS[role]) return '';
    try {
        return storage.getItem(ROLE_KEYS[role]) || '';
    } catch {
        return '';
    }
}

export function setRoleId(role, id, storage = localStorage) {
    if (ROLE_KEYS[role]) storage.setItem(ROLE_KEYS[role], id);
}

export function storeRecord(record, storage = localStorage) {
    const existing = loadHistory(storage).filter((item) => item.recording_id !== record.recording_id);
    const maxTake = existing.reduce((max, item) => Math.max(max, Number(item.take_number) || 0), 0);
    const stored = {
        ...record,
        take_number: record.take_number ?? maxTake + 1,
        created_at: new Date().toISOString(),
    };
    const history = trimProsodyHistory([stored, ...existing]);
    storage.setItem(HISTORY_KEY, JSON.stringify(history));
    const teacherId = getRoleId('teacher', storage);
    if (teacherId && !history.some((item) => item.recording_id === teacherId)) {
        setRoleId('teacher', '', storage);
    }
    const studentId = getRoleId('student', storage);
    if ((!studentId || !history.some((item) => item.recording_id === studentId)) && history[0]) {
        setRoleId('student', history[0].recording_id, storage);
    }
}

/** Desktop loopback origins change on relaunch; persist summaries in app data. */
export function createDesktopHistoryStorage(initial) {
    const state = { recordings: [], teacher_id: '', student_id: '', ...initial };
    const fieldForKey = {
        [HISTORY_KEY]: 'recordings',
        [ROLE_KEYS.teacher]: 'teacher_id',
        [ROLE_KEYS.student]: 'student_id',
    };
    let pending = Promise.resolve();
    return {
        getItem(key) {
            if (key === HISTORY_KEY) return JSON.stringify(state.recordings);
            return state[fieldForKey[key]] ?? null;
        },
        setItem(key, value) {
            if (key === HISTORY_KEY) state.recordings = JSON.parse(value);
            else if (fieldForKey[key]) state[fieldForKey[key]] = value;
        },
        flush() {
            // Write snapshots in submission order, even if earlier saves fail.
            const body = JSON.stringify(state);
            pending = pending.catch(() => {}).then(async () => {
                const response = await fetch('/api/desktop-history', {
                    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body,
                });
                if (!response.ok) throw new Error('Could not save prosody history.');
            });
            return pending;
        },
    };
}
