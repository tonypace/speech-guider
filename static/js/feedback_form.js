/** Classroom labels stay human-readable; machine vocabulary lives in the export. */
const groups = [
    ['Class', [
        ['Grade', 'grade', ['G7', 'G8', 'G10', 'G11'], 'radio'],
        ['Level', 'level', [['A', 'A'], ['B', 'B · lower level']], 'radio'],
        ['', 'chatty', [['true', 'Chatty']], 'boolean'],
    ]],
    ['Speaker', [
        ['Gender', 'gender', [['male', 'Male'], ['female', 'Female']], 'radio'],
        ['', 'attributes', [['mask', 'Mask'], ['shy', 'Shy'], ['distant', 'Distant']], 'attributes'],
        ['L1', 'l1', [['mandarin', 'Mandarin'], ['english', 'English'], ['other', 'Other']], 'radio'],
    ]],
    ['Speech', [
        ['Overall', 'judgment', [['weak', 'Weak'], ['strong', 'Strong']], 'radio'],
        ['Rhythm', 'rhythm', [['atonal', 'Atonal'], ['metronome', 'Metronome']], 'booleans'],
        ['Finals', 'finals', [['td', '/t, d/'], ['k', '/k/'], ['s', '/s/'], ['r', '/r/']], 'checkbox'],
        ['Sounds', 'sounds', [['th', '/th/'], ['m', '/m/'], ['r', '/r/'], ['vowels', 'Vowels']], 'checkbox'],
        ['Fluency', 'fluency', ['hesitation', 'pause', 'repeat'], 'checkbox'],
    ]],
    ['Animation', [
        ['Missed heard contact', 'missed_contacts', [['k', '/k/'], ['t', '/t/'], ['b', '/b/'], ['th', '/th/']], 'checkbox'],
        ['Spurious contact', 'spurious_contacts', [['s', '/s/'], ['w', '/w/'], ['r', '/r/']], 'checkbox'],
        ['', 'animation', [['lat_flutter', 'LAT fluttering'], ['animation_other', 'Other']], 'booleans'],
    ]],
    ['Mic', [['', 'mic', [['wireless_nr', 'Wless NR'], ['wireless_raw', 'Wless noNR'], ['device_builtin', 'MacBook']], 'radio']]],
    ['Rules', [['', 'not_for_training', [['true', 'Not for training']], 'boolean']]],
];
const speakerKeys = ['gender', 'l1', 'mask', 'shy', 'distant'];
const issueNames = ['rhythm', 'finals', 'sounds', 'fluency'];

export function buildReportFields(container) {
    container.replaceChildren();
    for (const [title, rows] of groups) {
        const section = document.createElement('fieldset');
        section.className = 'report-section';
        section.dataset.reportSection = title;
        const legend = document.createElement('legend');
        legend.textContent = title;
        section.append(legend);
        if (title === 'Speaker') {
            const label = document.createElement('label');
            label.className = 'report-pseudonym';
            label.textContent = 'Pseudonym ';
            const select = document.createElement('select');
            select.id = 'dev-feedback-speaker';
            select.name = 'speaker_id';
            label.append(select);
            section.append(label);
        }
        for (const [label, name, values, kind] of rows) {
            const row = document.createElement('div');
            row.className = 'report-row';
            if (label) {
                const heading = document.createElement('span');
                heading.className = 'report-row-label';
                heading.textContent = label;
                row.append(heading);
            }
            for (const option of values) {
                const [value, text] = Array.isArray(option) ? option : [option, option[0].toUpperCase() + option.slice(1)];
                const choice = document.createElement('label');
                choice.className = 'report-choice';
                const input = document.createElement('input');
                input.type = kind === 'radio' ? 'radio' : 'checkbox';
                input.name = name;
                input.value = value;
                input.dataset.kind = kind;
                const span = document.createElement('span');
                span.textContent = text;
                choice.append(input, span);
                row.append(choice);
            }
            section.append(row);
        }
        if (title === 'Speech') {
            const hint = document.createElement('p');
            hint.className = 'report-hint';
            hint.textContent = 'Weak selects all speech issues. Strong clears them.';
            section.append(hint);
        }
        if (title === 'Animation') {
            const label = document.createElement('label');
            label.className = 'report-other hidden';
            label.textContent = 'Other animation issue';
            const text = document.createElement('textarea');
            text.name = 'animation_note';
            text.rows = 2;
            text.maxLength = 4000;
            label.append(text);
            section.append(label);
        }
        container.append(section);
    }
}

export function renderSelections(container, preferences) {
    const selected = preferences.selections;
    const speaker = container.querySelector('[name="speaker_id"]');
    speaker.replaceChildren();
    const nextId = `spk_${String(preferences.next_speaker_number).padStart(3, '0')}`;
    const ids = new Set([selected.speaker_id, nextId, ...Object.keys(preferences.speakers)]);
    for (const id of [...ids].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
        const option = document.createElement('option');
        option.value = id;
        option.textContent = `${id}${preferences.speakers[id] ? '' : ' · new'}`;
        speaker.append(option);
    }
    speaker.value = selected.speaker_id;
    container.querySelectorAll('input').forEach(input => {
        const { kind } = input.dataset;
        let value = speakerKeys.includes(input.name) ? selected.speaker[input.name] : selected[input.name];
        if (kind === 'attributes') value = selected.speaker[input.value];
        if (kind === 'booleans') value = selected[input.value];
        input.checked = kind === 'radio' ? value === input.value
            : kind === 'checkbox' ? (value || []).includes(input.value) : Boolean(value);
    });
    container.querySelector('[name="animation_note"]').value = selected.animation_note;
    container.querySelector('.report-other').classList.toggle('hidden', !selected.animation_other);
}

export function readSelections(container) {
    const selected = { speaker: {}, finals: [], sounds: [], fluency: [], missed_contacts: [], spurious_contacts: [], grade: '', level: '', judgment: '' };
    selected.speaker.gender = '';
    container.querySelectorAll('input').forEach(input => {
        const { kind } = input.dataset;
        const target = speakerKeys.includes(input.name) || kind === 'attributes' ? selected.speaker : selected;
        if (kind === 'radio') { if (input.checked) target[input.name] = input.value; }
        else if (kind === 'checkbox') { if (input.checked) selected[input.name].push(input.value); }
        else target[kind === 'boolean' ? input.name : input.value] = input.checked;
    });
    selected.speaker_id = container.querySelector('[name="speaker_id"]').value;
    selected.animation_note = container.querySelector('[name="animation_note"]').value;
    return selected;
}

export function applyReportChange(container, input, preferences) {
    if (input.name === 'speaker_id') {
        const attributes = preferences.speakers[input.value];
        const selections = readSelections(container);
        if (attributes) selections.speaker = { ...attributes };
        renderSelections(container, { ...preferences, selections });
    } else if (input.name === 'judgment') {
        const weak = input.value === 'weak';
        container.querySelectorAll('input').forEach(issue => {
            if (issueNames.includes(issue.name)) issue.checked = weak;
        });
    } else if (issueNames.includes(input.name) && input.checked) {
        container.querySelector('[name="judgment"][value="strong"]').checked = false;
    }
    container.querySelector('.report-other').classList.toggle('hidden', !container.querySelector('[value="animation_other"]').checked);
}
