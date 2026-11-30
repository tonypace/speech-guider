# Classroom developer reports

The report form uses visible single-choice and multi-choice groups. Its only
select menu chooses a pseudonym. Technical capture/intake controls are hidden;
audio, complete analysis, available reference audio/frames/alignment, model decoder
traces, and observed display geometry are attached automatically. No network
message is sent: Save report writes local files under the existing Builds folder.

## Choices and persistence

- Class: one grade (G7/G8/G10/G11), one level (A/B; B is lower), independent chatty flag.
- Speaker: one male/female choice, independent mask/shy/distant flags, one L1 choice
  (Mandarin/English/Other). L1 describes language background, not recording language.
- Speech: Weak selects all rhythm, finals, sounds, and fluency issue flags. Strong
  clears those flags. Both actions can be repeated; manually selecting an issue
  clears Strong. They do not change class, speaker, microphone, or animation labels.
  Fluency flags are hesitation, pause, and repeat.
- Mic: one wireless-with-NR, wireless-without-NR, or MacBook choice. The wireless
  profile without NR is `wireless_raw`; legacy `wired_raw` remains valid for older data.
- Animation: missed heard contact families, spurious contact families, LAT flutter,
  and Other. Other reveals a description field; its text stays available if toggled off.
- Rules: Not for training starts checked. It sets `permission_training=false` in
  both report and intake manifest; developer review remains allowed. Clearing it
  sets training permission true. Dataset/model-building consumers must honor the
  explicit permission, including reports copied outside the intake directory.

`feedback_preferences.json` lives in persistent app data, alongside settings.
`GET/PUT /api/feedback-preferences` read/update selections; PUT cannot replace the
speaker registry or numbering counter. Changes are saved in order, independently
of report submission. Within the open app, notes survive cancel/retry and clear after a successful save;
all selections remain, except the pseudonym advances automatically.

New IDs start at `spk_001`. Each successful save registers that speaker's attributes
and advances the highest counter, even when a previous pseudonym was reused.
Selecting a previous pseudonym restores its last successfully reported speaker
attributes; class, speech, microphone, and animation selections remain current.
The next new ID remains selectable. Failed exports leave the number and notes
unchanged. Numbering/history survive application restarts and changed loopback ports.

## Sound-family vocabulary for model building

These labels are teacher observations about broad families, not per-phone ground
truth or acoustically verified contacts. Preserve the original selected family and
prompt/alignment when using them for model work; do not expand a selected family
into claims about every member in the recording.

| Form field / label | Family represented |
| --- | --- |
| Finals `/t, d/`; contact `/t/` | Alveolar contact family: /t, d, n, l/ |
| Finals/contact `/k/` | Velar contact family: /k, g, ŋ/ |
| Sounds `/m/`; contact `/b/` | Bilabial contact family: /p, b, m/ |
| Sounds/contact `/th/` | Dental fricatives: /θ, ð/ |
| Finals/spurious `/s/` | Sibilant family: /s, z, ʃ, ʒ/ |
| Finals/sounds/spurious `/r/` | Rhotic realizations |
| Spurious `/w/` | Labial-velar approximant family |
| Sounds `Vowels` | Vowel realizations as a broad group |

Structured selections are stored as `report_labels` in interaction.json, intake
labels, and manifest rows. Weak/Strong remain an overall teacher judgment and
batch-selection action; they do not replace model scores or generate phoneme labels.

## Automatic attachments and limits

Analysis and Comparison request decoder capture without a UI opt-in. Legacy API
clients may still explicitly request no capture. Prebaked/cached references can
lack live raw decoder traces; their available waveform and canonical frames remain
in the report, and missing traces receive a machine-readable reason. References
are not regenerated solely to invent missing evidence. Prosody attaches its
retained recording and latest available analysis/history rather than model traces.

Full JSON data uses a file upload (64 MB limit); browser display traces use a
separate file upload (32 MB). This bypasses Starlette's 1 MB multipart text-field
limit. Existing bounded display capture retains up to 1,200 observed frames per
stream and records dropped counts. Raw decoder and canonical trajectory exports
are separate from that display history. No available stream is relabelled as a
new capture; fallback intake traces must match the recording's audio hash.
