/**
 * Real-backend E2E test for Comparison Lab using a real speech recording
 * injected via Chromium's fake audio capture device.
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

const FIXTURE_ABS = path.resolve(__dirname, '../fixtures/test-audio.wav');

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

test.describe('Comparison Lab — Real Backend Audio-to-SVG', () => {
    test.describe.configure({ mode: 'serial' });

    test('generates reference (if TTS installed) and records real student take with SVG wobble', async ({ page }) => {
        const errors = attachRuntimeErrorGuards(page);
        await openHome(page);
        await switchToTab(page, 'comparison');

        await page.locator('#comparison-target-text').fill('The weather is very hot today.');
        const refPromise = page.waitForResponse(
            (resp) => resp.url().includes('/api/reference-animation') && resp.request().method() === 'POST',
            { timeout: 60000 },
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
        expect(refPayload.frames.length).toBeGreaterThan(10);
        await expectSvgWobblesAcrossDuration(page, {
            prefix: 'comparison-reference',
            scrubSelector: '#comparison-ref-scrub',
            expectedDurationSec: refPayload.audio_duration_seconds,
            actualDurationSec: refPayload.frames.length / refPayload.frame_rate,
            durationToleranceSec: 0.75,
            minUniqueTonguePoses: 3,
        });

        const recordBtn = page.locator('#comparison-record-btn');
        await expect(recordBtn).toBeEnabled();
        const stuPromise = page.waitForResponse(
            (resp) => resp.url().includes('/api/analyze') && resp.request().method() === 'POST',
            { timeout: 60000 },
        );
        await recordBtn.click();
        await page.waitForTimeout(1800);
        await recordBtn.click({ force: true });

        const stuResp = await stuPromise;
        expect(stuResp.status()).toBe(200);
        const stuPayload = await stuResp.json();
        await expect(page.locator('#comparison-student-status')).toContainText(/ready/i);
        const stuFrames = stuPayload.ssl_trajectory?.frames || [];
        expect(stuFrames.length).toBeGreaterThan(10);

        await expectSvgWobblesAcrossDuration(page, {
            prefix: 'comparison-student',
            scrubSelector: '#comparison-student-scrub',
            expectedDurationSec: 1.8,
            actualDurationSec: stuFrames.length / stuPayload.ssl_trajectory.frame_rate,
            durationToleranceSec: 0.9,
            minUniqueTonguePoses: 3,
        });

        expect(errors).toEqual([]);
    });
});
