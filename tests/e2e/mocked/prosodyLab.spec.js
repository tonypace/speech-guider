/**
 * Mocked UI tests for the Prosody Lab tab.
 *
 * Validates that the prosody tab renders its containers and responds
 * to tab switching correctly.
 *
 * Run: npx playwright test tests/e2e/mocked/prosodyLab.spec.js
 */

const { test, expect } = require('@playwright/test');
const { openHome, switchToTab } = require('../helpers/app');
const { mockProsodyLabAnalyze } = require('../helpers/mockApi');

test.use({
    permissions: ['microphone'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

test.describe('Prosody Lab — Mocked UI Flow', () => {

    test.beforeEach(async ({ page }) => {
        await openHome(page);
        await mockProsodyLabAnalyze(page, {
            recording_id: 'prosody-mock-1',
            summary: {
                duration_seconds: 1.4,
                syllable_count: 5,
                pause_count: 1,
                rhythm_balance: 0.78,
                mean_f0_hz: 185,
                mean_midi: 66,
                mean_note: 'F#4',
                pitch_range_st: 9.2,
                stress_contrast: 0.62,
                speech_rate: 3.6,
                articulation_rate: 4.1,
                npvi: 54.3,
            },
            syllable_p_centers: [0.15, 0.42, 0.68, 0.95, 1.2],
            syllable_details: [
                { index: 0, nucleus_time: 0.15, p_center_time: 0.15, consonant_onset_time: 0.1, pre_duration: 0.05, vowel_duration: 0.12, prominence: 0.25, is_stressed: false, f0_hz: 165, pitch_st: -1.5, pitch_slope: 0, energy_rel_db: -4 },
                { index: 1, nucleus_time: 0.42, p_center_time: 0.42, consonant_onset_time: 0.35, pre_duration: 0.07, vowel_duration: 0.22, prominence: 0.85, is_stressed: true, f0_hz: 225, pitch_st: 3.8, pitch_slope: -1.2, energy_rel_db: 2.5 },
                { index: 2, nucleus_time: 0.68, p_center_time: 0.68, consonant_onset_time: 0.62, pre_duration: 0.06, vowel_duration: 0.11, prominence: 0.3, is_stressed: false, f0_hz: 170, pitch_st: -1.0, pitch_slope: 0, energy_rel_db: -3.2 },
                { index: 3, nucleus_time: 0.95, p_center_time: 0.95, consonant_onset_time: 0.88, pre_duration: 0.07, vowel_duration: 0.24, prominence: 0.9, is_stressed: true, f0_hz: 240, pitch_st: 4.9, pitch_slope: -2.0, energy_rel_db: 3.1 },
                { index: 4, nucleus_time: 1.2, p_center_time: 1.2, consonant_onset_time: 1.14, pre_duration: 0.06, vowel_duration: 0.14, prominence: 0.35, is_stressed: false, f0_hz: 155, pitch_st: -2.5, pitch_slope: -0.5, energy_rel_db: -4.8 },
            ],
            pause_spans: [{ start_time: 0.56, end_time: 0.62, duration: 0.06 }],
        });
    });

    test('prosody tab opens and renders core containers', async ({ page }) => {
        await switchToTab(page, 'prosody');

        // recorder container should exist (may or may not be visible depending on HTTPS)
        await expect(page.locator('#recorder')).toBeAttached();

        // prosody lab panel — check for the chart container and Goal 1 / Goal 2 SVG stages
        const prosodyPanel = page.locator('#tab-panel-prosody');
        await expect(prosodyPanel).toBeVisible();
        await expect(page.locator('#prosody-tether-stage svg')).toBeVisible();
        await expect(page.locator('#prosody-flow-stage svg')).toBeHidden();
        await page.locator('#prosody-view-tab-live').click();
        await expect(page.locator('#prosody-flow-stage svg')).toBeVisible();
        await expect(page.locator('#prosody-tether-stage svg')).toBeHidden();
    });

    test('records, analyzes, renders tether SVG metrics, toggles live flow, and persists history across reload', async ({ page }) => {
        await switchToTab(page, 'prosody');
        const btn = page.locator('#prosody-record-btn');
        await expect(btn).toBeEnabled();

        const analyzePromise = page.waitForResponse(
            (resp) => resp.url().includes('/api/prosody-lab/analyze') && resp.request().method() === 'POST',
        );
        await btn.click();
        await expect(btn).toHaveClass(/recording/);
        await page.waitForTimeout(450);
        await btn.click({ force: true });
        const resp = await analyzePromise;
        expect(resp.status()).toBe(200);

        await expect(page.locator('#prosody-current-summary')).toContainText('54.3');
        await expect(page.locator('#prosody-current-summary')).toContainText('Strong');
        const tetherSvg = page.locator('#prosody-tether-stage svg');
        await expect(tetherSvg).toBeVisible();
        const svgMarkup = await tetherSvg.evaluate((el) => el.outerHTML);
        expect(svgMarkup).not.toMatch(/NaN|Infinity/);
        expect(await tetherSvg.locator('path, rect, circle').count()).toBeGreaterThan(5);

        await page.locator('#prosody-view-tab-live').click();
        await expect(page.locator('#prosody-flow-stage svg')).toBeVisible();

        await page.reload();
        await page.waitForFunction(() => typeof window.switchTab === 'function');
        await switchToTab(page, 'prosody');
        await expect(page.locator('#prosody-history')).not.toBeEmpty();
        await expect(page.locator('#prosody-current-summary')).toContainText('54.3');
    });

    test('switching from analysis to prosody hides analysis panel', async ({ page }) => {
        await switchToTab(page, 'analysis');
        await expect(page.locator('#tab-panel-analysis')).toBeVisible();

        await switchToTab(page, 'prosody');
        await expect(page.locator('#tab-panel-prosody')).toBeVisible();
        await expect(page.locator('#tab-panel-analysis')).toBeHidden();
    });

    test('tab switching across analysis, prosody, comparison, and settings is reversible', async ({ page }) => {
        await switchToTab(page, 'prosody');
        await expect(page.locator('#tab-panel-prosody')).toBeVisible();

        await switchToTab(page, 'comparison');
        await expect(page.locator('#tab-panel-comparison')).toBeVisible();
        await expect(page.locator('#tab-panel-prosody')).toBeHidden();

        await switchToTab(page, 'settings');
        await expect(page.locator('#tab-panel-settings')).toBeVisible();
        await expect(page.locator('#tab-panel-comparison')).toBeHidden();

        await switchToTab(page, 'analysis');
        await expect(page.locator('#tab-panel-analysis')).toBeVisible();
        await expect(page.locator('#tab-panel-settings')).toBeHidden();

        await switchToTab(page, 'prosody');
        await expect(page.locator('#tab-panel-prosody')).toBeVisible();
        await expect(page.locator('#tab-panel-analysis')).toBeHidden();
    });

});
