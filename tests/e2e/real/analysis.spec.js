/**
 * Real-backend 4-layer fuzzy output & drift-guard tests for the Analysis flow.
 *
 * Uses a real OmniVoice-synthesized spoken sentence (`speech-sample.wav`) plus
 * a silence control to verify:
 *   1. Hard anatomical & pixel-excursion SVG invariants + anti-saturation
 *   2. Contrastive phonetic polarity (bilabial vs open vowel, sibilant vs vowel, speech vs silence)
 *   3. Alignment & prosody wide drift envelopes + matched vs mismatched text discrimination
 *   4. Soft metric annotations for tracking model evolution over time
 *
 * Run: npx playwright test tests/e2e/real/analysis.spec.js --workers=1
 */

const { test, expect } = require('@playwright/test');
const {
    attachRuntimeErrorGuards,
    expectSvgWobblesAcrossDuration,
    measureSvgMotionEnvelope,
    openHome,
    waitForAnalysisDone,
} = require('../helpers/app');

const SPEECH_FIXTURE = 'tests/e2e/fixtures/speech-sample.wav';
const SPEECH_TEXT = 'This Thursday, Ruth will drive the red van past six wet desks.';
const WRONG_TEXT = 'Purple elephants jump quickly over frozen mountains.';
const SPEECH_DURATION_SEC = 5.16;
const SCRUB_SELECTOR = '#tab-panel-analysis .analysis-frame-slider input[type="range"]';

const CORE_CHANNELS = [
    'lip_aperture',
    'tongue_tip_constriction_degree',
    'tongue_body_constriction_degree',
];
const BILABIALS = new Set(['p', 'b', 'm']);
const SIBILANTS = new Set(['s', 'ʃ', 'z']);
const OPEN_VOWELS = new Set(['æ', 'ɑ', 'ɛ', 'ʌ', 'aɪ']);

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
        { timeout: 90000 },
    );
    await page.locator('#audio').setInputFiles(fileInput);
    const response = await responsePromise;
    expect(response.status()).toBe(200);
    await waitForAnalysisDone(page, 90000);
    return response;
}

function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
    return sorted[idx];
}

function assertTrajectoryDynamicRange(frames) {
    let dynamicChannels = 0;
    for (const frame of frames) {
        for (const [k, v] of Object.entries(frame)) {
            if (v === null || v === undefined) continue;
            expect(Number.isFinite(v), `non-finite ${k}`).toBe(true);
            expect(v, `${k} below 0`).toBeGreaterThanOrEqual(0);
            expect(v, `${k} above 1`).toBeLessThanOrEqual(1);
        }
    }
    for (const key of CORE_CHANNELS) {
        const vals = frames.map((f) => Number(f[key])).filter(Number.isFinite);
        const sorted = [...vals].sort((a, b) => a - b);
        const span = percentile(sorted, 0.9) - percentile(sorted, 0.1);
        const railFraction = vals.filter((v) => v <= 0.02 || v >= 0.98).length / vals.length;
        expect(railFraction, `${key} pegged to rails`).toBeLessThan(0.85);
        if (span > 0.08) dynamicChannels += 1;
    }
    expect(dynamicChannels).toBeGreaterThanOrEqual(2);
}

function appendSpanValues(out, frames, i0, i1, channelKey) {
    for (let i = i0; i < i1; i += 1) {
        const v = Number(frames[i]?.[channelKey]);
        if (Number.isFinite(v)) out.push(v);
    }
}

function collectAlignedValues(words, frames, frameRate, phoneSet, channelKey) {
    const out = [];
    const phonemes = (words || []).flatMap((word) => word.phonemes || []);
    for (const ph of phonemes) {
        if (!phoneSet.has(ph.phoneme)) continue;
        const i0 = Math.max(0, Math.floor(ph.start_time * frameRate));
        const i1 = Math.min(frames.length, Math.max(i0 + 1, Math.ceil(ph.end_time * frameRate)));
        appendSpanValues(out, frames, i0, i1, channelKey);
    }
    return out;
}

const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;

function assertPhoneticPolarity(payload) {
    const words = payload.alignment?.words || [];
    const { frames, frame_rate: rate } = payload.ssl_trajectory;
    const bilabialLa = collectAlignedValues(words, frames, rate, BILABIALS, 'lip_aperture');
    const openVowelLa = collectAlignedValues(words, frames, rate, OPEN_VOWELS, 'lip_aperture');
    if (bilabialLa.length > 0 && openVowelLa.length > 0) {
        expect(mean(bilabialLa)).toBeLessThan(mean(openVowelLa) - 0.15);
    }

    const sibilantTtcd = collectAlignedValues(words, frames, rate, SIBILANTS, 'tongue_tip_constriction_degree');
    const openVowelTtcd = collectAlignedValues(words, frames, rate, OPEN_VOWELS, 'tongue_tip_constriction_degree');
    if (sibilantTtcd.length > 0 && openVowelTtcd.length > 0) {
        expect(mean(sibilantTtcd)).toBeLessThan(mean(openVowelTtcd) - 0.10);
    }

    const sibilantAir = collectAlignedValues(words, frames, rate, SIBILANTS, 'sibilance');
    const openVowelAir = collectAlignedValues(words, frames, rate, OPEN_VOWELS, 'sibilance');
    if (sibilantAir.length > 0 && openVowelAir.length > 0) {
        expect(mean(sibilantAir)).toBeGreaterThan(mean(openVowelAir) + 0.20);
    }
}

function assertAlignmentAndProsodyEnvelopes(payload) {
    const words = payload.alignment?.words || [];
    expect(words.length).toBe(12);
    expect(words.filter((w) => w.not_reached).length).toBeLessThanOrEqual(2);
    let prevStart = -0.01;
    for (const w of words) {
        if (w.not_reached) continue;
        expect(w.start_time).toBeGreaterThanOrEqual(prevStart - 0.05);
        expect(w.end_time).toBeGreaterThanOrEqual(w.start_time);
        prevStart = w.start_time;
    }

    const prosody = payload.prosody || {};
    expect(prosody.pitch_mean).toBeGreaterThan(130);
    expect(prosody.pitch_mean).toBeLessThan(310);
    expect(prosody.pitch_range_semitones).toBeGreaterThanOrEqual(2.0);
    expect(prosody.pitch_range_semitones).toBeLessThanOrEqual(26.0);
    if (Number.isFinite(prosody.npvi)) {
        expect(prosody.npvi).toBeGreaterThanOrEqual(15);
        expect(prosody.npvi).toBeLessThanOrEqual(115);
    }
    const cpps = prosody.voice_quality?.cpps ?? prosody.cpps;
    if (Number.isFinite(cpps)) {
        expect(cpps).toBeGreaterThanOrEqual(3);
        expect(cpps).toBeLessThanOrEqual(25);
    }
}

test.describe('Analysis — Real Backend Audio-to-SVG Drift Guards', () => {
    test.describe.configure({ mode: 'serial' });

    let speechMetrics = null;
    let matchedScore = null;
    let matchedErrors = null;

    test('reveals file upload fallback when microphone API is unavailable', async ({ page }) => {
        const errors = attachRuntimeErrorGuards(page);
        await disableMicrophone(page);
        await openHome(page);

        await expect(page.locator('#browser-error-msg')).toBeVisible();
        await expect(page.locator('#file-upload-section')).toBeVisible();
        await expect(page.locator('#audio')).toBeVisible();
        expect(errors).toEqual([]);
    });

    test('real speech satisfies anatomy, phonetic polarity, alignment, and prosody drift envelopes', async ({ page }, testInfo) => {
        const errors = attachRuntimeErrorGuards(page);
        await disableMicrophone(page);
        await openHome(page);
        const response = await uploadAudio(page, SPEECH_TEXT, SPEECH_FIXTURE);
        const payload = await response.json();

        await expect(page.locator('#feedback-container')).not.toBeEmpty();
        await expect(page.locator('#progress-container')).toBeHidden();
        await expect(page.locator('#analysis-record-new')).toBeVisible();
        await expect(page.locator('#articulatory-section')).toHaveCount(0);

        const { frames, frame_rate: frameRate } = payload.ssl_trajectory;
        expect(frames.length).toBeGreaterThan(100);
        const actualDurationSec = frames.length / frameRate;

        assertTrajectoryDynamicRange(frames);
        assertPhoneticPolarity(payload);
        assertAlignmentAndProsodyEnvelopes(payload);

        speechMetrics = await expectSvgWobblesAcrossDuration(page, {
            prefix: 'analysis-estimate',
            scrubSelector: SCRUB_SELECTOR,
            expectedDurationSec: SPEECH_DURATION_SEC,
            actualDurationSec,
            durationToleranceSec: 0.65,
            sampleCount: 12,
            minUniqueTonguePoses: 6,
            minTongueSpanPx: 12,
            minJawSpanPx: 3,
            maxJumpPx: 55,
        });

        matchedScore = payload.alignment?.overall_score;
        matchedErrors = payload.errors?.length || 0;
        expect(await page.evaluate(() => window.currentErrors?.length || 0)).toBe(matchedErrors);

        testInfo.annotations.push({
            type: 'metrics',
            description: [
                `tongueSpanPx=${speechMetrics.tongueSpanPx.toFixed(1)}`,
                `jawSpanPx=${speechMetrics.jawSpanPx.toFixed(1)}`,
                `velPx=${speechMetrics.meanVelocityPx.toFixed(2)}`,
                `p95JumpPx=${speechMetrics.p95JumpPx.toFixed(1)}`,
                `score=${Number(matchedScore).toFixed(2)}`,
                `errors=${matchedErrors}`,
                `f0=${Number(payload.prosody?.pitch_mean).toFixed(1)}`,
                `rangeSt=${Number(payload.prosody?.pitch_range_semitones).toFixed(1)}`,
            ].join(' '),
        });
        expect(errors).toEqual([]);
    });

    test('mismatched target text produces worse alignment score and more errors than matching text', async ({ page }, testInfo) => {
        const errors = attachRuntimeErrorGuards(page);
        await disableMicrophone(page);
        await openHome(page);
        const response = await uploadAudio(page, WRONG_TEXT, SPEECH_FIXTURE);
        const payload = await response.json();

        const wrongScore = payload.alignment?.overall_score;
        const wrongErrors = payload.errors?.length || 0;
        expect(wrongErrors).toBeGreaterThan((matchedErrors ?? 0) + 3);
        if (Number.isFinite(matchedScore) && Number.isFinite(wrongScore)) {
            expect(wrongScore).toBeLessThan(matchedScore - 1.5);
        }
        testInfo.annotations.push({
            type: 'metrics',
            description: `wrongScore=${Number(wrongScore).toFixed(2)} wrongErrors=${wrongErrors}`,
        });
        expect(errors).toEqual([]);
    });

    test('silence control moves far less than real speech with finite SVG geometry', async ({ page }, testInfo) => {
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
            const silenceMetrics = await measureSvgMotionEnvelope(page, {
                prefix: 'analysis-estimate',
                scrubSelector: SCRUB_SELECTOR,
                sampleCount: 8,
            });
            if (speechMetrics) {
                expect(speechMetrics.meanVelocityPx).toBeGreaterThan(
                    Math.max(1.5, silenceMetrics.meanVelocityPx * 1.8),
                );
            }
            testInfo.annotations.push({
                type: 'metrics',
                description: `silenceVelPx=${silenceMetrics.meanVelocityPx.toFixed(2)} speechVelPx=${speechMetrics ? speechMetrics.meanVelocityPx.toFixed(2) : 'n/a'}`,
            });
        }
        expect(errors).toEqual([]);
    });
});
