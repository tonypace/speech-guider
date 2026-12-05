const STATUS_BADGE_META = {
    needs_focus: {
        label: 'Try again',
        className: 'bg-rose-100 text-rose-800 border-rose-200',
    },
    watch: {
        label: 'Listen again',
        className: 'bg-amber-100 text-amber-800 border-amber-200',
    },
    clear: {
        label: 'No practice points',
        className: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    },
    not_tested: {
        label: 'Not checked',
        className: 'bg-gray-100 text-gray-600 border-gray-200',
    },
};

const SEVERITY_RANK = { clear: 0, yellow: 1, red: 2 };

function higherSeverity(a, b) {
    if ((SEVERITY_RANK[b] || 0) > (SEVERITY_RANK[a] || 0)) return b;
    return SEVERITY_RANK[a] ? a : 'clear';
}

export function resolvePhonemeSeverity(phoneme) {
    if (!phoneme) return 'clear';
    if (SEVERITY_RANK[phoneme.severity] !== undefined) return phoneme.severity;
    if (phoneme.is_error) return 'red';
    if (
        Number(phoneme.score) < -1.5
        && phoneme.predicted_phoneme
        && phoneme.predicted_phoneme !== phoneme.phoneme
    ) {
        return 'yellow';
    }
    return 'clear';
}

function findMatchingPhonemeErrorIndex(errors, { word, target, startTime, endTime, sylStart, sylEnd }) {
    return (errors || []).findIndex((err) => {
        if (err.word_context !== word || err.target_phoneme !== target) return false;
        const es = Number(err.start_time);
        const ee = Number(err.end_time);
        if (!Number.isFinite(es) || !Number.isFinite(ee)) return false;
        if (startTime !== null && endTime !== null) {
            return Math.abs(es - startTime) <= 0.02 && Math.abs(ee - endTime) <= 0.02;
        }
        return es >= sylStart - 0.02 && ee <= sylEnd + 0.02;
    });
}

function dispatchReviewSelection(matchingErrIndex, selectOptions, reviewArgs, { onReviewSyllable, getComparisonSnapshot }) {
    const hasSelectError = typeof window !== 'undefined' && typeof window.selectError === 'function';
    if (matchingErrIndex !== -1 && hasSelectError) {
        if (selectOptions) {
            window.selectError(matchingErrIndex, selectOptions);
        } else {
            window.selectError(matchingErrIndex);
        }
        if (getComparisonSnapshot?.()) return;
    }
    void onReviewSyllable?.(...reviewArgs);
}

export function resolveSyllablePhonemes(wordObj, syl, errors = []) {
    const targets = Array.isArray(syl.phonemes_target) ? syl.phonemes_target : [];
    const preds = Array.isArray(syl.phonemes_predicted) ? syl.phonemes_predicted : [];
    const sylStart = Number(syl.start_time);
    const sylEnd = Number(syl.end_time);
    const wordPhonemes = (wordObj.phonemes || []).filter(
        (p) => Number(p.start_time) >= sylStart - 0.015 && Number(p.end_time) <= sylEnd + 0.015,
    );
    const hasExplicitSev = Array.isArray(syl.phoneme_severities)
        && syl.phoneme_severities.length === targets.length;
    const hasWordPhones = wordPhonemes.length === targets.length && targets.length > 0;
    const fallbackSev = ['red', 'yellow'].includes(syl.severity) ? syl.severity : 'clear';
    const hasMismatchInFallback = fallbackSev !== 'clear'
        && targets.some((target, idx) => preds[idx] && preds[idx] !== target);

    return targets.map((target, idx) => {
        const wp = hasWordPhones ? wordPhonemes[idx] : null;
        let predicted = preds[idx] || wp?.predicted_phoneme || target;
        let severity = 'clear';
        if (hasExplicitSev) {
            severity = SEVERITY_RANK[syl.phoneme_severities[idx]] !== undefined
                ? syl.phoneme_severities[idx]
                : 'clear';
        } else if (wp) {
            severity = resolvePhonemeSeverity(wp);
        } else if (fallbackSev !== 'clear') {
            severity = !hasMismatchInFallback || (preds[idx] && preds[idx] !== target)
                ? fallbackSev
                : 'clear';
        }

        let startTime = wp && Number.isFinite(Number(wp.start_time)) ? Number(wp.start_time) : null;
        let endTime = wp && Number.isFinite(Number(wp.end_time)) ? Number(wp.end_time) : null;

        const errorIndex = findMatchingPhonemeErrorIndex(errors, {
            word: wordObj.word,
            target,
            startTime,
            endTime,
            sylStart,
            sylEnd,
        });

        if (errorIndex !== -1) {
            const matched = errors[errorIndex];
            const errSev = SEVERITY_RANK[matched.severity] !== undefined ? matched.severity : 'yellow';
            severity = higherSeverity(severity, errSev);
            if (matched.predicted_phoneme && predicted === target) {
                predicted = matched.predicted_phoneme;
            }
            if (startTime === null && Number.isFinite(Number(matched.start_time))) {
                startTime = Number(matched.start_time);
            }
            if (endTime === null && Number.isFinite(Number(matched.end_time))) {
                endTime = Number(matched.end_time);
            }
        }

        return {
            target,
            predicted,
            severity,
            startTime,
            endTime,
            errorIndex,
        };
    });
}

function buildFallbackWordSyllables(wordObj) {
    const fallbackPhones = wordObj.phonemes || [];
    const fallbackSevs = fallbackPhones.map((p) => resolvePhonemeSeverity(p));
    const fallbackSev = fallbackSevs.includes('red')
        ? 'red'
        : (fallbackSevs.includes('yellow') ? 'yellow' : 'clear');
    return [{
        syllable_index: 0,
        phonemes_target: fallbackPhones.map((p) => p.phoneme),
        phonemes_predicted: fallbackPhones.map((p) => p.predicted_phoneme || p.phoneme),
        phoneme_severities: fallbackSevs,
        start_time: wordObj.start_time,
        end_time: wordObj.end_time,
        score: 0,
        severity: fallbackSev,
    }];
}

function createPhonemeSpan(item) {
    const span = document.createElement('span');
    span.textContent = item.target;
    span.dataset.phoneme = item.target;
    span.dataset.phonemeSeverity = item.severity;
    if (item.predicted) span.dataset.predicted = item.predicted;
    if (item.startTime !== null && item.endTime !== null) {
        span.dataset.phonemeStart = item.startTime;
        span.dataset.phonemeEnd = item.endTime;
    }
    if (item.errorIndex !== -1) span.dataset.errorIndex = item.errorIndex;

    if (item.severity === 'red') {
        span.className = 'analysis-diff-phoneme bg-rose-200 text-rose-950 font-bold';
        span.title = item.predicted === '<deleted>'
            ? `/${item.target}/ — very quiet or dropped · click to jump to this sound`
            : `Expected /${item.target}/ · heard closer to /${item.predicted}/ · click to jump to this sound`;
    } else if (item.severity === 'yellow') {
        span.className = 'analysis-diff-phoneme bg-amber-200 text-amber-950 font-bold';
        span.title = item.predicted === '<deleted>'
            ? `/${item.target}/ — quiet or soft ending · click to jump to this sound`
            : `Expected /${item.target}/ · heard closer to /${item.predicted}/ · click to jump to this sound`;
    } else {
        span.className = 'analysis-diff-phoneme';
        span.title = `/${item.target}/ — click to jump to this sound`;
    }
    return span;
}

export function buildSyllableDiffSection(
    alignment,
    errors = [],
    detectedPassage = null,
    callbacks = {},
) {
    if (!alignment?.words?.length) return null;
    const { onReviewSyllable, getComparisonSnapshot } = callbacks;

    const card = document.createElement('div');
    card.id = 'syllable-diff-card';
    card.className = 'analysis-speech-diff';

    const header = document.createElement('div');
    header.className = 'flex flex-wrap items-baseline justify-between gap-2 mb-3';
    const titleGroup = document.createElement('div');
    titleGroup.className = 'flex flex-wrap items-baseline gap-2';
    const title = document.createElement('h3');
    title.className = 'text-xl font-semibold text-gray-800';
    title.textContent = 'Speech Diff';
    titleGroup.appendChild(title);
    if (detectedPassage?.auto_applied && detectedPassage.title) {
        const autoBadge = document.createElement('span');
        autoBadge.className = 'rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 text-xs sm:text-sm font-medium text-emerald-800';
        autoBadge.textContent = `Auto-detected: ${detectedPassage.title}`;
        titleGroup.appendChild(autoBadge);
    }
    const report = document.createElement('button');
    report.type = 'button';
    report.dataset.devExportTab = 'analysis';
    report.className = 'analysis-report-button';
    report.textContent = 'Send to Developer…';
    const legend = document.createElement('div');
    legend.className = 'flex flex-wrap items-center gap-3 text-sm text-gray-700';
    legend.innerHTML = `
        <span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full bg-rose-400"></span> Try again</span>
        <span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full bg-amber-400"></span> Listen closely</span>
        <span class="inline-flex items-center gap-1"><span class="inline-block w-2.5 h-2.5 rounded-full bg-gray-300"></span> Clear / Not reached</span>
    `;
    header.append(titleGroup, report, legend);
    card.appendChild(header);

    const flow = document.createElement('div');
    flow.className = 'flex flex-wrap items-center gap-2 leading-relaxed';

    alignment.words.forEach((wordObj) => {
        if (wordObj.not_reached) {
            const unread = document.createElement('span');
            unread.className = 'rounded border border-dashed border-gray-200 bg-gray-50 px-2 py-1 text-sm text-gray-400 line-through';
            unread.textContent = wordObj.word;
            unread.title = 'Not reached in this recording';
            flow.appendChild(unread);
            return;
        }

        const syls = (Array.isArray(wordObj.syllables) && wordObj.syllables.length > 0)
            ? wordObj.syllables
            : buildFallbackWordSyllables(wordObj);

        const wordGroup = document.createElement('div');
        wordGroup.className = 'analysis-diff-word-group';

        const wordLabel = document.createElement('button');
        wordLabel.type = 'button';
        wordLabel.className = 'analysis-diff-word';
        wordLabel.textContent = wordObj.word;
        const primary = syls.find((syl) => syl.severity === 'red')
            || syls.find((syl) => syl.severity === 'yellow')
            || syls[0];
        wordLabel.dataset.severity = primary.severity || 'clear';
        wordLabel.dataset.syllableStart = wordObj.start_time;
        wordLabel.dataset.syllableEnd = wordObj.end_time;
        wordLabel.addEventListener('click', () => {
            void onReviewSyllable?.(wordObj.word, primary.start_time, primary.end_time);
        });
        wordGroup.appendChild(wordLabel);
        const syllableGroup = document.createElement('div');
        syllableGroup.className = 'analysis-diff-syllables';
        wordGroup.appendChild(syllableGroup);

        syls.forEach((syl) => {
            const targetStr = (syl.phonemes_target || []).join('');
            const phonemeItems = resolveSyllablePhonemes(wordObj, syl, errors);
            let sev = 'clear';
            if (syl.severity === 'red' || phonemeItems.some((item) => item.severity === 'red')) {
                sev = 'red';
            } else if (syl.severity === 'yellow' || phonemeItems.some((item) => item.severity === 'yellow')) {
                sev = 'yellow';
            }

            let cls = 'analysis-diff-syllable px-1.5 py-1 text-xs font-mono transition rounded ';
            if (sev === 'red') {
                cls += 'bg-gray-50 text-gray-500 border border-rose-200 hover:bg-rose-50/60';
            } else if (sev === 'yellow') {
                cls += 'bg-gray-50 text-gray-500 border border-amber-200 hover:bg-amber-50/60';
            } else {
                cls += 'bg-gray-50 text-gray-600 hover:bg-gray-100';
            }

            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = cls;
            btn.dataset.severity = sev;
            btn.dataset.syllableStart = syl.start_time;
            btn.dataset.syllableEnd = syl.end_time;

            btn.appendChild(document.createTextNode('/'));
            phonemeItems.forEach((item) => btn.appendChild(createPhonemeSpan(item)));
            btn.appendChild(document.createTextNode('/'));

            const flaggedItems = phonemeItems.filter((item) => item.severity !== 'clear');
            btn.title = flaggedItems.length === 0
                ? `/${targetStr}/ — click a sound to jump here in the animations`
                : `Check ${flaggedItems.map((item) => (
                    item.predicted === '<deleted>'
                        ? `/${item.target}/ (quiet or dropped)`
                        : `/${item.target}/ -> /${item.predicted}/`
                )).join(', ')} — click a sound to jump there in the animations`;

            btn.addEventListener('click', (event) => {
                const clickedPhoneme = event.target?.closest?.('.analysis-diff-phoneme');
                if (clickedPhoneme) {
                    const phSev = clickedPhoneme.dataset.phonemeSeverity || 'clear';
                    const phTarget = clickedPhoneme.dataset.phoneme;
                    const phPred = clickedPhoneme.dataset.predicted;
                    const matchingErrIndex = clickedPhoneme.dataset.errorIndex !== undefined
                        ? Number(clickedPhoneme.dataset.errorIndex)
                        : -1;
                    const hasPhonemeSpan = Number.isFinite(Number(clickedPhoneme.dataset.phonemeStart))
                        && Number.isFinite(Number(clickedPhoneme.dataset.phonemeEnd));
                    const reviewStart = hasPhonemeSpan ? Number(clickedPhoneme.dataset.phonemeStart) : syl.start_time;
                    const reviewEnd = hasPhonemeSpan ? Number(clickedPhoneme.dataset.phonemeEnd) : syl.end_time;
                    const phonemeCue = phTarget ? {
                        target_phoneme: phTarget,
                        predicted_phoneme: phSev !== 'clear' && phPred && phPred !== phTarget ? phPred : null,
                        start_time: reviewStart,
                        end_time: reviewEnd,
                        is_error_moment: phSev !== 'clear',
                    } : null;

                    dispatchReviewSelection(
                        matchingErrIndex,
                        { seekToMoment: true },
                        [wordObj.word, reviewStart, reviewEnd, { seekToMoment: true, phonemeCue }],
                        { onReviewSyllable, getComparisonSnapshot },
                    );
                    return;
                }

                const matchingErrIndex = errors.findIndex(
                    (err) => err.word_context === wordObj.word
                        && Number(err.start_time) >= Number(syl.start_time) - 0.02
                        && Number(err.end_time) <= Number(syl.end_time) + 0.02,
                );
                dispatchReviewSelection(
                    matchingErrIndex,
                    null,
                    [wordObj.word, syl.start_time, syl.end_time],
                    { onReviewSyllable, getComparisonSnapshot },
                );
            });
            syllableGroup.appendChild(btn);
        });

        flow.appendChild(wordGroup);
    });

    card.appendChild(flow);
    return card;
}

export function buildDetectedPassageBanner(
    detectedPassage,
    { hasAudioBlob = false, onSwitchAndReanalyze } = {},
) {
    if (!detectedPassage || detectedPassage.auto_applied || !hasAudioBlob) return null;
    const banner = document.createElement('div');
    banner.id = 'detected-passage-banner';
    banner.className = 'mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-base text-blue-900';

    const msg = document.createElement('span');
    msg.textContent = `Sounds like you read "${detectedPassage.title}".`;

    const actions = document.createElement('div');
    actions.className = 'flex flex-wrap items-center gap-2';

    const switchBtn = document.createElement('button');
    switchBtn.type = 'button';
    switchBtn.className = 'rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 transition';
    switchBtn.textContent = 'Switch & re-analyze';
    switchBtn.addEventListener('click', () => {
        onSwitchAndReanalyze?.(detectedPassage);
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'rounded border border-blue-300 bg-white px-3 py-1.5 text-sm font-medium text-blue-800 hover:bg-blue-100 transition';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', () => banner.remove());

    actions.append(switchBtn, dismissBtn);
    banner.append(msg, actions);
    return banner;
}

export function buildWeaknessSummarySection(
    diagnostics,
    { onCompareWord, onSelectPassage } = {},
) {
    const items = diagnostics?.weakness_summary;
    if (!Array.isArray(items) || items.length === 0) return null;

    const card = document.createElement('div');
    card.id = 'weakness-summary-card';
    card.className = 'bg-amber-50/70 border border-amber-200 rounded-lg p-5 mb-6';

    const title = document.createElement('h3');
    title.className = 'text-lg font-semibold text-amber-950 mb-2';
    title.textContent = 'Sounds to practise';
    card.appendChild(title);

    const list = document.createElement('ul');
    list.className = 'space-y-2';

    items.forEach((item) => {
        const li = document.createElement('li');
        li.className = 'flex flex-wrap items-center justify-between gap-2 rounded bg-white border border-amber-200/80 px-3 py-2 text-base';

        const textSpan = document.createElement('span');
        textSpan.className = 'text-gray-800';
        textSpan.textContent = item.summary_text;

        const actions = document.createElement('div');
        actions.className = 'flex flex-wrap items-center gap-2 shrink-0';

        if (item.sample_word) {
            const compareBtn = document.createElement('button');
            compareBtn.type = 'button';
            compareBtn.className = 'rounded border border-blue-300 bg-blue-50 px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-100 transition';
            compareBtn.textContent = `Compare "${item.sample_word.word}" →`;
            compareBtn.addEventListener('click', () => {
                onCompareWord?.(
                    item.sample_word.comparison_prompt || item.sample_word.word,
                    item.sample_word.start_time,
                    item.sample_word.end_time,
                );
            });
            actions.appendChild(compareBtn);
        }

        const drillBtn = document.createElement('button');
        drillBtn.type = 'button';
        drillBtn.className = 'rounded bg-amber-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-amber-700 transition';
        drillBtn.textContent = 'Try a practice sentence →';
        drillBtn.addEventListener('click', () => {
            onSelectPassage?.(item.drill_passage_id);
        });
        actions.appendChild(drillBtn);

        li.append(textSpan, actions);
        list.appendChild(li);
    });

    card.appendChild(list);
    return card;
}

export function buildDiagnosticsSection(
    diagnostics,
    { onSeekWord, onCompareWord } = {},
) {
    if (!diagnostics || diagnostics.status !== 'available' || !Array.isArray(diagnostics.categories)) {
        return null;
    }
    const wrapper = document.createElement('div');
    wrapper.id = 'pronunciation-diagnostics-section';
    wrapper.className = 'bg-white rounded-lg shadow-md p-6 mb-6';

    const header = document.createElement('div');
    header.className = 'flex flex-wrap items-baseline justify-between gap-2 mb-4';
    const title = document.createElement('h3');
    title.className = 'text-xl font-semibold text-gray-800';
    title.textContent = 'Your sound check';
    const badgeCount = document.createElement('span');
    badgeCount.className = 'text-sm text-gray-600';
    badgeCount.textContent = `${diagnostics.flagged_count || 0} sound(s) to listen to again`;
    header.append(title, badgeCount);
    wrapper.appendChild(header);

    const grid = document.createElement('div');
    grid.id = 'pronunciation-diagnostics-grid';
    grid.className = 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4';

    diagnostics.categories.forEach((cat) => {
        const card = document.createElement('div');
        card.className = 'rounded-lg border border-gray-200 p-4 flex flex-col justify-between bg-slate-50/50';
        card.setAttribute('data-category-id', cat.id);

        const top = document.createElement('div');
        const cardHeader = document.createElement('div');
        cardHeader.className = 'flex items-start justify-between gap-2 mb-1';
        const catTitle = document.createElement('h4');
        catTitle.className = 'text-base font-semibold text-gray-800';
        catTitle.textContent = cat.title;

        const meta = STATUS_BADGE_META[cat.status] || STATUS_BADGE_META.not_tested;
        const statusBadge = document.createElement('span');
        statusBadge.className = `shrink-0 rounded-full border px-2.5 py-0.5 text-xs sm:text-sm font-medium ${meta.className}`;
        statusBadge.textContent = meta.label;
        cardHeader.append(catTitle, statusBadge);

        const contrastEl = document.createElement('div');
        contrastEl.className = 'text-sm font-mono text-blue-700 mb-2';
        contrastEl.textContent = cat.contrast;

        const summaryEl = document.createElement('p');
        summaryEl.className = 'text-sm text-gray-600 mb-3';
        summaryEl.textContent = cat.summary;

        top.append(cardHeader, contrastEl, summaryEl);
        if (cat.description) {
            const tip = document.createElement('p');
            tip.className = 'text-base text-gray-700 mb-3';
            tip.textContent = cat.description;
            top.appendChild(tip);
        }
        card.appendChild(top);

        if (Array.isArray(cat.flagged_words) && cat.flagged_words.length > 0) {
            const wordsContainer = document.createElement('div');
            wordsContainer.className = 'flex flex-wrap gap-1.5 pt-2 border-t border-gray-200';

            cat.flagged_words.forEach((item) => {
                const chipGroup = document.createElement('div');
                const chipBorder = item.severity === 'red'
                    ? 'border-rose-300 bg-rose-50/40'
                    : 'border-amber-300 bg-white';
                chipGroup.className = `inline-flex items-center rounded border ${chipBorder} overflow-hidden text-sm`;

                const seekBtn = document.createElement('button');
                seekBtn.type = 'button';
                seekBtn.className = 'px-2.5 py-1 font-medium text-gray-800 hover:bg-amber-50 transition';
                seekBtn.textContent = `${item.word} (/${item.target_phoneme}/)`;
                seekBtn.title = item.student_feedback || 'Listen to this word again.';
                seekBtn.addEventListener('click', () => {
                    onSeekWord?.(item);
                });

                const compareBtn = document.createElement('button');
                compareBtn.type = 'button';
                compareBtn.className = 'px-2 py-1 border-l border-amber-200 text-blue-600 hover:bg-blue-50 font-medium transition';
                compareBtn.textContent = 'Compare →';
                compareBtn.title = `Compare your "${item.word}" with the reference here`;
                compareBtn.addEventListener('click', () => {
                    onCompareWord?.(
                        item.comparison_prompt || item.word,
                        item.start_time,
                        item.end_time,
                    );
                });

                chipGroup.append(seekBtn, compareBtn);
                wordsContainer.appendChild(chipGroup);
            });

            card.appendChild(wordsContainer);
        }

        grid.appendChild(card);
    });

    wrapper.appendChild(grid);

    if (diagnostics.disclaimer) {
        const disclaimer = document.createElement('p');
        disclaimer.className = 'mt-4 text-sm text-gray-600';
        disclaimer.textContent = diagnostics.disclaimer;
        wrapper.appendChild(disclaimer);
    }

    return wrapper;
}
