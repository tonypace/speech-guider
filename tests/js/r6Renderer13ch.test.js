import { describe, expect, it } from 'vitest';

import { DEFAULT_STATE, SvgArticulatoryRenderer } from '../../static/js/svg_articulatory_renderer.js';
import { showAnalysisTrajectory } from '../../static/js/analysis_trajectory.js';

describe('R6 13-channel SVG rig', () => {
    it('keeps 9-channel default state free of _hasBlade leak and clears on legacy/null frames', () => {
        const host = document.createElement('div');
        const renderer = new SvgArticulatoryRenderer(host, { showHistory: false });
        renderer.mount();
        expect(DEFAULT_STATE._hasBlade).toBeUndefined();
        expect(renderer.geometrySnapshot().blade).toBeUndefined();

        // Activate 13ch blade
        renderer.setNormalizedState({
            BLCL: 0.45,
            BLCD: 0.12,
            APX_PITCH: 0.85,
        });
        const snap13 = renderer.geometrySnapshot();
        expect(snap13.blade).toBeDefined();
        expect(snap13.blade.gap).toBeGreaterThanOrEqual(0);

        // Switching back to explicit 9-ch state (_hasBlade: false) clears blade
        renderer.setNormalizedState({ _hasBlade: false, tongue_tip_constriction_degree: 0.5 });
        expect(renderer.geometrySnapshot().blade).toBeUndefined();
        expect(renderer.state.tongue_tip_pitch).toBeCloseTo(0.5, 4);

        // Switching back to a Pydantic AnimationFrame with null R6 keys clears blade
        renderer.setNormalizedState({ BLCL: 0.45, BLCD: 0.12, APX_PITCH: 0.85 });
        expect(renderer.geometrySnapshot().blade).toBeDefined();
        renderer.setNormalizedState({
            lip_aperture: 0.3,
            tongue_tip_constriction_location: 0.2,
            tongue_body_constriction_location: 0.7,
            tongue_blade_constriction_location: null,
            tongue_blade_constriction_degree: null,
            tongue_tip_pitch: null,
        });
        expect(renderer.geometrySnapshot().blade).toBeUndefined();
        expect(renderer.state.tongue_tip_pitch).toBeCloseTo(0.5, 4);
    });

    it('supports R6 short aliases and preserves sibilance', () => {
        const host = document.createElement('div');
        const renderer = new SvgArticulatoryRenderer(host, { showHistory: false });
        renderer.mount();
        renderer.setNormalizedState({
            LP: 0.4,
            LA: 0.3,
            LAB_RET: 0.85,
            APX_S: 0.1,
            APX_CD: 0.2,
            APX_PITCH: 0.9,
            BLCL: 0.45,
            BLCD: 0.2,
            TBCL: 0.65,
            TBCD: 0.45,
            VEL: 0.0,
            GLO: 0.3,
            LAT: 0.0,
            sibilance: 0.75,
        });
        expect(renderer.state.labiodental_retraction).toBeCloseTo(0.85, 4);
        expect(renderer.state.tongue_tip_pitch).toBeCloseTo(0.9, 4);
        expect(renderer.state.tongue_blade_constriction_location).toBeCloseTo(0.45, 4);
        expect(renderer.state.sibilance).toBeCloseTo(0.75, 4);
        expect(renderer.geometrySnapshot().blade).toBeDefined();
    });

    it('APX_PITCH tilts tongue tip without changing body distanceFromRoof', () => {
        const host = document.createElement('div');
        const renderer = new SvgArticulatoryRenderer(host, { showHistory: false });
        renderer.mount();
        renderer.setNormalizedState({
            APX_S: 0.5,
            APX_CD: 0.4,
            APX_PITCH: 0.1,
            BLCL: 0.5,
            BLCD: 0.4,
            TBCL: 0.6,
            TBCD: 0.5,
        });
        const pathLow = renderer.$('tongue').getAttribute('d');
        const bodyGapLow = renderer.geometrySnapshot().body.gap;

        renderer.setNormalizedState({ APX_PITCH: 0.92 });
        const pathHigh = renderer.$('tongue').getAttribute('d');
        const bodyGapHigh = renderer.geometrySnapshot().body.gap;

        expect(pathHigh).not.toBe(pathLow);
        expect(bodyGapHigh).toBeCloseTo(bodyGapLow, 5);
    });

    it('renders R6 subtitle in showAnalysisTrajectory', () => {
        const container = document.createElement('div');
        const cleanup = showAnalysisTrajectory(
            container,
            {
                frame_rate: 50,
                frames: [{ ...DEFAULT_STATE, tongue_blade_constriction_location: 0.5, tongue_blade_constriction_degree: 0.4 }],
            },
            null,
            { modelVersion: 'r6' },
        );
        expect(container.textContent).toContain('R6 audio-based estimate, not measured tongue contact or clinical scoring.');
        cleanup();
    });
});
