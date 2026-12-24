/**
 * Shared helpers for E2E tests.
 * Provides reusable primitives for opening pages, switching tabs,
 * asserting SVG renderer health, and waiting for analysis.
 */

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
 * @param {'analysis' | 'prosody' | 'comparison' | 'settings'} tabName
 */
async function switchToTab(page, tabName) {
    await page.locator(`#tab-btn-${tabName}`).click();
    await expect(page.locator(`#tab-panel-${tabName}`)).toBeVisible();
}

/**
 * Assert that a mounted SVG renderer has non-trivial geometry on key nodes.
 * This catches completely blank/broken rendering.
 * @param {import('@playwright/test').Page} page
 * @param {string} prefix  SVG element prefix used at mount time, e.g. 'anim', 'left', 'right'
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
    // Wait for progress to become hidden (or disappear) as the primary signal
    try {
        await page.locator('#progress-container').waitFor({ state: 'hidden', timeout: timeoutMs });
    } catch {
    // Fallback: wait for the feedback container to contain something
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

async function _sampleSvgFrame(page, prefix, [vx, vy, vw, vh], frac) {
    const snap = await page.evaluate((p) => {
        const get = (id, attr) => document.getElementById(`${p}-${id}`)?.getAttribute(attr) || '';
        return {
            tongueD: get('tongue', 'd'),
            jawTransform: get('jaw-group', 'transform'),
            upperFaceD: get('upper-face', 'd'),
            lowerFaceD: get('lower-face', 'd'),
            glottisPts: get('glottis-hole', 'points'),
        };
    }, prefix);

    for (const [name, value] of Object.entries(snap)) {
        expect(value, `${prefix}-${name} empty at frac=${frac}`).not.toBe('');
        expect(value, `${prefix}-${name} non-finite at frac=${frac}`).not.toMatch(/NaN|Infinity/);
    }
    const coords = (snap.tongueD.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    expect(coords.length).toBeGreaterThan(4);
    for (let i = 0; i + 1 < coords.length; i += 2) {
        expect(coords[i]).toBeGreaterThanOrEqual(vx - 100);
        expect(coords[i]).toBeLessThanOrEqual(vx + vw + 100);
        expect(coords[i + 1]).toBeGreaterThanOrEqual(vy - 100);
        expect(coords[i + 1]).toBeLessThanOrEqual(vy + vh + 100);
    }
    return snap;
}

/**
 * Verify that a mounted articulatory SVG measurably moves across the utterance
 * duration with finite, in-bounds geometry. Avoids pinning brittle intermediate
 * channel values while catching frozen predictions, NaN coordinates, or wrong timing.
 */
async function expectSvgWobblesAcrossDuration(
    page,
    {
        prefix,
        scrubSelector,
        expectedDurationSec,
        actualDurationSec,
        durationToleranceSec = 0.65,
        minUniqueTonguePoses = 3,
    },
) {
    await expectSvgHealthy(page, prefix);
    const svg = page.locator(`#${prefix}-mouth-svg`);
    await expect(svg).toBeVisible();
    const box = await svg.boundingBox();
    expect(box).not.toBeNull();
    expect(box.width).toBeGreaterThanOrEqual(200);
    expect(box.height).toBeGreaterThanOrEqual(200);

    if (Number.isFinite(expectedDurationSec) && Number.isFinite(actualDurationSec)) {
        expect(Math.abs(actualDurationSec - expectedDurationSec)).toBeLessThanOrEqual(durationToleranceSec);
    }

    const viewBox = ((await svg.getAttribute('viewBox')) || '0 90 310 310').trim().split(/\s+/).map(Number);
    const scrub = page.locator(scrubSelector);
    await expect(scrub).toBeAttached();
    const minVal = Number((await scrub.getAttribute('min')) ?? 0);
    const maxVal = Number((await scrub.getAttribute('max')) ?? 100);
    const stepAttr = Number((await scrub.getAttribute('step')) ?? 0);
    expect(maxVal).toBeGreaterThan(minVal);

    const tonguePaths = [];
    const jawTransforms = [];
    const lowerFaces = [];
    for (const frac of [0.08, 0.24, 0.41, 0.58, 0.75, 0.92]) {
        const raw = minVal + (maxVal - minVal) * frac;
        await setRangeValue(scrub, stepAttr >= 1 ? Math.round(raw) : raw);
        const snap = await _sampleSvgFrame(page, prefix, viewBox, frac);
        tonguePaths.push(snap.tongueD);
        jawTransforms.push(snap.jawTransform);
        lowerFaces.push(snap.lowerFaceD);
    }

    expect(new Set(tonguePaths).size).toBeGreaterThanOrEqual(minUniqueTonguePoses);
    expect(new Set(jawTransforms).size >= 2 || new Set(lowerFaces).size >= 2).toBe(true);
}

const { expect } = require('@playwright/test');

module.exports = {
    attachRuntimeErrorGuards,
    expectSvgWobblesAcrossDuration,
    setRangeValue,
    openHome,
    switchToTab,
    expectSvgHealthy,
    waitForAnalysisDone,
};
