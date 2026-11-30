/**
 * Mocked API tests for the analysis flow.
 *
 * Uses window.__testAnalyze__ to bypass recorder/audio processing and
 * directly exercise the displayResults pipeline.
 *
 * Run: npx playwright test tests/e2e/mocked/analysis.spec.js
 */

const { test, expect } = require('@playwright/test');
const { openHome, expectSvgHealthy } = require('../helpers/app');
const { mockAnalyze, mockSelectError, cannedAnalyzeResponse } = require('../helpers/mockApi');

function syntheticWav(duration, frequency = 220) {
    const rate = 16000;
    const count = Math.round(rate * duration);
    const buffer = Buffer.alloc(44 + count * 2);
    buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
    buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36); buffer.writeUInt32LE(count * 2, 40);
    for (let index = 0; index < count; index++) buffer.writeInt16LE(Math.round(3000 * Math.sin(2 * Math.PI * frequency * index / rate)), 44 + index * 2);
    return buffer;
}

/**
 * Trigger the displayResults pipeline directly using the test helper.
 * Uses the pre-mocked API responses via mockSelectError.
 */
async function triggerAnalysis(page, targetText, mockResult) {
    await mockAnalyze(page, mockResult || {});
    await page.evaluate(
        ([text, result]) => window.__testAnalyze__(text, result),
        [targetText, mockResult || cannedAnalyzeResponse],
    );
}

test.describe('Analysis — Mocked API Flow', () => {

    test.beforeEach(async ({ page }) => {
        await openHome(page);
        await mockAnalyze(page);
        await mockSelectError(page);
    });

    test('mocked analyze shows progress and populates feedback', async ({ page }) => {
        await triggerAnalysis(page, 'The weather is very hot today.', cannedAnalyzeResponse);

        await page.waitForFunction(() => {
            const el = document.getElementById('feedback-container');
            return el && el.children.length > 0;
        }, { timeout: 10000 });

        await expect(page.locator('#feedback-container')).not.toBeEmpty();
    });

    test('clicking a sound illustration toggles its animation', async ({ page }) => {
        await triggerAnalysis(page, 'The weather is very hot today.', cannedAnalyzeResponse);
        const surface = page.locator('#svg-articulatory-left');
        await surface.click();
        await expect.poll(() => page.evaluate(() => window.svgLeftRenderer.isRunning)).toBe(true);
        await surface.click();
        await expect.poll(() => page.evaluate(() => window.svgLeftRenderer.isRunning)).toBe(false);
        await surface.press('Space');
        await expect.poll(() => page.evaluate(() => window.svgLeftRenderer.isRunning)).toBe(true);
    });

    test('keeps bilabial closure clearly ahead of the teeth and labiodental contact retracted', async ({ page }) => {
        await page.setViewportSize({ width: 1100, height: 650 });
        await page.evaluate(async () => {
            const { SvgArticulatoryRenderer } = await import('/static/js/svg_articulatory_renderer.js');
            const panel = document.createElement('section');
            panel.id = 'lip-geometry-preview';
            Object.assign(panel.style, { position: 'fixed', inset: '0', background: 'white', zIndex: '100', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '20px', padding: '24px' });
            document.body.append(panel);
            for (const [name, retraction] of [['Lips together', 0], ['Lip to teeth', 1]]) {
                const figure = document.createElement('figure');
                const caption = document.createElement('figcaption'); caption.textContent = name;
                const mouth = document.createElement('div'); mouth.id = retraction ? 'labiodental-probe' : 'bilabial-probe';
                figure.append(caption, mouth); panel.append(figure);
                const renderer = new SvgArticulatoryRenderer(mouth, { prefix: mouth.id });
                renderer.mount();renderer.setState({ lip_aperture: 0, lip_protrusion: .5, labiodental_retraction: retraction });
            }
        });
        const lip = await page.locator('#bilabial-probe-upper-lip-contact-glow').boundingBox();
        const tooth = await page.locator('#bilabial-probe-upper-teeth').boundingBox();
        expect(lip.x + lip.width).toBeLessThan(tooth.x - 10);
        await expect(page.locator('#labiodental-probe-lower-face')).toHaveAttribute('d', /^M 49 /);
        await expect(page.locator('#labiodental-probe-upper-lip-contact-glow')).toHaveAttribute('opacity', '0');
        await page.locator('#lip-geometry-preview').screenshot({ path: 'test-results/lip-contact-separation.png' });
    });

    test('reviews an error in Analysis with two synchronized mouths and one audible voice', async ({ page }) => {
        await page.setViewportSize({ width: 1280, height: 900 });
        const spans = [[0, .2], [.2, .6], [.6, .8], [.8, 1.3], [1.31, 1.7], [2.2, 2.5]];
        const words = ['I', 'walk', 'to', 'work', 'now', 'Next'];
        const alignment = scale => ({ total_duration: 2.6 * scale, words: words.map((word, index) => ({
            word, start_time: spans[index][0] * scale, end_time: spans[index][1] * scale,
            syllables: [{ start_time: spans[index][0] * scale, end_time: spans[index][1] * scale, severity: index === 3 ? 'red' : 'clear', phonemes_target: [index === 3 ? 'k' : 'a'], phonemes_predicted: ['a'] }],
            phonemes: index === 3 ? [{ phoneme: 'k', start_time: scale === 1 ? 1.1 : .72, end_time: 1.3 * scale }] : [],
        })) });
        const frame = { lip_aperture: .25, lip_protrusion: .5, tongue_tip_constriction_location: .2, tongue_tip_constriction_degree: 1, tongue_body_constriction_location: .6, tongue_body_constriction_degree: .7, velic_aperture: 0, glottal_aperture: .8, lateral_tongue_drop: 0 };
        await page.evaluate(() => {
            const NativeContext = window.AudioContext;
            window.AudioContext = class extends NativeContext {
                constructor(...args) { super(...args); window.reviewContext = this; window.reviewGains = []; }
                createGain() { const gain = super.createGain(); window.reviewGains.push(gain); return gain; }
            };
        });
        let legacyErrorCalls = 0;
        await page.route('**/api/select-error', route => { legacyErrorCalls++; return route.fallback(); });
        let references = 0;
        let releaseReference;
        const referenceGate = new Promise(resolve => { releaseReference = resolve; });
        await page.route('**/api/reference-animation', async route => {
            references++;
            expect(route.request().postDataJSON().target_text).toBe('I walk to work now. Next.');
            expect(route.request().postDataJSON().include_alignment).toBe(true);
            await referenceGate;
            await route.fulfill({ json: { audio_base64: syntheticWav(1.56, 330).toString('base64'), audio_format: 'wav', alignment: alignment(.6), frame_rate: 50,
                frames: Array.from({ length: 80 }, (_, index) => ({ ...frame, tongue_body_constriction_degree: index >= 36 && index < 40 ? 0 : .7 })) } });
        });
        const result = { ...cannedAnalyzeResponse, target_text: 'I walk to work now. Next.', alignment: alignment(1),
            ssl_trajectory: { frame_rate: 50, frames: Array.from({ length: 130 }, () => frame) },
            errors: [{ start_time: 1.1, end_time: 1.3, target_phoneme: 'k', predicted_phoneme: '<deleted>', word_context: 'work' }] };
        await page.evaluate(([result, bytes]) => window.recorder.displayResults(result, new Blob([new Uint8Array(bytes)], { type: 'audio/wav' })), [result, [...syntheticWav(2.6)]]);
        await expect.poll(() => page.locator('#syllable-diff-card').evaluate(element => Math.abs(element.getBoundingClientRect().top))).toBeLessThan(50);
        await expect(page.locator('#syllable-diff-card [data-dev-export-tab="analysis"]')).toBeVisible();
        await page.locator('#syllable-diff-card [data-dev-export-tab="analysis"]').click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await page.locator('.analysis-diff-word', { hasText: /^work$/ }).click();
        const audio = page.locator('#analysis-review [data-playback] audio').first();
        await expect(page.locator('#analysis-review audio')).toHaveCount(1);
        await expect(page.locator('[data-review-status]')).toContainText('Preparing');
        expect(await audio.evaluate(async element => {
            const start = element.currentTime;
            await new Promise(resolve => setTimeout(resolve, 150));
            return element.paused && element.currentTime === start;
        })).toBe(true);
        releaseReference();
        await expect.poll(() => audio.evaluate(element => element.paused)).toBe(false);
        const workSource = await audio.getAttribute('src');
        await expect(page.locator('[data-review-context]')).toHaveText('walk to work now');
        await expect(page.locator('#tab-panel-comparison')).toBeHidden();
        await expect(page.locator('#analysis-input-panel')).not.toHaveAttribute('open');
        await page.locator('[data-reference-tract]').click();
        await expect.poll(() => audio.evaluate(element => element.paused)).toBe(true);

        await page.locator('[data-review-voice="reference"]').click();
        expect(await audio.evaluate(element => element.muted)).toBe(false);
        await expect.poll(() => page.evaluate(() => window.recorder.getTelemetrySnapshot().comparison.pending)).toBe(false);
        const workReferenceSource = await audio.getAttribute('src');
        expect(workReferenceSource).not.toBe(workSource);
        expect(await page.evaluate(() => window.reviewContext)).toBeUndefined();
        await page.locator('[data-review-play]').click();
        await page.evaluate(() => {
            const context = new AudioContext();
            const source = context.createMediaElementSource(document.querySelector('#analysis-review audio'));
            window.referenceAnalyser = context.createAnalyser();
            source.connect(window.referenceAnalyser);
            const sink = context.createGain(); sink.gain.value = 0;
            window.referenceAnalyser.connect(sink); sink.connect(context.destination);
        });
        const rms = analyser => page.evaluate(key => {
            const samples = new Float32Array(window[key].fftSize);
            window[key].getFloatTimeDomainData(samples);
            return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
        }, analyser);
        await expect.poll(() => rms('referenceAnalyser')).toBeGreaterThan(.01);

        const peak = await page.evaluate(() => {
            const analyser = window.referenceAnalyser;
            const spectrum = new Float32Array(analyser.frequencyBinCount);
            analyser.getFloatFrequencyData(spectrum);
            let best = 0;
            for (let index = 15; index < 80; index++) if (spectrum[index] > spectrum[best]) best = index;
            return best * window.reviewContext.sampleRate / analyser.fftSize;
        });
        expect(Math.abs(peak - 330)).toBeLessThan(30);
        await page.locator('[data-reference-tract]').click();
        await audio.evaluate(element => { element.currentTime = 1.15 - .16; });
        await expect(page.locator('.analysis-estimate-panel')).toHaveClass(/review-error-moment/);
        const diffBox = await page.locator('#syllable-diff-card').boundingBox();
        const mouthBox = await page.locator('[data-tract]').boundingBox();
        expect(mouthBox.x).toBeGreaterThan(diffBox.x + diffBox.width);
        expect(mouthBox.width).toBeGreaterThan(200);
        await page.locator('#analysis-review').screenshot({ path: 'test-results/analysis-mouths-across.png' });
        await page.locator('.analysis-diff-word', { hasText: /^now$/ }).click();
        await expect.poll(() => audio.evaluate(element => element.paused)).toBe(false);
        expect(references).toBe(1);
        await page.locator('.analysis-diff-word', { hasText: /^work$/ }).click();
        await expect(audio).toHaveAttribute('src', workReferenceSource);
        await page.locator('#analysis-record-new').click();
        await expect(page.locator('#analysis-input-panel')).toHaveAttribute('open');
        expect(await page.evaluate(() => window.recorder.isRecording)).toBe(false);
        await expect.poll(() => audio.evaluate(element => element.paused)).toBe(true);
        await expect(page.locator('#analysis-review output')).toContainText('0.000 s');
        await page.locator('[data-review-voice="silent"]').click();
        await expect.poll(() => audio.evaluate(element => element.paused)).toBe(false);
        expect(await audio.evaluate(element => element.muted)).toBe(true);
        expect(await page.evaluate(() => window.recorder.getTelemetrySnapshot().comparison.playback_engine)).toBe('native_mono');
        await expect(page.locator('[data-review-context]')).toHaveText('I walk to work now Next');
        await expect(page.locator('#analysis-review output')).not.toContainText('0.000 s');
        await page.locator('#error-list button').first().click();
        await expect(page.locator('[data-review-context]')).toHaveText('walk to work now');
        expect(legacyErrorCalls).toBe(0);
        for (const width of [1024, 768, 390]) {
            await page.setViewportSize({ width, height: 900 });
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        }
    });

    test('mocked response populates error list', async ({ page }) => {
        await triggerAnalysis(page, 'The weather is very hot today.', cannedAnalyzeResponse);

        await page.waitForFunction(() => {
            const el = document.getElementById('error-list');
            return el && el.children.length > 0;
        }, { timeout: 10000 });

        const buttons = page.locator('#error-list button');
        await expect(buttons).toHaveCount(2);
    });

    test('clicking mocked error updates articulatory panels', async ({ page }) => {
        await triggerAnalysis(page, 'The weather is very hot today.', cannedAnalyzeResponse);

        await page.waitForFunction(() => {
            const el = document.getElementById('error-list');
            return el && el.children.length > 0;
        }, { timeout: 10000 });

        await expect(page.locator('#articulatory-section')).toBeVisible();

        // Call window.selectError directly to bypass button click timing issues
        await page.evaluate(() => {
            if (typeof window.selectError === 'function') {
                window.selectError(0);
            }
        });
        await page.waitForTimeout(1000);

        await expect(page.locator('#left-phoneme')).not.toHaveText('-');
        await expect(page.locator('#right-phoneme')).not.toHaveText('-');
    });

    test('clicking mocked error mounts left/right SVG renderers', async ({ page }) => {
        await triggerAnalysis(page, 'The weather is very hot today.', cannedAnalyzeResponse);

        await page.waitForFunction(() => {
            const el = document.getElementById('error-list');
            return el && el.children.length > 0;
        }, { timeout: 10000 });

        await page.evaluate(() => {
            if (typeof window.selectError === 'function') {
                window.selectError(0);
            }
        });
        await page.waitForTimeout(1000);

        await expect(page.locator('#svg-articulatory-left svg')).toBeAttached();
        await expect(page.locator('#svg-articulatory-right svg')).toBeAttached();
    });

    test('mocked analyze handles zero-error response gracefully', async ({ page }) => {
        const zeroErrorResponse = { ...cannedAnalyzeResponse, errors: [], feedback: '<p>Perfect pronunciation!</p>' };
        await triggerAnalysis(page, 'Hello world.', zeroErrorResponse);

        await page.waitForFunction(() => {
            const el = document.getElementById('feedback-container');
            return el && el.children.length > 0;
        }, { timeout: 10000 });

        await expect(page.locator('#feedback-container')).not.toBeEmpty();
        await expect(page.locator('#error-list')).toBeEmpty();
    });

    test('mocked analyze handles backend failure gracefully', async ({ page }) => {
        await triggerAnalysis(page, 'The weather is very hot today.', cannedAnalyzeResponse);
        await page.evaluate(() => window.recorder.displayResults({ success: false, error: 'Analysis unavailable' }));

        await expect(page.locator('body')).toBeVisible();
        await expect(page.locator('#analysis-alert')).toHaveText('Analysis unavailable');
        await page.locator('#analysis-input-panel > summary').click();
        await expect(page.locator('#analyze-form')).toBeVisible();
    });

    test('mocked trajectory renders visible non-collapsed articulatory SVG', async ({ page }) => {
        const trajectoryResponse = {
            ...cannedAnalyzeResponse,
            ssl_trajectory: {
                frame_rate: 50,
                frame_count: 2,
                frames: [
                    {
                        lip_aperture: 0.25,
                        lip_protrusion: 0.71,
                        tongue_tip_constriction_location: 0.2,
                        tongue_tip_constriction_degree: 0.4,
                        lateral_tongue_drop: 0,
                        velic_aperture: 0,
                        tongue_body_constriction_location: 0.7,
                        tongue_body_constriction_degree: 0.6,
                        glottal_aperture: 0.1,
                    },
                    {
                        lip_aperture: 0.75,
                        lip_protrusion: 0.3,
                        tongue_tip_constriction_location: 0.5,
                        tongue_tip_constriction_degree: 0.2,
                        lateral_tongue_drop: 0.1,
                        velic_aperture: 0.2,
                        tongue_body_constriction_location: 0.5,
                        tongue_body_constriction_degree: 0.4,
                        glottal_aperture: 0.2,
                    },
                ],
            },
        };
        await triggerAnalysis(page, 'The weather is very hot today.', trajectoryResponse);

        const svg = page.locator('#analysis-estimate-mouth-svg');
        await expect(svg).toBeVisible();
        await expectSvgHealthy(page, 'analysis-estimate');
        const box = await svg.boundingBox();
        expect(box).not.toBeNull();
        expect(box.width).toBeGreaterThanOrEqual(200);
        expect(box.height).toBeGreaterThanOrEqual(200);
    });

});
