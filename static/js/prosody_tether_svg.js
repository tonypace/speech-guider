import { escapeHtml } from './ipa_tooltips.js';
import { alignRecordPairToTetherItems } from './prosody_alignment.js';

const TETHER_LAYOUT = {
    maxBeat: 4.65,
    leftPad: 48,
    rightPad: 928,
    spanW: 880,
    natTrackY: 34,
    natTrackH: 90,
    gutterY: 124,
    lrnTrackY: 216,
    lrnTrackH: 130,
};

const beatToX = (b) => TETHER_LAYOUT.leftPad + (Math.max(0, Math.min(TETHER_LAYOUT.maxBeat, b)) / TETHER_LAYOUT.maxBeat) * TETHER_LAYOUT.spanW;

function buildPitchCurveSegments(points, topY, height) {
    const mapY = (st) => {
        const clamped = Math.max(-6, Math.min(6, Number(st) || 0));
        return topY + height * (0.5 - clamped / 12.0);
    };
    return points
        .map((segment) => {
            if (!segment || segment.length < 2) return '';
            let d = `M ${segment[0].x.toFixed(1)} ${mapY(segment[0].st).toFixed(1)}`;
            for (let i = 1; i < segment.length; i += 1) {
                d += ` L ${segment[i].x.toFixed(1)} ${mapY(segment[i].st).toFixed(1)}`;
            }
            return d;
        })
        .filter(Boolean)
        .join(' ');
}

function _segmentSampledPitch(sampled, minT, spanT, startX, spanX, refMidi) {
    const segments = [];
    let current = [];
    let prevT = null;
    for (const pt of sampled) {
        const t = Number(pt.time);
        const x = startX + Math.max(0, Math.min(1, (t - minT) / spanT)) * spanX;
        const st = Number(pt.midi) - refMidi;
        if (prevT !== null && (t - prevT) > 0.14 && current.length >= 1) {
            if (current.length >= 2) segments.push(current);
            current = [];
        }
        current.push({ x, st });
        prevT = t;
    }
    if (current.length >= 2) segments.push(current);
    return segments;
}

function buildStudentPitchSegments({ studentPitchTrack, studentMeanMidi, activeWindowSec, startX, endX, learnerFallbackPoints }) {
    const fallback = learnerFallbackPoints.length >= 2 ? [learnerFallbackPoints] : [];
    const voiced = (studentPitchTrack || []).filter(
        (pt) => pt && pt.voiced && Number.isFinite(Number(pt.midi)) && Number.isFinite(Number(pt.time)),
    );
    if (voiced.length < 2) return fallback;
    const minT = activeWindowSec ? activeWindowSec.startSec : Number(voiced[0].time);
    const maxT = activeWindowSec
        ? Math.max(minT + 0.1, activeWindowSec.endSec)
        : Math.max(minT + 0.1, Number(voiced[voiced.length - 1].time));
    const filtered = voiced.filter((pt) => Number(pt.time) >= minT - 0.05 && Number(pt.time) <= maxT + 0.05);
    const source = filtered.length >= 2 ? filtered : voiced;
    const midis = source.map((pt) => Number(pt.midi)).sort((a, b) => a - b);
    const refMidi = Number.isFinite(studentMeanMidi) ? studentMeanMidi : midis[Math.floor(midis.length / 2)];
    const step = Math.max(1, Math.ceil(source.length / 40));
    const sampled = source.filter((_, idx) => idx % step === 0 || idx === source.length - 1);
    const segments = _segmentSampledPitch(sampled, minT, Math.max(0.1, maxT - minT), startX, Math.max(20, endX - startX), refMidi);
    return segments.length > 0 ? segments : fallback;
}

function renderSummaryPill(x, y, width, label, valueText, tone) {
    const tones = {
        good: { fill: 'rgba(16, 185, 129, 0.14)', stroke: '#10b981', text: '#6ee7b7' },
        warn: { fill: 'rgba(245, 158, 11, 0.16)', stroke: '#f59e0b', text: '#fcd34d' },
        mid: { fill: 'rgba(56, 189, 248, 0.14)', stroke: '#38bdf8', text: '#7dd3fc' },
    };
    const palette = tones[tone] || tones.mid;
    return `
      <rect x="${x}" y="${y}" width="${width}" height="20" rx="10" fill="${palette.fill}" stroke="${palette.stroke}" stroke-width="1" />
      <text x="${x + width / 2}" y="${y + 13.5}" text-anchor="middle" fill="${palette.text}" font-size="9.5" font-family="monospace" font-weight="700">${escapeHtml(label)}: ${escapeHtml(valueText)}</text>
    `;
}

function _tetherColorsForLearner(lrn, inBeatBin, offsetBeats) {
    if (lrn.isMissing) return { strokeColor: '#64748b', ribbonFill: 'rgba(100, 116, 139, 0.14)' };
    if (lrn.hasBlockBefore) return { strokeColor: '#f43f5e', ribbonFill: 'rgba(244, 63, 94, 0.30)' };
    if (lrn.isStuttered) return { strokeColor: '#c084fc', ribbonFill: 'rgba(192, 132, 252, 0.28)' };
    if (lrn.isProlonged) return { strokeColor: '#f59e0b', ribbonFill: 'rgba(245, 158, 11, 0.32)' };
    if (lrn.crashedPause || lrn.isClipped) return { strokeColor: '#fb923c', ribbonFill: 'rgba(249, 115, 22, 0.28)' };
    if (!inBeatBin) {
        return offsetBeats > 0
            ? { strokeColor: '#a855f7', ribbonFill: 'rgba(168, 85, 247, 0.24)' }
            : { strokeColor: '#fb923c', ribbonFill: 'rgba(249, 115, 22, 0.24)' };
    }
    return { strokeColor: '#10b981', ribbonFill: 'rgba(16, 185, 129, 0.22)' };
}

function _classifyTetherItem(nat, lrn, nf) {
    if (!lrn) {
        return { ...nat, lrn: null, displayBeat: nat.beat, inBeatBin: false, strokeColor: '#64748b', ribbonFill: 'rgba(100, 116, 139, 0.14)' };
    }
    const displayBeat = lrn.rawBeat * (1 - nf) + lrn.normBeat * nf;
    const offsetBeats = displayBeat - nat.beat;
    const inBeatBin = Math.abs(offsetBeats) <= 0.095 && !lrn.hasBlockBefore && !lrn.isStuttered;
    const { strokeColor, ribbonFill } = _tetherColorsForLearner(lrn, inBeatBin, offsetBeats);
    return { ...nat, lrn, displayBeat, inBeatBin, strokeColor, ribbonFill };
}

function _resolveStressPill(sc, matchedItems, mismatchCount, mismatchRatio, targetGap) {
    if (sc === null && matchedItems.length < 2) return ['—', 'mid'];
    if (sc !== null && sc < 0.28) return ['Flat', 'warn'];
    if ((targetGap !== null && targetGap <= 0.10) || mismatchRatio >= 0.35) {
        return [`Off-target (${mismatchCount}/${matchedItems.length})`, 'warn'];
    }
    if ((sc !== null && sc < 0.52) || mismatchRatio >= 0.18) return ['Moderate', 'mid'];
    return ['Strong', 'good'];
}

function _resolveRhythmPill(np, timingIssueRatio) {
    if (np === null) return ['—', 'mid'];
    const rounded = Math.round(np);
    if (np < 28) return [`Monotimed (nPVI ${rounded})`, 'warn'];
    if (timingIssueRatio >= 0.45) return [`Off-beat / Clipped (nPVI ${rounded})`, 'warn'];
    if (np < 45 || timingIssueRatio >= 0.25) return [`Mixed (nPVI ${rounded})`, 'mid'];
    return [`Stress-timed (nPVI ${rounded})`, 'good'];
}

function _computeSummaryPillsSvg(items, prosodyMetrics) {
    const matchedItems = items.filter((it) => it.lrn && !it.lrn.isMissing);
    const mismatchCount = matchedItems.filter((it) => it.lrn.isWeakStress || it.lrn.isUnreduced).length;
    const mismatchRatio = matchedItems.length ? mismatchCount / matchedItems.length : 0;
    const stressedGroup = matchedItems.filter((it) => !it.isGhost);
    const ghostGroup = matchedItems.filter((it) => it.isGhost);
    const meanStress = (arr) => arr.reduce((sum, it) => sum + Number(it.lrn.stress ?? 0.5), 0) / arr.length;
    const targetGap = (stressedGroup.length && ghostGroup.length)
        ? meanStress(stressedGroup) - meanStress(ghostGroup)
        : null;
    const timingIssueCount = matchedItems.filter(
        (it) => !it.inBeatBin || it.lrn.isClipped || it.lrn.isProlonged || it.lrn.hasBlockBefore || it.lrn.crashedPause,
    ).length;
    const timingIssueRatio = matchedItems.length ? timingIssueCount / matchedItems.length : 0;

    const [scLabel, scTone] = _resolveStressPill(prosodyMetrics.stressContrast, matchedItems, mismatchCount, mismatchRatio, targetGap);
    const pr = prosodyMetrics.pitchRangeST;
    const prLabel = pr === null ? '—' : (pr < 3.0 ? `Monotone (${pr.toFixed(1)} st)` : (pr < 6.0 ? `Moderate (${pr.toFixed(1)} st)` : `Expressive (${pr.toFixed(1)} st)`));
    const prTone = pr === null ? 'mid' : (pr < 3.0 ? 'warn' : (pr < 6.0 ? 'mid' : 'good'));
    const [npLabel, npTone] = _resolveRhythmPill(prosodyMetrics.npvi, timingIssueRatio);

    return (
        renderSummaryPill(16, 6, 260, 'Stress', scLabel, scTone)
        + renderSummaryPill(292, 6, 320, 'Melody', prLabel, prTone)
        + renderSummaryPill(628, 6, 316, 'Rhythm', npLabel, npTone)
    );
}

function _computeLearnerLayout(items) {
    const learnerLayout = [];
    let prevRightX = TETHER_LAYOUT.leftPad - 12;
    items.forEach((it, idx) => {
        if (!it.lrn) {
            learnerLayout.push(null);
            return;
        }
        const remainingSyls = Math.max(0, items.length - 1 - idx);
        const maxRightThis = TETHER_LAYOUT.rightPad - remainingSyls * 22;
        const minStart = idx === 0 ? TETHER_LAYOUT.leftPad - 8 : prevRightX + 3;
        const desiredStart = Math.max(beatToX(it.displayBeat), minStart + (it.lrn.hasBlockBefore ? 28 : 0));
        const lx = Math.max(minStart, Math.min(maxRightThis - 18, desiredStart));
        const lw = Math.min(Math.max(18, (it.lrn.dur / TETHER_LAYOUT.maxBeat) * TETHER_LAYOUT.spanW), Math.max(18, maxRightThis - lx));
        learnerLayout.push({ lx, lw, prevRight: prevRightX });
        prevRightX = lx + lw;
    });
    return learnerLayout;
}

function _renderTetherHeaderDefs(sourceMode) {
    return `
    <svg data-prosody-tether-svg="true" data-source-mode="${escapeHtml(sourceMode)}" viewBox="0 0 960 376" class="w-full h-auto rounded-lg bg-slate-950 shadow-inner">
      <defs>
        <pattern id="pl-hatch-pre" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="8" height="8" fill="rgba(245, 158, 11, 0.18)" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="#f59e0b" stroke-width="2.2" />
        </pattern>
        <pattern id="pl-hatch-tear" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
          <rect width="10" height="10" fill="rgba(244, 63, 94, 0.30)" />
          <line x1="0" y1="0" x2="0" y2="10" stroke="#fb7185" stroke-width="3" />
        </pattern>
        <linearGradient id="pl-beatbin-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#10b981" stop-opacity="0.02" />
          <stop offset="50%" stop-color="#10b981" stop-opacity="0.24" />
          <stop offset="100%" stop-color="#10b981" stop-opacity="0.02" />
        </linearGradient>
      </defs>
    `;
}

function _renderBeatGridAndBins(items, hasExplicitTeacher) {
    const { natTrackY, natTrackH, gutterY, lrnTrackY, lrnTrackH, maxBeat, spanW } = TETHER_LAYOUT;
    const topLabel = hasExplicitTeacher ? 'TEACHER TAKE' : 'REFERENCE';
    let svg = `
      <!-- Track Containers -->
      <rect x="14" y="${natTrackY}" width="932" height="${natTrackH}" rx="7" fill="rgba(15, 23, 42, 0.90)" stroke="rgba(56, 189, 248, 0.35)" />
      <text x="24" y="${natTrackY + 16}" fill="#38bdf8" font-size="10.5" font-weight="800">
        ${escapeHtml(topLabel)}
      </text>

      <rect x="14" y="${gutterY}" width="932" height="${lrnTrackY - gutterY}" fill="rgba(2, 6, 23, 0.82)" />

      <rect x="14" y="${lrnTrackY}" width="932" height="${lrnTrackH}" rx="7" fill="rgba(15, 23, 42, 0.90)" stroke="rgba(244, 63, 94, 0.35)" />
      <text x="24" y="${lrnTrackY + 16}" fill="#f8fafc" font-size="10.5" font-weight="800">
        LEARNER TAKE
      </text>
    `;
    for (let b = 0; b <= 4.5; b += 0.5) {
        const gx = beatToX(b);
        const isWhole = Math.abs(b - Math.round(b)) < 0.01 && b >= 1 && b <= 4;
        svg += `<line x1="${gx}" y1="${natTrackY}" x2="${gx}" y2="${lrnTrackY + lrnTrackH}" stroke="${isWhole ? 'rgba(99, 102, 241, 0.35)' : 'rgba(148, 163, 184, 0.08)'}" stroke-width="${isWhole ? 1.5 : 1}" stroke-dasharray="${isWhole ? '4 3' : ''}" />`;
        if (isWhole) {
            svg += `<text x="${gx}" y="${lrnTrackY + lrnTrackH + 18}" text-anchor="middle" fill="#818cf8" font-size="10" font-family="monospace" font-weight="700">Beat ${Math.round(b)}</text>`;
        }
    }
    const binHalfW = Math.max(16, (0.095 / maxBeat) * spanW);
    items.forEach((it) => {
        if (it.isGhost) return;
        const nx = beatToX(it.beat);
        svg += `
              <rect x="${nx - binHalfW}" y="${natTrackY + 20}" width="${binHalfW * 2}" height="${lrnTrackY + lrnTrackH - natTrackY - 24}" fill="url(#pl-beatbin-grad)" />
              <line x1="${nx}" y1="${natTrackY + 20}" x2="${nx}" y2="${lrnTrackY + lrnTrackH - 4}" stroke="#10b981" stroke-width="1.2" stroke-opacity="0.55" stroke-dasharray="3 2" />
            `;
    });
    return svg;
}

function _resolveLearnerStyle(lrn, lrnStress) {
    if (lrn.isMissing) return { lrnFill: 'rgba(30, 41, 59, 0.35)', lrnDash: 'stroke-dasharray="4 3"' };
    if (lrn.isWeakStress) return { lrnFill: 'rgba(30, 41, 59, 0.45)', lrnDash: 'stroke-dasharray="4 2"' };
    if (lrn.isUnreduced) return { lrnFill: 'rgba(245, 158, 11, 0.28)', lrnDash: '' };
    if (lrnStress >= 0.58) return { lrnFill: 'rgba(14, 116, 144, 0.46)', lrnDash: '' };
    if (lrnStress < 0.44) return { lrnFill: 'rgba(30, 41, 59, 0.72)', lrnDash: '' };
    return { lrnFill: 'rgba(51, 65, 85, 0.72)', lrnDash: '' };
}

function _renderPauseTearSvg(it, idx, lx, prevRight) {
    const { leftPad, rightPad, gutterY, lrnTrackY } = TETHER_LAYOUT;
    const tearEnd = Math.max(leftPad + 16, lx - 2);
    const tearStart = idx > 0 ? Math.max(prevRight + 2, tearEnd - 48) : Math.max(24, tearEnd - 48);
    const tearW = Math.max(14, tearEnd - tearStart);
    const tearMid = tearStart + 0.5 * tearW;
    const tearH = lrnTrackY - gutterY - 12;
    const badgeX = Math.max(18, Math.min(rightPad - 96, tearMid - 46));
    return `
              <rect data-prosody-pause-tear="true" x="${tearStart}" y="${gutterY + 6}" width="${tearW}" height="${tearH}" fill="url(#pl-hatch-tear)" stroke="#f43f5e" stroke-width="1.8" stroke-dasharray="4 2" />
              <rect x="${badgeX}" y="${gutterY + 34}" width="92" height="18" rx="4" fill="#881337" stroke="#fb7185" />
              <text x="${badgeX + 46}" y="${gutterY + 46}" text-anchor="middle" fill="#ffe4e6" font-size="9" font-family="monospace" font-weight="800">⚡ ${it.lrn.blockMs}ms Pause</text>
            `;
}

function _renderNativeCapsule(it, nx, nw, natBaseY) {
    const showPre = !it.isGhost && (it.pre || '').length >= 2 && it.preDur > 0;
    const nPreW = showPre ? Math.max(14, (it.preDur / TETHER_LAYOUT.maxBeat) * TETHER_LAYOUT.spanW) : 0;
    const natH = it.isGhost ? 24 : 38;
    const natTop = natBaseY - natH;
    let svg = '';
    if (nPreW > 0 && !it.isGhost) {
        svg += `<rect x="${nx - nPreW}" y="${natTop + 5}" width="${nPreW}" height="${natH - 10}" rx="4" fill="url(#pl-hatch-pre)" stroke="#f59e0b" stroke-width="1.2" />`;
    }
    svg += `
          <rect x="${nx}" y="${natTop}" width="${nw}" height="${natH}" rx="${it.isGhost ? 12 : 7}" fill="${it.isGhost ? 'rgba(30, 41, 59, 0.85)' : 'rgba(14, 116, 144, 0.45)'}" stroke="${it.isGhost ? '#64748b' : '#38bdf8'}" stroke-width="1.6" />
          <polygon points="${nx},${natTop + natH / 2 - 5} ${nx + 5},${natTop + natH / 2} ${nx},${natTop + natH / 2 + 5} ${nx - 5},${natTop + natH / 2}" fill="#fbbf24" />
          <text x="${nx + nw / 2}" y="${natTop + natH / 2 + 4}" text-anchor="middle" fill="#f8fafc" font-size="${it.isGhost ? 10 : 11.5}" font-weight="800">${escapeHtml(it.text)}</text>
        `;
    return svg;
}

function _renderClippedExtensionSvg(idx, learnerLayout, lx, lw, nw, lrnTop, lrnH) {
    const nextLeft = idx + 1 < learnerLayout.length && learnerLayout[idx + 1] ? learnerLayout[idx + 1].lx - 2 : TETHER_LAYOUT.rightPad;
    const fullW = Math.min(Math.max(lw + 14, nw), Math.max(lw, nextLeft - lx));
    if (fullW <= lw) return '';
    return `<rect x="${lx + lw}" y="${lrnTop}" width="${fullW - lw}" height="${lrnH}" rx="4" fill="rgba(249, 115, 22, 0.15)" stroke="#fb923c" stroke-dasharray="3 2" /><line x1="${lx + lw}" y1="${lrnTop - 6}" x2="${lx + lw}" y2="${lrnTop + lrnH + 6}" stroke="#f43f5e" stroke-width="2.2" />`;
}

function _renderStressTagSvg(lrn, centerX, lrnBaseY) {
    if (lrn.isWeakStress) {
        return `<text data-stress-tag="flat" x="${centerX}" y="${lrnBaseY + 12}" text-anchor="middle" fill="#fbbf24" font-size="8.5" font-family="monospace" font-weight="700">flat</text>`;
    }
    if (lrn.isUnreduced) {
        return `<text data-stress-tag="strong" x="${centerX}" y="${lrnBaseY + 12}" text-anchor="middle" fill="#fcd34d" font-size="8.5" font-family="monospace" font-weight="700">strong</text>`;
    }
    return '';
}

function _renderLearnerCapsuleSvg(it, idx, learnerLayout, nw, nx, natBaseY, lrnBaseY) {
    const { lx, lw, prevRight } = learnerLayout[idx];
    const lrnStress = it.lrn.isMissing ? 0.2 : Math.max(0.12, Math.min(1.0, Number(it.lrn.stress ?? 0.5)));
    const lrnH = Math.round(20 + lrnStress * 26);
    const lrnTop = lrnBaseY - lrnH;
    let svg = it.lrn.hasBlockBefore ? _renderPauseTearSvg(it, idx, lx, prevRight) : '';
    if (!it.lrn.isMissing) {
        svg += `<polygon points="${nx},${natBaseY} ${nx + nw},${natBaseY} ${lx + lw},${lrnTop} ${lx},${lrnTop}" fill="${it.ribbonFill}" /><line x1="${nx}" y1="${natBaseY}" x2="${lx}" y2="${lrnTop}" stroke="${it.strokeColor}" stroke-width="2.2" /><line x1="${nx + nw}" y1="${natBaseY}" x2="${lx + lw}" y2="${lrnTop}" stroke="${it.strokeColor}" stroke-width="1.4" stroke-dasharray="3 2" />`;
    }
    if (it.lrn.isClipped) svg += _renderClippedExtensionSvg(idx, learnerLayout, lx, lw, nw, lrnTop, lrnH);
    const { lrnFill, lrnDash } = _resolveLearnerStyle(it.lrn, lrnStress);
    const lrnText = it.lrn.isStuttered
        ? `${it.lrn.stutterPrefix}${it.text}`
        : (lrnStress >= 0.58 ? it.text.toUpperCase() : it.text.toLowerCase());
    svg += `<rect data-learner-stress="${lrnStress.toFixed(2)}" data-learner-height="${lrnH}" x="${lx}" y="${lrnTop}" width="${lw}" height="${lrnH}" rx="${lrnStress < 0.42 ? 12 : 7}" fill="${lrnFill}" stroke="${it.strokeColor}" stroke-width="2" ${lrnDash} /><polygon points="${lx},${lrnTop + lrnH / 2 - 5} ${lx + 5},${lrnTop + lrnH / 2} ${lx},${lrnTop + lrnH / 2 + 5} ${lx - 5},${lrnTop + lrnH / 2}" fill="${it.strokeColor}" /><text x="${lx + lw / 2}" y="${lrnTop + lrnH / 2 + 4}" text-anchor="middle" fill="#f8fafc" font-size="${lrnStress < 0.44 ? 10 : 11.5}" font-weight="800">${escapeHtml(lrnText)}</text>`;
    return svg + _renderStressTagSvg(it.lrn, lx + lw / 2, lrnBaseY);
}

function _renderTetherPair(it, idx, learnerLayout, learnerPitchFallback) {
    const { rightPad, maxBeat, spanW, natTrackY, lrnTrackY } = TETHER_LAYOUT;
    const natBaseY = natTrackY + 84;
    const lrnBaseY = lrnTrackY + 108;
    const nx = beatToX(it.beat);
    const nw = Math.min(Math.max(22, (it.dur / maxBeat) * spanW), Math.max(22, rightPad - nx));
    const svg = _renderNativeCapsule(it, nx, nw, natBaseY);
    const layout = learnerLayout[idx];
    if (!it.lrn || !layout) return svg;
    if (!it.lrn.isMissing) learnerPitchFallback.push({ x: layout.lx + layout.lw / 2, st: Number(it.lrn.pitchST ?? 0) });
    return svg + _renderLearnerCapsuleSvg(it, idx, learnerLayout, nw, nx, natBaseY, lrnBaseY);
}

function _renderLearnerPitchOverlay(aligned, learnerPitchFallback) {
    const startX = learnerPitchFallback[0]?.x ?? TETHER_LAYOUT.leftPad;
    const endX = learnerPitchFallback[learnerPitchFallback.length - 1]?.x ?? TETHER_LAYOUT.rightPad;
    const lrnSegments = buildStudentPitchSegments({
        studentPitchTrack: aligned.studentPitchTrack || null,
        studentMeanMidi: aligned.studentMeanMidi ?? null,
        activeWindowSec: aligned.activeWindowSec || null,
        startX,
        endX,
        learnerFallbackPoints: learnerPitchFallback,
    });
    const lrnPitchPath = buildPitchCurveSegments(lrnSegments, TETHER_LAYOUT.lrnTrackY + 22, 26);
    if (!lrnPitchPath) return '';
    const pitchRange = aligned.prosodyMetrics?.pitchRangeST;
    const curveColor = pitchRange != null && pitchRange < 3.0 ? '#f59e0b' : '#34d399';
    return `<path data-prosody-pitch-curve="learner" d="${lrnPitchPath}" fill="none" stroke="${curveColor}" stroke-width="2.2" stroke-opacity="0.88" stroke-linecap="round" stroke-linejoin="round" />`;
}

function _renderRefPitchOverlay(items) {
    const { natTrackY, lrnTrackY, maxBeat, spanW, rightPad } = TETHER_LAYOUT;
    const natCurveTop = natTrackY + 22;
    const midlines = `<line x1="24" y1="${natCurveTop + 11}" x2="936" y2="${natCurveTop + 11}" stroke="rgba(56, 189, 248, 0.16)" stroke-width="1" stroke-dasharray="2 3" /><line x1="24" y1="${lrnTrackY + 35}" x2="936" y2="${lrnTrackY + 35}" stroke="rgba(148, 163, 184, 0.16)" stroke-width="1" stroke-dasharray="2 3" />`;
    const refPitchPts = items.map((it) => {
        const nx = beatToX(it.beat);
        const nw = Math.min(Math.max(22, (it.dur / maxBeat) * spanW), Math.max(22, rightPad - nx));
        return { x: nx + nw / 2, st: Number(it.pitchST ?? 0) };
    });
    const refPitchPath = buildPitchCurveSegments([refPitchPts], natCurveTop, 22);
    return refPitchPath
        ? `${midlines}<path data-prosody-pitch-curve="reference" d="${refPitchPath}" fill="none" stroke="#38bdf8" stroke-width="2" stroke-opacity="0.82" stroke-linecap="round" stroke-linejoin="round" />`
        : midlines;
}

/**
 * Timing Review Winner: Render VocAlign Elastic Tethers & Beat Bins SVG.
 */
function _renderEmptyLearnerHint(phraseMismatch, lrnTrackY) {
    const emptyHint = phraseMismatch
        ? 'No recording for this phrase yet — hold Record or use Live Flow Guide'
        : 'Hold Record (or use Live Flow Guide) to capture your take — or choose a Demo profile above';
    return `<text x="480" y="${lrnTrackY + 72}" text-anchor="middle" fill="#94a3b8" font-size="12" font-weight="600">${emptyHint}</text>`;
}

function _clampNormFactor(normFactor) {
    const parsed = Number(normFactor);
    return Math.max(0, Math.min(1, Number.isFinite(parsed) ? parsed : 1.0));
}

export function renderVocAlignTetherDiagnosticSVG({
    phraseId = 'prepared',
    profileKey = 'recorded_take',
    normFactor = 1.0,
    teacherRecord = null,
    studentRecord = null,
} = {}) {
    const nf = _clampNormFactor(normFactor);
    const aligned = alignRecordPairToTetherItems(teacherRecord, studentRecord, phraseId, profileKey);
    const prosodyMetrics = aligned.prosodyMetrics || { stressContrast: null, pitchRangeST: null, npvi: null };
    const hasLearnerTake = aligned.lrnSyls.length > 0 && aligned.sourceMode !== 'awaiting_recording';
    const items = aligned.natSyls.map((nat, idx) => _classifyTetherItem(nat, hasLearnerTake ? (aligned.lrnSyls[idx] || nat) : null, nf));
    const { natTrackY, lrnTrackY, lrnTrackH } = TETHER_LAYOUT;

    let svg = _renderTetherHeaderDefs(aligned.sourceMode);
    if (hasLearnerTake) svg += _computeSummaryPillsSvg(items, prosodyMetrics);
    svg += _renderBeatGridAndBins(items, aligned.hasExplicitTeacher);
    if (!hasLearnerTake) svg += _renderEmptyLearnerHint(aligned.phraseMismatch, lrnTrackY);
    svg += _renderRefPitchOverlay(items);
    const learnerLayout = _computeLearnerLayout(items);
    const learnerPitchFallback = [];
    items.forEach((it, idx) => { svg += _renderTetherPair(it, idx, learnerLayout, learnerPitchFallback); });
    if (hasLearnerTake) svg += _renderLearnerPitchOverlay(aligned, learnerPitchFallback);
    return `${svg}<g id="prosody-tether-playhead" transform="translate(-40, 0)" style="opacity: 0; pointer-events: none;"><line x1="0" y1="${natTrackY}" x2="0" y2="${lrnTrackY + lrnTrackH}" stroke="#38bdf8" stroke-width="2.8" /><polygon points="-7,${natTrackY} 7,${natTrackY} 0,${natTrackY + 10}" fill="#38bdf8" /></g></svg>`;
}
