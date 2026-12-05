export {
    PROSODY_PHRASES,
    computeRampProgress,
    setCustomPhrase,
    getPhraseById,
    normalizePhraseText,
    recordMatchesPhrase,
} from './prosody_phrases.js';

export {
    recordToSyllableItems,
    buildProfileComparison,
    alignRecordPairToTetherItems,
} from './prosody_alignment.js';

export {
    renderVocAlignTetherDiagnosticSVG,
    computeFlowArcApexY,
    buildFlowPerformerTrails,
    updateFlowMatrixFrame,
    renderFlowMatrixTrainerSVG,
} from './prosody_svg_views.js';

export { ProsodyAudioPlayer } from './prosody_audio_player.js';
