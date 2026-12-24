import {
    DEFAULT_STATE,
    FRAME_RENDER_INTERVAL_MS,
    JAW_HINGE_PIVOT,
    LIP_APERTURE_MAX,
    LIP_PROTRUSION_MAX,
    VELIC_APERTURE_MAX,
    buildRoofTrack,
    buildVisiblePalateGeometry,
    clamp,
    computeEffectiveDegrees,
    computeGeometrySnapshot,
    getOralVoicingClipX,
    getTonguePoint,
    lerp,
    mapLocation,
    normalizeArticulatoryState,
    normalizeContactExaggeration,
    resolveStateUpdate,
    transformJawPoint,
} from './svg_articulatory_geometry.js';
import { SVG_ELEMENT_IDS, createSvgMarkup, renderHighlightZone } from './svg_articulatory_markup.js';
import {
    renderContactGlowsAndAirflow,
    renderFaceAndPalate,
    renderGlottisAndGuides,
    renderTongueGeometry,
    renderTractFillsAndVoicing,
} from './svg_articulatory_parts.js';

export { DEFAULT_STATE };

export class SvgArticulatoryRenderer {
    constructor(container, options = {}) {
        this.container = container;
        this.prefix = options.prefix || 'svg-articulatory';
        this.state = normalizeArticulatoryState({ ...DEFAULT_STATE, ...(options.state || {}) });
        this.highlightZone = options.highlightZone || null;
        this.isRunning = false;
        this.animationId = null;
        this._voicingOffset = 0;
        this._lastFrameRenderAt = 0;
        this._frameDirty = true;
        this._mounted = false;
        this._hasRendered = false;
        this._elements = {};
        this._contactGlowLastClosed = { tip: -Infinity, body: -Infinity, lip: -Infinity, labiodental: -Infinity };
        this._lastGlowTimeS = null;
        this.showHistory = options.showHistory !== false;
        this.maxHistory = options.maxHistory || 20;
        this.history = [];
        this.contactExaggeration = normalizeContactExaggeration({}, options.contactExaggeration, Boolean(options.exaggerateContact));
    }

    setContactExaggeration(config = {}) {
        this.contactExaggeration = normalizeContactExaggeration(this.contactExaggeration, config);
        if (this._mounted) this.render();
    }

    mount() {
        if (!this.container || this._mounted) return;
        this.container.innerHTML = createSvgMarkup(this.prefix);
        this._cacheElements();
        this._mounted = true;
        this.render();
    }

    _cacheElements() {
        for (const id of SVG_ELEMENT_IDS) {
            this._elements[id] = this.container.querySelector(`#${this.prefix}-${id}`);
        }
    }

    $(name) { return this._elements[name]; }
    setState(nextState, options = {}) { this.setNormalizedState(nextState, options); }

    setNormalizedState(nextState, options = {}) {
        this.state = resolveStateUpdate(this.state, nextState);
        this._frameDirty = true;
        if (!this._mounted) {
            this.mount();
            if (this._hasRendered && (!options || Object.keys(options).length === 0)) return;
        }
        this.render(options);
    }

    setHighlightZone(zone) {
        this.highlightZone = zone;
        this._frameDirty = true;
        this.render();
    }

    startAnimation() {
        if (this.isRunning) return;
        this.isRunning = true;
        const tick = (timestamp) => {
            if (!this.isRunning) return;
            this._renderVoicing(timestamp);
            if (this._frameDirty && (timestamp - this._lastFrameRenderAt >= FRAME_RENDER_INTERVAL_MS)) {
                this._renderFrame();
                this._lastFrameRenderAt = timestamp;
                this._frameDirty = false;
            }
            this.animationId = requestAnimationFrame(tick);
        };
        this.animationId = requestAnimationFrame(tick);
    }

    stopAnimation() {
        this.isRunning = false;
        if (this.animationId) { cancelAnimationFrame(this.animationId); this.animationId = null; }
    }

    destroy() {
        this.stopAnimation();
        if (this.container) this.container.innerHTML = '';
        this._mounted = false;
        this._hasRendered = false;
        this._elements = {};
        this.history = [];
        this._contactGlowLastClosed = { tip: -Infinity, body: -Infinity, lip: -Infinity, labiodental: -Infinity };
        this._lastGlowTimeS = null;
    }

    render(options = {}) {
        if (!this._mounted) this.mount();
        this._renderFrame(options);
        this._hasRendered = true;
        this._lastFrameRenderAt = performance.now();
        this._frameDirty = false;
        this._renderVoicing(performance.now());
    }

    geometrySnapshot() { return computeGeometrySnapshot(this.state, this.contactExaggeration); }
    _effectiveDegrees() { return computeEffectiveDegrees(this.state, this.contactExaggeration); }
    _mapLocation(location, domain) { return mapLocation(location, domain); }
    _getOralVoicingClipX(params) { return getOralVoicingClipX(params); }

    _renderFrame(options = {}) {
        const s = this.state;
        const eff = computeEffectiveDegrees(s, this.contactExaggeration);
        const la = eff.la * LIP_APERTURE_MAX;
        const lpOffset = s.lip_protrusion >= 0.5
            ? lerp(0, LIP_PROTRUSION_MAX, (s.lip_protrusion - 0.5) * 2)
            : lerp(-4, 0, s.lip_protrusion * 2);
        const ldr = s.labiodental_retraction;
        const ttcl = clamp(s.tongue_tip_constriction_location, 0, 1);
        const ttcd = eff.ttcd;
        const lat = s.lateral_tongue_drop * 40;
        const vel = s.velic_aperture * VELIC_APERTURE_MAX;
        const tbcl = clamp(s.tongue_body_constriction_location, 0, 1);
        const tbcd = eff.tbcd;
        const glo = s.glottal_aperture * 30;
        const visiblePalateGeometry = buildVisiblePalateGeometry(vel);
        const roofTrack = buildRoofTrack(visiblePalateGeometry);
        const jawTy = la * 0.7;
        const jawDeg = -la * 0.12;
        const jawTransform = jawDeg === 0
            ? `translate(0, ${jawTy})`
            : `translate(0, ${jawTy.toFixed(2)}) rotate(${jawDeg.toFixed(2)}, ${JAW_HINGE_PIVOT.x}, ${JAW_HINGE_PIVOT.y})`;
        this.$('jaw-group')?.setAttribute('transform', jawTransform);
        this.$('lower-teeth-group')?.setAttribute('transform', jawTransform);
        this.$('roof-track-debug')?.setAttribute('d', roofTrack.path);

        const $ = (name) => this.$(name);
        const face = renderFaceAndPalate($, { la, lpOffset, ldr, visiblePalateGeometry });
        const tip = getTonguePoint(ttcl, ttcd, 'tip', roofTrack);
        const body = getTonguePoint(tbcl, tbcd, 'body', roofTrack);
        const lowerLipG0 = transformJawPoint(face.lowerLipStartX, face.lowerLipStartY, jawTy, jawDeg);
        renderContactGlowsAndAirflow(this, { s, ldr, tip, body, lowerLipG0, bilabialContactX: face.bilabialContactX }, options);
        const tongue = renderTongueGeometry(this, { eff, la, lat, ldr, ttcd, tbcd, jawTy, jawDeg, roofTrack, tip, body, bilabialContactX: face.bilabialContactX });
        renderTractFillsAndVoicing($, { la, lpOffset, lat, vel, ttcd, tbcd, jawTy, jawDeg, tip, body, visiblePalateGeometry, face, lowerLipG0, tongue });
        renderGlottisAndGuides(this, { glo, tip, body });
        renderHighlightZone($, this.highlightZone);
    }

    _updateHistory(tip, body) {
        if (!this.showHistory) return;
        this.history.unshift({ tip: { x: tip.targetX, y: tip.targetY }, body: { x: body.targetX, y: body.targetY } });
        if (this.history.length > this.maxHistory) this.history.pop();
    }

    _renderHistory() {
        const group = this.$('tongue-trail-group');
        if (!group) return;
        if (!this.showHistory || this.history.length < 2) { group.innerHTML = ''; return; }
        let html = '';
        for (let i = 0; i < this.history.length; i += 1) {
            const alpha = 1.0 - (i / this.maxHistory);
            if (alpha <= 0) break;
            const size = 2 * alpha;
            const h = this.history[i];
            html += `<circle cx="${h.tip.x}" cy="${h.tip.y}" r="${size}" fill="#e11d48" opacity="${alpha * 0.5}" />`;
            html += `<circle cx="${h.body.x}" cy="${h.body.y}" r="${size}" fill="#e11d48" opacity="${alpha * 0.5}" />`;
        }
        group.innerHTML = html;
    }

    _renderVoicing(timestamp) {
        this.$('constriction-airflow')?.setAttribute('stroke-dashoffset', String(-(timestamp / 25) % 14));
        const line = this.$('voicing-line');
        const pattern = this.$('voicing-pattern');
        const intensity = 1 - this.state.glottal_aperture;
        if (!line || !pattern) return;
        if (intensity > 0) {
            const speed = 0.5 + intensity * 2.5;
            this._voicingOffset = (this._voicingOffset - speed) % 24;
            const wobble = Math.sin(timestamp * 0.005) * 3;
            pattern.setAttribute('patternTransform', `rotate(45) translate(${this._voicingOffset}, ${wobble})`);
            line.setAttribute('stroke-width', String(intensity * 5));
        } else {
            line.setAttribute('stroke-width', '0');
        }
    }
}

if (typeof window !== 'undefined') {
    window.SvgArticulatoryRenderer = SvgArticulatoryRenderer;
    window.SvgArticulatoryDefaultState = DEFAULT_STATE;
}
