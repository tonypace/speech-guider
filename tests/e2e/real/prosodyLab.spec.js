/**
 * Real-backend E2E test for Prosody Lab using a real speech recording injected
 * via Chromium's fake audio capture device.
 *
 * Run: npx playwright test tests/e2e/real/prosodyLab.spec.js --workers=1
 */

const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { attachRuntimeErrorGuards, openHome, switchToTab } = require('../helpers/app');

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

test.describe('Prosody Lab — Real Backend Audio Flow', () => {
    test.describe.configure({ mode: 'serial' });

    test('records real speech, runs Praat analysis, and renders finite SVG plots', async ({ page }) => {
        const errors = attachRuntimeErrorGuards(page);
        await openHome(page);
        await switchToTab(page, 'prosody');

        const btn = page.locator('#prosody-record-btn');
        await expect(btn).toBeEnabled();

        const analyzePromise = page.waitForResponse(
            (resp) => resp.url().includes('/api/prosody-lab/analyze') && resp.request().method() === 'POST',
            { timeout: 60000 },
        );
        await btn.click();
        await expect(btn).toHaveClass(/recording/);
        await page.waitForTimeout(1800);
        await btn.click({ force: true });

        const resp = await analyzePromise;
        expect(resp.status()).toBe(200);
        const payload = await resp.json();

        expect(payload.summary.duration_seconds).toBeGreaterThanOrEqual(1.0);
        expect(payload.summary.duration_seconds).toBeLessThanOrEqual(3.5);
        expect(payload.pitch_track.length).toBeGreaterThan(10);

        const tetherSvg = page.locator('#prosody-tether-stage svg');
        await expect(tetherSvg).toBeVisible();
        const markup = await tetherSvg.evaluate((el) => el.outerHTML);
        expect(markup).not.toMatch(/NaN|Infinity/);
        expect(await tetherSvg.locator('path, rect, circle').count()).toBeGreaterThan(5);

        await page.locator('#prosody-view-tab-live').click();
        await expect(page.locator('#prosody-flow-stage svg')).toBeVisible();
        expect(errors).toEqual([]);
    });
});
