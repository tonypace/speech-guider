export const PARITY_SCHEMA = 'speech_guider_r6_parity_report_v1';

export const SVG_INPUT_KEYS = [
    'lip_protrusion',
    'lip_aperture',
    'tongue_tip_constriction_location',
    'tongue_tip_constriction_degree',
    'tongue_body_constriction_location',
    'tongue_body_constriction_degree',
    'velic_aperture',
    'glottal_aperture',
    'lateral_tongue_drop',
];

const STREAM_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function validateStreamConfig(streamId, maxFrames) {
    const validId = typeof streamId === 'string' && STREAM_ID_PATTERN.test(streamId);
    const validLimit = Number.isSafeInteger(maxFrames) && maxFrames >= 1 && maxFrames <= 3000;
    if (!validId || !validLimit) {
        throw new Error('Invalid diagnostic stream ID or frame limit');
    }
}

function isValidSelection(selection) {
    const { left_center_sample: left, right_center_sample: right, alpha } = selection || {};
    const validCenters = [left, right].every((n) => Number.isSafeInteger(n) && n >= 0);
    return validCenters && left <= right && Number.isFinite(alpha) && alpha >= 0 && alpha <= 1;
}

function extractValidatedFrame(renderer, input, audioTimeS, playbackRate, selection) {
    const values = SVG_INPUT_KEYS.map((name) => input?.[name]);
    const validClock = Number.isFinite(audioTimeS) && audioTimeS >= 0
        && Number.isFinite(playbackRate) && playbackRate > 0;
    if (!values.every(Number.isFinite) || !validClock || !isValidSelection(selection)) {
        throw new Error('Incomplete SVG input or invalid source clock');
    }
    const { left_center_sample, right_center_sample, alpha } = selection;
    const getTransform = (name) => renderer?.$?.(name)?.getAttribute('transform') ?? null;
    const degrees = renderer?._effectiveDegrees?.();
    return {
        audio_time_s: audioTimeS,
        playback_rate: playbackRate,
        selection: { left_center_sample, right_center_sample, alpha },
        svg_input_9ch: values,
        contact_exaggeration: renderer?.contactExaggeration
            ? { ...renderer.contactExaggeration }
            : null,
        effective_degrees: degrees ? { ...degrees } : null,
        geometry: renderer?.geometrySnapshot?.() ?? null,
        jaw_transform: getTransform('jaw-group'),
        lower_teeth_transform: getTransform('lower-teeth-group'),
    };
}

export function createDisplayTrace({ streamId, view, side, maxFrames = 3000 }) {
    validateStreamConfig(streamId, maxFrames);

    let frames = [];
    let dropped = 0;
    let enabled = true;

    return {
        record({ renderer, input, audioTimeS, playbackRate, selection }) {
            if (!enabled) return;
            const frame = extractValidatedFrame(renderer, input, audioTimeS, playbackRate, selection);
            if (frames.length >= maxFrames) {
                dropped += 1;
                return;
            }
            frames.push(frame);
        },
        reset() {
            frames = [];
            dropped = 0;
            enabled = true;
        },
        stop() {
            enabled = false;
        },
        count() {
            return frames.length;
        },
        droppedCount() {
            return dropped;
        },
        attachment() {
            return {
                path: `r6_parity/${streamId}/display_frames.json`,
                streamId,
                view,
                side,
                frameCount: frames.length,
                droppedFrames: dropped,
                text: `${JSON.stringify(
                    {
                        schema: PARITY_SCHEMA,
                        stream_id: streamId,
                        view,
                        side,
                        dropped_frames: dropped,
                        frames,
                    },
                    null,
                    2,
                )}\n`,
            };
        },
    };
}
