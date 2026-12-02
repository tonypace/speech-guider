/**
 * Real-backend smoke tests for the analysis flow.
 *
 * These tests verify the app handles a real audio upload and analysis
 * end-to-end. They pass whether or not pronunciation errors are detected —
 * their job is to catch wiring and rendering regressions, not to validate
 * phonetic correctness.
 *
 * Run: npx playwright test tests/e2e/real/analysis.spec.js
 */

const { test, expect } = require('@playwright/test');
const { openHome, waitForAnalysisDone, expectSvgHealthy } = require('../helpers/app');

const FIXTURE_PATH = 'tests/e2e/fixtures/test-audio.wav';

async function disableMicrophone(page) {
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'mediaDevices', {
            configurable: true,
            value: undefined,
        });
    });
}

async function uploadFixtureAudio(page, targetText) {
    await page.fill('#target_text', targetText);
    const responsePromise = page.waitForResponse(
        (response) => response.url().includes('/api/analyze') && response.request().method() === 'POST',
        { timeout: 60000 },
    );
    await page.locator('#audio').setInputFiles(FIXTURE_PATH);
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    await waitForAnalysisDone(page, 60000);
    return response;
}

test.describe('Analysis — Real Backend Smoke', () => {
    test.describe.configure({ mode: 'serial' });

    test('reveals file upload fallback when microphone API is unavailable', async ({ page }) => {
        await disableMicrophone(page);
        await openHome(page);

        await expect(page.locator('#browser-error-msg')).toBeVisible();
        await expect(page.locator('#file-upload-section')).toBeVisible();
        await expect(page.locator('#audio')).toBeVisible();
    });

    test('submits real analysis via #audio upload and renders feedback without crashing', async ({ page }) => {
        await disableMicrophone(page);
        await openHome(page);
        const response = await uploadFixtureAudio(page, 'The weather is very hot today.');
        const payload = await response.json();

        await expect(page.locator('#feedback-container')).not.toBeEmpty();
        await expect(page.locator('#progress-container')).toBeHidden();
        await expect(page.locator('#analyze-form')).toBeVisible();

        if (payload.ssl_trajectory?.frames?.length) {
            const svg = page.locator('#analysis-estimate-mouth-svg');
            await expect(svg).toBeVisible();
            await expectSvgHealthy(page, 'analysis-estimate');
            const box = await svg.boundingBox();
            expect(box).not.toBeNull();
            expect(box.width).toBeGreaterThanOrEqual(200);
            expect(box.height).toBeGreaterThanOrEqual(200);
        }
    });

    test('analysis passes even when no pronunciation errors are detected', async ({ page }) => {
        await disableMicrophone(page);
        await openHome(page);
        await uploadFixtureAudio(page, 'Hello world.');

        await expect(page.locator('#feedback-container')).not.toBeEmpty();
        await expect(page.locator('#analyze-form')).toBeVisible();
    });

    test('if errors exist, legacy articulatory-section stays absent while currentErrors is populated', async ({ page }) => {
        await disableMicrophone(page);
        await openHome(page);
        const response = await uploadFixtureAudio(page, 'The weather is very hot today.');
        const payload = await response.json();

        await expect(page.locator('#articulatory-section')).toHaveCount(0);
        const stored = await page.evaluate(() => window.currentErrors?.length || 0);
        expect(stored).toBe(payload.errors?.length || 0);
    });

});
