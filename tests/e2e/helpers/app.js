/**
 * Shared helpers for E2E tests.
 * Provides reusable primitives for opening pages, switching tabs,
 * asserting SVG renderer health and motion envelopes, and waiting for analysis.
 */

const { expect } = require('@playwright/test');

/**
 * Navigate to the app home page and wait for it to be ready.
 * @param {import('@playwright/test').Page} page
 */
async function openHome(page) {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.recorder?.displayResults === 'function' &&
        typeof window.switchTab === 'function');
}

/**
 * Switch to a tab by name.
 * @param {import('@playwright/test').Page} page
 * @param {'analysis' | 'prosody' | 'comparison' | 'settings' | 'speech-teacher'} tabName
 */
async function switchToTab(page, tabName) {
    await page.locator(`#tab-btn-${tabName}`).click();
    await expect(page.locator(`#tab-panel-${tabName}`)).toBeVisible();
}

/**
 * Assert that a mounted SVG renderer has non-trivial geometry on key nodes.
 * This catches completely blank/broken rendering.
 * @param {import('@playwright/test').Page} page
 * @param {string} prefix  SVG element prefix used at mount time
 */
async function expectSvgHealthy(page, prefix) {
    const tongue = page.locator(`#${prefix}-tongue`);
    await expect(tongue).toBeAttached();
    const tongueD = await tongue.getAttribute('d');
    if (tongueD === null || tongueD.trim() === '') {
        throw new Error(`#${prefix}-tongue d attribute is empty — renderer is broken`);
    }

    const glottisHole = page.locator(`#${prefix}-glottis-hole`);
    await expect(glottisHole).toBeAttached();
    const glottisPts = await glottisHole.getAttribute('points');
    if (glottisPts === null || glottisPts.trim() === '') {
        throw new Error(`#${prefix}-glottis-hole points attribute is empty — renderer is broken`);
    }

    const jawGroup = page.locator(`#${prefix}-jaw-group`);
    await expect(jawGroup).toBeAttached();
    const jawTransform = await jawGroup.getAttribute('transform');
    if (jawTransform === null || jawTransform.trim() === '') {
        throw new Error(`#${prefix}-jaw-group transform is empty — renderer is broken`);
    }
}

/**
 * Wait for the analysis progress container to disappear (analysis completed).
 * Falls back to a fixed timeout if SSE/progress logic isn't wired.
 * @param {import('@playwright/test').Page} page
 * @param {number} timeoutMs
 */
async function waitForAnalysisDone(page, timeoutMs = 30000) {
    try {
        await page.locator('#progress-container').waitFor({ state: 'hidden', timeout: timeoutMs });
    } catch {
        await page.locator('#feedback-container > *').first().waitFor({ state: 'attached', timeout: 5000 });
    }
}

/** Set a native range input; Playwright fill only supports text-like controls. */
async function setRangeValue(locator, value) {
    await locator.evaluate((element, nextValue) => {
        element.value = nextValue;
        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
    }, String(value));
}

/** Attach a pageerror collector to fail E2E tests on uncaught runtime exceptions. */
function attachRuntimeErrorGuards(page) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    return errors;
}

function _parseJawDy(transform) {
    const match = /translate\(\s*[-0-9.]+\s*,\s*([-0-9.]+)\s*\)/.exec(transform || '');
    return match ? Number(match[1]) : 0;
}

function _analyzeTongueCoords(tongueD, [vx, vy, vw, vh]) {
    const coords = (tongueD.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    expect(coords.length).toBeGreaterThan(4);
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    let minY = Infinity;
    for (let i = 0; i + 1 < coords.length; i += 2) {
        const x = coords[i];
        const y = coords[i + 1];
        expect(x).toBeGreaterThanOrEqual(vx - 100);
        expect(x).toBeLessThanOrEqual(vx + vw + 100);
        expect(y).toBeGreaterThanOrEqual(vy - 100);
        expect(y).toBeLessThanOrEqual(vy + vh + 100);
        sumX += x;
        sumY += y;
        if (y < minY) minY = y;
        count += 1;
    }
    // Hard-palate roof sits around y >= 130 in the 310x310 viewBox; catches inverted anatomy.
    expect(minY).toBeGreaterThanOrEqual(110);
    return { cx: sumX / count, cy: sumY / count, minY };
}

async function _sampleSvgFrame(page, prefix, viewBox, frac) {
    const snap = await page.evaluate((p) => {
        const get = (id, attr) => document.getElementById(`${p}-${id}`)?.getAttribute(attr) || '';
        return {
            tongueD: get('tongue', 'd'),
            jawTransform: get('jaw-group', 'transform'),
            upperFaceD: get('upper-face', 'd'),
            lowerFaceD: get('lower-face', 'd'),
            glottisPts: get('glottis-hole', 'points'),
            airflowOpacity: Number(get('constriction-airflow', 'opacity') || 0),
        };
    }, prefix);

    for (const key of ['tongueD', 'jawTransform', 'upperFaceD', 'lowerFaceD', 'glottisPts']) {
        expect(snap[key], `${prefix}-${key} empty at frac=${frac}`).not.toBe('');
        expect(snap[key], `${prefix}-${key} non-finite at frac=${frac}`).not.toMatch(/NaN|Infinity/);
    }
    const { cx, cy, minY } = _analyzeTongueCoords(snap.tongueD, viewBox);
    return { ...snap, cx, cy, minY, jawDy: _parseJawDy(snap.jawTransform) };
}

function _summarizeMotionSamples(samples) {
    const xs = samples.map((s) => s.cx);
    const ys = samples.map((s) => s.cy);
    const dys = samples.map((s) => s.jawDy);
    const tongueSpanPx = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const jawSpanPx = Math.max(...dys) - Math.min(...dys);
    const jumps = [];
    for (let i = 1; i < samples.length; i += 1) {
        jumps.push(Math.hypot(samples[i].cx - samples[i - 1].cx, samples[i].cy - samples[i - 1].cy));
    }
    const sortedJumps = [...jumps].sort((a, b) => a - b);
    const meanVelocityPx = jumps.length ? jumps.reduce((a, b) => a + b, 0) / jumps.length : 0;
    const p95JumpPx = sortedJumps.length ? sortedJumps[Math.min(sortedJumps.length - 1, Math.floor(sortedJumps.length * 0.95))] : 0;
    return {
        uniqueTonguePoses: new Set(samples.map((s) => s.tongueD)).size,
        uniqueJawTransforms: new Set(samples.map((s) => s.jawTransform)).size,
        uniqueLowerFaces: new Set(samples.map((s) => s.lowerFaceD)).size,
        tongueSpanPx,
        jawSpanPx,
        meanVelocityPx,
        p95JumpPx,
        maxAirflowOpacity: Math.max(...samples.map((s) => s.airflowOpacity)),
        samples,
    };
}

/**
 * Sample an articulatory SVG across its scrub slider and return motion/geometry metrics.
 */
async function measureSvgMotionEnvelope(page, { prefix, scrubSelector, sampleCount = 12 }) {
    await expectSvgHealthy(page, prefix);
    const svg = page.locator(`#${prefix}-mouth-svg`);
    await expect(svg).toBeVisible();
    const box = await svg.boundingBox();
    expect(box).not.toBeNull();
    expect(box.width).toBeGreaterThanOrEqual(200);
    expect(box.height).toBeGreaterThanOrEqual(200);

    const viewBox = ((await svg.getAttribute('viewBox')) || '0 90 310 310').trim().split(/\s+/).map(Number);
    const scrub = page.locator(scrubSelector);
    await expect(scrub).toBeAttached();
    const minVal = Number((await scrub.getAttribute('min')) ?? 0);
    const maxVal = Number((await scrub.getAttribute('max')) ?? 100);
    const stepAttr = Number((await scrub.getAttribute('step')) ?? 0);
    expect(maxVal).toBeGreaterThan(minVal);

    const samples = [];
    for (let i = 0; i < sampleCount; i += 1) {
        const frac = 0.04 + (0.92 * i) / Math.max(1, sampleCount - 1);
        const raw = minVal + (maxVal - minVal) * frac;
        await setRangeValue(scrub, stepAttr >= 1 ? Math.round(raw) : raw);
        samples.push(await _sampleSvgFrame(page, prefix, viewBox, frac));
    }
    return _summarizeMotionSamples(samples);
}

/**
 * Verify that a mounted articulatory SVG measurably moves across the utterance
 * duration with finite, in-bounds, smooth geometry. Avoids pinning brittle
 * per-frame values while catching frozen predictions, inverted anatomy, or scale bugs.
 */
async function expectSvgWobblesAcrossDuration(
    page,
    {
        prefix,
        scrubSelector,
        expectedDurationSec,
        actualDurationSec,
        durationToleranceSec = 0.65,
        sampleCount = 12,
        minUniqueTonguePoses = 3,
        minTongueSpanPx = 10,
        minJawSpanPx = 2,
        maxJumpPx = 55,
    },
) {
    if (Number.isFinite(expectedDurationSec) && Number.isFinite(actualDurationSec)) {
        expect(Math.abs(actualDurationSec - expectedDurationSec)).toBeLessThanOrEqual(durationToleranceSec);
    }
    const metrics = await measureSvgMotionEnvelope(page, { prefix, scrubSelector, sampleCount });
    expect(metrics.uniqueTonguePoses).toBeGreaterThanOrEqual(minUniqueTonguePoses);
    expect(metrics.uniqueJawTransforms >= 2 || metrics.uniqueLowerFaces >= 2).toBe(true);
    expect(metrics.tongueSpanPx).toBeGreaterThanOrEqual(minTongueSpanPx);
    expect(metrics.tongueSpanPx).toBeLessThan(180);
    expect(metrics.jawSpanPx).toBeGreaterThanOrEqual(minJawSpanPx);
    expect(metrics.jawSpanPx).toBeLessThan(45);
    expect(metrics.p95JumpPx).toBeLessThan(maxJumpPx);
    return metrics;
}

module.exports = {
    attachRuntimeErrorGuards,
    measureSvgMotionEnvelope,
    expectSvgWobblesAcrossDuration,
    setRangeValue,
    openHome,
    switchToTab,
    expectSvgHealthy,
    waitForAnalysisDone,
};
