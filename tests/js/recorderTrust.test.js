import { describe, expect, it } from 'vitest';
import { IntercomRecorder } from '../../static/js/recorder.js';

describe('analysis text rendering', () => {
    it('renders hostile word context and diagnostics as text without injecting HTML', () => {
        document.body.innerHTML = '<div id="feedback-container"></div>';
        const recorder = new IntercomRecorder();
        recorder.displayResults({
            success: true,
            feedback: '<strong>Pronunciation:</strong> ok',
            alignment: {
                words: [{ word: '<img src=x onerror=alert(1)>', start_time: 0, end_time: 0.4, syllables: [] }],
            },
            errors: [{
                word_context: '<img src=x onerror=alert(1)>', target_phoneme: 'p', predicted_phoneme: 'b',
            }],
            pronunciation_diagnostics: {
                status: 'available',
                categories: [{
                    id: 'coda',
                    title: 'Word endings',
                    contrast: '/p/',
                    status: 'watch',
                    summary: '<img src=y onerror=alert(1)>',
                    flagged_words: [{ word: '<svg onload=alert(1)>', target_phoneme: 'p', start_time: 0, end_time: 0.4 }],
                }],
            },
        });
        expect(document.querySelector('#feedback-container img')).toBeNull();
        expect(document.querySelector('#pronunciation-diagnostics-grid svg')).toBeNull();
        expect(document.getElementById('syllable-diff-card').textContent).toContain('<img src=x onerror=alert(1)>');
        expect(window.currentErrors).toHaveLength(1);
        recorder.destroy();
    });
});

it('keeps partial feedback and escapes model failure diagnostics', () => {
    document.body.innerHTML = '<div id="feedback-container"></div>';
    const recorder = new IntercomRecorder();
    recorder.displayResults({ success: false, status: 'partial', feedback: 'Prosody retained', ssl_warning: '<img src=x> missing weights' });
    expect(document.querySelector('[role="alert"]').textContent).toContain('<img src=x>');
    expect(document.querySelector('#feedback-container img')).toBeNull();
    expect(document.querySelector('#feedback-container').textContent).toContain('Prosody retained');
    recorder.destroy();
});
