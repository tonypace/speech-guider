/**
 * Real-backend E2E test for Comparison Lab using a real OmniVoice speech
 * recording injected via Chromium's fake audio capture device.
 *
 * Run: npx playwright test tests/e2e/real/comparison.spec.js --workers=1
 */

const path = require('node:path');
const { test, expect } = require('@playwright/test');
const {
    attachRuntimeErrorGuards,
    expectSvgWobblesAcrossDuration,
    openHome,
    switchToTab,
} = require('../helpers/app');

const FIXTURE_ABS = path.resolve(__dirname, '../fixtures/speech-sample.wav');
const SPEECH_TEXT = 'This Thursday, Ruth will drive the red van past six wet desks.';

test.use({
    permissions: ['microphone'],
    launchOptions: {
        args: [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            `--use-file-for-fake-audio-capture=${FIXTURE_ABS}`,
        ],
    },
});

test.describe('Comparison Lab — Real Backend Audio-to-SVG Drift Guards', () => {
    test.describe.configure({ mode: 'serial' });

    test('generates reference and records real student take with smooth SVG motion envelopes', async ({ page }, testInfo) => {
        const errors = attachRuntimeErrorGuards(page);
        await openHome(page);
        await switchToTab(page, 'comparison');

        await page.locator('#comparison-target-text').fill(SPEECH_TEXT);
        const refPromise = page.waitForResponse(
            (resp) => resp.url().includes('/api/reference-animation') && resp.request().method() === 'POST',
            { timeout: 90000 },
        );
        await page.locator('#comparison-generate').click();
        const refResp = await refPromise;

        if (refResp.status() !== 200) {
            await expect(page.locator('#comparison-ref-status')).toContainText(/error|failed|unavailable/i);
            expect(errors).toEqual([]);
            test.skip(true, `OmniVoice reference TTS unavailable in this environment (HTTP ${refResp.status()}).`);
            return;
        }

        const refPayload = await refResp.json();
        await expect(page.locator('#comparison-ref-status')).toContainText(/ready/i);
        expect(refPayload.frames.length).toBeGreaterThan(50);
        const refMetrics = await expectSvgWobblesAcrossDuration(page, {
            prefix: 'comparison-reference',
            scrubSelector: '#comparison-ref-scrub',
            expectedDurationSec: refPayload.audio_duration_seconds,
            actualDurationSec: refPayload.frames.length / refPayload.frame_rate,
            durationToleranceSec: 0.75,
            sampleCount: 12,
            minUniqueTonguePoses: 5,
            minTongueSpanPx: 12,
            minJawSpanPx: 3,
        });

        const recordBtn = page.locator('#comparison-record-btn');
        await expect(recordBtn).toBeEnabled();
        const stuPromise = page.waitForResponse(
            (resp) => resp.url().includes('/api/analyze') && resp.request().method() === 'POST',
            { timeout: 90000 },
        );
        await recordBtn.click();
        await page.waitForTimeout(5300);
        await recordBtn.click({ force: true });

        const stuResp = await stuPromise;
        expect(stuResp.status()).toBe(200);
        const stuPayload = await stuResp.json();
        await expect(page.locator('#comparison-student-status')).toContainText(/ready/i);
        const stuFrames = stuPayload.ssl_trajectory?.frames || [];
        expect(stuFrames.length).toBeGreaterThan(100);

        const stuMetrics = await expectSvgWobblesAcrossDuration(page, {
            prefix: 'comparison-student',
            scrubSelector: '#comparison-student-scrub',
            expectedDurationSec: 5.3,
            actualDurationSec: stuFrames.length / stuPayload.ssl_trajectory.frame_rate,
            durationToleranceSec: 1.5,
            sampleCount: 12,
            minUniqueTonguePoses: 5,
            minTongueSpanPx: 12,
            minJawSpanPx: 3,
        });

        testInfo.annotations.push({
            type: 'metrics',
            description: `refTonguePx=${refMetrics.tongueSpanPx.toFixed(1)} refJawPx=${refMetrics.jawSpanPx.toFixed(1)} stuTonguePx=${stuMetrics.tongueSpanPx.toFixed(1)} stuJawPx=${stuMetrics.jawSpanPx.toFixed(1)}`,
        });
        expect(errors).toEqual([]);
    });
});
