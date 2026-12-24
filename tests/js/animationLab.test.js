/**
 * Tests for the SVG articulatory renderer
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';

describe('SvgArticulatoryRenderer', () => {
    let renderer;
    let container;

    beforeEach(async () => {
        document.body.innerHTML = '<div id="svg-articulatory-animation"></div>';
        container = document.getElementById('svg-articulatory-animation');
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        renderer = new mod.SvgArticulatoryRenderer(container, { prefix: 'test' });
    });

    it('mounts an SVG surface', () => {
        renderer.mount();
        expect(container.querySelector('svg')).toBeTruthy();
        expect(container.querySelector('#test-mouth-svg')).toBeTruthy();
    });

    it('renders once on initial setState and resets cached state in destroy()', () => {
        const renderSpy = vi.spyOn(renderer, 'render');
        renderer.setState({ lip_aperture: 0.4 });
        expect(renderSpy).toHaveBeenCalledOnce();
        expect(Object.keys(renderer._elements).length).toBeGreaterThan(0);

        renderer.destroy();
        expect(renderer._mounted).toBe(false);
        expect(renderer._hasRendered).toBe(false);
        expect(renderer._elements).toEqual({});
        expect(renderer.history).toEqual([]);
        expect(renderer._lastGlowTimeS).toBeNull();
        expect(renderer._contactGlowLastClosed.tip).toBe(-Infinity);
    });

    it('renders state updates', () => {
        renderer.mount();
        renderer.setState({ lip_aperture: 0.5, glottal_aperture: 1 });
        expect(container.querySelector('#test-jaw-group')).toBeTruthy();
        expect(container.querySelector('#test-tongue').getAttribute('d')).toContain('C');
    });

    it('shows independent upper-surface contact glows and fades them after release', () => {
        renderer.mount();
        renderer.setState({ tongue_tip_constriction_degree: 0, tongue_body_constriction_degree: 0, lip_aperture: 0 });
        expect(renderer.contactExaggeration.enabled).toBe(false);
        for (const id of ['tip-contact-glow', 'body-contact-glow', 'upper-lip-contact-glow']) {
            expect(renderer.$(id).getAttribute('opacity')).toBe('1');
            expect(Number.isFinite(Number(renderer.$(id).getAttribute('cx')))).toBe(true);
        }
        renderer.setState({ tongue_tip_constriction_location: 0.48, tongue_tip_constriction_degree: .15, tongue_body_constriction_degree: .8, lip_aperture: .25 });
        expect(renderer.$('tip-contact-glow').getAttribute('opacity')).toBe('0');
        expect(renderer.$('tip-contact-glow').style.transition).toContain('550ms');
        expect(renderer.$('constriction-airflow').getAttribute('opacity')).toBe('0.9');
        renderer.setState({ tongue_tip_constriction_degree: 0 });
        expect(renderer.$('constriction-airflow').getAttribute('opacity')).toBe('0');
        renderer.setState({ tongue_tip_constriction_degree: .15, lateral_tongue_drop: .8 });
        expect(renderer.$('constriction-airflow').getAttribute('opacity')).toBe('0');
    });

    it('separates bilabial closure from incisor contact while preserving full lip contours and labiodental retraction', () => {
        renderer.mount();
        renderer.setState({ lip_aperture: 0, lip_protrusion: .5, labiodental_retraction: 0 });
        const seal = renderer.$('upper-lip-contact-glow');
        const lipX = Number(seal.getAttribute('cx'));
        expect(lipX).toBeLessThanOrEqual(30);
        expect(renderer.$('upper-face').getAttribute('d')).toMatch(/ 46 260$/);
        expect(renderer.$('lower-face').getAttribute('d')).toMatch(/^M 46 260 /);
        const tooth = renderer.$('upper-teeth').getAttribute('d');
        expect(seal.getAttribute('opacity')).toBe('1');
        renderer.setState({ labiodental_retraction: 1 });
        expect(renderer.$('lower-face').getAttribute('d')).toMatch(/^M 49 /);
        expect(renderer.$('upper-teeth').getAttribute('d')).toBe(tooth);
        expect(seal.getAttribute('opacity')).toBe('0');
        renderer.setContactExaggeration({ enabled: true, showContactHighlight: true });
        expect(renderer.$('lip-contact-seal').getAttribute('opacity')).toBe('0');
        renderer.setState({ labiodental_retraction: 0 });
        expect(Number(renderer.$('lip-contact-seal').getAttribute('cx'))).toBeLessThanOrEqual(30);
    });

    it('does not report raw contact when exaggeration pulls a near constriction closed', () => {
        renderer.mount();
        renderer.setContactExaggeration({ enabled: true });
        renderer.setState({ tongue_tip_constriction_degree: .2 });
        expect(renderer._effectiveDegrees().ttcd).toBe(0);
        expect(renderer.$('tip-contact-glow').getAttribute('opacity')).toBe('0');
    });

    it('starts and stops animation loops', () => {
        renderer.mount();
        renderer.startAnimation();
        expect(renderer.isRunning).toBe(true);
        renderer.stopAnimation();
        expect(renderer.isRunning).toBe(false);
    });

    it('starts animation idempotently (no double-start)', () => {
        renderer.mount();
        renderer.startAnimation();
        renderer.startAnimation();
        expect(renderer.isRunning).toBe(true);
        renderer.stopAnimation();
    });

    it('stopAnimation clears animationId', () => {
        renderer.mount();
        renderer.startAnimation();
        renderer.stopAnimation();
        expect(renderer.animationId).toBeNull();
    });

    it('accepts highlight zones', () => {
        renderer.mount();
        renderer.setHighlightZone('tongue_body');
        expect(renderer.highlightZone).toBe('tongue_body');
    });

    it('handles missing containers gracefully', async () => {
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const missing = new mod.SvgArticulatoryRenderer(null);
        expect(() => missing.mount()).not.toThrow();
    });

    it('setState merges with existing state', () => {
        renderer.mount();
        renderer.setState({ lip_aperture: 0.2 });
        expect(renderer.state.lip_aperture).toBe(0.2);
        expect(renderer.state.lip_protrusion).toBe(0.71);
    });

    it('setState auto-mounts if not mounted', () => {
        renderer.setState({ lip_aperture: 0.12 });
        expect(renderer._mounted).toBe(true);
    });

    it('destroy clears container and stops animation', () => {
        renderer.mount();
        renderer.startAnimation();
        renderer.destroy();
        expect(renderer.isRunning).toBe(false);
        expect(renderer._mounted).toBe(false);
        expect(container.innerHTML).toBe('');
    });

    it('render calls _renderFrame and _renderVoicing', () => {
        renderer.mount();
        const frameSpy = vi.spyOn(renderer, '_renderFrame');
        const voicingSpy = vi.spyOn(renderer, '_renderVoicing');
        renderer.render();
        expect(frameSpy).toHaveBeenCalled();
        expect(voicingSpy).toHaveBeenCalled();
    });

    it('setHighlightZone(null) clears highlight and re-renders', () => {
        renderer.mount();
        renderer.setHighlightZone('tongue_body');
        renderer.setHighlightZone(null);
        expect(renderer.highlightZone).toBeNull();
    });

    it('highlightZone glottis updates SVG elements', () => {
        renderer.mount();
        renderer.setHighlightZone('glottis');
        const glottisHole = container.querySelector('#test-glottis-hole');
        expect(glottisHole).toBeTruthy();
    });

    it('highlightZone lips updates upper-face and lower-face stroke', () => {
        renderer.mount();
        renderer.setHighlightZone('lips');
        const upperFace = container.querySelector('#test-upper-face');
        const lowerFace = container.querySelector('#test-lower-face');
        expect(upperFace).toBeTruthy();
        expect(lowerFace).toBeTruthy();
        expect(upperFace.getAttribute('stroke')).toBe('#f59e0b');
    });

    it('highlightZone tongue_body sets tongue stroke to accent color', () => {
        renderer.mount();
        renderer.setHighlightZone('tongue_body');
        const tongue = container.querySelector('#test-tongue');
        expect(tongue.getAttribute('stroke')).toBe('#f59e0b');
    });

    it('highlightZone tongue_tip sets tongue stroke to accent color', () => {
        renderer.mount();
        renderer.setHighlightZone('tongue_tip');
        const tongue = container.querySelector('#test-tongue');
        expect(tongue.getAttribute('stroke')).toBe('#f59e0b');
    });

    it('highlightZone velum sets palate stroke to accent color', () => {
        renderer.mount();
        renderer.setHighlightZone('velum');
        const palate = container.querySelector('#test-palate');
        expect(palate.getAttribute('stroke')).toBe('#f59e0b');
    });

    it('highlightZone tongue_root sets tongue stroke to accent color', () => {
        renderer.mount();
        renderer.setHighlightZone('tongue_root');
        const tongue = container.querySelector('#test-tongue');
        expect(tongue.getAttribute('stroke')).toBe('#f59e0b');
    });

    it('jaw-group transform updates with lip_aperture', () => {
        renderer.mount();
        renderer.setState({ lip_aperture: 0.5 });
        const jawGroup = container.querySelector('#test-jaw-group');
        expect(jawGroup.getAttribute('transform')).toContain('translate(0, 14.00)');
        expect(jawGroup.getAttribute('transform')).toContain('rotate(-2.40, 225, 290)');
    });

    it('glottal_aperture updates glottis-hole points', () => {
        renderer.mount();
        renderer.setState({ glottal_aperture: 2 / 3 });
        const glottisHole = container.querySelector('#test-glottis-hole');
        const pts = glottisHole.getAttribute('points');
        expect(pts).toContain('0,-10');
    });

    it('nasal voicing opacity responds to velic_aperture', () => {
        renderer.mount();
        renderer.setState({ velic_aperture: 0.5 });
        const nasalVoicing = container.querySelector('#test-nasal-voicing');
        expect(nasalVoicing).toBeTruthy();
        expect(parseFloat(nasalVoicing.getAttribute('opacity'))).toBeGreaterThan(0);
    });

    it('tongue opacity decreases as lateral_tongue_drop increases', () => {
        renderer.mount();
        renderer.setState({ lateral_tongue_drop: 1 });
        const tongue = container.querySelector('#test-tongue');
        const opacity = parseFloat(tongue.getAttribute('opacity'));
        expect(opacity).toBeLessThan(1.0);
    });

    it('wind-icon appears when lateral_tongue_drop >= 20', () => {
        renderer.mount();
        renderer.setState({ lateral_tongue_drop: 0.625 });
        const wind = container.querySelector('#test-wind-icon');
        expect(parseFloat(wind.getAttribute('opacity'))).toBeGreaterThan(0);
    });

    it('constructor merges options.state with DEFAULT_STATE', async () => {
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.body, {
            state: { lip_aperture: 0.99 },
        });
        expect(r.state.lip_aperture).toBe(0.99);
        expect(r.state.lip_protrusion).toBe(0.71);
    });

    it('constructor uses prefix from options', async () => {
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.body, { prefix: 'myprefix' });
        expect(r.prefix).toBe('myprefix');
    });

    it('state is initialized with default values', async () => {
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.body);
        expect(r.state.lip_aperture).toBe(0.25);
        expect(r.state.lip_protrusion).toBe(0.71);
        expect(r.state.tongue_tip_constriction_location).toBe(0.2);
        expect(r.state.tongue_tip_constriction_degree).toBe(1);
        expect(r.state.lateral_tongue_drop).toBe(0);
        expect(r.state.velic_aperture).toBe(0);
        expect(r.state.tongue_body_constriction_location).toBe(0.7);
        expect(r.state.tongue_body_constriction_degree).toBe(1);
        expect(r.state.glottal_aperture).toBe(0);
    });

    it('maps tongue tip and tongue body to separate roof domains', async () => {
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.body);
        expect(r._mapLocation(0, 'tip')).toBeCloseTo(0.0, 4);
        expect(r._mapLocation(0.5, 'tip')).toBeCloseTo(0.135, 4);
        expect(r._mapLocation(1, 'tip')).toBeCloseTo(0.34, 4);
        expect(r._mapLocation(0, 'body')).toBeCloseTo(0.22, 4);
        expect(r._mapLocation(0.5, 'body')).toBeCloseTo(0.48, 4);
        expect(r._mapLocation(1, 'body')).toBeCloseTo(0.88, 4);
    });

    it('clamps tongue degree and labiodental_retraction to normalized range', async () => {
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.body);
        r.mount();
        r.setState({ tongue_tip_constriction_degree: 1.4, labiodental_retraction: 0.8 });
        expect(r.state.tongue_tip_constriction_degree).toBeCloseTo(1, 4);
        expect(r.state.labiodental_retraction).toBeCloseTo(0.8, 4);
        r.setState({ tongue_tip_constriction_degree: -0.2, labiodental_retraction: 1.5 });
        expect(r.state.tongue_tip_constriction_degree).toBeCloseTo(0, 4);
        expect(r.state.labiodental_retraction).toBeCloseTo(1, 4);
    });

    it('clips oral voicing at effective tongue closure anchors', async () => {
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.body);
        const clipX = r._getOralVoicingClipX({
            lipAperture: 10,
            lipProtrusion: 10,
            lateralDrop: 0,
            ttcd: 0,
            tbcd: 1,
            tip: { anchorX: 54 },
            body: { anchorX: 180 },
        });
        expect(clipX).toBe(54);
    });

    it('does not clip oral voicing for open tongue constrictions', async () => {
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.body);
        const clipX = r._getOralVoicingClipX({
            lipAperture: 10,
            lipProtrusion: 10,
            lateralDrop: 0,
            ttcd: 0.12,
            tbcd: 0.2,
            tip: { anchorX: 54 },
            body: { anchorX: 180 },
        });
        expect(clipX).toBe(0);
    });
});

describe('clamp (via renderer behavior)', () => {
    it('accepts out-of-range lip_aperture without throwing', async () => {
        document.body.innerHTML = '<div id="c"></div>';
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.getElementById('c'));
        r.mount();
        expect(() => r.setState({ lip_aperture: 200 })).not.toThrow();
        expect(r.state.lip_aperture).toBe(1);
    });

    it('accepts negative glottal_aperture without throwing', async () => {
        document.body.innerHTML = '<div id="c"></div>';
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.getElementById('c'));
        r.mount();
        expect(() => r.setState({ glottal_aperture: -50 })).not.toThrow();
        expect(r.state.glottal_aperture).toBe(0);
    });

    it('fires base contact glows at near-closure thresholds, fades along timeline, and resets on seek/reset', async () => {
        document.body.innerHTML = '<div id="c"></div>';
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.getElementById('c'), { prefix: 'glow' });
        r.mount();
        expect(r.contactExaggeration.showContactHighlight).toBe(false);

        // Near-closure values (not 0.00, but clearly closed in normalized space)
        r.setState({
            tongue_tip_constriction_degree: 0.08,
            tongue_body_constriction_degree: 0.35,
            lip_aperture: 0.07,
        }, { timeS: 1.0 });
        expect(r.$('tip-contact-glow').getAttribute('opacity')).toBe('1');
        expect(r.$('upper-lip-contact-glow').getAttribute('opacity')).toBe('1');
        expect(r.$('body-contact-glow').getAttribute('opacity')).toBe('0');

        // Linear timeline decay halfway through 0.55s window
        r.setState({
            tongue_tip_constriction_degree: 0.45,
            tongue_body_constriction_degree: 0.14,
            lip_aperture: 0.3,
        }, { timeS: 1.275 });
        const decayed = Number(r.$('tip-contact-glow').getAttribute('opacity'));
        expect(decayed).toBeCloseTo(0.5, 2);
        expect(r.$('body-contact-glow').getAttribute('opacity')).toBe('1');

        // Seeking backwards clears prior glow state so no stale glow remains
        r.setState({
            tongue_tip_constriction_degree: 0.45,
            tongue_body_constriction_degree: 0.5,
            lip_aperture: 0.3,
        }, { timeS: 0.2 });
        expect(r.$('tip-contact-glow').getAttribute('opacity')).toBe('0');
        expect(r.$('body-contact-glow').getAttribute('opacity')).toBe('0');
        expect(r.$('upper-lip-contact-glow').getAttribute('opacity')).toBe('0');
    });

    it('shows labiodental contact glow and keeps acoustic sibilant airflow inside SVG viewBox', async () => {
        document.body.innerHTML = '<div id="c"></div>';
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.getElementById('c'), { prefix: 'sib' });
        r.mount();

        r.setState({ labiodental_retraction: 0.8, lip_aperture: 0.1, sibilance: 0.0 });
        expect(r.$('labiodental-contact-glow').getAttribute('opacity')).toBe('1');
        expect(r.$('upper-lip-contact-glow').getAttribute('opacity')).toBe('0');

        // Acoustic sibilance drives constriction-airflow even when raw TTCD > 0.16, and keeps x >= 0
        r.setState({
            labiodental_retraction: 0,
            lip_aperture: 0.2,
            lip_protrusion: 1.0,
            tongue_tip_constriction_degree: 0.25,
            tongue_body_constriction_degree: 0.3,
            sibilance: 0.85,
        });
        const air = r.$('constriction-airflow');
        expect(Number(air.getAttribute('opacity'))).toBeGreaterThan(0.7);
        const coords = air.getAttribute('d').match(/-?\d+(?:\.\d+)?/g).map(Number);
        expect(Math.min(...coords)).toBeGreaterThanOrEqual(0);
    });

    it('renders R6 13-channel blade and tip-pitch geometry when blade fields are provided', async () => {
        document.body.innerHTML = '<div id="r6"></div>';
        const mod = await import('../../static/js/svg_articulatory_renderer.js');
        const r = new mod.SvgArticulatoryRenderer(document.getElementById('r6'), { prefix: 'r6' });
        r.mount();

        // Legacy 9-ch state has no blade segment (3 cubic segments in tongue path)
        r.setState({
            tongue_tip_constriction_location: 0.2,
            tongue_tip_constriction_degree: 0.3,
            tongue_body_constriction_location: 0.75,
            tongue_body_constriction_degree: 0.4,
        });
        expect(r.geometrySnapshot().blade).toBeUndefined();
        const legacyD = r.$('tongue').getAttribute('d');
        expect((legacyD.match(/ C /g) || []).length).toBe(3);

        // R6 aliases activate blade segment (4 cubic segments) and expose blade snapshot
        r.setState({
            APX_S: 0.15,
            APX_CD: 0.25,
            APX_PITCH: 0.8,
            BLCL: 0.45,
            BLCD: 0.2,
            TBCL: 0.8,
            TBCD: 0.5,
            LAB_RET: 0.4,
        });
        const snap = r.geometrySnapshot();
        expect(snap.blade).toBeDefined();
        expect(Number.isFinite(snap.blade.gap)).toBe(true);
        const r6D = r.$('tongue').getAttribute('d');
        expect((r6D.match(/ C /g) || []).length).toBe(4);
        expect(r.state.tongue_tip_pitch).toBeCloseTo(0.8, 3);
        expect(r.state.labiodental_retraction).toBeCloseTo(0.4, 3);

        // Switching back to a full 9-ch frame without blade keys clears blade & resets tip pitch
        r.setState({
            lip_aperture: 0.3,
            tongue_tip_constriction_location: 0.2,
            tongue_tip_constriction_degree: 0.3,
            tongue_body_constriction_location: 0.75,
            tongue_body_constriction_degree: 0.4,
        });
        expect(r.geometrySnapshot().blade).toBeUndefined();
        expect(r.state.tongue_tip_pitch).toBeCloseTo(0.5, 4);
        expect((r.$('tongue').getAttribute('d').match(/ C /g) || []).length).toBe(3);

        // Null blade keys from Pydantic AnimationFrame also clear blade
        r.setState({ BLCL: 0.45, BLCD: 0.2, APX_PITCH: 0.9 });
        expect(r.geometrySnapshot().blade).toBeDefined();
        r.setState({
            lip_aperture: 0.3,
            tongue_tip_constriction_location: 0.2,
            tongue_body_constriction_location: 0.75,
            tongue_blade_constriction_location: null,
            tongue_blade_constriction_degree: null,
            tongue_tip_pitch: null,
        });
        expect(r.geometrySnapshot().blade).toBeUndefined();
        expect(r.state.tongue_tip_pitch).toBeCloseTo(0.5, 4);

        // Close tip and body (< 0.06 apart) omits blade snapshot matching _render()
        r.setState({
            APX_S: 1.0,
            BLCL: 0.5,
            BLCD: 0.3,
            TBCL: 0.0,
        });
        expect(r.geometrySnapshot().blade).toBeUndefined();
    });
});
