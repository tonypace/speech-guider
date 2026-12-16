# Runtime architecture

Speech Guider is a local FastAPI application serving a Jinja page and vanilla
JavaScript controllers. It has several workflows rather than one enforced
four-stage pipeline. Forced alignment and phoneme-error detection are not fully
implemented; `src/llm` is presently a placeholder.

## Ownership

| Area | Responsibility |
| --- | --- |
| `app/main.py` | App assembly, public Jinja integration, static routes, health |
| `app/api/` | HTTP validation, workflow orchestration, response assembly |
| `app/models/schemas.py` | Pydantic request and response schemas |
| `app/utils/audio.py` | Upload conversion, shared SSL waveform decoding |
| `app/services/` | Process-local inference ownership, progress jobs, atomic preset persistence |
| `src/audio/` | Praat/numpy prosody computation and OmniVoice reference speech |
| `src/models/` | Lazy SSL inference, R4 decoder/hints, articulatory contracts |
| `src/services/` | Model and reference-result caches |
| `static/js/` | Recording, lab controllers, synchronized playback, rendering |
| `app/templates/index.html` | UI composition and existing inline UI behavior |
| `src-tauri/` | Native tray/menu shell around the local web app |

## Analysis

The browser records or uploads audio. Upload conversion creates a temporary WAV;
`load_audio_tensor` decodes, averages channels, resamples, and builds mono 16 kHz
SSL tensors. Analysis combines articulatory inference with Praat prosody and
assembles UI feedback. Temporary upload resources are cleaned by their owner.
Analysis, reference generation, and Prosody Lab share one process-local gate.
Blocking stages run in worker threads; cancellation drains owned work before
releasing the gate or deleting files. See [the progress API](progress-api.md).

Analysis displays Speech Diff beside two mouths (You / Reference). Selecting a
word or syllable stays in Analysis and plays from two preceding syllables through
the next natural pause. The analyzed target text is retained with the result.
`analysis_reference_player.js` requests the full reference once with optional
alignment. The backend aligns the exact returned waveform, including prebaked
speech, and caches up to sixteen waveform/text timing results. Reference timing
failure preserves the audio and returns a readable warning.

`analysis_timing.js` matches word indices/labels and syllable/phoneme landmarks on
the reference's own clock. `audio_timewarp.js` applies waveform-similarity
overlap-add ([Roelands & Verhelst, 1993](https://www.isca-archive.org/eurospeech_1993/roelands93_eurospeech.html))
to a contextual slice, matching learner timing while retaining local pitch.
The contextual recording and stretched reference are cached as separate mono PCM
WAVs. One plain HTML media element plays the selected voice and owns both mouth
clocks. Changing voices pauses that clock, loads the cached mono clip, restores the
same position, and resumes only if it was playing. Silent mode mutes the selected
clip without changing its timeline. Decoding uses an OfflineAudioContext; playback
never passes an HTML media element through a live Web Audio graph. Local WKWebView
probes reproduced periodic silent buffers in that bridge at 0.5×, consistent with
[WebKit issue 240405](https://bugs.webkit.org/show_bug.cgi?id=240405). The recording
and score use the original uploaded waveform, independently of replay processing.

The full reference and decoded recording are reused; up to twelve contextual pairs
are retained. Playback waits for playable/seek-complete media, and motion starts on
`playing`. Waiting/pausing stops the animation loop; no separate comparison audio
clock can drift or replay. Pending standalone Play Reference requests are
invalidated when switching to inline review, recording, a new target/tab, or
replacement analysis. Late responses cannot start overlapping audio.

Selecting Animation only without an error prepares the whole reached recording.
Record new take expands the recording area and resets playback without starting
capture. Results scroll to Speech Diff after layout settles; the report button
sits beside its heading. Timed error-list and presenter navigation use this same
inline player; the legacy silent phoneme illustration remains a fallback for
reports without an aligned trajectory. Replacement/disposal cancels pending work,
releases cached waveform URLs, and closes the owned audio context. Global duration
scaling is not used for error alignment.

`AudioContext` provides Praat audio and downsampled tensors for audio processing.
Praat sample arrays use `[channel, sample]` axes. A mono channel must retain the
whole sample axis, including when resampling.

## Articulatory models and renderer

The default predictor uses local ContentVec-L7 and the R4 bounded temporal decoder.
The final bundle adds coupled tongue contact, lip closure and reviewed silence
settling, with experimental dental correction opt-in. Each clip resets its
tracking/motion state. Model loading is lazy and cached. The adapter maps model tract variables into the
canonical nine-field renderer state. Preserve field names, ordering, time units,
and normalization from [the contract](articulatory-animation-api.md).

Contact dots use unexaggerated model closures and fade after release. Tongue
glows sit on the upper palate; bilabial lip closure and its glow sit in front of
the incisors. Labiodental retraction still moves the lower lip back to the upper
teeth and suppresses the bilabial seal indicator. The separate
blue dashed stream marks estimated oral constriction and is distinct from the
LAT indicator. These are model/geometry estimates, not measured contacts or
validated identification of individual sibilants. Contact exaggeration defaults
off independently of model enhancement.

## Reference comparison

Text enters the comparison route, OmniVoice produces reference audio, SSL creates
animation frames, and the reference cache stores both. Cache files are isolated to
each cache instance; failed writes retain new audio in memory. Keys preserve exact
text and include TTS/provider configuration and model asset revisions. Cache methods
are synchronized, and response snapshots do not mutate internal entries.
Model assets/configuration are startup inputs; restart the backend after replacing
model files because the loaded predictor remains cached. The browser comparison
controller owns two tracks and their audio sources, advancing each through a
shared playback path. Speed, seeking, looping, replacement, and destruction must
keep source timing and animation state aligned.

## Prosody and UI

Prosody Lab has a separate lightweight analysis workflow and browser recording
history. Analysis and Prosody Lab share browser conversion mechanics while
retaining their distinct sample-rate choices. Shared capture resource helpers own
listeners, tracks and AudioContexts; each recorder has idempotent init/destroy.
Prosody history persistence is isolated in `prosody_history.js` with bounded,
validated recovery. Student comparison playback uses its retained captured audio.
The SVG renderer owns tract drawing;
lab controllers own interaction. The template and large controllers still contain
mixed presentation/state logic; decomposition is prioritized in the review.

## Speech Teacher

Speech Teacher owns a full-speech AudioWorklet recorder, a fixed phrase
timeline, and native playback for Help and review. Its audio clock remains
continuous during Help, and a rejoin cue creates a new schedule anchor.
Help playback and rejoin count-in intervals are retained as assistance so review can
exclude them from acoustic measurements. Timeline-based replay spans are
editable by the teacher.

The Speech Teacher API generates a clean OmniVoice WAV with exact chunk
offsets and measures individual confirmed clips through the shared inference
gate. Explicit saves publish local manifests with the exact guide audio and
any selected learner take. See the [Speech Teacher plan](speech-teacher-plan.md).

## Classroom developer reports

The [report workflow](classroom-reports.md) uses persistent grouped labels and
automatic diagnostic attachments. Pseudonyms advance after successful saves;
previous speakers restore their saved attributes. Training exclusion defaults on
and is recorded separately from developer-review permission. Preferences live in
app data, so desktop loopback-port changes preserve them.

## Current operational limits

Inference gates, progress history, and caches are process-local: run one backend
worker. Presets default to project-root `presets.json`, with an explicit override,
atomic replacement and read-modify-write locking. The [standalone macOS
release](desktop-release.md) packages Python and local frontend assets, and owns
the backend on a free loopback port. Presets and desktop history
persist in app data across port changes. See [release contracts](release-contracts.md)
for distribution and acoustic validation still needed.
