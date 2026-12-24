/**
 * Cross-section integration tests against the real index.html shell.
 * Verifies state handoffs, media lifecycle, settings propagation,
 * feedback export across labs, and the full mocked Comparison Lab workflow.
 */

const { test, expect } = require('@playwright/test');
const { openHome, switchToTab, setRangeValue } = require('../helpers/app');
const { cannedAnalyzeResponse, mockProsodyLabAnalyze } = require('../helpers/mockApi');

test.use({
    permissions: ['microphone'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

function syntheticWav(duration = 1.0, frequency = 220) {
    const rate = 16000;
    const count = Math.round(rate * duration);
    const buffer = Buffer.alloc(44 + count * 2);
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(buffer.length - 8, 4);
    buffer.write('WAVEfmt ', 8);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20);
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(rate, 24);
    buffer.writeUInt32LE(rate * 2, 28);
    buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36);
    buffer.writeUInt32LE(count * 2, 40);
    for (let i = 0; i < count; i++) {
        buffer.writeInt16LE(Math.round(4000 * Math.sin((2 * Math.PI * frequency * i) / rate)), 44 + i * 2);
    }
    return buffer;
}

function varyingFrames(count = 50) {
    return Array.from({ length: count }, (_, i) => {
        const phase = i / Math.max(1, count - 1);
        return {
            lip_aperture: 0.1 + 0.7 * phase,
            lip_protrusion: 0.3 + 0.5 * (1 - phase),
            labiodental_retraction: 0.0,
            tongue_tip_constriction_location: 0.15 + 0.7 * phase,
            tongue_tip_constriction_degree: 0.15 + 0.75 * Math.abs(Math.sin(phase * Math.PI * 2)),
            tongue_tip_pitch: 0.2 + 0.6 * phase,
            tongue_blade_constriction_location: 0.4 + 0.2 * phase,
            tongue_blade_constriction_degree: 0.25 + 0.5 * Math.cos(phase * Math.PI),
            tongue_body_constriction_location: 0.35 + 0.5 * (1 - phase),
            tongue_body_constriction_degree: 0.2 + 0.6 * phase,
            velic_aperture: 0.0,
            glottal_aperture: 0.1 + 0.4 * phase,
            lateral_tongue_drop: 0.0,
            sibilance: phase > 0.6 ? 0.6 : 0.0,
        };
    });
}

function attachPageErrorGuard(page) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    return errors;
}

test.describe('Cross-Section Integration', () => {
    test('syncs target sentence across Analysis, Comparison, and Prosody tabs', async ({ page }) => {
        const errors = attachPageErrorGuard(page);
        await openHome(page);

        await page.locator('#diagnostic-passage-select').selectOption('vowel_pairs');
        const analysisText = await page.locator('#target_text').inputValue();
        expect(analysisText).toContain('ship');

        await switchToTab(page, 'comparison');
        await expect(page.locator('#comparison-target-text')).toHaveValue(analysisText);

        const customSentence = 'Fresh edited sentence for cross tab sync.';
        await page.locator('#comparison-target-text').fill(customSentence);

        await switchToTab(page, 'analysis');
        await expect(page.locator('#target_text')).toHaveValue(customSentence);

        await switchToTab(page, 'prosody');
        await page.locator('#prosody-phrase-select').selectOption('custom');
        await expect(page.locator('#prosody-custom-text')).toHaveValue(customSentence);
        expect(errors).toEqual([]);
    });

    test('pauses active Analysis playback when switching tabs and stays usable on return', async ({ page }) => {
        const errors = attachPageErrorGuard(page);
        await openHome(page);
        const frames = varyingFrames(60);
        const result = {
            ...cannedAnalyzeResponse,
            alignment: null,
            target_text: 'The weather is very hot today.',
            ssl_trajectory: { frame_rate: 50, frame_count: frames.length, frames },
        };
        await page.evaluate(
            ([res, bytes]) => window.recorder.displayResults(res, new Blob([new Uint8Array(bytes)], { type: 'audio/wav' })),
            [result, [...syntheticWav(1.2)]],
        );
        const audio = page.locator('#tab-panel-analysis [data-playback] audio').first();
        await audio.waitFor({ state: 'attached' });
        await expect.poll(() => audio.evaluate((el) => el.readyState)).toBeGreaterThanOrEqual(2);
        await page.locator('#tab-panel-analysis [data-tract][aria-label="Play or pause analysis animation"]').click();
        await expect.poll(() => audio.evaluate((el) => el.paused)).toBe(false);

        await switchToTab(page, 'prosody');
        await expect.poll(() => audio.evaluate((el) => el.paused)).toBe(true);

        await switchToTab(page, 'comparison');
        await expect(page.locator('#tab-panel-comparison')).toBeVisible();

        await switchToTab(page, 'speech-teacher');
        await expect(page.locator('#tab-panel-speech-teacher')).toBeVisible();

        await switchToTab(page, 'analysis');
        await expect(page.locator('#tab-panel-analysis')).toBeVisible();
        await expect(page.locator('#analysis-estimate-mouth-svg')).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('propagates Settings remote_record_mode change into Analysis', async ({ page }) => {
        const errors = attachPageErrorGuard(page);
        let savedSettings = null;
        await page.route('**/api/settings', async (route) => {
            if (route.request().method() === 'PUT') {
                savedSettings = route.request().postDataJSON();
                await route.fulfill({ json: savedSettings });
                return;
            }
            await route.fallback();
        });

        await openHome(page);
        await switchToTab(page, 'settings');
        await page.locator('#settings-remote-record-mode').selectOption('hold');
        await page.locator('#settings-save').click();
        await expect.poll(() => savedSettings?.remote_record_mode).toBe('hold');

        await switchToTab(page, 'analysis');
        expect(await page.evaluate(() => window.__SPEECH_GUIDER_SETTINGS__?.remote_record_mode)).toBe('hold');
        await expect(page.locator('#record-btn')).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('exports feedback packets from Analysis, Prosody, and Comparison with each tab payload', async ({ page }) => {
        const errors = attachPageErrorGuard(page);
        const capturedTabs = [];
        await page.route('**/api/feedback-preferences', async (route) => {
            await route.fulfill({
                json: {
                    selections: {
                        speaker_id: 'spk_001', grade: 'G7', level: 'B', chatty: false,
                        speaker: { gender: 'male', l1: 'mandarin', mask: false, shy: false, distant: false },
                        judgment: '', atonal: false, metronome: false, finals: [], sounds: [], fluency: [],
                        mic: 'wireless_nr', missed_contacts: [], spurious_contacts: [], lat_flutter: false,
                        animation_other: false, animation_note: '', not_for_training: true,
                    },
                    speakers: {},
                    next_speaker_number: 2,
                },
            });
        });
        await page.route('**/api/export-feedback', async (route) => {
            const raw = route.request().postDataBuffer().toString('utf8');
            const tabMatch = raw.match(/name="tab"\r\n\r\n([^\r]+)/);
            const hasPayload = raw.includes('name="payload_file"');
            capturedTabs.push({ tab: tabMatch?.[1], hasPayload });
            await route.fulfill({ json: { success: true } });
        });

        await openHome(page);
        await mockProsodyLabAnalyze(page);

        // Analysis tab export
        await page.locator('[data-dev-export-tab="analysis"]').click();
        await page.getByRole('button', { name: 'Save report', exact: true }).click();
        await expect(page.getByRole('dialog')).toBeHidden();

        // Prosody tab export
        await switchToTab(page, 'prosody');
        await page.locator('#tab-panel-prosody [data-dev-export-tab="prosody"]').click();
        await page.getByRole('button', { name: 'Save report', exact: true }).click();
        await expect(page.getByRole('dialog')).toBeHidden();

        // Comparison tab export
        await switchToTab(page, 'comparison');
        await page.locator('#tab-panel-comparison [data-dev-export-tab="comparison"]').click();
        await page.getByRole('button', { name: 'Save report', exact: true }).click();
        await expect(page.getByRole('dialog')).toBeHidden();

        expect(capturedTabs).toEqual([
            { tab: 'analysis', hasPayload: true },
            { tab: 'prosody', hasPayload: true },
            { tab: 'comparison', hasPayload: true },
        ]);
        expect(errors).toEqual([]);
    });

    test('runs full mocked Comparison Lab workflow with dual scrubbing and toggles', async ({ page }) => {
        const errors = attachPageErrorGuard(page);
        const refFrames = varyingFrames(50);
        const stuFrames = varyingFrames(55);
        await page.route('**/api/reference-animation', async (route) => {
            await route.fulfill({
                json: {
                    audio_base64: syntheticWav(1.0, 260).toString('base64'),
                    audio_sample_rate: 16000,
                    audio_duration_seconds: 1.0,
                    audio_format: 'wav',
                    frame_rate: 50,
                    frame_count: refFrames.length,
                    frames: refFrames,
                    cached: false,
                    reference_source: 'tts_omnivoice',
                },
            });
        });
        await page.route(/\/api\/analyze/, async (route) => {
            await route.fulfill({
                json: {
                    ...cannedAnalyzeResponse,
                    ssl_trajectory: { frame_rate: 50, frame_count: stuFrames.length, frames: stuFrames },
                },
            });
        });

        await openHome(page);
        await switchToTab(page, 'comparison');
        await page.locator('#comparison-target-text').fill('The weather is very hot today.');
        await page.locator('#comparison-generate').click();
        await expect(page.locator('#comparison-ref-status')).toContainText('Reference ready');
        await expect(page.locator('#comparison-reference-tongue')).toBeAttached();

        const recordBtn = page.locator('#comparison-record-btn');
        await expect(recordBtn).toBeEnabled();
        const analyzeDone = page.waitForResponse((resp) => resp.url().includes('/api/analyze') && resp.request().method() === 'POST');
        await recordBtn.click();
        await page.waitForTimeout(450);
        await recordBtn.click();
        expect((await analyzeDone).status()).toBe(200);
        await expect(page.locator('#comparison-student-status')).toContainText('ready', { ignoreCase: true });
        await expect(page.locator('#comparison-student-tongue')).toBeAttached();

        const refBefore = await page.locator('#comparison-reference-tongue').getAttribute('d');
        const stuBefore = await page.locator('#comparison-student-tongue').getAttribute('d');
        await setRangeValue(page.locator('#comparison-ref-scrub'), 80);
        const refAfter = await page.locator('#comparison-reference-tongue').getAttribute('d');
        expect(refAfter).not.toBe(refBefore);

        await setRangeValue(page.locator('#comparison-student-scrub'), 20);
        const stuAfter = await page.locator('#comparison-student-tongue').getAttribute('d');
        expect(stuAfter).not.toBe(stuBefore);

        await page.locator('#comparison-link').check();
        await expect(page.locator('#comparison-link')).toBeChecked();
        await page.locator('#comparison-loop').check();
        await expect(page.locator('#comparison-loop')).toBeChecked();
        await expect(page.locator('#comparison-match-status')).not.toBeEmpty();
        expect(errors).toEqual([]);
    });
});
