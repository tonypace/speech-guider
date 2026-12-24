import {
    ALVEOLAR_RIDGE,
    CONTACT_GLOW_DECAY_S,
    HARD_PALATE,
    LIP_APERTURE_MAX,
    TONGUE_BLADE_REST_DISTANCE,
    buildRoofArcPath,
    clamp,
    constrainSegmentInsideRoof,
    contactPatchHandles,
    getOralVoicingClipX,
    hasBodyContactGlow,
    hasLabiodentalContactGlow,
    hasLipContactGlow,
    hasTipContactGlow,
    hasTongueSurfaceContact,
    isEffectiveLipClosure,
    lerp,
    projectInside,
    sampleRoofTrack,
    signedRoofDistance,
    transformJawPoint,
} from './svg_articulatory_geometry.js';

export function renderFaceAndPalate($, { la, lpOffset, ldr, visiblePalateGeometry }) {
    const {
        path: visiblePalatePath, velumEndX, velumEndY,
        softPalateControl1X, softPalateControl1Y, softPalateControl2X, softPalateControl2Y,
    } = visiblePalateGeometry;
    const upperLipMidX = 22 - lpOffset * 0.45;
    const upperLipTipX = 27 - lpOffset;
    const upperLipLowX = 32 - lpOffset * 0.45;
    const upperLipCornerX = 46 - lpOffset * 0.2;
    const upperLipC3X = 43 - lpOffset * 0.2;
    const bilabialContactX = 30 - lpOffset * 0.4;

    const retractX = ldr * 12;
    const elevateY = ldr * 6 * clamp(1 - la / LIP_APERTURE_MAX, 0.25, 1);
    const lowerLipStartX = lerp(upperLipCornerX, 49, ldr);
    const lowerLipStartY = 260 - elevateY * 0.75;
    const lowerLipC1X = 27 - lpOffset + retractX * 1.4;
    const lowerLipC1Y = 265 - elevateY;
    const lowerLipC2X = 27 + retractX * 0.7;
    const lowerLipC2Y = 280 - elevateY * 0.35;

    const upperFaceLip = `C 35 225, ${upperLipMidX} 230, ${upperLipTipX} 240 C ${upperLipLowX} 255, ${upperLipC3X} 260, ${upperLipCornerX} 260`;
    const upperFacePath = `M 90 20 C 75 60, 60 90, 65 110 C 70 120, 65 130, 50 145 C 30 165, 10 170, 15 190 C 20 205, 40 205, 40 215 ${upperFaceLip}`;
    const lowerFacePath = `M ${lowerLipStartX} ${lowerLipStartY} C ${lowerLipC1X} ${lowerLipC1Y}, ${lowerLipC2X} ${lowerLipC2Y}, 42 295 C 47 310, 42 320, 32 335 C 22 355, 60 365, 120 380`;
    $('upper-face')?.setAttribute('d', upperFacePath);
    $('lower-face')?.setAttribute('d', lowerFacePath);
    $('palate')?.setAttribute('d', visiblePalatePath);

    const palateTissue = $('palate-tissue');
    if (palateTissue) {
        const alvReverse = `C ${ALVEOLAR_RIDGE[2].join(' ')}, ${ALVEOLAR_RIDGE[1].join(' ')}, ${ALVEOLAR_RIDGE[0].join(' ')}`;
        const hardReverse = `C ${HARD_PALATE[2].join(' ')}, ${HARD_PALATE[1].join(' ')}, ${HARD_PALATE[0].join(' ')}`;
        palateTissue.setAttribute('d', [
            'M 40 215', 'C 100 130, 220 140, 240 190',
            `C ${softPalateControl1X} ${softPalateControl1Y - 4}, ${softPalateControl2X} ${softPalateControl2Y - 4}, ${velumEndX + 2} ${velumEndY - 2}`,
            `C ${velumEndX + 5} ${velumEndY + 3}, ${velumEndX - 1} ${velumEndY + 7}, ${velumEndX - 3} ${velumEndY + 2}`,
            `C ${softPalateControl2X} ${softPalateControl2Y}, ${softPalateControl1X} ${softPalateControl1Y}, 240 190`,
            hardReverse, alvReverse, `Q 52 246 ${upperLipCornerX} 260`,
            `C ${upperLipC3X} 260, ${upperLipLowX} 255, ${upperLipTipX} 240`,
            `C ${upperLipMidX} 230, 35 225, 40 215 Z`,
        ].join(' '));
    }
    const uvula = $('uvula');
    if (uvula) {
        uvula.setAttribute('d', `M ${velumEndX - 2.5} ${velumEndY - 1} C ${velumEndX + 3.5} ${velumEndY + 2}, ${velumEndX + 2.5} ${velumEndY + 7.5}, ${velumEndX - 2} ${velumEndY + 6.5} C ${velumEndX - 5.5} ${velumEndY + 5.5}, ${velumEndX - 5} ${velumEndY + 1}, ${velumEndX - 2.5} ${velumEndY - 1} Z`);
    }
    return { upperLipCornerX, bilabialContactX, lowerLipStartX, lowerLipStartY, lowerLipC1X, lowerLipC1Y, lowerLipC2X, lowerLipC2Y, upperFaceLip };
}

function _maybeResetGlowClock(renderer, timeS, hasClock, resetGlow) {
    const jumped = hasClock && renderer._lastGlowTimeS !== null
        && (timeS < renderer._lastGlowTimeS - 0.05 || timeS - renderer._lastGlowTimeS > 1.5);
    if (resetGlow || jumped) {
        renderer._contactGlowLastClosed = { tip: -Infinity, body: -Infinity, lip: -Infinity, labiodental: -Infinity };
    }
    renderer._lastGlowTimeS = hasClock ? timeS : null;
}

function _updateGlowCircle(renderer, [key, name, closed, x, y], { timeS, hasClock, resetGlow }) {
    const point = renderer.$(name);
    if (!point) return;
    if (closed) {
        point.setAttribute('cx', String(x));
        point.setAttribute('cy', String(y));
        if (hasClock) renderer._contactGlowLastClosed[key] = timeS;
    }
    if (!hasClock) {
        point.style.transition = resetGlow || closed ? 'none' : 'opacity 550ms linear';
        point.setAttribute('opacity', closed ? '1' : '0');
        return;
    }
    point.style.transition = 'none';
    const elapsed = timeS - renderer._contactGlowLastClosed[key];
    const decay = elapsed >= 0 && elapsed < CONTACT_GLOW_DECAY_S ? Math.max(0, 1 - elapsed / CONTACT_GLOW_DECAY_S) : 0;
    const opacity = closed ? 1 : decay;
    point.setAttribute('opacity', opacity > 0 ? opacity.toFixed(3).replace(/\.?0+$/, '') : '0');
}

function _isAirflowConstricted(s) {
    if (s.velic_aperture >= 0.5) return false;
    if (s.sibilance > 0) {
        return s.sibilance >= 0.45 && s.lip_aperture > 0.05 && s.lateral_tongue_drop < 0.5;
    }
    return (
        s.tongue_tip_constriction_degree > 0.06 && s.tongue_tip_constriction_degree < 0.16
        && s.tongue_tip_constriction_location >= 0.40 && s.tongue_tip_constriction_location <= 0.56
        && s.tongue_body_constriction_degree > 0.18 && s.lip_aperture > 0.08 && s.lateral_tongue_drop < 0.35
    );
}

function _updateConstrictionAirflow(airJet, s, lowerLipG0, bilabialContactX) {
    if (!airJet) return;
    const constricted = _isAirflowConstricted(s);
    const sibilanceOpacity = String(Number(clamp(0.35 + 0.6 * s.sibilance, 0.35, 0.95).toFixed(2)));
    const airOpacity = constricted ? (s.sibilance > 0 ? sibilanceOpacity : '0.9') : '0';
    const exitY = (260 + lowerLipG0.y) / 2;
    const exitX = Math.max(24, bilabialContactX - 1);
    const tipX = Math.max(2, exitX - 20);
    const wingX = Math.max(4, exitX - 18);
    const midX = (exitX + tipX) / 2;
    airJet.setAttribute('d', `M ${exitX} ${exitY} Q ${midX} ${exitY - 3} ${wingX} ${exitY - 6} M ${exitX} ${exitY + 3} H ${tipX} M ${exitX} ${exitY + 6} Q ${midX} ${exitY + 9} ${wingX} ${exitY + 12}`);
    airJet.setAttribute('opacity', airOpacity);
}

export function renderContactGlowsAndAirflow(renderer, { s, ldr, tip, body, lowerLipG0, bilabialContactX }, options = {}) {
    const timeS = Number(options?.timeS);
    const hasClock = Number.isFinite(timeS);
    const resetGlow = Boolean(options?.resetGlow);
    _maybeResetGlowClock(renderer, timeS, hasClock, resetGlow);
    const glowCtx = { timeS, hasClock, resetGlow };
    const specs = [
        ['tip', 'tip-contact-glow', hasTipContactGlow(s.tongue_tip_constriction_degree, s.tongue_body_constriction_degree), tip.anchorX, tip.anchorY],
        ['body', 'body-contact-glow', hasBodyContactGlow(s.tongue_body_constriction_degree, s.tongue_tip_constriction_degree), body.anchorX, body.anchorY],
        ['lip', 'upper-lip-contact-glow', hasLipContactGlow(s.lip_aperture, ldr), bilabialContactX, 260],
        ['labiodental', 'labiodental-contact-glow', hasLabiodentalContactGlow(ldr), 50, 263],
    ];
    for (const spec of specs) _updateGlowCircle(renderer, spec, glowCtx);
    _updateConstrictionAirflow(renderer.$('constriction-airflow'), s, lowerLipG0, bilabialContactX);
}

function _clampPointInsideRoof(pt, roofTrack) {
    const sd = signedRoofDistance(pt, roofTrack);
    if (sd.sd >= 0) return pt;
    const shift = -sd.sd + 1e-4;
    return { x: pt.x + sd.nx * shift, y: pt.y + sd.ny * shift };
}

function _computeTongueHandleDeltas(frPt, brPt, tip, body, pitchAngle) {
    const tipBodyDist = Math.max(1, Math.hypot(body.targetX - tip.targetX, body.targetY - tip.targetY));
    const tipHandleLen = Math.min(30, Math.max(10, 0.38 * tipBodyDist));
    const bodyHandleLen = Math.min(34, Math.max(12, 0.42 * tipBodyDist));
    const v1x = body.targetX - frPt.x;
    const v1y = body.targetY - frPt.y;
    const len1 = Math.max(1, Math.hypot(v1x, v1y));
    const baseDx1 = (v1x / len1) * tipHandleLen;
    const baseDy1 = (v1y / len1) * tipHandleLen;
    const cosP = Math.cos(-pitchAngle);
    const sinP = Math.sin(-pitchAngle);
    const v2x = brPt.x - tip.targetX;
    const v2y = brPt.y - tip.targetY;
    const len2 = Math.max(1, Math.hypot(v2x, v2y));
    const chordX = v2x / len2;
    const chordY = v2y / len2;
    let roofTanX = -body.inwardNormalY;
    let roofTanY = body.inwardNormalX;
    if ((roofTanX * chordX) + (roofTanY * chordY) < 0) { roofTanX *= -1; roofTanY *= -1; }
    const blendX = 0.65 * roofTanX + 0.35 * chordX;
    const blendY = 0.65 * roofTanY + 0.35 * chordY;
    const blendLen = Math.max(1e-6, Math.hypot(blendX, blendY));
    return {
        tipHandleLen, bodyHandleLen,
        dx1: baseDx1 * cosP - baseDy1 * sinP, dy1: baseDx1 * sinP + baseDy1 * cosP,
        dx2: (blendX / blendLen) * bodyHandleLen, dy2: (blendY / blendLen) * bodyHandleLen,
    };
}

function _computeInitialTongueHandles(deltas, tip, body, ttcd, tbcd, eff, roofTrack) {
    const projectPair = (pt, dx, dy) => [
        projectInside({ x: pt.anchorX, y: pt.anchorY }, { x: pt.inwardNormalX, y: pt.inwardNormalY }, { x: pt.targetX - dx, y: pt.targetY - dy }, 2),
        projectInside({ x: pt.anchorX, y: pt.anchorY }, { x: pt.inwardNormalX, y: pt.inwardNormalY }, { x: pt.targetX + dx, y: pt.targetY + dy }, 2),
    ];
    let [tipIn, tipOut] = projectPair(tip, deltas.dx1, deltas.dy1);
    let [bodyIn, bodyOut] = projectPair(body, deltas.dx2, deltas.dy2);
    if (hasTongueSurfaceContact(ttcd)) {
        const patch = contactPatchHandles(tip, roofTrack, eff.tipHalfSpan);
        tipIn = patch.before;
        tipOut = patch.after;
    }
    if (hasTongueSurfaceContact(tbcd)) {
        const patch = contactPatchHandles(body, roofTrack, eff.bodyHalfSpan);
        bodyIn = patch.before;
        bodyOut = patch.after;
    }
    return { tipIn, tipOut, bodyIn, bodyOut };
}

function _buildThreePointTonguePaths(frPt, brPt, frHandle0, brHandle0, tipPt, bodyPt, h, roofTrack) {
    const [frHandle, tipIn] = constrainSegmentInsideRoof(frPt, frHandle0, h.tipIn, tipPt, roofTrack, true, true);
    const [tipOut, bodyIn] = constrainSegmentInsideRoof(tipPt, h.tipOut, h.bodyIn, bodyPt, roofTrack, true, true);
    const [bodyOut, brHandle] = constrainSegmentInsideRoof(bodyPt, h.bodyOut, brHandle0, brPt, roofTrack, true, true);
    const tongueD = `M ${frPt.x} ${frPt.y} C ${frHandle.x} ${frHandle.y}, ${tipIn.x} ${tipIn.y}, ${tipPt.x} ${tipPt.y} C ${tipOut.x} ${tipOut.y}, ${bodyIn.x} ${bodyIn.y}, ${bodyPt.x} ${bodyPt.y} C ${bodyOut.x} ${bodyOut.y}, ${brHandle.x} ${brHandle.y}, ${brPt.x} ${brPt.y} Z`;
    const oralTongueReverseD = `C ${brHandle.x} ${brHandle.y}, ${bodyOut.x} ${bodyOut.y}, ${bodyPt.x} ${bodyPt.y} C ${bodyIn.x} ${bodyIn.y}, ${tipOut.x} ${tipOut.y}, ${tipPt.x} ${tipPt.y} C ${tipIn.x} ${tipIn.y}, ${frHandle.x} ${frHandle.y}, ${frPt.x} ${frPt.y}`;
    return { frHandle, tipIn, tipOut, bodyIn, bodyOut, brHandle, tongueD, oralTongueReverseD };
}

function _computeBladeHandles(bladePt, bladeAnchor, bladeRoof, blcd, tipPt, bodyPt, dTipBlade, dBladeBody, roofTrack) {
    const tbVx = bodyPt.x - tipPt.x;
    const tbVy = bodyPt.y - tipPt.y;
    const tbLen = Math.max(1e-6, Math.hypot(tbVx, tbVy));
    let tanX = -bladeAnchor.inwardNormalY;
    let tanY = bladeAnchor.inwardNormalX;
    if ((tanX * (tbVx / tbLen)) + (tanY * (tbVy / tbLen)) < 0) { tanX *= -1; tanY *= -1; }
    const bX = 0.65 * tanX + 0.35 * (tbVx / tbLen);
    const bY = 0.65 * tanY + 0.35 * (tbVy / tbLen);
    const bLen = Math.max(1e-6, Math.hypot(bX, bY));
    const uX = bX / bLen;
    const uY = bY / bLen;
    const inLen = Math.min(22, 0.33 * dTipBlade);
    const outLen = Math.min(22, 0.33 * dBladeBody);
    const anchor = { x: bladeAnchor.anchorX, y: bladeAnchor.anchorY };
    const normal = { x: bladeAnchor.inwardNormalX, y: bladeAnchor.inwardNormalY };
    if (hasTongueSurfaceContact(blcd)) {
        const patch = contactPatchHandles({ roofPosition: bladeRoof }, roofTrack, 0.012);
        return { bladeIn: patch.before, bladeOut: patch.after };
    }
    return {
        bladeIn: projectInside(anchor, normal, { x: bladePt.x - uX * inLen, y: bladePt.y - uY * inLen }, 2),
        bladeOut: projectInside(anchor, normal, { x: bladePt.x + uX * outLen, y: bladePt.y + uY * outLen }, 2),
    };
}

function _buildBladeTonguePaths(state, frPt, brPt, frHandle0, brHandle0, tip, body, tipPt, bodyPt, deltas, h, ttcd, tbcd, roofTrack) {
    const blcd = clamp(state.tongue_blade_constriction_degree ?? 0.5, 0, 1);
    const bladeRoof = clamp(
        (clamp(state.tongue_blade_constriction_location ?? 0.5, 0, 1) <= 0.5
            ? lerp(0.12, 0.28, clamp(state.tongue_blade_constriction_location ?? 0.5, 0, 1) * 2)
            : lerp(0.28, 0.50, (clamp(state.tongue_blade_constriction_location ?? 0.5, 0, 1) - 0.5) * 2)),
        tip.roofPosition + 0.025,
        body.roofPosition - 0.025,
    );
    const bladeAnchor = sampleRoofTrack(roofTrack, bladeRoof);
    const bladeDist = blcd * TONGUE_BLADE_REST_DISTANCE;
    const bladePt = _clampPointInsideRoof({
        x: bladeAnchor.anchorX + bladeAnchor.inwardNormalX * bladeDist,
        y: bladeAnchor.anchorY + bladeAnchor.inwardNormalY * bladeDist,
    }, roofTrack);
    const dTipBlade = Math.hypot(bladePt.x - tipPt.x, bladePt.y - tipPt.y);
    const dBladeBody = Math.hypot(bodyPt.x - bladePt.x, bodyPt.y - bladePt.y);
    if (dTipBlade < 12 || dBladeBody < 12) {
        return _buildThreePointTonguePaths(frPt, brPt, frHandle0, brHandle0, tipPt, bodyPt, h, roofTrack);
    }
    let { tipOut, bodyIn } = h;
    if (!hasTongueSurfaceContact(ttcd)) {
        const scale = Math.min(deltas.tipHandleLen, 0.33 * dTipBlade) / Math.max(1e-6, deltas.tipHandleLen);
        tipOut = projectInside({ x: tip.anchorX, y: tip.anchorY }, { x: tip.inwardNormalX, y: tip.inwardNormalY }, { x: tip.targetX + deltas.dx1 * scale, y: tip.targetY + deltas.dy1 * scale }, 2);
    }
    if (!hasTongueSurfaceContact(tbcd)) {
        const scale = Math.min(deltas.bodyHandleLen, 0.33 * dBladeBody) / Math.max(1e-6, deltas.bodyHandleLen);
        bodyIn = projectInside({ x: body.anchorX, y: body.anchorY }, { x: body.inwardNormalX, y: body.inwardNormalY }, { x: body.targetX - deltas.dx2 * scale, y: body.targetY - deltas.dy2 * scale }, 2);
    }
    const bh = _computeBladeHandles(bladePt, bladeAnchor, bladeRoof, blcd, tipPt, bodyPt, dTipBlade, dBladeBody, roofTrack);
    const [frHandle, tipIn] = constrainSegmentInsideRoof(frPt, frHandle0, h.tipIn, tipPt, roofTrack, true, true);
    const [nextTipOut, bladeIn] = constrainSegmentInsideRoof(tipPt, tipOut, bh.bladeIn, bladePt, roofTrack, true, true);
    const [bladeOut, nextBodyIn] = constrainSegmentInsideRoof(bladePt, bh.bladeOut, bodyIn, bodyPt, roofTrack, true, true);
    const [bodyOut, brHandle] = constrainSegmentInsideRoof(bodyPt, h.bodyOut, brHandle0, brPt, roofTrack, true, true);
    const tongueD = `M ${frPt.x} ${frPt.y} C ${frHandle.x} ${frHandle.y}, ${tipIn.x} ${tipIn.y}, ${tipPt.x} ${tipPt.y} C ${nextTipOut.x} ${nextTipOut.y}, ${bladeIn.x} ${bladeIn.y}, ${bladePt.x} ${bladePt.y} C ${bladeOut.x} ${bladeOut.y}, ${nextBodyIn.x} ${nextBodyIn.y}, ${bodyPt.x} ${bodyPt.y} C ${bodyOut.x} ${bodyOut.y}, ${brHandle.x} ${brHandle.y}, ${brPt.x} ${brPt.y} Z`;
    const oralTongueReverseD = `C ${brHandle.x} ${brHandle.y}, ${bodyOut.x} ${bodyOut.y}, ${bodyPt.x} ${bodyPt.y} C ${nextBodyIn.x} ${nextBodyIn.y}, ${bladeOut.x} ${bladeOut.y}, ${bladePt.x} ${bladePt.y} C ${bladeIn.x} ${bladeIn.y}, ${nextTipOut.x} ${nextTipOut.y}, ${tipPt.x} ${tipPt.y} C ${tipIn.x} ${tipIn.y}, ${frHandle.x} ${frHandle.y}, ${frPt.x} ${frPt.y}`;
    return { frHandle, tipIn, tipOut: nextTipOut, bodyIn: nextBodyIn, bodyOut, brHandle, tongueD, oralTongueReverseD };
}

function _updateContactArc(el, visible, roofTrack, pos, halfSpan) {
    if (!el) return;
    if (visible) el.setAttribute('d', buildRoofArcPath(roofTrack, pos, halfSpan * 1.15));
    el.setAttribute('opacity', visible ? '0.95' : '0');
}

function _updateLipSealAndWind(renderer, { showHighlight, ldr, la, lat, tip, body, bilabialContactX, tongueD }) {
    const lipSeal = renderer.$('lip-contact-seal');
    if (lipSeal) {
        const showLip = showHighlight && ldr < 0.5 && isEffectiveLipClosure(la);
        if (showLip) { lipSeal.setAttribute('cx', String(bilabialContactX)); lipSeal.setAttribute('cy', '260'); }
        lipSeal.setAttribute('opacity', showLip ? '0.95' : '0');
    }
    const tongue = renderer.$('tongue');
    tongue?.setAttribute('opacity', String(1.0 - (lat / 40) * 0.8));
    tongue?.setAttribute('d', tongueD);
    const wind = renderer.$('wind-icon');
    wind?.setAttribute('opacity', String(lat >= 20 ? (lat - 20) / 20 : 0));
    wind?.setAttribute('transform', `translate(${(tip.targetX + body.targetX) / 2}, ${(tip.targetY + body.targetY) / 2 - 15}) scale(-0.75, 0.75)`);
}

function _updateContactHighlightsAndWind(renderer, params) {
    const ex = renderer.contactExaggeration;
    const showHighlight = Boolean(ex?.enabled && ex.showContactHighlight);
    _updateContactArc(renderer.$('tip-contact-arc'), showHighlight && hasTongueSurfaceContact(params.ttcd), params.roofTrack, params.tip.roofPosition, params.eff.tipHalfSpan);
    _updateContactArc(renderer.$('body-contact-arc'), showHighlight && hasTongueSurfaceContact(params.tbcd), params.roofTrack, params.body.roofPosition, params.eff.bodyHalfSpan);
    _updateLipSealAndWind(renderer, { ...params, showHighlight });
}

export function renderTongueGeometry(renderer, params) {
    const { eff, la, lat, ldr, ttcd, tbcd, jawTy, jawDeg, roofTrack, tip, body, bilabialContactX } = params;
    const frPt = transformJawPoint(74, 296, jawTy, jawDeg);
    const brPt = { x: 240, y: 380 + la * 0.5 };
    const pitchDelta = clamp(renderer.state.tongue_tip_pitch ?? 0.5, 0, 1) - 0.5;
    const deltas = _computeTongueHandleDeltas(frPt, brPt, tip, body, pitchDelta * 0.90);
    const handles = _computeInitialTongueHandles(deltas, tip, body, ttcd, tbcd, eff, roofTrack);
    const frHandle0 = { x: frPt.x - 4 + pitchDelta * 18, y: frPt.y - 26 - pitchDelta * 10 };
    const brHandle0 = { x: brPt.x, y: brPt.y - 40 };
    const tipPt = _clampPointInsideRoof({ x: tip.targetX, y: tip.targetY }, roofTrack);
    const bodyPt = _clampPointInsideRoof({ x: body.targetX, y: body.targetY }, roofTrack);
    const useBlade = Boolean(renderer.state._hasBlade) && (body.roofPosition - tip.roofPosition >= 0.06);
    const paths = useBlade
        ? _buildBladeTonguePaths(renderer.state, frPt, brPt, frHandle0, brHandle0, tip, body, tipPt, bodyPt, deltas, handles, ttcd, tbcd, roofTrack)
        : _buildThreePointTonguePaths(frPt, brPt, frHandle0, brHandle0, tipPt, bodyPt, handles, roofTrack);
    _updateContactHighlightsAndWind(renderer, { eff, la, lat, ldr, ttcd, tbcd, roofTrack, tip, body, bilabialContactX, tongueD: paths.tongueD });
    return { frX: frPt.x, frY: frPt.y, brX: brPt.x, brY: brPt.y, tipPt, bodyPt, ...paths };
}

export function renderTractFillsAndVoicing($, params) {
    const { la, lpOffset, lat, vel, ttcd, tbcd, jawTy, jawDeg, tip, body, visiblePalateGeometry, face, lowerLipG0, tongue } = params;
    const {
        path: visiblePalatePath, throatClosure, velumEndX, velumEndY,
        throatCurveControl1X, throatCurveControl1Y, throatCurveControl2X, throatCurveControl2Y,
        softPalateControl1X, softPalateControl1Y, softPalateControl2X, softPalateControl2Y,
    } = visiblePalateGeometry;
    const floorCtrlPt = transformJawPoint(67, 296, jawTy, jawDeg);
    const jawCornerPt = transformJawPoint(60, 290, jawTy, jawDeg);
    const lowerToothTipPt = transformJawPoint(50, 265, jawTy, jawDeg);
    const lowerLipG1 = transformJawPoint(face.lowerLipC1X, face.lowerLipC1Y, jawTy, jawDeg);
    const lowerLipG2 = transformJawPoint(face.lowerLipC2X, face.lowerLipC2Y, jawTy, jawDeg);
    const [g3, g4, g5, g6, g7, g8, g9] = [[42, 295], [47, 310], [42, 320], [32, 335], [22, 355], [60, 365], [120, 380]]
        .map(([x, y]) => transformJawPoint(x, y, jawTy, jawDeg));
    const nasalD = `M 15 190 C 120 70, 250 70, 280 230 C 290 270, 300 320, 300 350 C ${throatCurveControl2X} ${throatCurveControl2Y}, ${throatCurveControl1X} ${throatCurveControl1Y}, ${velumEndX} ${velumEndY} C ${softPalateControl2X} ${softPalateControl2Y}, ${softPalateControl1X} ${softPalateControl1Y}, 240 190 C 220 140, 100 130, 40 215 Z`;
    const oralD = `${visiblePalatePath} ${throatClosure} L 300 380 L 240 380 L ${tongue.brX} ${tongue.brY} ${tongue.oralTongueReverseD} Q ${floorCtrlPt.x} ${floorCtrlPt.y} ${jawCornerPt.x} ${jawCornerPt.y} L ${lowerToothTipPt.x} ${lowerToothTipPt.y} L ${lowerLipG0.x} ${lowerLipG0.y} L ${face.upperLipCornerX} 260 L 50 264 Z`;
    $('nasal-tract-fill')?.setAttribute('d', nasalD);
    $('oral-tract-fill')?.setAttribute('d', oralD);
    const nasalVoicing = $('nasal-voicing');
    if (nasalVoicing) { nasalVoicing.setAttribute('d', nasalD); nasalVoicing.setAttribute('opacity', String(vel / 40)); }
    $('oral-voicing')?.setAttribute('d', oralD);
    const clipRect = $('oral-voicing-clip-rect');
    const clipX = getOralVoicingClipX({ lipAperture: la, lipProtrusion: lpOffset, lateralDrop: lat, ttcd, tbcd, tip, body });
    if (clipRect) { clipRect.setAttribute('x', String(clipX)); clipRect.setAttribute('width', String(400 - clipX)); }
    const uFacePoints = `90 20 C 75 60, 60 90, 65 110 C 70 120, 65 130, 50 145 C 30 165, 10 170, 15 190 C 20 205, 40 205, 40 215 ${face.upperFaceLip}`;
    const lFaceGlobal = `${lowerLipG0.x} ${lowerLipG0.y} C ${lowerLipG1.x} ${lowerLipG1.y}, ${lowerLipG2.x} ${lowerLipG2.y}, ${g3.x} ${g3.y} C ${g4.x} ${g4.y}, ${g5.x} ${g5.y}, ${g6.x} ${g6.y} C ${g7.x} ${g7.y}, ${g8.x} ${g8.y}, ${g9.x} ${g9.y}`;
    $('outside-air')?.setAttribute('d', `M 0 0 L 90 0 L ${uFacePoints} L ${lFaceGlobal} L 120 400 L 0 400 Z`);
}

export function renderGlottisAndGuides(renderer, { glo, tip, body }) {
    const halfGlo = glo * 0.3;
    renderer.$('glottis-hole')?.setAttribute('points', `0,-10 ${-halfGlo},10 ${halfGlo},10`);
    renderer.$('vf-left')?.setAttribute('x2', String(-halfGlo));
    renderer.$('vf-right')?.setAttribute('x2', String(halfGlo));
    const anchor = renderer.$('anchor-point');
    if (anchor) { anchor.setAttribute('cx', String(tip.anchorX)); anchor.setAttribute('cy', String(tip.anchorY)); }
    const normalLine = renderer.$('normal-line');
    if (normalLine) {
        normalLine.setAttribute('x1', String(tip.anchorX));
        normalLine.setAttribute('y1', String(tip.anchorY));
        normalLine.setAttribute('x2', String(tip.targetX));
        normalLine.setAttribute('y2', String(tip.targetY));
    }
    renderer._updateHistory(tip, body);
    renderer._renderHistory();
}
