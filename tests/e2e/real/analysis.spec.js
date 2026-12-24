/**
 * Real-backend smoke & invariant tests for the Analysis flow.
 *
 * Feeds a real speech recording through audio preprocessing, the active R6
 * model, prosody/alignment, and the SVG articulatory renderer. Asserts
 * pathway health, duration alignment, finite bounded geometry, and measurable
 * SVG wobble without pinning brittle intermediate representation values.
 *
 * Run: npx playwright test tests/e2e/real/analysis.spec.js --workers=1
 */

const { test, expect } = require('@playwright/test');
const {
    attachRuntimeErrorGuards,
    expectSvgHealthy,
    expectSvgWobblesAcrossDuration,
    openHome,
    waitForAnalysisDone,
} = require('../helpers/app');

const FIXTURE_PATH = 'tests/e2e/fixtures/test-audio.wav';
const FIXTURE_DURATION_SEC = 1.7;
const CORE_CHANNELS = [
    'lip_aperture',
    'tongue_tip_constriction_degree',
    'tongue_body_constriction_degree',
    'glottal_aperture',
];

function silenceWav(durationSec = 1.0, sampleRate = 16000) {
    const samples = Math.round(durationSec * sampleRate);
    const buffer = Buffer.alloc(44 + samples * 2);
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(buffer.length - 8, 4);
    buffer.write('WAVEfmt ', 8);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20);
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * 2, 28);
    buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36);
    buffer.writeUInt32LE(samples * 2, 40);
    return buffer;
}

async function disableMicrophone(page) {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: undefined,
        });
    });
}

async function uploadAudio(page, targetText, fileInput) {
    await page.fill('#target_text', targetText);
    const responsePromise = page.waitForResponse(
        (response) => response.url().includes('/api/analyze') && response.request().method() === 'POST',
        { timeout: 60000 },
    );
    await page.locator('#audio').setInputFiles(fileInput);
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    await waitForAnalysisDone(page, 60000);
    return response;
}

function trajectoryVariance(frames, keys) {
    let maxVar = 0;
    for (const key of keys) {
        const vals = frames.map((f) => Number(f[key])).filter(Number.isFinite);
        if (vals.length < 2) continue;
        const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
        const variance = vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length;
        if (variance > maxVar) maxVar = variance;
    }
    return maxVar;
}

test.describe('Analysis — Real Backend Audio-to-SVG', () => {
    test.describe.configure({ mode: 'serial' });

    test('reveals file upload fallback when microphone API is unavailable', async ({ page }) => {
        const errors = attachRuntimeErrorGuards(page);
        await disableMicrophone(page);
        await openHome(page);

        await expect(page.locator('#browser-error-msg')).toBeVisible();
        await expect(page.locator('#file-upload-section')).toBeVisible();
        await expect(page.locator('#audio')).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('real speech recording drives measurable SVG wobble for the expected duration', async ({ page }) => {
        const errors = attachRuntimeErrorGuards(page);
        await disableMicrophone(page);
        await openHome(page);
        const response = await uploadAudio(page, 'The weather is very hot today.', FIXTURE_PATH);
        const payload = await response.json();

        await expect(page.locator('#feedback-container')).not.toBeEmpty();
        await expect(page.locator('#progress-container')).toBeHidden();
        await expect(page.locator('#analysis-record-new')).toBeVisible();
        await expect(page.locator('#articulatory-section')).toHaveCount(0);

        expect(payload.ssl_trajectory?.frames?.length, 'Expected real R6 trajectory frames').toBeGreaterThan(10);
        const { frames, frame_rate: frameRate } = payload.ssl_trajectory;
        const actualDurationSec = frames.length / frameRate;
        expect(Math.abs(actualDurationSec - FIXTURE_DURATION_SEC)).toBeLessThanOrEqual(0.55);

        for (const frame of frames) {
            for (const [k, v] of Object.entries(frame)) {
                if (v === null || v === undefined) continue;
                expect(Number.isFinite(v), `non-finite ${k}`).toBe(true);
                expect(v, `${k} below 0`).toBeGreaterThanOrEqual(0);
                expect(v, `${k} above 1`).toBeLessThanOrEqual(1);
            }
        }
        expect(trajectoryVariance(frames, CORE_CHANNELS)).toBeGreaterThan(1e-4);

        await expectSvgWobblesAcrossDuration(page, {
            prefix: 'analysis-estimate',
            scrubSelector: '#tab-panel-analysis .analysis-frame-slider input[type="range"]',
            expectedDurationSec: FIXTURE_DURATION_SEC,
            actualDurationSec,
            durationToleranceSec: 0.55,
            minUniqueTonguePoses: 3,
        });

        const stored = await page.evaluate(() => window.currentErrors?.length || 0);
        expect(stored).toBe(payload.errors?.length || 0);
        expect(errors).toEqual([]);
    });

    test('silence control completes cleanly with finite SVG geometry', async ({ page }) => {
        const errors = attachRuntimeErrorGuards(page);
        await disableMicrophone(page);
        await openHome(page);
        const response = await uploadAudio(page, 'Hello world.', {
            name: 'silence.wav',
            mimeType: 'audio/wav',
            buffer: silenceWav(1.0),
        });
        const payload = await response.json();

        await expect(page.locator('#feedback-container')).not.toBeEmpty();
        if (payload.ssl_trajectory?.frames?.length) {
            await expectSvgHealthy(page, 'analysis-estimate');
            const tongueD = await page.locator('#analysis-estimate-tongue').getAttribute('d');
            expect(tongueD).not.toMatch(/NaN|Infinity/);
        }
        expect(errors).toEqual([]);
    });
});
