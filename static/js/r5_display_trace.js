export const PARITY_SCHEMA = 'speech_guider_r5_parity_report_v1';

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

export function createDisplayTrace({ streamId, view, side, maxFrames = 3000 }) {
    if (
        typeof streamId !== 'string' ||
        !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(streamId) ||
        !Number.isSafeInteger(maxFrames) ||
        maxFrames < 1 ||
        maxFrames > 3000
    ) {
        throw new Error('Invalid diagnostic stream ID or frame limit');
    }

    let frames = [];
    let dropped = 0;
    let enabled = true;

    return {
        record({ renderer, input, audioTimeS, playbackRate, selection }) {
            if (!enabled) return;
            const { left_center_sample, right_center_sample, alpha } = selection || {};
            const values = SVG_INPUT_KEYS.map((name) => input?.[name]);
            if (
                !values.every(Number.isFinite) ||
                !Number.isFinite(audioTimeS) ||
                audioTimeS < 0 ||
                !Number.isFinite(playbackRate) ||
                playbackRate <= 0 ||
                ![left_center_sample, right_center_sample].every(
                    (n) => Number.isSafeInteger(n) && n >= 0,
                ) ||
                left_center_sample > right_center_sample ||
                !Number.isFinite(alpha) ||
                alpha < 0 ||
                alpha > 1
            ) {
                throw new Error('Incomplete SVG input or invalid source clock');
            }
            if (frames.length >= maxFrames) {
                dropped += 1;
                return;
            }
            const getTransform = (name) => renderer?.$?.(name)?.getAttribute('transform') ?? null;
            const degrees = renderer?._effectiveDegrees?.();
            frames.push({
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
            });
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
                path: `r5_parity/${streamId}/display_frames.json`,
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
