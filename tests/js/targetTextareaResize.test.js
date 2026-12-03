import { afterEach, describe, expect, it, vi } from 'vitest';
import { autoResizeTextarea, bindTargetSentenceSync } from '../../static/js/app.js';

describe('target sentence textarea auto-resize', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        document.body.innerHTML = '';
    });

    it('adds top and bottom border widths to scrollHeight and switches overflow at the viewport cap', () => {
        const textarea = document.createElement('textarea');
        document.body.appendChild(textarea);

        let currentScrollHeight = 140;
        Object.defineProperty(textarea, 'scrollHeight', {
            configurable: true,
            get: () => currentScrollHeight,
        });
        vi.spyOn(window, 'getComputedStyle').mockReturnValue({
            borderTopWidth: '2px',
            borderBottomWidth: '2px',
        });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

        autoResizeTextarea(textarea);
        expect(textarea.style.height).toBe('144px');
        expect(textarea.style.overflowY).toBe('hidden');

        currentScrollHeight = 620;
        autoResizeTextarea(textarea);
        expect(textarea.style.height).toBe('400px');
        expect(textarea.style.overflowY).toBe('auto');
    });

    it('resizes when width changes, window resizes, tab changes, or input panel toggles', () => {
        document.body.innerHTML = `
            <details id="analysis-input-panel" open>
                <textarea id="target_text">Quick sentence</textarea>
            </details>
            <textarea id="comparison-target-text">Quick sentence</textarea>
        `;
        const target = document.getElementById('target_text');
        const panel = document.getElementById('analysis-input-panel');

        let width = 800;
        let scrollH = 120;
        Object.defineProperty(target, 'clientWidth', { configurable: true, get: () => width });
        Object.defineProperty(target, 'scrollHeight', { configurable: true, get: () => scrollH });
        vi.spyOn(window, 'getComputedStyle').mockReturnValue({
            borderTopWidth: '1px',
            borderBottomWidth: '1px',
        });
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });

        const observers = new Map();
        class FakeResizeObserver {
            constructor(cb) {
                this.cb = cb;
            }
            observe(el) {
                observers.set(el, this.cb);
            }
        }
        vi.stubGlobal('ResizeObserver', FakeResizeObserver);

        bindTargetSentenceSync();
        expect(target.style.height).toBe('122px');

        // Height-only ResizeObserver firing must not override manual vertical resize
        target.style.height = '220px';
        scrollH = 150;
        observers.get(target)?.();
        expect(target.style.height).toBe('220px');

        // Width change recalculates height cleanly
        width = 640;
        observers.get(target)?.();
        expect(target.style.height).toBe('152px');

        // Window resize, panel toggle, and tab change also trigger recalculation
        scrollH = 180;
        window.dispatchEvent(new Event('resize'));
        expect(target.style.height).toBe('182px');

        scrollH = 195;
        panel.dispatchEvent(new Event('toggle'));
        expect(target.style.height).toBe('197px');

        scrollH = 210;
        window.dispatchEvent(new CustomEvent('speechguider:tabchange', { detail: 'analysis' }));
        expect(target.style.height).toBe('212px');
    });
});
