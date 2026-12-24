export const SVG_ELEMENT_IDS = [
    'mouth-svg', 'outside-air', 'nasal-tract-fill', 'oral-tract-fill', 'nasal-voicing',
    'oral-voicing', 'oral-voicing-clip-rect', 'palate-tissue', 'uvula',
    'upper-face', 'nasal-floor', 'palate',
    'jaw-group', 'lower-face', 'tongue', 'tongue-trail-group', 'tip-contact-arc', 'body-contact-arc',
    'lip-contact-seal', 'upper-teeth', 'lower-teeth-group', 'lower-teeth',
    'tip-contact-glow', 'body-contact-glow', 'upper-lip-contact-glow', 'labiodental-contact-glow', 'constriction-airflow',
    'roof-track-debug', 'normal-line', 'anchor-point', 'wind-icon',
    'glottis-hole', 'vf-left', 'vf-right', 'voicing-pattern', 'voicing-line',
    'larynx-view',
];

export function createSvgMarkup(prefix) {
    return `
      <svg id="${prefix}-mouth-svg" width="100%" height="100%" class="border rounded bg-gray-50 w-full" viewBox="0 90 310 310">
        <defs>
          <filter id="${prefix}-contact-glow" x="-150%" y="-150%" width="400%" height="400%"><feGaussianBlur stdDeviation="4" result="glow"/><feMerge><feMergeNode in="glow"/><feMergeNode in="glow"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
          <marker id="${prefix}-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="#ef4444"></path>
          </marker>
          <pattern id="${prefix}-voicing-pattern" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45 0 0)">
            <line id="${prefix}-voicing-line" x1="0" y1="0" x2="0" y2="12" stroke="#eab308" stroke-width="0" stroke-linecap="round"></line>
          </pattern>
          <clipPath id="${prefix}-oral-voicing-clip">
            <rect id="${prefix}-oral-voicing-clip-rect" x="0" y="0" width="400" height="400"></rect>
          </clipPath>
        </defs>

        <path id="${prefix}-outside-air" fill="#bae6fd" opacity="0.6"></path>
        <path id="${prefix}-nasal-tract-fill" fill="#ffad91" opacity="0.6"></path>
        <path id="${prefix}-oral-tract-fill" fill="#ffb4a2" opacity="0.6"></path>
        <path id="${prefix}-nasal-voicing" fill="url(#${prefix}-voicing-pattern)" pointer-events="none"></path>
        <path id="${prefix}-oral-voicing" fill="url(#${prefix}-voicing-pattern)" clip-path="url(#${prefix}-oral-voicing-clip)" pointer-events="none"></path>
        <path id="${prefix}-palate-tissue" fill="#fda4af" opacity="0.35" pointer-events="none"></path>
        <path id="${prefix}-uvula" fill="#fda4af" stroke="#e11d48" stroke-width="2" stroke-linejoin="round" pointer-events="none"></path>

        <g>
          <g stroke="#334155" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round">
            <path id="${prefix}-upper-face" d=""></path>
            <path d="M 15 190 C 120 70, 250 70, 280 230 C 290 270, 300 320, 300 350" stroke="#e11d48"></path>
            <path id="${prefix}-nasal-floor" d="M 40 215 C 100 130, 220 140, 240 190" stroke="#e11d48"></path>
            <path id="${prefix}-palate" d="" stroke="#e11d48"></path>
          </g>
        </g>

        <g id="${prefix}-jaw-group">
          <path d="M 60 290 Q 67 296 74 296" fill="none" stroke="#e11d48" stroke-width="6" stroke-linecap="round"></path>
          <path id="${prefix}-lower-face" d="" stroke="#475569" stroke-width="6" fill="none" stroke-linecap="round" stroke-linejoin="round"></path>
        </g>

        <g id="${prefix}-tongue-trail-group" pointer-events="none"></g>
        <path id="${prefix}-tongue" d="" fill="#fb7185" stroke="#e11d48" stroke-width="3" opacity="1.0"></path>
        <path id="${prefix}-tip-contact-arc" d="" fill="none" stroke="#f59e0b" stroke-width="5" stroke-linecap="round" opacity="0" pointer-events="none"></path>
        <path id="${prefix}-body-contact-arc" d="" fill="none" stroke="#f59e0b" stroke-width="5" stroke-linecap="round" opacity="0" pointer-events="none"></path>
        <circle id="${prefix}-lip-contact-seal" cx="46" cy="260" r="5" fill="#f59e0b" stroke="#ffffff" stroke-width="1.5" opacity="0" pointer-events="none"></circle>
        <path id="${prefix}-upper-teeth" d="M 51 242 Q 55.5 234 60 239 C 56 248, 53 256, 50 264 C 48 258, 48.5 250, 51 242 Z" fill="#ffffff" stroke="#000000" stroke-width="1.5" stroke-linejoin="round"></path>
        <g id="${prefix}-lower-teeth-group">
          <path id="${prefix}-lower-teeth" d="M 51 287 Q 55.5 295 60 290 C 56 281, 53 273, 50 265 C 48 271, 48.5 279, 51 287 Z" fill="#ffffff" stroke="#000000" stroke-width="1.5" stroke-linejoin="round"></path>
        </g>
        <path id="${prefix}-roof-track-debug" fill="none" stroke="#10b981" stroke-width="2" stroke-dasharray="4" opacity="0" pointer-events="none"></path>
        <line id="${prefix}-normal-line" x1="0" y1="0" x2="0" y2="0" stroke="#ef4444" stroke-width="1.5" stroke-dasharray="4" marker-end="url(#${prefix}-arrow)" opacity="0"></line>
        <circle id="${prefix}-anchor-point" cx="0" cy="0" r="3" fill="#3b82f6" opacity="0"></circle>
        <g id="${prefix}-contact-glows" pointer-events="none" fill="#fffde0" stroke="#ffbf00" stroke-width="2" filter="url(#${prefix}-contact-glow)"><circle id="${prefix}-tip-contact-glow" r="5.5" opacity="0"/><circle id="${prefix}-body-contact-glow" r="5.5" opacity="0"/><circle id="${prefix}-upper-lip-contact-glow" r="5.5" opacity="0"/><circle id="${prefix}-labiodental-contact-glow" r="5.5" opacity="0"/></g>
        <path id="${prefix}-constriction-airflow" d="" fill="none" stroke="#0284c7" stroke-width="2" stroke-dasharray="3 4" stroke-linecap="round" opacity="0" pointer-events="none"><title>Estimated constricted oral airflow; not lateral airflow or a measured contact</title></path>
        <g id="${prefix}-wind-icon" stroke="#0f172a" stroke-width="2.5" stroke-linecap="round" fill="none" opacity="0">
          <path d="M 8 -8 H -12 M 8 -8 C 10.2 -8 12 -9.8 12 -12 C 12 -14.2 10.2 -16 8 -16 C 5.8 -16 4 -14.2 4 -12" />
          <path d="M 12 0 H -16 M 12 0 C 14.2 0 16 1.8 16 4 C 16 6.2 14.2 8 12 8 C 9.8 8 8 6.2 8 4" />
          <path d="M 4 8 H -8 M 4 8 C 6.2 8 8 9.8 8 12 C 8 14.2 6.2 16 4 16 C 1.8 16 0 14.2 0 12" />
        </g>
        <g id="${prefix}-anatomy-labels" font-size="9" font-weight="600" fill="#64748b" pointer-events="none" opacity="0.85">
          <text x="6" y="256">Lips</text>
          <text x="148" y="164" text-anchor="middle">Palate</text>
          <text x="278" y="182" text-anchor="middle">Velum</text>
          <text x="160" y="330" text-anchor="middle" fill="#881337" opacity="0.75">Tongue</text>
        </g>
        <g id="${prefix}-larynx-view" transform="translate(260, 385)">
          <text x="0" y="-18" font-size="9" font-weight="bold" text-anchor="middle" fill="#64748b">Glottis</text>
          <circle cx="0" cy="0" r="14" fill="#fb7185" stroke="#334155" stroke-width="2" />
          <polygon id="${prefix}-glottis-hole" fill="#0f172a" points="0,-10 0,10 0,10" />
          <line id="${prefix}-vf-left" x1="0" y1="-10" x2="0" y2="10" stroke="#f8fafc" stroke-width="2" stroke-linecap="round" />
          <line id="${prefix}-vf-right" x1="0" y1="-10" x2="0" y2="10" stroke="#f8fafc" stroke-width="2" stroke-linecap="round" />
        </g>
      </svg>`;
}

const ACCENT = '#f59e0b';
const TONGUE_ZONES = new Set(['tongue_body', 'tongue_tip', 'tongue_root']);

function _setStroke(el, color) {
    el?.setAttribute('stroke', color);
}

function _applyGlottisHighlight($, active) {
    const larynx = $('larynx-view');
    _setStroke(larynx?.querySelector('circle'), active ? ACCENT : '#334155');
    $('glottis-hole')?.setAttribute('fill', active ? ACCENT : '#0f172a');
    _setStroke($('vf-left'), active ? ACCENT : '#f8fafc');
    _setStroke($('vf-right'), active ? ACCENT : '#f8fafc');
}

function _applyLipHighlight($, active) {
    _setStroke($('upper-face'), active ? ACCENT : '#334155');
    _setStroke($('lower-face'), active ? ACCENT : '#475569');
}

function _applyTongueHighlight($, active) {
    _setStroke($('tongue'), active ? ACCENT : '#e11d48');
    _setStroke($('normal-line'), active ? ACCENT : '#ef4444');
    $('roof-track-debug')?.setAttribute('opacity', active ? '0.8' : '0');
}

function _applyVelumHighlight($, active) {
    _setStroke($('palate'), active ? ACCENT : '#e11d48');
    _setStroke($('nasal-floor'), active ? ACCENT : '#e11d48');
    if (active) $('roof-track-debug')?.setAttribute('opacity', '0.8');
}

export function renderHighlightZone($, highlightZone) {
    _applyGlottisHighlight($, highlightZone === 'glottis' && Boolean($('larynx-view')));
    _applyLipHighlight($, highlightZone === 'lips');
    _applyTongueHighlight($, TONGUE_ZONES.has(highlightZone));
    _applyVelumHighlight($, highlightZone === 'velum');
}
