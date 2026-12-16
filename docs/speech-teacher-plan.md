# Speech Teacher mode

Product and implementation proposal · 16 December 2026 · [Pilot protocol](speech-teacher-pilot.md) · [Practice speech](speech-teacher-sample.txt)

**First test, week of 21 December.** Can one learner at a Mac deliver a 3–5 minute English school speech, recover after losing their place, then find, hear and improve one specific passage? A teacher observes. Completing the run and finding the right recording matter most. A clean take, an interrupted take and the learner's explanation of what to try next are the evidence.

## Use the pilot build

Open **Speech Teacher** in the app from this branch. In **Prepare**, paste the speech with one spoken phrase per line and choose **Set phrases**. Record or import the teacher version, suggest boundaries from pauses or tap them while listening, and correct the start and end times. Generate the second version with its own cue map. Preview both before rehearsal. Use **Save approved guide** to retain either guide for later use.

Prepare long generated guides before class. The bundled OmniVoice command starts a synthesis process for each phrase. A 33-phrase run reached the initial ten-minute limit in development, so the generation budget now scales with phrase count. Change the voice with supported OmniVoice attributes, and use recorded delivery, punctuation and pauses to direct dramatic emphasis.

Use headphones for **Help** during a run. The take opens in **Review** with scheduled clip boundaries that can be corrected by listening. **Measure confirmed phrase** compares pitch, duration and, when local alignment is usable, pronunciation candidates. Adjust the learner clip to isolate the intended words before using it. Add a teacher note, save selected takes under the same local alias, and use **Saved recordings** to return to them.

Pilot model audio is mono 16 kHz PCM. The worklet records continuous samples and timestamps on its audio clock through Help and restart. A local manifest stores cue and review times in seconds, including separately marked Help intervals. Browser tests can exercise a five-minute capture in real time with `SPEECH_TEACHER_LONG_TEST=1 npx playwright test tests/e2e/mocked/speechTeacher.spec.js --grep @long`.

## Decisions and hypotheses

| Decision | First test | What would change it |
| --- | --- | --- |
| Confirmed scope | Compare a teacher reading with local generated speech. Trial automated timing hints. Review pronunciation and tone afterwards. Save selected takes locally for next week. | Revisit scope with pilot results. |
| Confirmed recovery | Learner presses **Help** to hear the current phrase from the selected original. Rejoin at the next cue or keep listening. | Observe whether the learner can rejoin unaided. |
| Proposed pacing | Fixed exemplar schedule between explicit recoveries. Keep previous text visible and let planned pauses absorb lateness. No automatic takeover. | If learners repeatedly lose sight of their line, trial a manual hold at a phrase boundary before adaptive scrolling. |
| Proposed tolerance | Test ±0.75 s at marked restarts. Treat a single miss as a chance to recover. Only flag persistent drift for review after two reliable, consecutive misses in the same direction. | Compare 0.5, 0.75 and 1.0 s offline on the same takes. Reject a threshold that flags natural, intelligible deliveries. |
| Proposed echo | Optional audition of an echoed copy of the exemplar with the mic off. Help, cues, analysis and normal review use the clean source. | Test room-speaker spill separately after clean runs pass. |
| Proposed sparkle | Later, a brief optional glint on the final stressed word of a teacher-tagged falling ending in the **model** preview. It means “hear the voice fall here.” | Require teacher agreement on the intended contour and evidence that the cue helps. No reward triggered by silence, a volume drop or sentence punctuation. |

No global score, karaoke points, mandatory exact imitation, speaker ranking or interruption for correction. Keep existing Analysis and Prosody Lab workflows intact.

## Learner and teacher walkthrough

### 1. Prepare once

1. Paste the full script in a dedicated editor. Keep paragraphs, quotations and display punctuation. Suggest one thought per line, with split/join controls. Give every occurrence its own ID, including repeated lines. Mark deliberate pauses and optional falling endings separately from spoken text.
2. **Record teacher** in one pass or import a clean reading. Let the teacher listen and tap phrase starts and pause edges, then nudge, split, replay or undo. Suggest silence boundaries where useful. Never assume every silence is a sentence break.
3. **Generate** a second reading from the same script. Start around 105 words/minute before extra pauses, with a warm, measured opening and stronger contrasts near the end. Use local OmniVoice, preserve speaker continuity across chunks, audition phrasing and regenerate a bad section. Treat style and pace as requests. Show measured duration, including pauses. Let the teacher reject unnatural output.
4. Give each exemplar an independent timeline. Align against the final playable audio after all edits. Show uncertain spans, missing words and suspicious joins. Allow manual phrase timing even if word alignment is unavailable. Require every phrase to have playable, ordered boundaries before rehearsal. A teacher can repair or replace the recording.
5. Preview the full scroll with sound. Check the opening, repeated lines, longest pause, a chunk join and final word. Freeze the approved script, audio and cue version together. Switching exemplar selects its own approved timeline. Editing creates a new revision and invalidates affected previews. Never retime an old take in place.

### 2. Rehearse continuously

Use a dedicated Speech Teacher view with **Prepare → Rehearse → Review**. Check microphone, available output, text size and selected voice before a silent three-count. Begin capture before the count and mark the exact start cue. Keep the model silent during ordinary delivery.

```text
     He checked his pockets. He read the menu twice.

  ▶  I knew exactly what he was waiting for.
     ▬  Pause · 2.0 s

     Do you know what I did?

     ● Recording                 Help          Finish
```

The arrow shows where the guide is, never a claim about which word the learner said. Keep the active line near the middle, at least one previous and one upcoming line visible, and avoid clipping wrapped lines. Move vertically from measured line positions. Hold through each marked pause, show time remaining and preview the restart. Recompute layout on resize without resetting time. Offer large text, reduced motion with line changes, keyboard controls and symbols alongside color.

At the last cue hold the last line, keep recording until **Finish** and visibly indicate any overrun. Early Finish preserves a partial take. A microphone failure freezes guidance, explains the interruption and offers whatever audio was captured. Leaving the view explicitly ends or cancels capture and releases resources. No hidden recording.

### 3. Recover without starting over

| Event | Guide and audio | Review record |
| --- | --- | --- |
| Learner slows down or stops | Clock continues. A planned pause gives catch-up time. Silence alone never starts playback. | Preserve raw timing and any uncertain interval. |
| Help during a phrase | Freeze scheduled motion, bookmark the request, suppress hints and play that phrase from its beginning once. Use the displayed phrase. During a pause, replay the phrase just finished. | Retain the partial learner attempt. Mark the playback interval as assisted. |
| Learner chooses **Keep listening** | Continue the same recording through subsequent phrases and pauses. Offer **Rejoin next cue** throughout. | Record each assisted phrase. Keep the mic timeline continuous and exclude model audio and spill from analysis. |
| Default after one phrase, or **Rejoin next cue** | At the phrase boundary stop model output, show the next line and a silent lead-in of at least one second, respecting longer planned pauses. Start a new schedule segment at the next phrase. | Reset drift history. Preserve assistance, count-in and restart timestamps. |
| Last phrase, failed playback or repeated Help | At the end offer Finish. On failure stay at the cue with Retry or Resume. Ignore duplicate requests while switching. | Distinguish assisted finish, learner finish and partial take. Preserve earlier marks. |

A learner behind by a whole line may hear the wrong target. Log this specifically in the pilot. If frequent, add a previous-line choice to Help. Never synthesize a replacement mid-run.

### 4. Review, retry and compare

- Open a scrollable copy of the script as soon as recording stops. Show Help, uncertain sections, timing candidates and teacher bookmarks immediately. Allow full scrub and manual selection while analysis runs. A mark is an invitation to listen.
- Select a mark to scroll to its occurrence and play **Me** with context. **Model** plays that same text in its own original timing. For a word use two preceding syllables through the next natural pause when alignment supports it. For a pause include speech on both sides. For a rough mark play around the actual mic timestamp with adjustable handles and let the teacher correct the line.
- Preserve the original pace for timing comparison. Offer previous/next, replay, dismiss, confirm and **Try this phrase**. A retry is a separate clip linked to the take. Keep the full run unchanged. Example advice — “You went straight into the question. Leave one breath after ‘waiting for’ and try it again.”
- **Save take** is explicit. Choose a local learner alias and label. Reopen next week, select two saved takes, choose the same line and listen to each, then the exemplar. Match by script revision and phrase ID. Label different exemplars and avoid comparing raw cue offsets across them. Block automatic pairing across changed text. Offer delete and discard.

## What the app can safely infer

### Timing experiment

Separate the planned guide, observed mic activity and verified spoken text. Only the last can justify a word-level claim.

1. **During the run**, use a local short-window energy envelope, with a noise sample before starting, hysteresis and a minimum sustained activity interval. Trial only at teacher-designated pauses of at least 1.5 s. When speech continues 0.75 s into the pause, briefly offer “Pause here”. When the mic was quiet and remains quiet 0.75 s after restart, show “Next line” if the cue is still current. Suppress noisy, clipped, stale, assisted, very short and uncertain cases. One hint per pause, no more than one in ten seconds. Allow hints off. Log trigger, evidence, display time and suppression reason. No transcription or red error from mic level.
2. **After the run**, verify phrase identity using aligned words or a teacher-corrected anchor. Define restart drift as observed onset minus scheduled onset on the take clock. Positive means late. Define pause duration as next verified onset minus previous verified offset. Keep both actual and intended durations. Exclude assistance, low confidence, omissions and incomplete boundaries.
3. **Example.** A learner finishes 0.9 s late before a 2.0 s pause, takes 1.1 s and resumes on time. Record the shorter pause and zero restart drift. Do not flag persistent lateness. Consistently slower speech across many phrases merits one pace suggestion, rather than an error per word.
4. For local rhythm, compare active phrase duration after removing marked silences. Estimate the learner's usual rate from the median learner/model duration ratio over at least three comparable, unassisted phrases. Keep raw durations and the adjusted residual separately. With too little evidence show raw values only. Keep syllable feedback off until counts, boundaries and pairing survive listening checks.

### Pronunciation and tone

| Evidence | Review behavior | Suppress when |
| --- | --- | --- |
| Aligned word and phone intervals, competing phone evidence, plausible variants and context | Offer a short contrast to hear and a specific retry. Teacher confirms audible impact before a red mark in the pilot. | Weak word, contraction or linked sound may be a valid reduction, dictionary reading uncertain, or alignment forced through a skip. |
| Reliable voiced F0 across a tagged ending | Compare direction and change in semitones within each voice, using robust early and late voiced medians, `12 × log2(late / early)`. Show “Model falls here. Listen to your ending.” | Too little voicing, pitch jump, unmarked question, noise or uncertain stress. Never compare speakers by absolute pitch. |
| Teacher mark without acoustic evidence | Keep the selected recording and note available for discussion. | Never convert it into a machine finding. |

For the first test a teacher can compare clips by ear even if automated review is unavailable. Later live pronunciation or tone glows require independent teacher labels, held-out speakers, false-alarm counts on acceptable reductions and measured delay. Log candidates privately first. If validated, briefly outline the relevant text in red with an icon, then retain the mark for review. Late results go to review only.

## Engineering plan

### Existing boundaries in this checkout

- [Live Flow](../static/js/prosody_flow_controller.js) is a two-bar loop. Borrow its lifecycle guards and visual language. Keep the speech editor out of [sentence synchronization](../static/js/app.js). The [Prosody request](../app/models/schemas.py) caps text at 240 characters and [reference animation](../app/api/comparison.py) at 1,000.
- The [Prosody recorder](../static/js/prosody_lab.js) stops at 30 s and the [Analysis recorder](../static/js/recorder.js) at 60 s. Give Speech Teacher its own capture lifecycle. The [Analysis backend](../app/services/analysis_pipeline.py) defaults to 120 s per recording. [Uploads](../app/utils/audio.py) cap files at 50 MiB. Five minutes of mono 16 kHz PCM16 is about 9.6 MB before overhead. Preserve a continuous original and process bounded windows without raising global limits or building full-speech mouth trajectories.
- [Forced alignment](../src/models/alignment.py) and [pronunciation diagnostics](../src/models/pronunciation_diagnostics.py) exist for clips. Partial prefix matching does not solve internal skips and repeats. CTC can return proportional spans when frames are scarce. Expose that fallback explicitly and exclude it from coaching. Audit syllable counts and boundaries against manual labels.
- [OmniVoice](../src/audio/reference_tts.py) already chunks, budgets duration, conditions later chunks on the first and defaults to 8 kHz OGG. Request a 16 kHz master for this workflow, retain join offsets and replace fixed gaps with editable pauses. Check decoded timing, the 18 s chunk duration estimate cap and default 180 s total synthesis budget on the target Mac.
- Reuse [capture cleanup](../static/js/capture_resources.js), [stop watchdog](../static/js/mic_capture.js), [WAV conversion](../static/js/audio_conversion.js) and [context selection](../static/js/analysis_timing.js). Extract plain native mono playback behavior from [Analysis review](../static/js/analysis_reference_player.js). Avoid the WebKit media-to-Web-Audio bridge and automatic time stretching.

### Time and data contracts

Use integer sample offsets at 16 kHz for stored audio spans, half-open intervals and explicit source IDs. Convert seconds once at integration boundaries. UI milliseconds are for display. Each accepted exemplar and take owns its own timeline.

| Record | Minimum fields |
| --- | --- |
| Script revision | ID, original text, normalized spoken tokens mapped to display offsets, phrase IDs, intended pauses, marked endings. Normalize curly apostrophes for G2P and confirm number/name expansions. |
| Exemplar revision | Script revision, human/generated source, settings, audio hash, rate, length, phrase start/end, pause and word spans, provenance, warnings, teacher edits and approval. |
| Take | Exemplar revision, audio ID, local alias if saved, start cue, schedule segments, assistance/exclusion intervals, finish status, hint settings, optional parent take and phrase. |
| Observation | Take, phrase occurrence or unknown, learner span, optional exemplar span, type, source, raw measurements with units, rule/model version, uncertainty reason, displayed time, confirmation and retry note. |

During ordinary rehearsal derive guide position from elapsed monotonic time since the segment anchor. Animation frames only paint. During Help the single native player owns progress and stalls freeze it. Keep capture running across both. Record elapsed-time to capture-sample anchors and verify mapping against decoded duration and known test pulses. Never assume recorder callbacks arrive on sample boundaries. If drift exceeds the replay tolerance, preserve audio, downgrade to approximate marks and allow manual correction.

For example, Help at take second 70 replays model seconds 64–69. If playback and the restart cue finish at take second 77, map the next model start at second 71 to take second 77. A restart at 77.2 is 0.2 s late. Comparing it directly with 71 would falsely report 6.2 s.

### Delivery order and acceptance checks

| Work package | Proposed changes | Done when |
| --- | --- | --- |
| 1. Prove full-length audio | Add a controller in `static/js/speech_teacher.js`, tab in `app/templates/index.html`, routing in `static/js/app.js` and desktop/remote guards. Test mic → 5 min take → seek in WKWebView before model work. | Beginning, middle and last words play. Stop, tab exit, denied mic and stale callbacks leave no active tracks. |
| 2. Prepare both guides | Add `speech_timeline.js`, typed FastAPI routes in `app/api/speech_teacher.py`, registration in `app/main.py` and `src/audio/speech_teacher.py`. Support teacher tapping first, then TTS joins and suggested boundaries. | Two approved versions scroll to the same text using different timings. An edited line cannot reuse stale audio. |
| 3. Rehearse and recover | Build the fixed guide, pause countdown, Help state transitions, capture exclusions and manual timestamp bookmarks. Style in `static/css/vocal_tract.css`. | End-to-end full and interrupted runs work with analysis disabled. Help always uses the selected original. |
| 4. Review and retain | Add `speech_review.js` and `app/services/speech_store.py`. Implement contextual replay, adjustable marks, retries, explicit save, reopen, comparison and delete. | Correct repeated line plays after restart. An unsaved take does not reappear. |
| 5. Trial timing hints | Add `speech_hints.js` over the local mic analyser. Instrument hint decisions and provide a switch. | A scripted pause produces the expected cue. Normal recovery, noisy input and Help produce no false error. |
| 6. Improve assisted review | Run bounded alignment, pitch and pronunciation checks behind the working review. Expose teacher correction and evidence. | Uncertain windows degrade gracefully. Accepted intervals match hand labels. No downstream drift after omissions. |
| 7. Extend only after pilot | Echo preview, optional ending glint, further pacing experiments and validated live feedback. | Test each addition independently against the clean baseline. |

Packages 1–5 define the pilot target. Manual cue placement and listening review keep the pilot useful if package 6 needs more time. Record missing capabilities as untested. No release date is implied.

### Checkpoints for the first test

| Target window | Teacher | Developer |
| --- | --- | --- |
| 16–18 Dec | Approve or replace the practice script. Record the human exemplar and mark intended pauses. | Prove five-minute capture and replay first. Prepare the generated version offline, compare joins and check cue editing. |
| 19–21 Dec | Audition both versions and approve each cue map. | Connect rehearsal, Help, review and saving. Run a full adult rehearsal without automated analysis, then trial hints. |
| 22–23 Dec or first available class | Run the comparison and recovery protocol. Listen to marked clips before viewing diagnoses. | Observe without steering. Split interface failures from acoustic errors and record untested cases. |
| Following session | Reopen saved takes and repeat one target line before listening to the old version. | Verify saved context. Decide whether to tune pacing, improve alignment or expand feedback based on the observed failures. |

If time is tight, precompute both exemplars and hand-mark cue maps before class. Keep the same two audio files for rehearsal, Help and review. If capture or replay fails the adult run, switch to the walkthrough in the pilot protocol.

### Backend and storage details

- Proposed local `/api/speech-teacher` operations — prepare a generated guide, align a supplied window, save an approved guide or selected take, list, read audio by opaque ID and delete. Keep transient takes in the client until explicit save. Submit only needed audio slices for analysis. Reuse [progress and cancellation ownership](progress-api.md) for long preparation, keep inference serial and offer retry on 503. Cancel stale work on revision changes. Recording and replay must never wait for the inference slot.
- Start with manually confirmed paragraph anchors or known synthesis joins. Analyze roughly 15–30 s windows with short context overlap, translate local spans to source offsets, deduplicate by occurrence and prefer the interior of each window. For learner speech search near the last verified anchor, allow gaps and repeats, then reacquire at the next distinctive phrase. If competing matches remain plausible, request manual anchoring. Never force the entire remainder onto the wrong text.
- Save approved scripts, exact exemplars and selected takes under desktop app data via [state](../app/services/state.py), with per-record audio files and [atomic manifests](../app/services/atomic_json.py). Stage and verify audio before publishing the manifest. Preserve prior saves on failure. Keep referenced revisions available until dependent takes are removed. Exclude learner audio from Git, Prosody history, automatic reports and training. Show what is retained on a shared Mac. Test deletion of audio, marks and derived clips. Follow school recording permissions.
- Test timeline arithmetic, repeated phrases, noisy signals and clipping using Vitest and generated pytest audio fixtures. Add mocked Playwright coverage for the complete flow, offline navigation, failed preparation, late responses and reopening. Run `npm run assets:build` after class changes, then `npm run check` and `npm run test:e2e:mocked`. Verify actual generation, mic timing, Help, saves and playback on the target Mac separately.

Use the [pilot run sheet](speech-teacher-pilot.md) for pass criteria, observations and the next scope decision.
