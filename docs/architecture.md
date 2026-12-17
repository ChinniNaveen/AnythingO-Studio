# Architecture

Flows is a Windows desktop app built with **Electron 38**, **React 18**, **React Flow** (`@xyflow/react` 12) and **Vite 6**. The screen also runs in a normal browser (`npm run dev`), with fewer features: no programs, plugins or local files.

## Processes

```
┌──────────────────────────── Electron app ────────────────────────────┐
│                                                                      │
│  Main process (Node)                Renderer (Chromium, React)       │
│  electron/main.cjs                  src/main.jsx → src/App.jsx       │
│   ├ http.mjs      web requests       ├ the screen (canvas, panels)   │
│   ├ run.mjs       run programs       └ src/workflow.mjs              │
│   ├ plugins.cjs   keys + budget          the workflow engine         │
│   ├ chatgpt-account.cjs / google-account.cjs (Gemini, YouTube)       │
│   ├ movie-editor.cjs, movie-project.mjs                              │
│   └ scene-plan.mjs + blender_scene.py                                │
│            ▲                                   │                     │
│            └──── IPC (electron/preload.cjs) ───┘                     │
│                  window.desktop.* in the renderer                    │
└──────────────────────────────────────────────────────────────────────┘
          │ spawns                          │ HTTP
          ▼                                 ▼
  python, Blender, FFmpeg,          ComfyUI (127.0.0.1:8188), Ollama (11434),
  scripts/film.mjs                    OpenAI, Claude, Gemini, Sarvam, Replicate, Seedance
```

- **The workflow engine runs in the renderer.** `executeWorkflow` in `src/workflow.mjs` walks the steps. Anything that needs the operating system goes through callbacks that `App.jsx` wires to `window.desktop`: `request` (HTTP), `runCommand`, `requestChatgpt`, `review` and `screen` (pauses that wait for the person).
- **The main process does the privileged work.** `electron/main.cjs` is a slim core shell (~350 lines) handling protocol registration (`flows-preview://`, `flows-media://`), profile bootstrap, window creation/CSP, and unified `will-quit` cleanup, while delegating all 306 IPC handlers to 7 synchronous domain modules under `electron/ipc/{plugins,project,film,sound,studio3d,cut,agent}.mjs`. It handles web requests (so there are no CORS limits, and API keys never reach the renderer), runs programs, holds DPAPI-encrypted keys and account tokens, and shows file dialogs.
- **The preload script** (`electron/preload.cjs`) exposes `window.desktop` (full desktop API) and `window.flows` (Wave 2/3 push-event and zero-copy binary 3D export APIs, also mirrored on `window.desktop`) through `contextBridge`. The renderer has no Node access. `desktop` is `undefined` in a browser, and the UI checks it to hide desktop-only features.
- **Provider Adapter Registry (`electron/providers/`):** Local ComfyUI ("On this PC" default, `$0`), commercial Apache-2.0 (`Qwen-Image 2512` / `Edit 2511` / `Wan 2.2`), research (`MiniMax H3`), and paid online (`fal`, Flows Account) providers are declared as data-driven `{ id, capabilities, buildGraph, submit, poll, cost }` adapters enforcing DPAPI key and Plugins budget gates.
- **Disposable SQLite WAL Board Index (`electron/studio-index.mjs`):** `electron/film-board.mjs` pairs bounded-concurrency `walk()` scanning with a disposable `<project>/.studio-index.sqlite` WAL cache powered by built-in `node:sqlite` (zero native npm addons, mtime+size invalidation, `< 5 ms` 240-shot reloads). Canonical JSON/card files remain the sole source of truth.
- **Zero-Copy Binary 3D Export & `flows-media://` Cut Cache (`electron/studio3d-export.mjs`, `electron/cut-tools.mjs`):** 3D Studio streams raw RGBA or PNG `Uint8Array` frames directly into FFmpeg `stdin` (`studio3d-export-{start,frame,finish,abort}`) with backpressure and `0` temp PNG writes, while CutEditor receives `cut:changed` / `cut:export-progress` push events and cached `flows-media://` frame/strip URLs instead of base64 IPC polling.

## Folders

| Folder | Contents |
|---|---|
| `src/` | The React screen and the engine. `.mjs` files are plain logic with no React, so tests import them directly |
| `electron/` | The main process, preload and desktop helpers |
| `examples/` | Ready-made workflows (`*.flow.json`) listed in Templates and Quick start, plus guides |
| `pipeline/` | Python scripts for the film pipeline (ComfyUI driving, frames, joining clips) |
| `scripts/` | `film.mjs` (film pipeline driver), voice scripts, media tools for a checkout (`setup-media.ps1`), dev helpers |
| `integrations/` | The agent plugin for Claude Code and other MCP agents (`agent-plugin/`) |
| `tests/` | `node --test` suites, one per module |
| `build/` | App icon |
| `dist/` | Vite output (generated) |
| `release/` | electron-builder output (generated, not committed) |

## The renderer's modules

Pages and windows that are not on screen at start (Films, Studio, Scene studio, Change a picture, Plugins, Guide, About, templates, Schedule, Welcome) are `React.lazy` imports in `App.jsx`, each inside its own `<PanelBoundary>` and `<Suspense>`. Heavy workspaces preload on tab hover/focus (and `SceneStudio` warms during idle time after startup) and show an immediate loading shell if clicked cold (0.6.242). `SceneViewport3D.jsx` keeps its WebGL renderers and loaded models alive across tab switches and renders on demand instead of spinning an idle 60 fps loop (0.6.242). Vite puts each in its own file, loaded the first time it opens (0.6.68), and a runtime error inside one workspace stays inside that tab or drawer instead of taking down the whole Studio window (0.6.240). A new page should be added the same way.

| File | Role |
|---|---|
| `App.jsx` | The whole editor: canvas, top bar, palette, Step details, run state, undo, autosave, schedules, tabs |
| `PanelBoundary.jsx`, `panel-boundary.mjs` | Per-workspace error boundary: isolates a panel or Chat drawer crash with Try again / Back recovery, switches to Reload Studio when a lazy tab file fails to load or repeats a crash (`isLoadError`), hides crashed background tabs (`visible={false}`), and keeps technical details folded |
| `StepNode.jsx` | How one step looks on the canvas, and its connection dots (handles) |
| `ExecutionSettings.jsx` | The "What this step does" part of Step details |
| `RunPanel.jsx` | Run progress, approval and Screen forms, Variables, Log, Gallery |
| `QuickStart.jsx`, `TemplateGallery.jsx`, `Welcome.jsx` | Starting points |
| `PluginsPanel.jsx`, `SchedulePanel.jsx`, `SaveSettings.jsx`, `FileMenu.jsx`, `HelpPage.jsx` | Panels and menus |
| `SceneStudio.jsx`, `MovieEditor.jsx` | The other two tabs |
| `PictureEditor.jsx`, `picture-edit.mjs` | The Edit tab (Change a picture): the page, and its ComfyUI graph, versions and microphone WAV encoding |
| `MediaPreview.jsx` | Shows pictures, audio, video and games found in a result |
| `workflow.mjs` | The engine: format, validation, run order, templates, running |
| `agent.mjs` | The AI Agent step's prompt, reply parser and model requests |
| `stepTypes.js` | The step types in the palette |
| `presets.js` | Generator presets ("Generator" in Step details) |
| `examples.js` | Template list, groups and Quick start cards |
| `demo.mjs` | Offline sample results (picture, tune, mini game) |
| `schedule.mjs` | Schedule maths (next run, missed runs) |
| `history.mjs` | Undo and redo |
| `save-state.mjs` | Saved/unsaved tracking and the exit prompt decision |
| `canvas-edit.mjs` | Duplicate selection, separating overlapping steps |
| `search.mjs` | Palette and template search |
| `film-project.mjs`, `shot-card.mjs`, `gates.mjs` | Film pipeline logic, shared with `scripts/film.mjs` |

## IPC channels

Each one is `ipcMain.handle` in the main process and a `window.desktop` method in `preload.cjs`.

The plugin switch adds `agent-bridge-status`, `agent-bridge-set` and `agent-reply`, and main sends `agent-command` to the Storyboard or the visible 3D Studio. The shared scene commands validate edits before the renderer commits them. The 3D chat turn and external viewer have separate credentials. The chat panel (0.6.75) adds `chat-brains`, `chat-send`, `chat-stop` and `chat-answer`, and main sends `chat-event` (words, tool steps and Allow questions) to it. See [Desktop features](desktop-features.md).

| Area | Channels |
|---|---|
| Files | `pick-files`, `save-workflow` (writes straight to `options.path` when the tab has a file, otherwise a Save dialog starting in `options.folder`), `open-workflow`, `last-opened-flow`, `open-file`, `save-scene-plan`, `confirm-exit` |
| Models on this PC | `model-packs-status` (each model with what is installed, half-finished and removable), `model-pack-install`, `model-pack-stop`, `model-pack-remove` (#224; event: `model-pack-event`); `electron/model-install.mjs` |
| Window | `window-control` (minimize, maximize toggle, close, or just the state), `window-state` event (maximized, fullScreen) |
| Projects | `project-create`, `project-save`, `project-open`, `project-open-path` (a `.films` opens the `.anythingo` in its folder; since 0.6.67 a `.anythingo` or `.films` from Recent or a double-click also goes through it, never the raw index text), `default-project-folder`, `confirm-save`, `film-board-clear`; `film-new-create` takes the project folder as a second argument; `project-root-set` (the open project folder, used by `projectPlace` for save dialogs, Scene studio and new films), `project-keep-outputs` (run outputs into `outputs\<workflow>`); `project-save` / `project-create` / `project-open*` go through `electron/project-store.mjs` (main file + `flows\`, `scenes\`, `edits\`) |
| Workflow tabs | `confirm-close-tab` (Save / Don't Save / Cancel), `default-flow-folder`, `pick-folder`, `ensure-folder` |
| Running | `execute-http`, `cancel-http`, `run-command` (+ `command-output` events), `film-runtime`, `installed-voice-models` |
| Plugins | `plugins-status`, `plugins-enable`, `plugins-set-key`, `plugins-delete-key`, `plugins-budget`, `plugins-reset-budget`, `plugins-open-console`, `sarvam-import-key`, `sarvam-test` |
| Accounts | `chatgpt-status/connect/disconnect/models/manage-usage/generate`, `google-status/connect/disconnect/oauth-guide` |
| Motion Short (0.6.93) | `motion-render` (a page drawn in code to an mp4: hidden sandboxed window on the `motion-render` session, `flows-preview://motion/<id>`), `motion-render-stop`, `motion-render-progress` event, `motion-save` (0.6.94: the Short's `STORY.md` and `page.html`), `motion-sound` (0.6.95: voiceover and music mixed under a made Short, `electron/motion-sound.mjs`), `motion-check` (0.6.115: brightness of every frame for the flashing check, and `<name>/contact-sheet.jpg` as base64 for the look check), `motion-finish` (0.6.115: `<name>/thumbnail.jpg`, drawn by Flows' own page in the same locked window, and `<name>/post.json`) |
| YouTube (0.6.116) | `youtube-status`, `youtube-connect`, `youtube-disconnect`, `youtube-guide`, `youtube-open` (youtube.com links only), `youtube-queue`, `youtube-queue-add`, `youtube-queue-change` (`move`, `remove`, `rhythm`, `start`, `pause`, `run`); event `youtube-queue-changed` after each pass. `electron/youtube-api.mjs` makes the calls, `src/youtube-queue.mjs` decides them |
| Scene studio | `choose-blender`, `scene-settings`, `choose-scene-folder`, `render-scene`, `cancel-scene`, `open-scene-blend`, `save-scene-sheet`, `choose-topview`, `choose-topview-project`, `create-topview-project`, `open-topview-studio`, `render-topview`, `photoreal-depth`, `photoreal-match`, `photoreal-measure`, `photoreal-video`, `photoreal-stop` (events: `photoreal-event`) |
| Editor (Studio Cut) | `cut-run` (the `cut_*` tools for the screen, including `cut_audit`), `cut-pick-media`, `movie-open` (an old `.movie.json` assembly) |
| Film & Cut Audit | `film-audit` (FFmpeg-only storyboard/cut audit, `1920 px` JPEG contact sheets, and `720p` audio-synced `audit-preview.mp4` Video Audit builder via `electron/agent-film.mjs`, `electron/audit-sheet.mjs`, `electron/audit-video.mjs`, and `src/film-audit.mjs`; rendered inline in the **Films → Audit & Preview** tab beside **Storyboard** via `AuditPreviewView` and in the Editor dialog via `AuditPreviewModal`, both exported from `src/AuditPreviewModal.jsx`, with interactive Beat Timeline Strip and Board Pre-Render Sign-Off) |
| Change a picture (Edit tab) | `picture-edit-upload`, `picture-edit-check`, `picture-edit-save`, `listen-status`, `listen-hear` (`electron/picture-edit.cjs`, `electron/listen.cjs`) |
| Sound > Music, Write the notes (0.6.134–0.6.137) | `music-notes-start` (piece folder + skill texts), `music-notes-check` (one round: validate + round), `music-notes-finish` (final render + brief.json); `music-instruments-list`, `-set`, `-reuse`, `-find`, `-add`, `-remove` (`electron/music-instruments.mjs`, `electron/dspreset_to_sf2.py`); `music-skill-status`, `music-skill-setup` (progress on `sound-make-event`, stopped by `sound-stop`), `music-skill-render` (chooses a song.json, renders it into `<sound folder>/Notes/<title>-vNNN`); `electron/music-skill.mjs` |
| Window close | `request-app-close` → `close-handler-ready` / `close-handler-result` |

Requests are keyed by `<webContents id>:<step id>`, so Stop cancels exactly one step's request or program. When a window closes, its running requests and Blender jobs are stopped.

## The window

`createWindow` in `main.cjs` makes a 1400×900 window with no menu bar. On Windows, `titleBarStyle: 'hidden'` with `titleBarOverlay` (colour `#0f172a`, height 50) makes the app's dark top bar the title bar. Windows draws only the minimise, maximise and close buttons over its right end. The CSS keeps space for them with `env(titlebar-area-*)`, and sets `-webkit-app-region: drag` on the bar and `no-drag` on its buttons. Electron applies drag regions in page order and ignores z-index, so while a full-screen page (Plugins, Help, Scene studio, Movie editor) is open, `.app.page-open > header` turns the main bar's drag off. Otherwise it would swallow clicks on that page's own header buttons, such as ✕ Close. `document.title` is "<workflow name> — Flows".

Closing asks the renderer first (`request-app-close`). The renderer can offer to save, and answers with `close-handler-result`.

## Where data is stored

The full list of folders and files, with what each holds, is [folders.md](folders.md). `electron/main.cjs` takes every settings and Documents path from `electron/studio-folders.cjs` (`studioPaths()`); add a new one there and to that page.

### Crash-safe file system layer (`electron/safe-fs.mjs`, 0.6.246)

Main-process modules route persistence, path validation, shell opening, disk checks, and FFmpeg path escaping through the zero-dependency `electron/safe-fs.mjs` helper:

- **Atomic writes & backups**: `atomicWrite` serializes concurrent writes per path (via a re-entrant `AsyncLocalStorage` queue in `withFileQueue`), writes to a same-folder UUID temp file, optionally snapshots the previous file atomically to `<name>.prev<ext>`, and commits via `safeRename` (with Windows `EBUSY`/`EPERM`/`EACCES` retry backoff and cross-drive `EXDEV` copy+rename+unlink fallback).
- **Corruption recovery**: `readJsonSafe` distinguishes missing files (`ENOENT`) from corrupt JSON; on parse/validation errors it preserves a `<file>.corrupt-<timestamp>` copy, attempts recovery from `.prev` (healing the primary file on success), and surfaces the error without silently wiping user data when unrecoverable.
- **Path & shell safety**: `isInsideReal` resolves `realpath` (walking up to the nearest existing parent for not-yet-created files), normalizes case on Windows, rejects UNC/device paths (`isUncPath`, including mixed-slash `\/` and `/\` forms and `\\?\UNC\`), and rejects cross-drive/traversal escapes. `classifyOpenTarget` keeps `shell.openPath` to directories and allowlisted non-executable extensions (`SAFE_OPEN_EXTENSIONS`), routing executables and unknown types to `shell.showItemInFolder`. `safeFilename` strips illegal characters, trims dots/spaces, neutralizes Windows reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM0-9`, `LPT0-9`), and caps filename lengths.
- **Exports & media**: `requireDiskSpace` fails fast with a plain `ENOSPC` message via `statfs` before heavy exports/copies; `escapeFfmpegFilterPath` and `escapeFfmpegConcatPath` safely quote Windows paths containing drive colons and apostrophes.

### Process lifecycle, quit teardown & GPU coordination (`electron/quit-cleanup.cjs`, `electron/studio.cjs`, 0.6.252)

- **Unified `will-quit` teardown**: `electron/main.cjs` registers a single `will-quit` handler (`createQuitCleanup` from `electron/quit-cleanup.cjs`) that tears down Studio-started tools, ComfyUI watcher, Whisper listener, MCP agent bridge, active Chat runs, Sound/Notes/Motion jobs (destroying hidden `motion-render` `BrowserWindow` instances and killing `ffmpeg`), running Studio Cut exports (`cutToolsOne.stopAll()`), stills folder watcher, overnight `powerSaveBlocker`, source update runs, and model downloads — isolating each step so one error never prevents cleaning up the rest.
- **Windows tree-kill & `studio.json` cache**: `electron/studio.cjs` exports `killProcessTree` (`taskkill /pid <pid> /T /F` on Windows with fallback to `child.kill()`) so `.bat`-wrapped ComfyUI child Python servers release VRAM cleanly, and caches parsed `studio.json` in memory (invalidated on `save()` and file `mtimeMs`/`size` changes) so `onBeforeSendHeaders` performs zero synchronous `readFileSync` per localhost ComfyUI request.
- **Gated VRAM clears & 3D WebGL teardown**: `createGpuClearer` tracks whether ComfyUI actually ran on the GPU (`comfyGpu.markUsed()`), freeing ComfyUI VRAM once before voice or vision steps instead of sleeping 4 s before every voice line. On the renderer side, `src/viewport-dispose.mjs` traverses and disposes GLTF material textures, cancelled GLTF loads, and calls `forceContextLoss()` after `.dispose()` on both 3D Studio WebGL renderers.

| What | Where |
|---|---|
| Plugin keys (encrypted with Electron `safeStorage`), enabled plugins, budget | `%APPDATA%\AnythingOFlow\plugins.json` |
| ChatGPT and Google account tokens (encrypted) | `%APPDATA%\AnythingOFlow\` |
| Autosave (only when Auto-save is on), theme, welcome seen, schedules, save settings | Renderer `localStorage`, in `%APPDATA%\AnythingOFlow\Local Storage`. Keys: `flows-edit-live` (Change as I type), `anythingoflow-autosave`, `anythingoflow-autosave-enabled`, `anythingoflow-ask-before-exit`, `anythingoflow-workflow-file-baseline`, `flows-workflow-tabs` (open tabs, Auto-save only), `flows-open-project`, `flows-new-project-folder`, `flows-new-flow-folder`, `anythingoflow-theme`, `flows-welcome-seen`, `flows-schedules` |
| Studio Cut allowed folders for agents | `%APPDATA%\AnythingOFlow\cut-roots.json` |
| Scene studio Blender path, output folder, Topview | Main-process memory for the window only. Blender is found again in `.tools` or `Program Files\Blender Foundation` |
| Workflows | Wherever the user saves them, as `*.flow` (JSON inside). Older `.flow.json` and `.json` files still open |
| Bearer tokens typed into a step | Memory only, never saved |

The data folder is still called `AnythingOFlow` after the rename to Flows (`app.setPath('userData', …)` in `main.cjs`), so settings and keys from older versions keep working.

**Sandbox note.** On Windows, MSIX-packaged apps (such as certain desktop AI hosts) redirect AppData writes to `%LOCALAPPDATA%\Packages\<PackageFamilyName>\LocalCache\Roaming` (and `\Local`). So:

- Flows started from a sandboxed session uses a separate, empty profile, not the user's real one. Launch AnythingO Studio from the desktop icon or Start menu for your real profile.
- Installing into AppData from a sandboxed session lands in the redirected copy.
- Non-admin Windows sessions can't create symlinks (`mklink /D` needs admin or Developer Mode). Directory junctions (`mklink /J`) work without elevation.


### Poly Haven model catalog — 2026-11-09
3D Studio can fetch and search the public Poly Haven model catalog using the polyhaven-models IPC. Asset links open Poly Haven; users download GLB files and import them manually. Network errors are reported and the catalog credits Poly Haven.


### Poly Haven plugin — 2026-11-09
Poly Haven is registered as a keyless online plugin. Install and enable it before loading the model catalog; uninstalling or disabling blocks catalog requests. Models are downloaded and imported manually.

Film Sound uses the film-scoped IPC actions film-sound-read, film-sound-import, film-sound-change, film-sound-waveform, film-sound-review, film-sound-stop and film-sound-assembly. Edits use a revision check. Review and final export share the cue resolver.

### CSS `@layer` shell invariants & in-app updater (0.6.285)

- **Shared shell CSS & `@layer` ordering**: `src/ao-tokens.css` defines the global layer order (`@layer reset, tokens, base, components, themes, overrides;`). Cross-workspace shell classes (`.help-header`, `.help-kicker`, `.help-info`, `.plugin-tabs`, `.plugin-toggle`, `.budget-cap`, `.picture-field*`, `.gallery-backdrop`) live in `src/styles.css` rather than lazy per-page stylesheets so workspace sub-tabs never clip before lazy pages mount; `.app > .movie-page` spans `grid-column: 1 / -1; grid-row: 1 / -1` for in-flow pages; shared `ShotChooser` / `ModelPicker` styles live in `@layer components` `src/shot-chooser.css` imported by `ShotChooser.jsx`; `[hidden] { display: none; }` sits in `@layer overrides`, third-party `@xyflow/react/dist/style.css` is imported into `layer(reset)`, and theme-specific overrides live in `@layer themes`.
- **Keymap, Cut push reconciliation & lazy 3D header (`src/keymap.mjs`, `src/CutEditor.jsx`, `src/SceneStudio.jsx`)**: Non-blocking overlays (`project-files`, `header-menu`) do not set `modalBlocking` so `Ctrl+B` toggles cleanly while `Escape` still closes the topmost overlay; `CutEditor` pairs `onCutExportProgress` push events with a `cut_export_status` reconciliation fallback so fast exports never miss completion; `SceneViewport3D` is lazy-split inside `SceneStudio.jsx` so the `3D Studio` shell paints immediately without waiting on Three.js.
- **In-app updater (`electron/source-update.cjs`, `electron/ipc/plugins.mjs`)**: `Update now` runs `git fetch/checkout` → `npm ci` → `npm run test:brief` (`Test it on this PC`, at `PRIORITY_BELOW_NORMAL`) → `npm run dist:installer`. Because tests run before `vite build` (when `dist/assets` is either absent on fresh checkouts or stale from the previous version) and at below-normal OS priority, unit tests must never assume fresh `dist/` output unless `dist/assets` exists and is newer than `package.json`/`vite.config.js`/`src/*`, and strict absolute millisecond benchmarks (`< 5 ms`, `< 20 ms`) are gated behind `STUDIO_STRICT_BENCH=1` while default runs assert structural invariants + relative speedup. `whatsNew()` parses both inline `- **Title (X.Y.Z).**` entries and `## X.Y.Z` section headers in `CHANGELOG.md`, and `app-source-update` persists the last run's summary and log tail to `%APPDATA%\AnythingOFlow\logs\source-update.log`.
