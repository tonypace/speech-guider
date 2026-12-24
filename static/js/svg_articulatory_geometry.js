export const DEFAULT_STATE = {
    lip_aperture: 0.25,
    lip_protrusion: 0.71,
    labiodental_retraction: 0,
    sibilance: 0,
    tongue_tip_constriction_location: 0.2,
    tongue_tip_constriction_degree: 1,
    lateral_tongue_drop: 0,
    velic_aperture: 0,
    tongue_body_constriction_location: 0.7,
    tongue_body_constriction_degree: 1,
    glottal_aperture: 0,
};

export const CONTACT_GLOW_DECAY_S = 0.55;
export const TEETH = [[50, 265], [53, 256], [56, 247], [60, 239]];
export const ALVEOLAR_RIDGE = [[60, 239], [80, 237], [98, 207], [122, 192]];
export const HARD_PALATE = [[122, 192], [155, 172], [205, 172], [240, 190]];
export const TONGUE_BLADE_REST_DISTANCE = 34;
export const LIP_APERTURE_MAX = 40;
export const LIP_PROTRUSION_MAX = 14;
export const VELIC_APERTURE_MAX = 40;
export const JAW_HINGE_PIVOT = { x: 225, y: 290 };
export const FRAME_RENDER_INTERVAL_MS = 33;

const TIP_DOMAIN_START = 0.0;
const TIP_DOMAIN_MID = 0.135;
const TIP_DOMAIN_END = 0.34;
const BLADE_DOMAIN_START = 0.12;
const BLADE_DOMAIN_MID = 0.28;
const BLADE_DOMAIN_END = 0.50;
const BODY_DOMAIN_START = 0.22;
const BODY_DOMAIN_MID = 0.48;
const BODY_DOMAIN_END = 0.88;
const PHARYNX_START = 0.86;
const DEFAULT_SOFT_PALATE = [HARD_PALATE[3], [260, 190], [275, 205], [280, 230]];
const DEFAULT_THROAT = [DEFAULT_SOFT_PALATE[3], [290, 270], [300, 320], [300, 350]];
const TONGUE_TIP_REST_DISTANCE = 32;
const TONGUE_BODY_REST_DISTANCE = 36;
const ORAL_REFERENCE_POINT = { x: 190, y: 300 };

const STATE_ALIASES = [
    ['LA', 'lip_aperture'], ['LP', 'lip_protrusion'], ['LAB_RET', 'labiodental_retraction'],
    ['APX_S', 'tongue_tip_constriction_location'], ['TTCL', 'tongue_tip_constriction_location'],
    ['APX_CD', 'tongue_tip_constriction_degree'], ['TTCD', 'tongue_tip_constriction_degree'],
    ['APX_PITCH', 'tongue_tip_pitch'], ['BLCL', 'tongue_blade_constriction_location'],
    ['BLCD', 'tongue_blade_constriction_degree'], ['TBCL', 'tongue_body_constriction_location'],
    ['TBCD', 'tongue_body_constriction_degree'], ['VEL', 'velic_aperture'],
    ['GLO', 'glottal_aperture'], ['LAT', 'lateral_tongue_drop'],
];

const hasValue = (v) => v !== undefined && v !== null;

export function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
export function lerp(start, end, t) { return start + (end - start) * t; }
export function distance(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }
export function cubicPath([, first, second, end]) { return `C ${first.join(' ')}, ${second.join(' ')}, ${end.join(' ')}`; }

export function normalizedScalar(value, fallback) {
    const numericValue = Number(value);
    return Number.isFinite(numericValue) ? clamp(numericValue, 0, 1) : fallback;
}

export function cubicPoint(p0, p1, p2, p3, t) {
    const mt = 1 - t;
    return {
        x: (mt ** 3) * p0.x + 3 * (mt ** 2) * t * p1.x + 3 * mt * (t ** 2) * p2.x + (t ** 3) * p3.x,
        y: (mt ** 3) * p0.y + 3 * (mt ** 2) * t * p1.y + 3 * mt * (t ** 2) * p2.y + (t ** 3) * p3.y,
    };
}

export function cubicLength(curve, steps = 70) {
    const [p0, p1, p2, p3] = curve.map(([x, y]) => ({ x, y }));
    let length = 0;
    let prev = p0;
    for (let index = 1; index <= steps; index += 1) {
        const pt = cubicPoint(p0, p1, p2, p3, index / steps);
        length += distance(prev, pt);
        prev = pt;
    }
    return length;
}

export function sampleRoofSection(curves, steps, start, end, startLength = 0) {
    const samples = [];
    let sectionLength = 0;
    for (let curveIndex = 0; curveIndex < curves.length; curveIndex += 1) {
        const [p0, p1, p2, p3] = curves[curveIndex].map(([x, y]) => ({ x, y }));
        const initialStep = curveIndex === 0 ? 0 : 1;
        for (let index = initialStep; index <= steps; index += 1) {
            const point = cubicPoint(p0, p1, p2, p3, index / steps);
            if (samples.length) sectionLength += distance(samples[samples.length - 1], point);
            samples.push({ ...point, length: startLength + sectionLength });
        }
    }
    const denom = sectionLength || 1;
    return {
        samples: samples.map((point, idx) => ({
            ...point,
            position: idx === samples.length - 1 ? end : lerp(start, end, (point.length - startLength) / denom),
        })),
        sectionLength,
        endLength: startLength + sectionLength,
    };
}

export function transformJawPoint(x, y, jawTy, jawDeg) {
    if (!jawDeg) return { x, y: y + jawTy };
    const rad = (jawDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dx = x - JAW_HINGE_PIVOT.x;
    const dy = y - JAW_HINGE_PIVOT.y;
    return {
        x: JAW_HINGE_PIVOT.x + dx * cos - dy * sin,
        y: JAW_HINGE_PIVOT.y + dx * sin + dy * cos + jawTy,
    };
}

const DEFAULT_TEETH_LENGTH = cubicLength(TEETH, 70);
const DEFAULT_ALVEOLAR_LENGTH = cubicLength(ALVEOLAR_RIDGE, 70);
const DEFAULT_HARD_PALATE_LENGTH = cubicLength(HARD_PALATE, 70);
const DEFAULT_ANTERIOR_LENGTH = DEFAULT_TEETH_LENGTH + DEFAULT_ALVEOLAR_LENGTH + DEFAULT_HARD_PALATE_LENGTH;
const DEFAULT_CLOSED_TOTAL_LENGTH = (
    DEFAULT_ANTERIOR_LENGTH
    + cubicLength(DEFAULT_SOFT_PALATE, 128)
    + cubicLength(DEFAULT_THROAT, 128)
);
const ALVEOLAR_END = (DEFAULT_TEETH_LENGTH + DEFAULT_ALVEOLAR_LENGTH) / DEFAULT_CLOSED_TOTAL_LENGTH;
const SOFT_PALATE_START = DEFAULT_ANTERIOR_LENGTH / DEFAULT_CLOSED_TOTAL_LENGTH;
const ANTERIOR_ROOF_SECTION = sampleRoofSection([TEETH, ALVEOLAR_RIDGE, HARD_PALATE], 70, 0, SOFT_PALATE_START, 0);
const ANTERIOR_ROOF = ANTERIOR_ROOF_SECTION.samples;
const ANTERIOR_ROOF_LENGTH = ANTERIOR_ROOF_SECTION.endLength;

const _clampRange = (raw, fallback, min, max) => clamp(Number(raw ?? fallback) || fallback, min, max);

export function normalizeContactExaggeration(current, next, defaultEnabled = false) {
    const base = current || {};
    const cfg = typeof next === 'boolean' ? { enabled: next } : (next || {});
    const enabled = Boolean(cfg.enabled ?? base.enabled ?? defaultEnabled);
    const showContactHighlight = cfg.showContactHighlight !== undefined
        ? Boolean(cfg.showContactHighlight)
        : Boolean(base.showContactHighlight ?? enabled);
    const scalar = (key, fb) => normalizedScalar(cfg[key] ?? base[key] ?? fb, fb);
    const ranged = (key, fb, lo, hi) => _clampRange(cfg[key] ?? base[key], fb, lo, hi);
    return {
        ...base, ...cfg, enabled, showContactHighlight,
        tipFloor: scalar('tipFloor', 0.38),
        bodyFloor: scalar('bodyFloor', 0.38),
        lipFloor: scalar('lipFloor', 0.39),
        knee: scalar('knee', 0.56),
        gamma: ranged('gamma', 1.85, 0.5, 4.0),
        winnerGain: ranged('winnerGain', 1.15, 0, 3.0),
        maxHalfSpan: ranged('maxHalfSpan', 0.045, 0.012, 0.09),
    };
}

function _pickScalar(state, keys, fallback) {
    for (const key of keys) {
        if (hasValue(state[key])) return normalizedScalar(state[key], fallback);
    }
    return fallback;
}

export function normalizeArticulatoryState(state) {
    const s = state || {};
    return {
        ...DEFAULT_STATE, ...s, _hasBlade: Boolean(s._hasBlade),
        lip_aperture: _pickScalar(s, ['lip_aperture', 'LA'], DEFAULT_STATE.lip_aperture),
        lip_protrusion: _pickScalar(s, ['lip_protrusion', 'LP'], DEFAULT_STATE.lip_protrusion),
        labiodental_retraction: _pickScalar(s, ['labiodental_retraction', 'LAB_RET'], DEFAULT_STATE.labiodental_retraction),
        sibilance: _pickScalar(s, ['sibilance'], DEFAULT_STATE.sibilance),
        tongue_tip_constriction_location: _pickScalar(s, ['tongue_tip_constriction_location', 'APX_S', 'TTCL'], DEFAULT_STATE.tongue_tip_constriction_location),
        tongue_tip_constriction_degree: _pickScalar(s, ['tongue_tip_constriction_degree', 'APX_CD', 'TTCD'], DEFAULT_STATE.tongue_tip_constriction_degree),
        tongue_tip_pitch: _pickScalar(s, ['tongue_tip_pitch', 'APX_PITCH'], 0.5),
        tongue_blade_constriction_location: _pickScalar(s, ['tongue_blade_constriction_location', 'BLCL'], 0.5),
        tongue_blade_constriction_degree: _pickScalar(s, ['tongue_blade_constriction_degree', 'BLCD'], 0.5),
        lateral_tongue_drop: _pickScalar(s, ['lateral_tongue_drop', 'LAT'], DEFAULT_STATE.lateral_tongue_drop),
        velic_aperture: _pickScalar(s, ['velic_aperture', 'VEL'], DEFAULT_STATE.velic_aperture),
        tongue_body_constriction_location: _pickScalar(s, ['tongue_body_constriction_location', 'TBCL'], DEFAULT_STATE.tongue_body_constriction_location),
        tongue_body_constriction_degree: _pickScalar(s, ['tongue_body_constriction_degree', 'TBCD'], DEFAULT_STATE.tongue_body_constriction_degree),
        glottal_aperture: _pickScalar(s, ['glottal_aperture', 'GLO'], DEFAULT_STATE.glottal_aperture),
    };
}

function _stateProvidesBlade(nextState) {
    if (!nextState) return false;
    return ['tongue_blade_constriction_location', 'tongue_blade_constriction_degree', 'BLCL', 'BLCD']
        .some((key) => hasValue(nextState[key]));
}

function _stateClearsBlade(nextState, providesBlade) {
    if (!nextState) return false;
    if (nextState.tongue_blade_constriction_location === null || nextState.tongue_blade_constriction_degree === null) {
        return true;
    }
    return !providesBlade
        && hasValue(nextState.tongue_tip_constriction_location)
        && hasValue(nextState.tongue_body_constriction_location)
        && hasValue(nextState.lip_aperture);
}

export function resolveStateUpdate(prevState, nextState) {
    const providesBlade = _stateProvidesBlade(nextState);
    const clearsBlade = _stateClearsBlade(nextState, providesBlade);
    const mapped = { ...nextState };
    for (const [shortKey, canonicalKey] of STATE_ALIASES) {
        if (hasValue(mapped[shortKey]) && !hasValue(mapped[canonicalKey])) {
            mapped[canonicalKey] = mapped[shortKey];
        }
        delete mapped[shortKey];
    }
    if (nextState?._hasBlade !== undefined) mapped._hasBlade = Boolean(nextState._hasBlade);
    else if (providesBlade) mapped._hasBlade = true;
    else if (clearsBlade) mapped._hasBlade = false;
    else mapped._hasBlade = Boolean(prevState?._hasBlade);
    if (!mapped._hasBlade && !hasValue(mapped.tongue_tip_pitch)) mapped.tongue_tip_pitch = 0.5;
    return normalizeArticulatoryState({ ...prevState, ...mapped });
}

export function buildVisiblePalateGeometry(vel) {
    const velFactor = clamp(vel / 40, 0, 1);
    const velumEndX = lerp(280, 250, velFactor);
    const velumEndY = lerp(230, 235, velFactor);
    const softPalateControl1X = lerp(260, 245, velFactor);
    const softPalateControl1Y = lerp(190, 210, velFactor);
    const softPalateControl2X = lerp(275, 248, velFactor);
    const softPalateControl2Y = lerp(205, 225, velFactor);
    const throatCurveControl1X = lerp(290, 270, velFactor);
    const throatCurveControl1Y = lerp(270, 280, velFactor);
    const throatCurveControl2X = lerp(300, 290, velFactor);
    const throatCurveControl2Y = lerp(320, 320, velFactor);
    const softPalate = [HARD_PALATE[3], [softPalateControl1X, softPalateControl1Y], [softPalateControl2X, softPalateControl2Y], [velumEndX, velumEndY]];
    const throat = [softPalate[3], [throatCurveControl1X, throatCurveControl1Y], [throatCurveControl2X, throatCurveControl2Y], [300, 350]];
    const palateCurves = [ALVEOLAR_RIDGE, HARD_PALATE, softPalate].map(cubicPath).join(' ');
    return {
        path: `M ${ALVEOLAR_RIDGE[0].join(' ')} ${palateCurves}`,
        palateCurves, throatClosure: cubicPath(throat), softPalate, throat,
        velumEndX, velumEndY, throatCurveControl1X, throatCurveControl1Y,
        throatCurveControl2X, throatCurveControl2Y, softPalateControl1X,
        softPalateControl1Y, softPalateControl2X, softPalateControl2Y,
    };
}

export function buildRoofTrack(geometry) {
    const softPalateSection = sampleRoofSection([geometry.softPalate], 128, SOFT_PALATE_START, PHARYNX_START, ANTERIOR_ROOF_LENGTH);
    const throatSection = sampleRoofSection([geometry.throat], 128, PHARYNX_START, 1, softPalateSection.endLength);
    return {
        path: `M ${TEETH[0].join(' ')} ${cubicPath(TEETH)} ${geometry.palateCurves} ${geometry.throatClosure}`,
        samples: [...ANTERIOR_ROOF, ...softPalateSection.samples.slice(1), ...throatSection.samples.slice(1)],
        totalLength: throatSection.endLength,
        end: { x: 300, y: 350 },
    };
}

export function sampleRoofTrack(roofTrack, s) {
    const position = clamp(s, 0, 1);
    const samples = roofTrack.samples;
    if (!samples.length) return { anchorX: 0, anchorY: 0, inwardNormalX: 0, inwardNormalY: 1 };
    let index = samples.findIndex((sample) => sample.position >= position);
    if (index < 0) index = samples.length - 1;
    const upper = samples[index];
    const lower = samples[Math.max(0, index - 1)];
    const next = samples[Math.min(samples.length - 1, index + 1)];
    const previous = samples[Math.max(0, index - 2)];
    const weight = upper.position > lower.position ? (position - lower.position) / (upper.position - lower.position) : 1;
    const current = { x: lerp(lower.x, upper.x, weight), y: lerp(lower.y, upper.y, weight) };
    let normalX = -lerp(upper.y - previous.y, next.y - lower.y, weight);
    let normalY = lerp(upper.x - previous.x, next.x - lower.x, weight);
    const normalLength = Math.hypot(normalX, normalY) || 1;
    normalX /= normalLength;
    normalY /= normalLength;
    if ((normalX * (ORAL_REFERENCE_POINT.x - current.x)) + (normalY * (ORAL_REFERENCE_POINT.y - current.y)) < 0) {
        normalX *= -1;
        normalY *= -1;
    }
    return { anchorX: current.x, anchorY: current.y, inwardNormalX: normalX, inwardNormalY: normalY };
}

export function mapLocation(location, domain) {
    const value = clamp(location, 0, 1);
    const spans = {
        tip: [TIP_DOMAIN_START, TIP_DOMAIN_MID, TIP_DOMAIN_END],
        blade: [BLADE_DOMAIN_START, BLADE_DOMAIN_MID, BLADE_DOMAIN_END],
        body: [BODY_DOMAIN_START, BODY_DOMAIN_MID, BODY_DOMAIN_END],
    };
    const [start, mid, end] = spans[domain] || spans.body;
    return value <= 0.5 ? lerp(start, mid, value * 2) : lerp(mid, end, (value - 0.5) * 2);
}

export function surfaceForRoofPosition(position) {
    const value = clamp(position, 0, 1);
    if (value < 0.035) return 'upper_teeth';
    if (value < ALVEOLAR_END) return 'alveolar_ridge';
    if (value < SOFT_PALATE_START) return 'hard_palate';
    if (value < PHARYNX_START) return 'velum';
    return 'pharynx';
}

export function projectInside(anchor, normal, point, minimumDistance = 2) {
    const inwardDistance = ((point.x - anchor.x) * normal.x) + ((point.y - anchor.y) * normal.y);
    if (inwardDistance >= minimumDistance) return point;
    const correction = minimumDistance - inwardDistance;
    return { x: point.x + normal.x * correction, y: point.y + normal.y * correction };
}

export function signedRoofDistance(point, roofTrack) {
    const samples = roofTrack.samples;
    let best = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < samples.length; i += 1) {
        const dx = samples[i].x - point.x;
        const dy = samples[i].y - point.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) { best = i; bestDistSq = distSq; }
    }
    const current = samples[best];
    const before = samples[Math.max(0, best - 1)];
    const after = samples[Math.min(samples.length - 1, best + 1)];
    let nx = -(after.y - before.y);
    let ny = after.x - before.x;
    const length = Math.hypot(nx, ny) || 1;
    nx /= length;
    ny /= length;
    if (nx * (ORAL_REFERENCE_POINT.x - current.x) + ny * (ORAL_REFERENCE_POINT.y - current.y) < 0) {
        nx *= -1;
        ny *= -1;
    }
    return { sd: (point.x - current.x) * nx + (point.y - current.y) * ny, nx, ny };
}

function _applyRoofPush(c1, c2, pt, t, roofTrack, adjustP1, adjustP2) {
    const { sd, nx, ny } = signedRoofDistance(pt, roofTrack);
    if (sd >= 0) return { c1, c2, adjusted: false };
    const b1 = adjustP1 ? 3 * ((1 - t) ** 2) * t : 0;
    const b2 = adjustP2 ? 3 * (1 - t) * (t ** 2) : 0;
    const denom = b1 + b2;
    if (denom <= 1e-6) return { c1, c2, adjusted: false };
    const shift = (-sd + 0.15) / denom;
    return {
        c1: adjustP1 ? { x: c1.x + nx * shift, y: c1.y + ny * shift } : c1,
        c2: adjustP2 ? { x: c2.x + nx * shift, y: c2.y + ny * shift } : c2,
        adjusted: true,
    };
}

function _constrainSegmentPass(p0, c1, c2, p3, roofTrack, adjustP1, adjustP2) {
    const samplesPerPass = 40;
    let adjusted = false;
    let nextC1 = c1;
    let nextC2 = c2;
    for (let step = 1; step < samplesPerPass; step += 1) {
        const t = step / samplesPerPass;
        const pt = cubicPoint(p0, nextC1, nextC2, p3, t);
        const pushed = _applyRoofPush(nextC1, nextC2, pt, t, roofTrack, adjustP1, adjustP2);
        nextC1 = pushed.c1;
        nextC2 = pushed.c2;
        if (pushed.adjusted) adjusted = true;
    }
    return { c1: nextC1, c2: nextC2, adjusted };
}

export function constrainSegmentInsideRoof(p0, p1, p2, p3, roofTrack, adjustP1 = true, adjustP2 = true) {
    let c1 = { ...p1 };
    let c2 = { ...p2 };
    for (let pass = 0; pass < 6; pass += 1) {
        const res = _constrainSegmentPass(p0, c1, c2, p3, roofTrack, adjustP1, adjustP2);
        c1 = res.c1;
        c2 = res.c2;
        if (!res.adjusted) break;
    }
    return [c1, c2];
}

export function getTonguePoint(location, degree, domain, roofTrack) {
    const roofPosition = mapLocation(location, domain);
    const anchor = sampleRoofTrack(roofTrack, roofPosition);
    const restDistance = domain === 'tip'
        ? TONGUE_TIP_REST_DISTANCE
        : (domain === 'blade' ? TONGUE_BLADE_REST_DISTANCE : TONGUE_BODY_REST_DISTANCE);
    const distanceFromRoof = normalizedScalar(degree, 1) * restDistance;
    return {
        ...anchor,
        roofPosition,
        surface: surfaceForRoofPosition(roofPosition),
        distanceFromRoof,
        targetX: anchor.anchorX + anchor.inwardNormalX * distanceFromRoof,
        targetY: anchor.anchorY + anchor.inwardNormalY * distanceFromRoof,
    };
}

export const isEffectiveTongueClosure = (normalizedDegree, lateralDrop) => normalizedDegree <= 0.03 && lateralDrop < 8;
export const hasTongueSurfaceContact = (normalizedDegree) => normalizedDegree <= 0.03;
export const hasTipContactGlow = (ttcd, tbcd) => ttcd <= 0.03 || (ttcd <= 0.12 && ttcd <= tbcd);
export const hasBodyContactGlow = (tbcd, ttcd) => tbcd <= 0.03 || (tbcd <= 0.17 && tbcd <= ttcd);
export const hasLipContactGlow = (lipApertureNorm, ldr) => ldr < 0.5 && lipApertureNorm <= 0.09;
export const hasLabiodentalContactGlow = (ldr) => ldr >= 0.5;
export const isEffectiveLipClosure = (lipAperture) => lipAperture <= 2;

export function contactPatchHandles(point, roofTrack, halfSpan = 0.012) {
    const before = sampleRoofTrack(roofTrack, point.roofPosition - halfSpan);
    const after = sampleRoofTrack(roofTrack, point.roofPosition + halfSpan);
    return {
        before: { x: before.anchorX + before.inwardNormalX * 0.5, y: before.anchorY + before.inwardNormalY * 0.5 },
        after: { x: after.anchorX + after.inwardNormalX * 0.5, y: after.anchorY + after.inwardNormalY * 0.5 },
    };
}

export function computeEffectiveDegrees(state, ex) {
    const rawLa = normalizedScalar(state.lip_aperture, DEFAULT_STATE.lip_aperture);
    const rawTtcd = normalizedScalar(state.tongue_tip_constriction_degree, DEFAULT_STATE.tongue_tip_constriction_degree);
    const rawTbcd = normalizedScalar(state.tongue_body_constriction_degree, DEFAULT_STATE.tongue_body_constriction_degree);
    if (!ex?.enabled) {
        return { la: rawLa, ttcd: rawTtcd, tbcd: rawTbcd, tipHalfSpan: 0.012, bodyHalfSpan: 0.012 };
    }
    const channels = [
        { key: 'la', val: rawLa, floor: ex.lipFloor },
        { key: 'ttcd', val: rawTtcd, floor: ex.tipFloor },
        { key: 'tbcd', val: rawTbcd, floor: ex.bodyFloor },
    ];
    let dominant = channels[0];
    channels.forEach((c) => { if ((c.val - c.floor) < (dominant.val - dominant.floor)) dominant = c; });
    const othersMean = channels.filter((c) => c.key !== dominant.key).reduce((acc, c) => acc + c.val, 0) / 2;
    const mapDegree = (val, floor, isDominant) => {
        const lead = isDominant && val < ex.knee ? Math.max(0, othersMean - val) : 0;
        const eff = val - ex.winnerGain * lead;
        if (eff <= floor) return 0;
        const knee = Math.max(floor + 0.02, ex.knee);
        if (eff <= knee) return 0.5 * (((eff - floor) / (knee - floor)) ** ex.gamma);
        return clamp(0.5 + 0.5 * ((eff - knee) / Math.max(0.02, 1 - knee)), 0, 1);
    };
    const la = mapDegree(rawLa, ex.lipFloor, dominant.key === 'la');
    const ttcd = mapDegree(rawTtcd, ex.tipFloor, dominant.key === 'ttcd');
    const tbcd = mapDegree(rawTbcd, ex.bodyFloor, dominant.key === 'tbcd');
    const squashSpan = (rawVal, floor, effVal) => (
        effVal > 0.03 ? 0.012 : lerp(0.024, ex.maxHalfSpan, clamp((floor - rawVal + 0.06) / 0.16, 0, 1))
    );
    return { la, ttcd, tbcd, tipHalfSpan: squashSpan(rawTtcd, ex.tipFloor, ttcd), bodyHalfSpan: squashSpan(rawTbcd, ex.bodyFloor, tbcd) };
}

export function buildRoofArcPath(roofTrack, centerPosition, halfSpan) {
    const startPos = clamp(centerPosition - halfSpan, 0, 1);
    const endPos = clamp(centerPosition + halfSpan, 0, 1);
    const pts = [];
    for (let i = 0; i <= 12; i += 1) {
        const s = sampleRoofTrack(roofTrack, lerp(startPos, endPos, i / 12));
        pts.push(`${i === 0 ? 'M' : 'L'} ${s.anchorX.toFixed(2)} ${s.anchorY.toFixed(2)}`);
    }
    return pts.join(' ');
}

export function getOralVoicingClipX({ lipAperture, lipProtrusion, lateralDrop, ttcd, tbcd, tip, body }) {
    let clipX = 0;
    if (isEffectiveLipClosure(lipAperture)) clipX = Math.max(clipX, 46 - lipProtrusion * 0.2);
    if (isEffectiveTongueClosure(ttcd, lateralDrop)) clipX = Math.max(clipX, tip.anchorX);
    if (isEffectiveTongueClosure(tbcd, lateralDrop)) clipX = Math.max(clipX, body.anchorX);
    return clipX;
}

export function computeGeometrySnapshot(state, contactExaggeration) {
    const roofTrack = buildRoofTrack(buildVisiblePalateGeometry(state.velic_aperture * VELIC_APERTURE_MAX));
    const eff = computeEffectiveDegrees(state, contactExaggeration);
    const tip = getTonguePoint(state.tongue_tip_constriction_location, eff.ttcd, 'tip', roofTrack);
    const body = getTonguePoint(state.tongue_body_constriction_location, eff.tbcd, 'body', roofTrack);
    const lateral = state.lateral_tongue_drop * 40;
    const snap = {
        tip: {
            gap: tip.distanceFromRoof, roofPosition: tip.roofPosition, surface: tip.surface,
            surfaceContact: tip.distanceFromRoof <= 0.5, strokeOverlap: tip.distanceFromRoof <= 4.5,
            airwayClosure: isEffectiveTongueClosure(eff.ttcd, lateral),
        },
        body: {
            gap: body.distanceFromRoof, roofPosition: body.roofPosition, surface: body.surface,
            surfaceContact: body.distanceFromRoof <= 0.5, strokeOverlap: body.distanceFromRoof <= 4.5,
            airwayClosure: isEffectiveTongueClosure(eff.tbcd, lateral),
        },
    };
    if (state._hasBlade && (body.roofPosition - tip.roofPosition >= 0.06)) {
        const blcd = normalizedScalar(state.tongue_blade_constriction_degree, 0.5);
        const bladeRoof = clamp(mapLocation(state.tongue_blade_constriction_location ?? 0.5, 'blade'), tip.roofPosition + 0.025, Math.max(tip.roofPosition + 0.025, body.roofPosition - 0.025));
        const bladeAnchor = sampleRoofTrack(roofTrack, bladeRoof);
        const bladeDist = blcd * TONGUE_BLADE_REST_DISTANCE;
        snap.blade = {
            gap: bladeDist, roofPosition: bladeRoof, surface: surfaceForRoofPosition(bladeRoof),
            surfaceContact: bladeDist <= 0.5, strokeOverlap: bladeDist <= 4.5,
            anchorX: bladeAnchor.anchorX, anchorY: bladeAnchor.anchorY,
        };
    }
    return snap;
}
