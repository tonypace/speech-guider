import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('Diagnostic Analysis Tab UI', () => {
    let recorder;

    beforeEach(async () => {
        document.body.innerHTML = `
            <details id="analysis-input-panel" open>
            <select id="diagnostic-passage-select">
                <option value="auto">Auto</option>
                <option value="full_diagnostic" selected>Full</option>
                <option value="vowel_pairs">Vowels</option>
                <option value="custom">Custom</option>
            </select>
            <div id="diagnostic-passage-badges"></div>
            <textarea id="target_text">Every Thursday morning...</textarea>
            <textarea id="comparison-target-text"></textarea>
            <div id="recorder">
                <button id="record-btn">Record</button>
                <span id="rec-timer">00:00</span>
                <canvas id="waveform"></canvas>
            </div>
            <div id="file-upload-section"><input type="file" id="audio" /></div>
            </details>
            <div id="progress-container" class="hidden"></div>
            <div id="feedback-container"></div>
        `;

        vi.spyOn(global, 'fetch').mockResolvedValue({
            ok: true,
            json: async () => ({
                passages: [
                    {
                        id: 'full_diagnostic',
                        target_contrasts: ['/θ/', '/ð/'],
                        text: 'Every Thursday morning...',
                    },
                    {
                        id: 'vowel_pairs',
                        target_contrasts: ['/ɪ/ vs /iː/'],
                        text: 'They bet a small bat can reach the big ship before the sheep cross; please sit in this seat and let the bad bed rest.',
                    },
                ],
            }),
        });

        const mod = await import('../../static/js/recorder.js');
        recorder = new mod.IntercomRecorder({
            location: { protocol: 'https:', hostname: 'localhost' },
        });
    });

    afterEach(() => {
        recorder?.destroy();
        vi.restoreAllMocks();
        delete window.selectError;
        delete window.switchTab;
    });

    it('updates target_text and contrast badges when a diagnostic passage is selected', () => {
        const select = document.getElementById('diagnostic-passage-select');
        const target = document.getElementById('target_text');
        select.value = 'vowel_pairs';
        select.dispatchEvent(new Event('change'));
        expect(target.value).toContain('ship');
        expect(document.getElementById('diagnostic-passage-badges').textContent).toContain('/ɪ/ vs /iː/');
    });

    it('renders 6-category summary cards, aligned transcript, seek, selectError, and Compare jump', () => {
        window.selectError = vi.fn();
        window.switchTab = vi.fn();

        const mockResult = {
            success: true,
            feedback: '<strong>Pronunciation:</strong> Articulatory trajectory captured',
            integration_meta: { model_version: 'r5' },
            ssl_trajectory: {
                frame_rate: 50,
                frames: Array.from({ length: 60 }, () => ({ lip_aperture: 0.3 })),
            },
            alignment: {
                words: [
                    { word: 'Thursday', start_time: 0.2, end_time: 0.6 },
                    { word: 'ship', start_time: 0.7, end_time: 1.0 },
                ],
            },
            errors: [
                {
                    error_index: 0,
                    target_phoneme: 'θ',
                    predicted_phoneme: 's',
                    word_context: 'Thursday',
                    start_time: 0.2,
                    end_time: 0.4,
                    evidence_summary: 'Weak /θ/ cue — leaned closer to /s/',
                },
            ],
            pronunciation_diagnostics: {
                status: 'available',
                disclaimer: 'Guided practice cues only.',
                flagged_count: 1,
                categories: [
                    {
                        id: 'voiceless_dental',
                        title: 'Voiceless Dental Fricative',
                        contrast: '/θ/ vs /s, f, t/',
                        status: 'watch',
                        summary: 'Weak /θ/ cue — leaned closer to /s/',
                        flagged_words: [
                            {
                                word: 'Thursday',
                                target_phoneme: 'θ',
                                start_time: 0.2,
                                end_time: 0.4,
                                error_index: 0,
                                comparison_prompt: 'Thursday',
                            },
                        ],
                    },
                ],
            },
        };

        recorder.displayResults(mockResult);

        expect(document.getElementById('pronunciation-diagnostics-grid')).not.toBeNull();
        expect(document.getElementById('syllable-diff-card')).not.toBeNull();
        expect(document.getElementById('articulatory-section')).toBeNull();
        expect(window.currentErrors).toHaveLength(1);
        expect(document.body.textContent).toContain('R5 audio-based estimate');

        const wordBtn = Array.from(document.querySelectorAll('#pronunciation-diagnostics-grid button'))
            .find((b) => b.textContent.includes('Thursday'));
        wordBtn.click();
        expect(window.selectError).toHaveBeenCalledWith(0);
        const badgeText = document.querySelector('[data-focus-badge]').textContent;
        expect(badgeText).toContain('Thursday');
        expect(badgeText).not.toMatch(/\d+\.\d+s/);

        const compare = vi.spyOn(recorder.disposeTrajectory, 'playContext').mockResolvedValue();
        const compareBtn = Array.from(document.querySelectorAll('#pronunciation-diagnostics-grid button'))
            .find((b) => b.textContent.includes('Compare'));
        compareBtn.click();
        expect(compare).toHaveBeenCalledWith(0.2, 0.4, 'Thursday', expect.objectContaining({ target_phoneme: 'θ' }));
        expect(window.switchTab).not.toHaveBeenCalled();
    });

    it('reviews marked syllables beside two mouths without leaving Analysis', async () => {
        window.switchTab = vi.fn();
        const loadSliceSpy = vi.fn().mockResolvedValue();
        window.comparisonLab = { loadStudentSliceAndReference: loadSliceSpy };

        const { encodePcmWav } = await import('../../static/js/audio_conversion.js');
        const samples = new Float32Array(16000 * 2); // 2s mono 16kHz
        const wavBlob = encodePcmWav({
            sampleRate: 16000,
            length: samples.length,
            numberOfChannels: 1,
            getChannelData: () => samples,
        });

        const mockResult = {
            success: true,
            feedback: '<strong>Pronunciation:</strong> ok',
            integration_meta: { model_version: 'r5' },
            ssl_trajectory: {
                frame_rate: 50,
                frames: Array.from({ length: 100 }, (_, idx) => ({ lip_aperture: idx * 0.01 })),
            },
            alignment: {
                words: [
                    {
                        word: 'Thursday',
                        start_time: 0.2,
                        end_time: 0.6,
                        not_reached: false,
                        syllables: [
                            { syllable_index: 0, start_time: 0.2, end_time: 0.4, severity: 'red', phonemes_target: ['θ'], phonemes_predicted: ['s'] },
                            { syllable_index: 1, start_time: 0.4, end_time: 0.6, severity: 'clear', phonemes_target: ['d'], phonemes_predicted: ['d'] },
                        ],
                    },
                    {
                        word: 'ship',
                        start_time: 0.7,
                        end_time: 1.0,
                        not_reached: false,
                        syllables: [
                            { syllable_index: 0, start_time: 0.7, end_time: 1.0, severity: 'yellow', phonemes_target: ['ɪ'], phonemes_predicted: ['iː'] },
                        ],
                    },
                    {
                        word: 'unread',
                        start_time: 0.0,
                        end_time: 0.0,
                        not_reached: true,
                        syllables: [],
                    },
                ],
            },
            errors: [],
            pronunciation_diagnostics: {
                status: 'available',
                categories: [],
                weakness_summary: [
                    {
                        category_id: 'vowel_pairs',
                        summary_text: '1 issue on /ɪ/ vs /iː/ (ship).',
                        drill_passage_id: 'vowel_pairs',
                        sample_word: {
                            word: 'ship',
                            comparison_prompt: 'ship',
                            start_time: 0.7,
                            end_time: 1.0,
                        },
                    },
                ],
            },
        };

        recorder.displayResults(mockResult, wavBlob);
        const compare = vi.spyOn(recorder.disposeTrajectory, 'playContext').mockResolvedValue();

        const diffCard = document.getElementById('syllable-diff-card');
        expect(diffCard).not.toBeNull();
        expect(diffCard.textContent).toContain('unread');
        expect(diffCard.querySelector('.line-through')).not.toBeNull();

        const redBtn = Array.from(diffCard.querySelectorAll('button')).find((b) => b.textContent.includes('/θ/'));
        expect(redBtn.dataset.severity).toBe('red');
        expect(redBtn.querySelector('[data-phoneme-severity="red"]').className).toContain('bg-rose-200');
        redBtn.click();

        expect(compare).toHaveBeenCalledWith(0.2, 0.4, 'Thursday', undefined);
        expect(document.querySelectorAll('#analysis-review .analysis-mouths svg')).toHaveLength(2);
        expect(loadSliceSpy).not.toHaveBeenCalled();
        expect(window.switchTab).not.toHaveBeenCalled();

        const summaryCard = document.getElementById('weakness-summary-card');
        expect(summaryCard).not.toBeNull();
        const drillBtn = Array.from(summaryCard.querySelectorAll('button')).find((b) => b.textContent.includes('Try a practice sentence'));
        drillBtn.click();
        expect(document.getElementById('target_text').value).toContain('sheep');
        // Keeps the previous report visible and reopens input controls for the next take.
        expect(document.getElementById('syllable-diff-card')).not.toBeNull();
        expect(document.getElementById('analysis-input-panel').open).toBe(true);
    });

    it('highlights only problem phonemes inside multi-phoneme syllables and reviews clicked phoneme timing', async () => {
        window.selectError = vi.fn();

        const mockResult = {
            success: true,
            feedback: '<strong>Pronunciation:</strong> ok',
            integration_meta: { model_version: 'r5' },
            ssl_trajectory: {
                frame_rate: 50,
                frames: Array.from({ length: 80 }, (_, idx) => ({ lip_aperture: idx * 0.01 })),
            },
            alignment: {
                words: [
                    {
                        word: 'desks',
                        start_time: 0.1,
                        end_time: 0.6,
                        not_reached: false,
                        phonemes: [
                            { phoneme: 'd', predicted_phoneme: 'd', start_time: 0.10, end_time: 0.18, score: 0.0, severity: 'clear' },
                            { phoneme: 'ɛ', predicted_phoneme: 'ɛ', start_time: 0.18, end_time: 0.30, score: -0.2, severity: 'clear' },
                            { phoneme: 's', predicted_phoneme: 'θ', start_time: 0.30, end_time: 0.40, score: -2.4, severity: 'yellow' },
                            { phoneme: 'k', predicted_phoneme: '<deleted>', start_time: 0.40, end_time: 0.50, score: -5.2, severity: 'red' },
                            { phoneme: 's', predicted_phoneme: 's', start_time: 0.50, end_time: 0.60, score: 0.0, severity: 'clear' },
                        ],
                        syllables: [
                            {
                                syllable_index: 0,
                                start_time: 0.1,
                                end_time: 0.6,
                                severity: 'red',
                                phonemes_target: ['d', 'ɛ', 's', 'k', 's'],
                                phonemes_predicted: ['d', 'ɛ', 'θ', '<deleted>', 's'],
                                phoneme_severities: ['clear', 'clear', 'yellow', 'red', 'clear'],
                            },
                        ],
                    },
                    {
                        word: 'Thursday',
                        start_time: 0.7,
                        end_time: 1.2,
                        not_reached: false,
                        syllables: [
                            {
                                syllable_index: 0,
                                start_time: 0.7,
                                end_time: 0.95,
                                severity: 'yellow',
                                phonemes_target: ['θ', 'ɜ'],
                                phonemes_predicted: ['t', 'ɜ'],
                                phoneme_severities: ['yellow', 'clear'],
                            },
                            {
                                syllable_index: 1,
                                start_time: 0.95,
                                end_time: 1.2,
                                severity: 'red',
                                phonemes_target: ['d', 'eɪ'],
                                phonemes_predicted: ['d', 'aɪ'],
                                phoneme_severities: ['clear', 'red'],
                            },
                        ],
                    },
                ],
            },
            errors: [
                {
                    error_index: 0,
                    word_context: 'desks',
                    target_phoneme: 'k',
                    predicted_phoneme: '<deleted>',
                    start_time: 0.40,
                    end_time: 0.50,
                    severity: 'red',
                },
            ],
            pronunciation_diagnostics: { status: 'available', categories: [] },
        };

        recorder.displayResults(mockResult);
        const compare = vi.spyOn(recorder.disposeTrajectory, 'playContext').mockResolvedValue();

        const diffCard = document.getElementById('syllable-diff-card');
        const deskBtn = Array.from(diffCard.querySelectorAll('button')).find((b) => b.textContent === '/dɛsks/');
        expect(deskBtn).toBeTruthy();
        expect(deskBtn.dataset.severity).toBe('red');
        expect(deskBtn.className).not.toContain('bg-rose-100');

        const clearSyllableBtn = Array.from(diffCard.querySelectorAll('button')).find((b) => b.textContent === '/deɪ/');
        expect(clearSyllableBtn.title).toContain('click a sound to jump');
        expect(clearSyllableBtn.title).not.toMatch(/\d+\.\d+s/);
        const spans = Array.from(deskBtn.querySelectorAll('.analysis-diff-phoneme'));
        expect(spans.map((s) => [s.textContent, s.dataset.phonemeSeverity])).toEqual([
            ['d', 'clear'],
            ['ɛ', 'clear'],
            ['s', 'yellow'],
            ['k', 'red'],
            ['s', 'clear'],
        ]);
        expect(spans[2].className).toContain('bg-amber-200');
        expect(spans[3].className).toContain('bg-rose-200');
        expect(spans[0].className).not.toContain('bg-rose-200');
        expect(spans[4].className).not.toContain('bg-amber-200');

        // Multi-syllable word label prioritizes red over yellow even when yellow comes first
        const thursdayWordBtn = Array.from(diffCard.querySelectorAll('.analysis-diff-word'))
            .find((b) => b.textContent === 'Thursday');
        expect(thursdayWordBtn.dataset.severity).toBe('red');

        // Clicking a highlighted phoneme with an error selects that error index with seekToMoment
        spans[3].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(window.selectError).toHaveBeenCalledWith(0, { seekToMoment: true });

        delete window.selectError;
        compare.mockClear();
        spans[3].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(compare).toHaveBeenCalledWith(
            0.40,
            0.50,
            'desks',
            expect.objectContaining({ target_phoneme: 'k' }),
            { seekToMoment: true },
        );

        compare.mockClear();
        spans[2].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(compare).toHaveBeenCalledWith(
            0.30,
            0.40,
            'desks',
            expect.objectContaining({ target_phoneme: 's', predicted_phoneme: 'θ', is_error_moment: true }),
            { seekToMoment: true },
        );

        compare.mockClear();
        spans[0].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(compare).toHaveBeenCalledWith(
            0.10,
            0.18,
            'desks',
            expect.objectContaining({ target_phoneme: 'd', is_error_moment: false }),
            { seekToMoment: true },
        );
    });

});
