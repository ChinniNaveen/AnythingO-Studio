# Multi-Language Audio Tracks, Code-Drawn Shorts Runner & Under-Narration Score Preset

Added in AnythingO Studio **0.6.293**.

This feature brings the narrated Shorts & multi-language dubbing pipeline directly into AnythingO Studio so both **Shorts** and **Long Films** can build verified multi-language audio tracks, preview and render external HTML/Canvas/Three.js code-drawn Shorts behind explicit human approval gates, and score under-narration music cues without hardcoded drive paths or temporary-folder leaks.

---

## Product Principles & Non-Goals

- **Local-first & configurable paths:** Zero hardcoded drive letters or user-specific paths in production code. Every tool path, model cache (`HF_HOME`), and temporary work/output directory resolves from Studio settings, tool paths, or user-selected project folders.
- **Human-in-the-loop gates:** Code-Drawn Shorts enforce both **Voice Audition approval** and **12-frame `keyframes.jpg` + `thumb.jpg` approval** before full 30 fps rendering can run.
- **No built-in code IDE:** Scene HTML/Canvas/Three.js code stays authored externally (VS Code or AI agents); Studio binds, previews, renders, mixes, and QAs the folder.
- **No auto-posting:** Exporting generates ready-to-review packages (`POST.md`, `LANGUAGES.md`, `POST-<lang>.md`), never auto-uploads to YouTube/Instagram/X.

---

## Phase 1: Multi-Language Audio Track Builder (`Languages` Panel)

Works for both **Shorts** and **Long Films** inside **Editor → Languages**.

### Architecture
- **Pure sync engine (`src/multilang-sync.mjs`):**
  - Aligns translated lines **1:1** against the project's locked English `timings.json` (or Cut Editor narration/caption spans), refusing line-count mismatches.
  - Enforces the non-overlap rule (`start = max(start, prev_end + 0.25)` for `i > 0`) and clamps speech speedup to **`atempo <= 1.15`** so voices remain natural.
  - Evaluates hybrid Wav2Vec2 forced-alignment + CTC scores and suppresses false-positive retries on 1-syllable function words when `word_match >= 70%` and `ctc_match >= 75%`.
  - Generates `.srt` subtitles (with optional digit formatting map), `LANGUAGES.md`, `POST-<lang>.md`, and deterministic verification reports.
- **Main-process GPU runner (`electron/multilang-runner.mjs`):**
  - Runs **Route A** inside Studio's single-GPU queue: **Maya 2 Native** -> **Chatterbox VC** (to the locked narrator profile) -> **GPU FP16 Wav2Vec2 + CTC alignment**.
  - Isolates `HF_HOME` for the Maya/mimi cache from the aligner model directory so model caches never collide.
  - Mixes language narration against the shared music bed (`master.wav` at `-7 dB` with `sidechaincompress` `threshold=0.03:ratio=6:attack=40:release=450`) using **two-pass `loudnorm`** (`-14 LUFS`, `TP <= -1.0 dBTP`) with exact video duration parity (eliminating single-pass `loudnorm` tail trims).
- **Outputs:** `languages/<lang>.wav`, `<lang>.mp3`, `<lang>.srt`, `<lang>-timing.json`, `preview-<lang>.mp4`, `LANGUAGES.md`, and `POST-<lang>.md`.
- **UI (`src/LanguagesPanel.jsx`):** Extensible language tabs (`te`, `hi`, plus any Maya 2 code), line-by-line table aligned to English windows, non-overlap & alignment badges, Build & Verify buttons, inline preview player, and export artifact summary.

---

## Phase 2: Narrated Code-Drawn Short Runner (`Code Short` Panel)

Accessible from **Editor → Code Short** (`src/CodeShortPanel.jsx`).

### Architecture
- **Pure schema & timing sync (`src/code-short.mjs`):**
  - Validates external HTML/Canvas/Three.js scene folders (`index.html` + shared kit assets).
  - Generates `lines.js`, `timings.js`, and `parts.js` from approved `timings.json`, computing exact runtime (`last_end + 3.5 s` outro hold).
  - Enforces approval-gate checks (`voiceApproved && keyframesApproved`), `jobs.txt` leading-header guard, and `POST.md` template generation with verified `Fact notes`.
- **Main-process preview, render & QA runner (`electron/code-short-runner.mjs`):**
  - **Step A — Voice Audition Gate:** Audition `voice-sample-en.mp3` inside Studio and explicitly approve before full mix.
  - **Step B — 12-Frame Preview Gate:** Renders 12-tile `keyframes.jpg` contact sheet + `thumb.jpg` and **auto-deletes temp `kf/*.png`** immediately after stitching so working drives never fill.
  - **Full Render & Mix:** Refuses to run unless both gates are approved. Renders `1080×1920 @ 30 fps` onto the configured project work folder via headless Chromium CDP, mixes narration + `music/master.wav` with two-pass `-14 LUFS` / `TP <= -1.0 dBTP` (`-map_metadata -1`, `+faststart`) into `short.mp4`, and writes `POST.md`.
  - **Automated QA:** Verifies integrated loudness / True Peak (`ebur128`) and optional CPU Whisper `large-v3` word-match (`>= 98%`).

---

## Phase 3: Under-Narration Music Score Preset (`Films → Music`)

Accessible inside **Films → Music** (`src/FilmMusic.jsx`).

### Architecture
- **Pure score spec & guard engine (`src/under-narration-score.mjs`):**
  - Per-sentence cue spec schema matching `score24` / `spec` conventions: chord symbol, intensity (`0..1`), and cue flags (`pulse=heart|low|pizz|tick`, `hush`, `swell`, `choir`, `airy`, `drone`, `bubbles`, `silent`).
  - Curated presets: **`science-wonder`**, **`epic-survival`**, **`tender-story`**, and **`playful-nature`**.
  - Deterministic cue alignment: each cue enters **`0.275 s` before** its sentence (first cue at `0.00 s`), logo build starts at `last_end + 0.1 s`, total runtime = `last_end + 3.5 s`.
  - Pause-gap extractor places melodic touches strictly inside pauses between spoken lines (and logo build).
  - Touch instrument MIDI range guard (e.g., `vibes <= MIDI 89`, `celesta`, `harp`, `piano`, `marimba`) automatically octave-drops out-of-range notes instead of failing validation.
  - `report.json` QA validator verifying zero failed checks and loudness/true-peak bounds.
- **Main-process runner (`electron/under-narration-runner.mjs`):**
  - Routes FluidSynth working/temp stems into the project's configurable temp folder (`<projectDir>/.tmp-music/<slug>` or configured work drive), validates & renders with `music-skill`, cleans temp stems on success, checks `report.json`, and **auto-promotes `out/master.wav` → `music/master.wav`** and `out/preview.mp3` → `music/preview.mp3`.

---

## MCP Tools

Registered in `integrations/agent-plugin/server/tools.mjs` and dispatched by `electron/ipc/agent.mjs`:

| Tool | Phase | Purpose |
|---|---|---|
| `cut_multilang_build` | Phase 1 | Build synced multi-language narration track, `.srt`, `LANGUAGES.md`, `POST-<lang>.md`, and two-pass `-14 LUFS` ducked mix |
| `cut_multilang_verify` | Phase 1 | Verify 1:1 line count, non-overlap (`>= 0.25 s`), `atempo <= 1.15`, alignment scores, loudness, and duration parity |
| `code_short_preview` | Phase 2 | Sync `lines.js`/`timings.js` and render 12-frame `keyframes.jpg` + `thumb.jpg` (cleaning temp PNGs; returns inline preview images to MCP clients) |
| `code_short_render` | Phase 2 | Run full `1080×1920 @ 30 fps` render + two-pass `-14 LUFS` mix (blocked unless `voiceApproved` and `keyframesApproved` are true) |
| `code_short_verify` | Phase 2 | Run ebur128 loudness/TP check and optional Whisper word-match (`>= 98%`) QA on rendered `short.mp4` |
| `music_under_narration_build` | Phase 3 | Build, validate, render, check `report.json`, and auto-promote `music/master.wav` from an under-narration cue spec |

---

## IPC Channels & Packaging

- **IPC handlers (`electron/ipc/multilang-codeshorts.mjs`, registered by `electron/main.cjs`):**
  - `multilang-build`, `multilang-verify`
  - `code-short-preview`, `code-short-render`, `code-short-verify`
  - `music-under-narration-build`
- **Preload (`window.desktop`):**
  - `multilangBuild`, `multilangVerify`, `codeShortPreview`, `codeShortRender`, `codeShortVerify`, `musicUnderNarrationBuild`
- **Packaging (`package.json`):**
  - `src/multilang-sync.mjs`, `src/code-short.mjs`, and `src/under-narration-score.mjs` are listed in **both** `build.files` and `build.extraResources` (and `electron/**` ships `electron/multilang-runner.mjs`, `electron/code-short-runner.mjs`, `electron/under-narration-runner.mjs`, and `electron/ipc/multilang-codeshorts.mjs`).
