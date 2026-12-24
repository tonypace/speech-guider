/**
 * Real-backend E2E test for Prosody Lab using a real OmniVoice speech recording
 * injected via Chromium's fake audio capture device, verifying wide drift envelopes.
 *
 * Run: npx playwright test tests/e2e/real/prosodyLab.spec.js --workers=1
 */

const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { attachRuntimeErrorGuards, openHome, switchToTab } = require('../helpers/app');

const FIXTURE_ABS = path.resolve(__dirname, '../fixtures/speech-sample.wav');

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

test.describe('Prosody Lab — Real Backend Drift Guards', () => {
    test.describe.configure({ mode: 'serial' });

    test('records real speech, satisfies prosody envelopes, and renders finite SVG plots', async ({ page }, testInfo) => {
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
        await page.waitForTimeout(5300);
        await btn.click({ force: true });

        const resp = await analyzePromise;
        expect(resp.status()).toBe(200);
        const payload = await resp.json();
        const s = payload.summary;

        // Wide drift envelopes around speech-sample.wav baseline (dur=5.16s, 13 syll, F0=212Hz, range=8.6st, nPVI=59.6, sc=0.51)
        expect(s.duration_seconds).toBeGreaterThanOrEqual(3.8);
        expect(s.duration_seconds).toBeLessThanOrEqual(7.2);
        expect(s.syllable_count).toBeGreaterThanOrEqual(8);
        expect(s.syllable_count).toBeLessThanOrEqual(19);
        expect(s.mean_f0_hz).toBeGreaterThanOrEqual(150);
        expect(s.mean_f0_hz).toBeLessThanOrEqual(280);
        expect(s.pitch_range_st).toBeGreaterThanOrEqual(2.5);
        expect(s.pitch_range_st).toBeLessThanOrEqual(22.0);
        expect(s.npvi).toBeGreaterThanOrEqual(20);
        expect(s.npvi).toBeLessThanOrEqual(110);
        expect(s.stress_contrast).toBeGreaterThanOrEqual(0.10);
        expect(s.stress_contrast).toBeLessThanOrEqual(1.0);
        expect(s.speech_rate).toBeGreaterThanOrEqual(1.4);
        expect(s.speech_rate).toBeLessThanOrEqual(6.5);
        expect(payload.pitch_track.length).toBeGreaterThan(80);

        const tetherSvg = page.locator('#prosody-tether-stage svg');
        await expect(tetherSvg).toBeVisible();
        const markup = await tetherSvg.evaluate((el) => el.outerHTML);
        expect(markup).not.toMatch(/NaN|Infinity/);
        expect(await tetherSvg.locator('path, rect, circle').count()).toBeGreaterThanOrEqual(s.syllable_count);

        await page.locator('#prosody-view-tab-live').click();
        await expect(page.locator('#prosody-flow-stage svg')).toBeVisible();

        testInfo.annotations.push({
            type: 'metrics',
            description: `dur=${s.duration_seconds.toFixed(2)} syll=${s.syllable_count} f0=${s.mean_f0_hz.toFixed(1)} rangeSt=${s.pitch_range_st.toFixed(1)} npvi=${s.npvi.toFixed(1)} sc=${s.stress_contrast.toFixed(2)}`,
        });
        expect(errors).toEqual([]);
    });
});
