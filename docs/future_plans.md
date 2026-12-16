# Future plans — working stack

This document is the active, priority-ordered **working stack** for cleanup, bug fixes, refactoring, and technical improvements in `speech-guider`. Higher priorities appear first; within each tier, items are ordered so top items can be popped next.

## Stack workflow

1. Read this stack and [completed tasks](completed_tasks.md) before starting cleanup or improvement work.
2. Pop the top unblocked item (or the specific item requested by the user).
3. Implement the change with tests and verify the full quality gate (`npm run check`).
4. Remove the completed item from this file and record it in [completed_tasks.md](completed_tasks.md) with the completion date, touched files, and verification notes.
5. Push newly discovered bugs, technical debt, or follow-up work into the appropriate priority tier here.

---

## Stack status

The initial codebase cleanup stack (`P0.1`–`P4.3`) was completed on **2026-11-17**, and the post-review cleanup, bug-fix, and UX refinement stack (`Section 1`–`Section 3`) was completed and logged in [completed tasks](completed_tasks.md) on **2026-11-19**. The **2026-11-20** project review fixed ten further correctness/lifecycle bugs, and the follow-up Praat-referenced CPPS computation repair was completed and logged in [completed tasks](completed_tasks.md) on **2026-11-20**; see the [review report](review-2026-11-20.md). Remaining work tracks release/hardware validation and planned domain features.

---

## Priority 1 — Correctness & release validation

### Classroom bug round — crashes and failing workflows (2026-11-30)
- **Source:** `/Users/tonypace/Builds and Artifacts/bug-and-feature-backlog.md`; item numbers below preserve the supplied backlog IDs.
- **Post-export crash (#10; watchlist):** User recorded a long passage, sent a developer report, and the app crashed once; it did not recur. Preserve this observation and investigate if it repeats. User clarified that #26 was the separately traced Caps Lock crash already repaired. #11/#13 were the same multipart parity-export size failure, addressed in the completed ledger.
- **Report performance (#12, remaining part):** Profile cold/warm report generation and stage timings against classroom recordings. Keeping the previous report/trajectory visible until replacement is a separate frontend repair; it does not establish a speed improvement.
- **nPVI (#16):** Identify the recording/view that shows zero; inspect aligned vowel interval durations before changing the formula. Existing classroom packets contain nonzero values, and zero can be mathematically valid for equal-duration intervals.

### Desktop distribution and hardware validation
- **References:** [Desktop release](desktop-release.md), [Release contracts](release-contracts.md), [Stabilization repair evidence](stabilization-2026-11-07.md)
- **Scope:**
  - Measure cold first-launch readiness on clean macOS machines: startup timeout was extended from 60s to 120s and heavy ML/audio/CLTS imports were deferred out of `app.main` startup on 2026-12-02 (`3.29s` -> `0.39s` warm import); verify uncached first-launch timing on a clean machine.
  - Complete macOS `.pkg` distribution signing, notarization, clean-machine install, WebView microphone/playback verification, and physical clicker verification (`npm run test:e2e:mocked` and `npm run test:e2e:real` already passed).
  - Recheck Caps Lock/input-source switching with media-key capture enabled after the 2026-11-30 main-run-loop crash fix, including focused/unfocused windows and menu tracking; confirm bound media keys remain intercepted and unbound keys pass through.
  - Confirm cached mono playback on physical classroom speakers/projectors. The native WKWebView probe now reproduces the old half-speed media bridge dropout and gates installation on the bridge-free player, gap-free cached waveforms, and position-preserving voice changes. Physical output/device latency still needs classroom confirmation.
  - Retest physical presenter Tab/Page Down pulses with Toggle after the classroom recording fixes (#6/#7). Software regressions cover short pulses, text-field focus, and pending microphone cancellation. Hold requires a device that keeps its key pressed; the user's presenter appears to emit pulses.

---

## Priority 2 — Planned features & domain research

### Classroom bug round — settings, presentation, and feedback requirements
- **Source:** `/Users/tonypace/Builds and Artifacts/bug-and-feature-backlog.md`.
- **Build identity (#1, follow-up):** Visible version and synchronized patch increments are implemented. Frozen builds can still report commit `unknown`; embed source revision/build provenance in a later packaging improvement.
- **Settings (#5):** Extend existing presenter-remote autosave to all editable settings, preserving latest changes across overlapping saves and surfacing save failures.
- **Diagnostic sensitivity (#9):** Review native-speaker and teacher-labelled false-positive packets before changing thresholds. Examples already exist in `speech-guider-feedback/20261130_031735_analysis_454011` (native, over-corrected), `20261130_035552_analysis_4a2963` (overmarked), and `20261130_053709_analysis_0a8936` (too harsh).
- **Bottom Analysis feedback overhaul (#23; explicitly deferred):** User wants a detailed review in a later round. The current student wording pass (#19) targets Grade 7–8 ESL learners at CEFR A2–B2, with short sound examples; it does not resolve this broader component/workflow review.
- **Long display-history capture (#18 follow-up):** Reports now collect available diagnostics automatically; the form has no R5/R6 opt-ins. Raw decoder/canonical trajectories are exported separately, but observed browser geometry still has the existing 1,200-frame per-stream cap with dropped counts. Evaluate file-backed display history for long classroom sessions; see [report capture contracts](classroom-reports.md).
- **Animation evidence (#15/#25 follow-up):** Upper-surface contact glows and a distinct constriction airflow stream are implemented with existing model geometry; contact exaggeration defaults off. Validate brief contacts and /s, z, ʃ, ʒ/ constrictions against labelled recordings. The blue stream is a geometry estimate, not a sound classifier or measured airflow. Better contact/constriction inference may need R6 model work; the rendering itself does not. Test projector readability at roughly 10 m using the selected Mouths across layout.
- **Target sentence detection (#24):** Clarify arbitrary transcription versus matching known diagnostic prompts before selecting an offline recognition workflow.

### Speech Teacher — classroom pilot and alignment validation
- Run the [pilot protocol](speech-teacher-pilot.md) with a teacher and learner on the classroom Mac. Time preparation of both exemplars, check microphone capture and Help with headphones, compare selected takes after relaunch and trial echo separately.
- Inspect held-out pronunciation and pitch examples, including acceptable reductions, before enabling automated live error highlights. Test automatic phrase reacquisition after skips and repeats against hand-corrected replay spans. Evaluate persistent restart drift across confirmed phrase boundaries before offering a pace diagnosis.

### Prosody Lab overhaul with forced-aligned vowels, stress, and reduction
- **Files:** `src/audio/prosody_lab.py`, `src/models/alignment.py`, `app/api/prosody_lab.py`, `static/js/prosody_lab.js`
- **Scope:** Replace acoustic-only syllable/P-center heuristics in Prosody Lab with `mHuBERT-147` forced-aligned vowel/word boundaries combined with Praat F0, intensity, duration, and `ctc_v1` `/ə/` vs. full-vowel posteriors to measure lexical/contrastive stress and vowel reduction accurately, and cross-link detected prosody issues to targeted diagnostic passages.

### Acoustic validation for voice quality and coaching thresholds
- **References:** [Release contracts](release-contracts.md)
- **Scope:** Validate heuristic CPPS, spectral tilt, jitter/shimmer, and pitch coaching thresholds against a versioned Praat reference script suite and licensed recorded speech before surfacing clinical/diagnostic claims.

### R4 articulatory hinter sensitivity on poorly enunciated consonants
- **Files:** `src/models/r4_hints.py`, `src/models/r4_contact.py`, `src/models/r4_lip.py`, `src/models/r4_dental.py`
- **Scope:** Observed during testing that some poorly enunciated consonants are still caught by the articulatory hinter and animated as full closures. Audit hinter classifier confidence thresholds, hysteresis, and blending so weak or reduced consonant articulations are not over-corrected in the animation.

### R4 dental hint validation
- **References:** [R4 integration](r4-model-integration.md), `external/R4 final with hinting models/IMPLEMENTATION_NOTES.md`
- **Scope:** Complete blind review and second-speaker validation of the experimental dental / “th” hint before enabling it by default. Compare false dental approaches against existing tongue contacts and lip seals.

### Forced alignment, phoneme error detection, and LLM feedback synthesis
- **References:** [R5 + mHuBERT alignment plan](r5-mhubert-alignment-plan.md), [R5 model integration](r5-model-integration.md)
- **Files:** `src/models/alignment.py`, `src/models/g2p.py`, `src/models/pronunciation_diagnostics.py`, `src/llm/__init__.py`, `app/api/analyze.py`
- **Scope:** Integrate `utter-project/mHuBERT-147` + `ctc_v1` IPA forced alignment and 6-category pronunciation weakness diagnostics (feeding real vowel/word timestamps into live nPVI and word stress), alongside optional `src/llm/` feedback synthesis.

### Classroom evidence & teacher review pilot (deferred)
- **References:** `/Users/tonypace/Builds and Artifacts/r5-client-suggestions.md`, [Release contracts](release-contracts.md)
- **Scope:** Deferred beyond the R5 + mHuBERT Analysis rebuild: one-tap teacher marking, pseudonymous local clip/trajectory retention, blinded second-listener review packet export, and held-out learner threshold calibration for `/k, p/` and other R5 realization badges.

---

## Priority 3 — Cleanup

### Remove unused SVG geometry helper
- **Files:** `static/js/svg_articulatory_renderer.js`
- **Scope:** Remove the unused `quadraticPoint` helper reported by ESLint during the 2026-11-30 quality gate.
