import { escapeHtml } from './ipa_tooltips.js';
import { getPhraseById, recordMatchesPhrase } from './prosody_phrases.js';
import {
    alignSyllablesMonotonicDP,
    annotateStressMismatches,
    recordToSyllableItems,
} from './prosody_alignment.js';

const FLOW_LEFT_X = 48;
const FLOW_RIGHT_X = 932;
const FLOW_WIDTH = FLOW_RIGHT_X - FLOW_LEFT_X;
const SUB_LABELS = ['1', 'e', '&', 'a', '2', 'e', '&', 'a', '3', 'e', '&', 'a', '4', 'e', '&', 'a'];

const flowBeatToX = (b) => FLOW_LEFT_X + (Math.max(0, Math.min(4.0, b)) / 4.0) * FLOW_WIDTH;

export function computeFlowArcApexY(s1, s2) {
    const y1 = s1.isGhost ? 206 - s1.rampProgress * 40 : 120;
    const y2 = s2.isGhost ? 206 - s2.rampProgress * 40 : 120;
    const ioi = Math.max(0.12, s2.beat - s1.beat);
    const apexLift = s2.isGhost ? Math.min(32, 14 + ioi * 30) : Math.min(82, 46 + ioi * 60);
    const apexY = Math.max(62, Math.min(y1, y2) - apexLift);
    return { y1, y2, apexY };
}

function computeFlowBallPosition(syls, clampedBeat) {
    if (!Array.isArray(syls) || syls.length === 0) return 120;
    const yFor = (s) => (s.isGhost ? 206 - s.rampProgress * 40 : 120);
    if (clampedBeat <= syls[0].beat) return yFor(syls[0]);
    const last = syls[syls.length - 1];
    if (clampedBeat >= last.beat) return yFor(last);
    for (let i = 0; i < syls.length - 1; i += 1) {
        const s1 = syls[i];
        const s2 = syls[i + 1];
        if (clampedBeat >= s1.beat && clampedBeat <= s2.beat) {
            const u = (clampedBeat - s1.beat) / Math.max(0.05, s2.beat - s1.beat);
            const { y1, y2, apexY } = computeFlowArcApexY(s1, s2);
            return (1 - u) * (1 - u) * y1 + 2 * (1 - u) * u * apexY + u * u * y2;
        }
    }
    return yFor(last);
}

function _buildRecordedTrails(phrase, syls, liveRecord) {
    if (!liveRecord || !recordMatchesPhrase(liveRecord, phrase?.id, phrase?.title)) return null;
    const recordedItems = recordToSyllableItems(liveRecord, 4.0);
    if (recordedItems.length === 0) return null;
    const matched = alignSyllablesMonotonicDP(syls, recordedItems);
    return syls.map((s, idx) => {
        const stu = matched[idx];
        if (!stu) {
            return {
                perfBeat: s.beat, perfDur: s.dur, beat: s.beat, dur: s.dur,
                kind: 'missing', label: s.text, stress: 0.2, pitchST: s.pitchST,
                isGhost: s.isGhost, isMissing: true, isProlonged: false,
            };
        }
        return {
            perfBeat: stu.beat, perfDur: stu.dur, beat: stu.beat, dur: stu.dur,
            kind: 'recorded', label: s.text, stress: Number(stu.stress ?? 0.5),
            pitchST: stu.pitchST, isGhost: s.isGhost, isMissing: false, isProlonged: false,
        };
    });
}

function _buildDysfluentTrailItem(s, idx, total) {
    const bloat = s.isGhost && idx >= 4 && idx <= 6;
    const block = !s.isGhost && idx >= Math.floor(total * 0.6);
    const perfBeat = Number(Math.min(3.85, s.beat + (block ? 0.20 : 0)).toFixed(3));
    const perfDur = Number((s.dur * (bloat ? 2.2 : 1.0)).toFixed(3));
    const kind = block ? 'hesitation_block' : (bloat ? 'prolongation' : 'fluent');
    return {
        perfBeat, perfDur, beat: perfBeat, dur: perfDur, kind, label: s.text,
        stress: bloat ? 0.72 : s.stress, pitchST: s.pitchST,
        isGhost: s.isGhost, isMissing: false, isProlonged: bloat,
    };
}

function _buildChoppyTrailItem(s, idx) {
    const offset = s.pre && s.pre.length >= 2 ? 0.14 : 0.04;
    const perfBeat = Number(Math.min(3.88, s.beat + offset).toFixed(3));
    const perfDur = Number((s.dur * (s.isGhost ? 1.95 : 0.78)).toFixed(3));
    return {
        perfBeat, perfDur, beat: perfBeat, dur: perfDur,
        kind: s.isGhost ? 'prolongation' : 'choppy', label: s.text, stress: 0.55,
        pitchST: Number((idx % 2 === 0 ? 0.3 : -0.3).toFixed(1)),
        isGhost: s.isGhost, isMissing: false, isProlonged: s.isGhost,
    };
}

function _buildBotTrailItem(s, idx, total, performer) {
    if (performer === 'bot_dysfluent') return _buildDysfluentTrailItem(s, idx, total);
    if (performer === 'bot_choppy') return _buildChoppyTrailItem(s, idx);
    return {
        perfBeat: s.beat, perfDur: s.dur, beat: s.beat, dur: s.dur,
        kind: 'fluent', label: s.text, stress: s.stress, pitchST: s.pitchST,
        isGhost: s.isGhost, isMissing: false, isProlonged: false,
    };
}

export function buildFlowPerformerTrails(phrase, performer = 'bot_native', liveRecord = null) {
    const syls = phrase?.syllables || [];
    let rawTrails;
    if (performer === 'recorded_take') {
        rawTrails = _buildRecordedTrails(phrase, syls, liveRecord);
        if (!rawTrails) return [];
    } else {
        rawTrails = syls.map((s, idx) => _buildBotTrailItem(s, idx, syls.length, performer));
    }
    const { lrnSyls } = annotateStressMismatches(
        syls,
        rawTrails,
        performer === 'recorded_take' ? (liveRecord?.summary || null) : null,
    );
    return lrnSyls;
}

function formatFlowBar2Label(performer, isAutoRecording = false, isAnalyzing = false, hasCapturedTake = false, countdownDots = 0) {
    if (isAutoRecording) return 'BAR 2: LIVE RESPONSE (● RECORDING — SPEAK NOW)';
    if (countdownDots > 0) return `BAR 2: GET READY… (${Math.max(1, 4 - countdownDots)})`;
    if (isAnalyzing) return 'BAR 2: LIVE RESPONSE (ANALYZING CAPTURE…)';
    if (performer === 'recorded_take' && hasCapturedTake) return 'BAR 2: LIVE RESPONSE (✓ TAKE CAPTURED)';
    const labels = {
        recorded_take: 'LIVE MIC TAKE',
        bot_native: 'DEMO: FLUENT',
        bot_dysfluent: 'DEMO: DYSFLUENT',
        bot_choppy: 'DEMO: CHOPPY',
    };
    return `BAR 2: LIVE RESPONSE (${labels[performer] || String(performer).toUpperCase()})`;
}

function _resolveBar2Palette({ isAutoRecording, inCountdown, isAnalyzing, isResponseBar, hasCapturedTake }) {
    if (isAutoRecording) {
        return { stroke: '#ef4444', fill: 'rgba(239, 68, 68, 0.28)', text: '#fca5a5', laneStroke: '#ef4444' };
    }
    if (inCountdown || isAnalyzing) {
        return { stroke: '#fbbf24', fill: 'rgba(245, 158, 11, 0.22)', text: '#fcd34d', laneStroke: '#fbbf24' };
    }
    if (isResponseBar || hasCapturedTake) {
        return { stroke: '#10b981', fill: 'rgba(16, 185, 129, 0.25)', text: '#6ee7b7', laneStroke: '#10b981' };
    }
    return { stroke: '#475569', fill: 'rgba(16, 185, 129, 0.25)', text: '#94a3b8', laneStroke: 'rgba(148, 163, 184, 0.25)' };
}

function _resolvePlayheadColors({ isAutoRecording, freezeSweep, isResponseBar }) {
    if (isAutoRecording) return { line: '#f87171', ball: '#ef4444' };
    if (freezeSweep) return { line: '#fbbf24', ball: '#fbbf24' };
    if (isResponseBar) return { line: '#34d399', ball: '#10b981' };
    return { line: '#38bdf8', ball: '#38bdf8' };
}

function _bar1LabelText(isResponseBar, clampedBeat) {
    const suffix = !isResponseBar && clampedBeat >= 3.35 ? '· 🌬️ INHALE PICKUP!' : `(Beat ${(clampedBeat + 1).toFixed(1)})`;
    return `BAR 1: NATIVE MODEL CALL ${suffix}`;
}

function _bar2BorderWidth(state) {
    return (state.isResponseBar || state.inCountdown || state.isAnalyzing || state.hasCapturedTake) ? '1.8' : '1';
}

function _updateBar1Hud(svg, isResponseBar, clampedBeat) {
    const bar1Box = svg.querySelector('[data-flow-bar1-box]');
    bar1Box?.setAttribute('stroke', isResponseBar ? '#475569' : '#38bdf8');
    bar1Box?.setAttribute('stroke-width', isResponseBar ? '1' : '1.6');
    svg.querySelector('[data-flow-bar1-fill]')?.setAttribute('width', String(isResponseBar ? 440 : (440 * clampedBeat) / 4.0));
    const bar1Label = svg.querySelector('[data-flow-bar1-label]');
    if (!bar1Label) return;
    bar1Label.setAttribute('fill', isResponseBar ? '#94a3b8' : '#7dd3fc');
    bar1Label.textContent = _bar1LabelText(isResponseBar, clampedBeat);
}

function _updateBarHudElements(svg, state, palette) {
    _updateBar1Hud(svg, state.isResponseBar, state.clampedBeat);
    const bar2Box = svg.querySelector('[data-flow-bar2-box]');
    bar2Box?.setAttribute('stroke', palette.stroke);
    bar2Box?.setAttribute('stroke-width', _bar2BorderWidth(state));
    const bar2Fill = svg.querySelector('[data-flow-bar2-fill]');
    bar2Fill?.setAttribute('width', String(state.isResponseBar && !state.inCountdown ? (476 * state.clampedBeat) / 4.0 : 0));
    bar2Fill?.setAttribute('fill', palette.fill);
    const bar2Label = svg.querySelector('[data-flow-bar2-label]');
    if (bar2Label) {
        bar2Label.setAttribute('fill', palette.text);
        bar2Label.textContent = formatFlowBar2Label(state.performer, state.isAutoRecording, state.isAnalyzing, state.hasCapturedTake, state.countdownDots);
    }
    svg.querySelector('[data-flow-lane-box]')?.setAttribute('stroke', palette.laneStroke);
}

function _updateCountdownElements(svg, inCountdown, countdownDots) {
    const countdownGroup = svg.querySelector('[data-flow-countdown]');
    if (!countdownGroup) return;
    countdownGroup.style.opacity = inCountdown ? '1' : '0';
    for (let d = 1; d <= 3; d += 1) {
        const dotEl = countdownGroup.querySelector(`[data-flow-countdown-dot="${d}"]`);
        if (!dotEl) continue;
        const lit = d <= countdownDots;
        dotEl.setAttribute('fill', lit ? '#fbbf24' : '#334155');
        dotEl.setAttribute('stroke', lit ? '#fef3c7' : '#475569');
    }
    const numEl = countdownGroup.querySelector('[data-flow-countdown-num]');
    if (numEl && inCountdown) numEl.textContent = String(Math.max(1, 4 - countdownDots));
}

function _syllableVisualState(s, idx, state) {
    const { freezeSweep, clampedBeat, inCountdown } = state;
    const isActive = !freezeSweep && clampedBeat >= s.beat - 0.03 && clampedBeat <= s.beat + s.dur;
    const isReadyCue = inCountdown && idx === 0;
    const wipePct = freezeSweep ? 0 : Math.max(0, Math.min(1, (clampedBeat - s.beat) / Math.max(0.05, s.dur)));
    const ready = isReadyCue && !isActive;
    const stroke = ready ? '#fbbf24' : (isActive ? '#34d399' : (s.isGhost ? '#64748b' : '#38bdf8'));
    const strokeWidth = ready ? '2.6' : (s.isGhost ? '1.5' : (isActive ? '2.4' : '1.7'));
    return { wipePct, stroke, strokeWidth };
}

function _updateSyllableElement(svg, s, idx, state) {
    const { wipePct, stroke, strokeWidth } = _syllableVisualState(s, idx, state);
    const rect = svg.querySelector(`[data-flow-syl-rect="${idx}"]`);
    rect?.setAttribute('stroke', stroke);
    rect?.setAttribute('stroke-width', strokeWidth);
    const wipe = svg.querySelector(`[data-flow-syl-wipe="${idx}"]`);
    if (wipe) {
        wipe.setAttribute('width', String((Number(wipe.dataset.fullWidth || 0) * wipePct).toFixed(2)));
        wipe.setAttribute('fill', state.isResponseBar ? 'url(#fm-warm-wipe)' : 'url(#fm-call-wipe)');
    }
}

function _updateSyllableAndCursorElements(svg, phrase, state) {
    const { clampedBeat, freezeSweep, isResponseBar, isAutoRecording } = state;
    const syls = phrase.syllables;
    svg.querySelector('[data-flow-arc]')?.setAttribute('stroke', isResponseBar ? 'rgba(16, 185, 129, 0.45)' : 'rgba(56, 189, 248, 0.45)');
    phrase.feet.forEach((f, idx) => {
        const active = !freezeSweep && clampedBeat >= f.startBeat && clampedBeat < f.endBeat;
        const rect = svg.querySelector(`[data-flow-foot-rect="${idx}"]`);
        rect?.setAttribute('fill', active ? 'rgba(99, 102, 241, 0.26)' : 'rgba(30, 41, 59, 0.75)');
        rect?.setAttribute('stroke', active ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)');
        svg.querySelector(`[data-flow-foot-text="${idx}"]`)?.setAttribute('fill', active ? '#f8fafc' : '#94a3b8');
    });
    syls.forEach((s, idx) => _updateSyllableElement(svg, s, idx, state));
    const sweepBeat = freezeSweep ? (syls[0]?.beat ?? 0.16) : clampedBeat;
    const playX = flowBeatToX(sweepBeat);
    const colors = _resolvePlayheadColors({ isAutoRecording, freezeSweep, isResponseBar });
    const playhead = svg.querySelector('[data-flow-playhead]');
    playhead?.setAttribute('x1', String(playX));
    playhead?.setAttribute('x2', String(playX));
    playhead?.setAttribute('stroke', colors.line);
    const ball = svg.querySelector('[data-flow-ball]');
    ball?.setAttribute('cx', String(playX));
    ball?.setAttribute('cy', String(computeFlowBallPosition(syls, sweepBeat)));
    ball?.setAttribute('fill', colors.ball);
}

function _buildFlowState(opts, syls = null) {
    const inCountdown = (opts.countdownDots ?? 0) > 0;
    const isResponseBar = Boolean(opts.isResponseBar);
    const freezeSweep = inCountdown && isResponseBar;
    const rawBeat = freezeSweep && syls ? (syls[0]?.beat ?? 0.16) : (opts.beat ?? 0);
    return {
        clampedBeat: ((Number(rawBeat) % 4.0) + 4.0) % 4.0,
        isResponseBar,
        performer: opts.performer || 'recorded_take',
        isAutoRecording: Boolean(opts.isAutoRecording),
        isAnalyzing: Boolean(opts.isAnalyzing),
        hasCapturedTake: Boolean(opts.hasCapturedTake),
        countdownDots: opts.countdownDots ?? 0,
        inCountdown,
        freezeSweep,
    };
}

export function updateFlowMatrixFrame(stageEl, options = {}) {
    const svg = stageEl?.querySelector?.('[data-prosody-flow-svg="true"]');
    if (!svg) return false;
    const phrase = getPhraseById(options.phraseId || 'prepared');
    const state = _buildFlowState(options);
    _updateBarHudElements(svg, state, _resolveBar2Palette(state));
    _updateCountdownElements(svg, state.inCountdown, state.countdownDots);
    _updateSyllableAndCursorElements(svg, phrase, state);
    return true;
}

function _renderFlowGridSlots(clampedBeat, freezeSweep) {
    const slotW = FLOW_WIDTH / 16;
    let svg = '';
    for (let slot = 0; slot < 16; slot += 1) {
        const slotBeat = slot * 0.25;
        const x = flowBeatToX(slotBeat);
        const isMain = slot % 4 === 0;
        const isCur = !freezeSweep && clampedBeat >= slotBeat && clampedBeat < slotBeat + 0.25;
        const bgFill = isCur ? 'rgba(56, 189, 248, 0.08)' : (slot % 2 === 0 ? 'rgba(30, 41, 59, 0.28)' : 'rgba(15, 23, 42, 0.28)');
        svg += `<rect x="${x}" y="53" width="${slotW - 2}" height="313" rx="3" fill="${bgFill}" />`;
        if (isMain) {
            svg += `
              <line x1="${x}" y1="53" x2="${x}" y2="366" stroke="#818cf8" stroke-width="1.8" stroke-dasharray="5 3" />
              <rect x="${x - 34}" y="55" width="68" height="16" rx="4" fill="rgba(30, 27, 75, 0.92)" stroke="#818cf8" />
              <text x="${x}" y="66" text-anchor="middle" fill="#e0e7ff" font-size="9.5" font-weight="800" font-family="monospace">BEAT ${Math.floor(slot / 4) + 1}</text>
            `;
        }
        svg += `<text x="${x + (isMain ? 0 : slotW * 0.15)}" y="386" text-anchor="middle" fill="${isMain ? '#a5b4fc' : '#64748b'}" font-size="${isMain ? 11 : 9.5}" font-family="monospace" font-weight="700">${SUB_LABELS[slot]}</text>`;
    }
    return svg;
}

function _renderFlowHudAndGrid(phrase, state, palette) {
    const { performer, isResponseBar, clampedBeat, inCountdown, isAnalyzing, hasCapturedTake, countdownDots, isAutoRecording, freezeSweep } = state;
    const bar1Stroke = isResponseBar ? '#475569' : '#38bdf8';
    const bar1Width = isResponseBar ? 440 : (440 * clampedBeat) / 4.0;
    const bar2Width = isResponseBar && !inCountdown ? (476 * clampedBeat) / 4.0 : 0;
    const bar2Label = formatFlowBar2Label(performer, isAutoRecording, isAnalyzing, hasCapturedTake, countdownDots);
    let svg = `
    <svg data-prosody-flow-svg="true" data-performer="${escapeHtml(performer)}" viewBox="0 0 960 412" class="w-full h-auto rounded-lg bg-slate-950 shadow-inner">
      <defs>
        <pattern id="fm-amber-hatch" width="8" height="8" patternTransform="rotate(-45 0 0)" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="rgba(245, 158, 11, 0.18)" />
          <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(251, 191, 36, 0.65)" stroke-width="2.5" />
        </pattern>
        <pattern id="fm-pause-gate" width="6" height="6" patternUnits="userSpaceOnUse">
          <rect width="6" height="6" fill="rgba(139, 92, 246, 0.10)" />
          <circle cx="3" cy="3" r="1" fill="rgba(192, 132, 252, 0.40)" />
        </pattern>
        <linearGradient id="fm-warm-wipe" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#10b981" stop-opacity="0.72" />
          <stop offset="100%" stop-color="#fbbf24" stop-opacity="0.55" />
        </linearGradient>
        <linearGradient id="fm-call-wipe" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#0284c7" stop-opacity="0.68" />
          <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.48" />
        </linearGradient>
      </defs>
      <rect data-flow-bar1-box="true" x="16" y="6" width="440" height="22" rx="5" fill="rgba(15, 23, 42, 0.92)" stroke="${bar1Stroke}" stroke-width="${isResponseBar ? 1 : 1.6}" />
      <rect data-flow-bar1-fill="true" x="16" y="6" width="${bar1Width}" height="22" rx="5" fill="rgba(56, 189, 248, 0.22)" />
      <text data-flow-bar1-label="true" x="26" y="21" fill="${isResponseBar ? '#94a3b8' : '#7dd3fc'}" font-size="10" font-weight="800" font-family="monospace">${_bar1LabelText(isResponseBar, clampedBeat)}</text>
      <rect data-flow-bar2-box="true" x="468" y="6" width="476" height="22" rx="5" fill="rgba(15, 23, 42, 0.92)" stroke="${palette.stroke}" stroke-width="${_bar2BorderWidth(state)}" />
      <rect data-flow-bar2-fill="true" x="468" y="6" width="${bar2Width}" height="22" rx="5" fill="${palette.fill}" />
      <text data-flow-bar2-label="true" x="478" y="21" fill="${palette.text}" font-size="10" font-weight="800" font-family="monospace">${escapeHtml(bar2Label)}</text>
    `;
    phrase.feet.forEach((f, idx) => {
        const fx1 = flowBeatToX(f.startBeat);
        const fw = Math.max(24, flowBeatToX(f.endBeat) - fx1 - 3);
        const active = !freezeSweep && clampedBeat >= f.startBeat && clampedBeat < f.endBeat;
        svg += `<rect data-flow-foot-rect="${idx}" x="${fx1 + 1.5}" y="32" width="${fw}" height="17" rx="4" fill="${active ? 'rgba(99, 102, 241, 0.26)' : 'rgba(30, 41, 59, 0.75)'}" stroke="${active ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)'}" /><text data-flow-foot-text="${idx}" x="${fx1 + fw / 2}" y="44" text-anchor="middle" fill="${active ? '#f8fafc' : '#94a3b8'}" font-size="9" font-family="monospace" font-weight="700">${escapeHtml(f.label)}</text>`;
    });
    return svg + _renderFlowGridSlots(clampedBeat, freezeSweep);
}

function _renderFlowCountdownAndArcs(phrase, state) {
    const syls = phrase.syllables;
    const { inCountdown, countdownDots, isResponseBar } = state;
    let svg = '';
    if (phrase.pauseGate) {
        const gx1 = flowBeatToX(phrase.pauseGate.startBeat);
        const gw = Math.max(18, flowBeatToX(phrase.pauseGate.endBeat) - gx1);
        svg += `
          <rect x="${gx1}" y="74" width="${gw}" height="180" rx="5" fill="url(#fm-pause-gate)" stroke="#c084fc" stroke-dasharray="4 3" />
          <text x="${gx1 + 0.5 * gw}" y="88" text-anchor="middle" fill="#e9d5ff" font-size="8.5" font-family="monospace" font-weight="800">|| PAUSE GATE</text>
        `;
    }
    const firstSyl = syls[0] || { text: 'GO', beat: 0.16 };
    const firstSylLabel = String(firstSyl.text || 'GO').slice(0, 8);
    const cdX = Math.max(54, Math.min(680, flowBeatToX(firstSyl.beat) - 10));
    const cdY = 78;
    const dotMarkup = [1, 2, 3].map((d) => (
        `<circle data-flow-countdown-dot="${d}" cx="${cdX + 120 + d * 20}" cy="${cdY + 15}" r="6" fill="${countdownDots >= d ? '#fbbf24' : '#334155'}" stroke="${countdownDots >= d ? '#fef3c7' : '#475569'}" stroke-width="1.4" />`
    )).join('');
    svg += `
      <g data-flow-countdown="true" style="opacity: ${inCountdown ? 1 : 0}; pointer-events: none;">
        <rect x="${cdX}" y="${cdY}" width="224" height="30" rx="15" fill="rgba(15, 23, 42, 0.96)" stroke="#fbbf24" stroke-width="1.8" />
        <text x="${cdX + 14}" y="${cdY + 19}" fill="#fde68a" font-size="10" font-family="monospace" font-weight="800">SPEAK &quot;${escapeHtml(firstSylLabel)}&quot;</text>
        ${dotMarkup}
        <text data-flow-countdown-num="true" x="${cdX + 203}" y="${cdY + 19}" text-anchor="middle" fill="#fef3c7" font-size="11.5" font-family="monospace" font-weight="900">${Math.max(1, 4 - countdownDots)}</text>
      </g>
    `;
    let arcD = '';
    for (let i = 0; i < syls.length - 1; i += 1) {
        const s1 = syls[i];
        const s2 = syls[i + 1];
        const x1 = flowBeatToX(s1.beat);
        const x2 = flowBeatToX(s2.beat);
        const { y1, y2, apexY } = computeFlowArcApexY(s1, s2);
        arcD += `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${(0.5 * (x1 + x2)).toFixed(1)} ${apexY.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)} `;
    }
    svg += `<path data-flow-arc="true" d="${arcD}" fill="none" stroke="${isResponseBar ? 'rgba(16, 185, 129, 0.45)' : 'rgba(56, 189, 248, 0.45)'}" stroke-width="2" stroke-dasharray="6 4" />`;
    return svg;
}

function _renderFlowTargetSyllable(s, idx, state) {
    const pCenterX = flowBeatToX(s.beat);
    const fullLabel = s.text || s.vowel || '';
    const { wipePct, stroke, strokeWidth } = _syllableVisualState(s, idx, state);
    const wipeFill = state.isResponseBar ? 'url(#fm-warm-wipe)' : 'url(#fm-call-wipe)';

    if (s.isGhost) {
        const vowelW = Math.min(Math.max(32, (s.dur / 4.0) * FLOW_WIDTH), Math.max(32, FLOW_RIGHT_X - pCenterX));
        const beadW = Math.min(Math.max(32, vowelW * 0.88), Math.max(32, FLOW_RIGHT_X - pCenterX + 2));
        const beadY = 206 - s.rampProgress * 40;
        return `
              <rect data-flow-syl-rect="${idx}" x="${pCenterX - 2}" y="${beadY}" width="${beadW}" height="25" rx="12" fill="rgba(30, 41, 59, 0.85)" stroke="${stroke}" stroke-width="${strokeWidth}" />
              <rect data-flow-syl-wipe="${idx}" data-full-width="${beadW.toFixed(2)}" x="${pCenterX - 2}" y="${beadY}" width="${beadW * wipePct}" height="25" rx="12" fill="${wipeFill}" />
              <text x="${pCenterX - 2 + beadW / 2}" y="${beadY + 16}" text-anchor="middle" fill="#e2e8f0" font-size="11" font-weight="700">${escapeHtml(fullLabel)}</text>
            `;
    }
    const vowelW = Math.min(Math.max(44, (s.dur / 4.0) * FLOW_WIDTH, fullLabel.length * 9 + 16), Math.max(44, FLOW_RIGHT_X - pCenterX));
    const preW = s.pre && s.pre.length >= 2 ? Math.max(20, (s.preDur / 4.0) * FLOW_WIDTH, s.pre.length * 9 + 6) : 0;
    const preRect = preW > 0 ? `<rect x="${pCenterX - preW}" y="124" width="${preW}" height="36" rx="5" fill="url(#fm-amber-hatch)" stroke="#f59e0b" stroke-width="1.4" stroke-dasharray="3 2" />` : '';
    return `${preRect}
              <rect data-flow-syl-rect="${idx}" x="${pCenterX}" y="118" width="${vowelW}" height="48" rx="9" fill="rgba(15, 23, 42, 0.92)" stroke="${stroke}" stroke-width="${strokeWidth}" />
              <rect data-flow-syl-wipe="${idx}" data-full-width="${vowelW.toFixed(2)}" x="${pCenterX}" y="118" width="${vowelW * wipePct}" height="48" rx="9" fill="${wipeFill}" />
              <polygon points="${pCenterX},136 ${pCenterX + 6},142 ${pCenterX},148 ${pCenterX - 6},142" fill="#fbbf24" />
              <text x="${pCenterX + vowelW / 2}" y="147" text-anchor="middle" fill="#f8fafc" font-size="13" font-weight="900">${escapeHtml(fullLabel)}</text>
              <text x="${pCenterX}" y="179" text-anchor="middle" fill="#a5b4fc" font-size="9.5" font-family="monospace" font-weight="700">♦ P-Center</text>
            `;
}

function _resolveTrailToneStyle(t, stress) {
    if (t.isWeakStress) return { tone: 'weak', fill: 'rgba(30, 41, 59, 0.50)', stroke: '#f59e0b', dash: 'stroke-dasharray="4 2"' };
    if (t.isUnreduced) return { tone: 'unreduced', fill: 'rgba(245, 158, 11, 0.36)', stroke: '#fbbf24', dash: '' };
    if (!t.isGhost && stress >= 0.52) return { tone: 'strong', fill: 'rgba(14, 165, 233, 0.44)', stroke: '#38bdf8', dash: '' };
    if (t.isGhost && stress < 0.44) return { tone: 'reduced', fill: 'rgba(51, 65, 85, 0.80)', stroke: '#10b981', dash: '' };
    return { tone: 'mid', fill: 'rgba(16, 185, 129, 0.30)', stroke: '#34d399', dash: '' };
}

function _renderFlowGhostOutline(s, dashAlpha = 0.24) {
    const tx = flowBeatToX(s.beat);
    const targetH = s.isGhost ? 22 : 42;
    const tw = Math.min(Math.max(24, (s.dur / 4.0) * FLOW_WIDTH), Math.max(24, FLOW_RIGHT_X - tx));
    return `<rect x="${tx}" y="${342 - targetH}" width="${tw}" height="${targetH}" rx="${s.isGhost ? 10 : 6}" fill="none" stroke="rgba(148, 163, 184, ${dashAlpha})" stroke-dasharray="3 2" />`;
}

function _renderFlowTrailItem(t, s, idx, total, cursor) {
    let svg = _renderFlowGhostOutline(s, 0.28);
    if (t.isMissing) return svg;
    const remaining = Math.max(0, total - 1 - idx);
    const maxPx = Math.max(FLOW_LEFT_X, FLOW_RIGHT_X - 24 - remaining * 26);
    const px = Math.min(maxPx, Math.max(flowBeatToX(t.perfBeat), cursor.minTrailX));
    const pw = Math.min(Math.max(22, FLOW_RIGHT_X - px - remaining * 3), Math.max(24, (t.perfDur / 4.0) * FLOW_WIDTH));
    cursor.minTrailX = px + pw + 3;

    const stress = Math.max(0.08, Math.min(1.0, Number(t.stress ?? 0.5)));
    const trailH = Math.round(20 + stress * 30);
    const trailY = 342 - trailH;
    const style = _resolveTrailToneStyle(t, stress);
    const label = stress >= 0.55 ? String(t.label || '').toUpperCase() : String(t.label || '').toLowerCase();
    svg += `
              <rect data-flow-trail-tone="${style.tone}" data-flow-trail-height="${trailH}" data-flow-trail-stress="${stress.toFixed(2)}" x="${px}" y="${trailY}" width="${pw}" height="${trailH}" rx="${stress < 0.42 ? 11 : 7}" fill="${style.fill}" stroke="${style.stroke}" stroke-width="1.8" ${style.dash} />
              <text x="${px + pw / 2}" y="${trailY + trailH / 2 + 3.5}" text-anchor="middle" fill="#f8fafc" font-size="${stress < 0.44 ? 10 : 11}" font-weight="800">${escapeHtml(label)}</text>
            `;
    if (t.isWeakStress) {
        svg += `<text data-flow-stress-tag="flat" x="${px + pw / 2}" y="355" text-anchor="middle" fill="#fbbf24" font-size="8.5" font-family="monospace" font-weight="700">flat</text>`;
    } else if (t.isUnreduced) {
        svg += `<text data-flow-stress-tag="strong" x="${px + pw / 2}" y="355" text-anchor="middle" fill="#fcd34d" font-size="8.5" font-family="monospace" font-weight="700">strong</text>`;
    }
    return svg;
}

function _renderFlowGhostTrailLane(syls, perfTrails, state, palette) {
    const { hasCapturedTake, isAnalyzing } = state;
    const matchedCount = perfTrails.filter((t) => !t.isMissing).length;
    const laneTitle = hasCapturedTake
        ? `BAR 2 GHOST TRAIL · ✓ YOUR CAPTURED TAKE (${matchedCount}/${syls.length} syllables)`
        : 'BAR 2 GHOST TRAIL';
    let svg = `
      <rect data-flow-lane-box="true" x="${FLOW_LEFT_X - 8}" y="258" width="${FLOW_WIDTH + 16}" height="104" rx="7" fill="rgba(15, 23, 42, 0.94)" stroke="${palette.laneStroke}" />
      <text x="${FLOW_LEFT_X}" y="273" fill="${hasCapturedTake ? '#6ee7b7' : '#cbd5e1'}" font-size="9.5" font-family="monospace" font-weight="800">
        ${escapeHtml(laneTitle)}
      </text>
    `;
    if (perfTrails.length === 0) {
        svg += syls.map((s) => _renderFlowGhostOutline(s, 0.24)).join('');
        const emptyText = isAnalyzing ? 'Analyzing your Bar 2 capture…' : 'Click Listen & Speak (2-Bar) to auto-record in Bar 2 — or hold Record';
        return svg + `<text x="${FLOW_LEFT_X + FLOW_WIDTH / 2}" y="316" text-anchor="middle" fill="${isAnalyzing ? '#fcd34d' : '#94a3b8'}" font-size="10.5" font-weight="600">${escapeHtml(emptyText)}</text>`;
    }
    svg += `
          <g data-flow-trail-legend="true" font-size="9" font-family="monospace" font-weight="700">
            <rect x="${FLOW_RIGHT_X - 246}" y="264" width="8" height="8" rx="2" fill="rgba(14, 165, 233, 0.44)" stroke="#38bdf8" stroke-width="1.2" />
            <text x="${FLOW_RIGHT_X - 234}" y="271.5" fill="#7dd3fc">Strong</text>
            <rect x="${FLOW_RIGHT_X - 186}" y="264" width="8" height="8" rx="2" fill="rgba(51, 65, 85, 0.80)" stroke="#64748b" stroke-width="1.2" />
            <text x="${FLOW_RIGHT_X - 174}" y="271.5" fill="#cbd5e1">Reduced</text>
            <rect x="${FLOW_RIGHT_X - 118}" y="264" width="8" height="8" rx="2" fill="rgba(245, 158, 11, 0.36)" stroke="#f59e0b" stroke-width="1.2" />
            <text x="${FLOW_RIGHT_X - 106}" y="271.5" fill="#fcd34d">Off-target</text>
          </g>
        `;
    const cursor = { minTrailX: FLOW_LEFT_X };
    return svg + perfTrails.map((t, idx) => _renderFlowTrailItem(t, syls[idx], idx, perfTrails.length, cursor)).join('');
}

/**
 * Live Flow Guide Winner: Render Stationary 16-Slot Prosodic Flow Matrix + Bouncing Ball + Bar 2 Ghost Trail SVG.
 */
export function renderFlowMatrixTrainerSVG(options = {}) {
    const phrase = getPhraseById(options.phraseId || 'prepared');
    const syls = phrase.syllables;
    const performer = options.performer || 'recorded_take';
    const perfTrails = buildFlowPerformerTrails(phrase, performer, options.liveRecord || null);
    const hasCapturedTake = performer === 'recorded_take' && perfTrails.length > 0;
    const state = _buildFlowState({ ...options, hasCapturedTake }, syls);
    const palette = _resolveBar2Palette(state);
    const colors = _resolvePlayheadColors(state);
    const playX = flowBeatToX(state.clampedBeat);
    const ballY = computeFlowBallPosition(syls, state.clampedBeat);
    return (
        _renderFlowHudAndGrid(phrase, state, palette)
        + _renderFlowCountdownAndArcs(phrase, state)
        + syls.map((s, idx) => _renderFlowTargetSyllable(s, idx, state)).join('')
        + _renderFlowGhostTrailLane(syls, perfTrails, state, palette)
        + `<line data-flow-playhead="true" x1="${playX}" y1="53" x2="${playX}" y2="366" stroke="${colors.line}" stroke-width="2" stroke-opacity="0.75" /><circle data-flow-ball="true" cx="${playX}" cy="${ballY}" r="9" fill="${colors.ball}" stroke="#ffffff" stroke-width="2" /></svg>`
    );
}
