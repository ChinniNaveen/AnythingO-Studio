# User interface

## Layout

```
┌ top bar = window title bar ─────────────────────────────────────────────────┐
│ Flows logo │ Workflow · Scene studio · Movie editor │ File ↶ ↷ ▦ ⏰ ⚙ 🧩 ⓘ ☾ 🐞 Run │ _ □ ✕
├──────────────┬─────────────── name strip ───────────────┬───────────────────┤
│ ⚡ Quick start│        My workflow   ✓ Saved              │ Step details      │
│ Search steps │                                           │ (Inspector)       │
│ Flow logic   │              canvas (React Flow)          │                   │
│ Generate     │      zoom 5%–200%, minimap, controls      │                   │
│ Finish       │                                           │                   │
│              │      run panel (while a run is shown)     │                   │
└──────────────┴───────────────────────────────────────────┴───────────────────┘
```

- **Reference video breakdown, Story tools, Multi-angle location plates, Storyboard pre-flight, Narrated stills & Tighten dialogue (`src/FilmBoard.jsx`, `src/StoryToolsPanel.jsx`, `src/VideoBreakdownModal.jsx`, `src/LocationAnglesEditor.jsx`, `src/PreflightBanner.jsx`, `src/CutEditor.jsx`, 0.6.260).**
  - **Films → Story → Story & pacing tools**: Expand **Story & pacing tools** to open **Reference video breakdown** (analyzing scene cuts, tempo, and contact sheet from any local video and sending the pacing brief to Story), **Index long script** (headings, line ranges, episode groupings, and outline insertion), and **Check natural dialogue** (spotting dialogue clichés and copying a language-aware AI review prompt).
  - **Films → Locations → Reference angles**: Each location card includes a **Reference angles** editor (up to 12 named camera angles per place) with inline renaming, file picking, **Generate** in **Image**, clearing, and undoable removal without deleting media on disk.
  - **Films → Storyboard pre-flight banner**: Displays a calm pre-flight check separating deterministic blockers (such as conflicting camera/action direction or speakers missing from Cast) from craft notes, with clickable shot links jumping straight to each shot drawer.
  - **Editor → From stills & Tighten dialogue**: **From stills** builds a narrated-stills cut from approved shot stills with alternating Ken Burns motion and voice clips; **Tighten dialogue** measures real audible spans on dialogue clips, trims lead/tail silence, and tightens consecutive dialogue seams with J/L-cut overlap in a single undoable step.
- **Client generalization across estimates, DAW notes, placeholders, and Help (`src/film-run.mjs`, `src/CutEditor.jsx`, `src/MusicInstruments.jsx`, `src/ExecutionSettings.jsx`, `src/HelpPage.jsx`, 0.6.259).**
  - Hardware time estimates across Storyboard, Frames, and 3D render panels now note variation across graphics cards and online providers instead of a single reference GPU.
  - Stems and MIDI export labels in **Editor** and **Sound** target any DAW or audio app (such as Logic, Ableton, Pro Tools, Reaper, or FL Studio), and Shorts save-folder inputs use neutral placeholders.
  - **Help** covers both local and online API-key workflows throughout, keeps source-build instructions under optional Developer mode notes, and avoids internal film filenames.
- **H3 prompt craft & dialogue checks, Editor cut-seam checks, and Unfinished online job recovery (`src/FilmBoard.jsx`, `src/ShowPrompt.jsx`, `src/CutEditor.jsx`, `src/OnlineJobRecoveryBar.jsx`, 0.6.258).**
  - **Films → Storyboard shot checks & Show prompt**: Shot plan checks warn before rendering when spoken lines take longer than the shot length or when action prose uses raw distance numbers (such as `"3 meters"`) instead of a visible contact point; multi-person H3 prompts keep non-speaking listeners explicitly closed-mouthed, and H3 talking prompts add `No background music.` by default.
  - **Editor post-export cut-seam links**: After exporting a film in **Editor**, Studio checks hard video cuts for sharp brightness jumps and sudden audio loudness jumps, adding **Check &lt;t&gt; s** buttons beside the export message to jump the playhead straight to each transition.
  - **Online job recovery bar (`Image & Video`, `Films`)**: If Studio is stopped or restarted while a paid online `fal` picture or clip is still waiting in the queue or ready to download, a calm recovery strip appears at the top with **Recover** (saving without double-charging) and **Dismiss**.
- **Films → Locations editor & calmer Project file health (`src/FilmBoard.jsx`, `src/PictureEditor.jsx`, `src/App.jsx`, `src/MediaHealthModal.jsx`, 0.6.257).**
  - **Films → Locations**: Add, edit, and delete locations directly on the **Locations** tab with visual descriptions, lighting and atmosphere, continuity notes, scene usage lists, optional 3D set `.glb` models for **3D Studio**, reference pictures (pick from files, **Generate in Image** / **Improve in Image**, **Make a picture** / **Make again**, or remove), **Undo / Redo**, and portable relative paths. Direct **Save**, **Close**, **Remove**, and **Delete** clicks inside the edit dialog work reliably without blur autosave interference.
  - **Project file health (`Check project files…`)**: The top **Media Health Bar** appears only when linked files are actually missing or a `.cut.json` timeline is damaged (never when files simply live in other local folders), and both **Missing files** and **External files** tabs display plain-language guidance at the top.
- **Per-project 3D Studio isolation & effortless object Delete/Hide/Undo (`src/scene-project-scope.mjs`, `src/SceneStudio.jsx`, `src/SceneViewport3D.jsx`, `src/App.jsx`, 0.6.256).**
  - **Per-project 3D scenes & accurate Project Pill**: **3D Studio** scopes its local drafts per open project folder and loads that project's own newest `.scene` file (or starts with a clean `Saved` scene named after the project) when switching projects via the **Project Pill** or **File**. Opening a film folder without an `.anythingo` file keeps the Project Pill clean without an orange unsaved dot and shows the project name & folder in its tooltip instead of `"Untitled project"`.
  - **Switching projects keeps every project's work in its own project (0.6.275).** While the old scene is still on screen for a moment after another project opens, the 3D draft autosave does not write it under the new project (`planHomeRef` in `SceneStudio.jsx`). Image & Video remembers the last video per project (`flows-last-video:<project folder>`) and only offers ComfyUI's newest video when no project is open. Films saves a shot or scene note that is still waiting (600 ms) before another film is read. Test: `tests/ui/project-switch-scene-leak.spec.mjs`.
  - **Delete, Hide & Undo 3D assets**: Remove any placed object right from the **3D Studio** viewport toolbar (**Move object**, **Hide/Show**, **Delete**), inline hover/selected icons on every row in the **Scene tree**, the top **Selected object** bar inside **Assets**, or by pressing **`Delete` / `Backspace`** on the keyboard — with a 30-step **`Ctrl+Z` / `Ctrl+Y`** Undo/Redo stack and dismissible **Removed… Undo** banner. The shortcuts are read by the 3D Studio root (`handleStudioKey`); since 0.6.276 a delete parks focus on that root (`tabIndex={-1}`) when the focused row was the one removed, so Ctrl+Z still reaches it (test `tests/ui/scene-delete-undo.spec.mjs`). The viewport quick-add toolbar wraps cleanly at `1280×720`.
- **Flagship Pitch Surfaces: Animatic & Offline Client Review Reel, Brand Kits + Motion Graphic Presets + Post Pack, and Continuity Matrix (`src/AnimaticPlayerModal.jsx`, `src/BrandKitModal.jsx`, `src/MotionPresetModal.jsx`, `src/ContinuityMatrixPanel.jsx`, `src/wave4-flagship.css`, 0.6.255).**
  - **Films → Storyboard → Play animatic**: opens `AnimaticPlayerModal` to play your whole film or one scene in order with smooth Ken Burns framing on stills, dialogue captions, scene filter, keyboard shortcuts (`Space`, `←`/`→`, `Esc`), **Export review reel (.html)** (zero-network offline review HTML), and **Import client review (.review.json)** with a selective diff preview and 1-click **Apply feedback**.
  - **Films → Continuity**: adds a **Continuity** tab after **Progress** showing a Scene × Cast/Props/Lighting matrix with inherited vs override styling, inline override editing (outfit, physical state, carried props, lighting, tone lock), **Run continuity check** (scanning `02-cast/` variant sheets, lighting/tone shifts, prop mismatches, and SSIM drift), and 1-click **Send to re-make list**.
  - **Settings → Brand Kits… & Editor → Brand / Motion preset / Post pack**: create, duplicate, activate, and delete reusable local Brand Kits (colours, bundled Studio fonts, caption house style, handle, CTA, logo); click **Brand** in **Editor** to apply the active brand's styles to the open cut in one undoable batch; click **+ Motion preset** in the Editor Inspector to preview and drop 4 branded transparent animated overlays (**Hook Title**, **Lower Third**, **Chapter Countdown**, **Logo End Card**) in 16:9 or 9:16 straight onto the timeline; and click **Post pack** to export a ready-to-post folder with video, thumbnail, captions, and manifest.
- **Daily Creator Superpowers: Editor Auto-Captions & Beat-Sync, MiniMax H3 Exact First-Frame Pinning, and Studio Brain Everywhere (`src/CutEditor.jsx`, `src/SceneMusic.jsx`, `src/VideoMaker.jsx`, `src/ShotChooser.jsx`, `src/FilmBoard.jsx`, `src/BrainCueBar.jsx`, `src/ChatPanel.jsx`, 0.6.254).**
  - **Editor Auto-Captions & Beat-Sync + 3D Beat-Synced Cuts**: **Editor**'s timeline bar adds **Find beats** (detecting BPM and drawing amber onset markers along the ruler while feeding them into clip drag snapping) and 1-click **Snap clips to beats**. Selecting a narration clip with a `<stem>.timings.json` sidecar surfaces **Auto-captions (N lines)** in the right Inspector to drop word-highlighted captions onto the caption track in a single undoable step. **3D Studio → Music** adds **Cut shot at playhead** and **Snap shot ends to beats**.
  - **Exact First-Frame Pinning (MiniMax H3) & Frame-0 Drift Warning**: **Image & Video → Video** and **Films → Storyboard** shot settings include a **Start exactly on my picture** checkbox whenever MiniMax H3 is enabled, switching between exact first-frame pinning (`MiniMaxH3ImageToVideo`) and reference-guided mode. After picture-started renders, automatic frame-0 SSIM checks display a calm amber drift warning badge (with 1-click **Add to re-make list** on film shots) if frame 0 drifted from the reference picture.
  - **Studio Brain Everywhere & Chat Save to Brain**: every AI reply in **Chat** includes a **Save to Brain** pill that stores the note into Studio Brain with a confirmation toast and broadcasts live updates across workspaces. Compact **Studio Brain** cue bars (with per-workspace *Use in prompts* toggle and expandable active-notes preview) sit directly inside **Sound** (Music, Voice, Film sound), **Image & Video**, and **3D Studio**.
- **3D Studio Visuals & Easy-to-Use Upgrade and Customer UI Polish (`src/StudioPropGallery.jsx`, `src/StudioPosePicker.jsx`, `src/SceneViewport3D.jsx`, `src/SceneStudio.jsx`, `src/SimpleView.jsx`, `src/FirstRun.jsx`, `src/SaveSettings.jsx`, `src/AboutPage.jsx`, 0.6.253).**
  - **3D Studio**: **Assets** opens directly onto a searchable, category-filtered visual **Prop & Set-Piece Gallery** with crisp zero-WebGL isometric previews for starter primitives, 6 general-purpose MIT starter set pieces, bundled showcase props, local project `.glb` models, and 1-click **Add to scene** for free Poly Haven CC0 models. **Characters** and **Shots → Actor path** include a visual **12-Pose Silhouette Picker** synced with the native pose selector. **Scene** offers 6 visual **Scene mood & lighting** swatches (**Daylight**, **Golden Hour**, **Dusk**, **Moonlight**, **Studio Rim**, **Noir**) driving an ACES Filmic 4-light Three.js rig with grounded soft shadows, radial-fade floor, golden selection ring, and Blender parity. **Camera** offers 5 visual 16:9 **Quick framing** chips (**Wide**, **Medium**, **Close-Up**, **Over-Shoulder**, **Low Angle**) and folds numeric XYZ coordinates under **Exact position & target** while keeping **Lens feel** and **Vertical field of view** immediately visible. Placed props provide 1-click quick actions (*Turn 90°*, *−/+ Size*, *Floor*, *Focus*, *Duplicate*) above collapsible **Base transform**.
  - **Make Home Launch Hub, Developer mode & live First-Run**: **Make** now presents **Create in Studio** (*A picture, A video, A film, Music & voice, Edit a video, A Short, A 3D scene*) above **Quick AI flows**. **Settings → This computer** adds a **Developer mode** toggle (off by default) that keeps GitHub source-build update controls tucked away in **About → Updates** for regular users. **Set up this computer** adds live **Check again** plus **Locate folder…** (ComfyUI) and **Locate…** (Blender) buttons that verify and persist existing installs immediately.
- **Project files drawer (`Ctrl+B`), Storage & cleanup, and Package project (`src/ProjectFilesDrawer.jsx`, `src/StorageManagerModal.jsx`, `src/PackageProjectModal.jsx`, 0.6.249).** Press `Ctrl+B` on any workspace (or pick **Project files** from the Project pill or **File** menu) to slide open the **Project files** drawer below the top bar (`z-index: 104 < 110`, so header dropdown menus float cleanly above it), listing workspace files under plain-word tabs (**All**, **Film & Shots**, **Workflows**, **3D Scenes**, **Edits**, **Media & Outputs**, **Exports**) with instant search, thumbnails, **Open**, **Show in folder**, **Copy path**, and drag-out support. Open **Settings → Storage & cleanup** or **About → This copy → Storage & cleanup** for a 3-tier breakdown (**Tier 1 Safe Cache** with 1-click **Clean safe cache**, **Tier 2 Project & Film Space** with a visual bar separating **Protected / Kept** from **Intermediates** and **Unpicked takes** plus **Move unpicked takes to Recycle Bin**, and **Tier 3 AI Models** with a **Models folder** shortcut). Use **File → Package project…** (or the Project pill menu) to run a file-health pre-check (**Fix files** shortcut if needed) and export either a **Clean handoff** or **Full backup** as a **Portable folder** or **Single `.zip` archive** with portable relative paths.
  - A .zip package is made with .NET's ZipFile on Windows and the `zip` tool on Mac and Linux; both delete an older file at the chosen path first (0.6.274). Relinking siblings (`findSiblingMatches`) reads each missing file's name with that file's own path style, so Windows paths relink on a Mac too.
- **Restore earlier version & Project file health (`src/RestorePointsModal.jsx`, `src/MediaHealthModal.jsx`, `src/FileMenu.jsx`, `src/App.jsx`, 0.6.248).** **File** and the Project pill popover add **Restore earlier version…** and **Check project files…**. **Restore earlier version** groups up to 10 automatic local `.history/` snapshots per file (**Project**, **Film**, **Editor Cut**, **3D Scene**) with timestamps, sizes, plain summaries, a 100% reversible **Restore** (snapshots the current file first), and **Save copy…**. Whenever a workspace scan detects missing media, external files living outside the project folder, or damaged `.cut.json` timelines, a calm dismissible **Media Health Bar** appears below the top bar with **Fix files**, opening **Project file health**: **Missing files** offers **Locate…** with automatic sibling matching (**Relink all N matched files**) plus direct recovery links to Restore Points for damaged timelines, and **External files** offers 1-click **Copy into project (`media/`)** with SHA-256 deduplication leaving originals untouched.
- **Portable projects, project status pill, Smart Recent Hub & Default folders (`src/DefaultFoldersModal.jsx`, `src/SimpleView.jsx`, `src/FileMenu.jsx`, `src/SaveSettings.jsx`, 0.6.247).** A compact project pill sits beside **File** in the header showing the active project name and an unsaved dot, opening a quick menu (**Open project folder**, **Save project**, **Open project…**, **New project…**). **File** also offers **Open project folder**. **Make → Continue where you left off** and **File → Open recent** display type badges (**Project**, **Film**, **Workflow**, **3D Scene**), category filter pills (*All / Projects & Films / Workflows*), and inline **Locate…** / **Remove** actions for moved files instead of dropping them. **Settings** clarifies **Crash & reload recovery (local draft)**, offers an optional off-by-default **Auto-save saved projects to disk every 2 min** toggle, and adds **Default folders** to inspect free space, open, change, or reset all five default roots (**Projects**, **Films**, **Pictures & Videos**, **Sound**, **Models**). Image & Video outputs and workflow run notices offer **Show in folder** and **Save to project**; 3D Studio remembers standalone `.scene` paths for in-place `Ctrl+S` saving and adds **Save as…**.
- **Five selectable Studio styles (`src/studio-styles.mjs`, `src/studio-theme.css`, `src/SaveSettings.jsx`, 0.6.244–0.6.245).** Settings offers a 1-click **Style** picker right under **Light / Dark**, saved in `flows-art-style` and applied via `data-style` on `.app` across every workspace, Make sub-form (`.simple-view.simple-run`), recent list (`.start-recent-list`), slide-in store/chat drawer, modal, toast (`.app-upgrade`), and portalled picklist: **Oil & Paint** (`painterly`, default — oil on canvas in Dark, watercolor paper in Light), **Classic** (`classic` — neutral obsidian + cinema gold), **Anime** (`anime` — twilight sky / cumulus day sky with crisp cel outlines), **Pencil** (`pencil` — hand-drawn ivory sketchbook paper in Light, chalk & graphite board in Dark), and **Sunset** (`sunset` — warm plum/saffron/rose gouache). Uses bundled local fonts from `src/fonts/` and inline SVG textures with zero network requests, sets child workspace tokens (`--fd-*`, `--ch-*`, `--ss-*`, `--ab-*`) per style in both Dark and Light, and leaves 3D WebGL, Image preview (`.pe-stage`), MediaZoom canvas, and Editor video frames (`.cut-screen`) color-true.
- **Unified Studio visual theme (`src/studio-theme.css`, 0.6.243).** Imported right after `styles.css` in `src/main.jsx`, aligning all four workspace token groups (`--fu-*`, `--fd-*`, `--ss-*`, `--ch-*`) to a single color-accurate neutral obsidian dark palette (`#0b0c10` base, `#13151c` panel, `#1a1d26` raised, warm cinema gold `#e6b84c` for primary actions and active indicators) and a matching Gallery Paper light mode (`#f5f6f8` base, `#ffffff` panel). Tightens workspace sub-headers and the `Films` start form so primary actions stay above the fold at 1400×860, removes noisy borders from the `Steps` palette, upgrades segmented pill bars and primary gold buttons, and adds a clean empty stage in `Editor`.
- **Top bar.** It is the window's title bar (see [architecture](architecture.md#the-window)) and holds the tabs and buttons. It stays a drag area on every tab, also while a full page (Image & Video, Films, 3D Studio, Sound, Editor) is open, because those pages start below it; only popups (About, templates, schedules) and Plugins/Guide turn it off (0.6.141, `tests/window-drag.test.mjs`). Every full-page top bar (Movie, Studio, help) keeps its right edge clear of the window's _ □ ✕ buttons; a style that changes its padding must keep that space. Window buttons (0.6.64): on Windows and Linux the window has no frame and `WindowControls.jsx` draws minimise, maximise and close inside one rounded capsule (rendered last in `.app`, because Electron applies drag regions in page order) (`.wc-capsule`, fixed top right, `window-control` / `window-state` IPC); macOS keeps its own. Layout (0.6.63): logo and File on the left, Make / Steps / Films / Studio in the middle, one tools group on the right, the same on every page: Plugins, templates, Scene studio, About, Settings (a cog, inside the group since 0.6.65), Chat (0.6.75, opens and closes the chat panel; gold while open; who answers is picked under its message box since 0.6.76; see [desktop features](desktop-features.md#chat-panel-srcchatpaneljsx-electronfilm-chatmjs-0675)) and Guide last. Undo, Redo, Run on a schedule (moved from the top bar in 0.6.65, since it schedules the workflow on the canvas), Run step by step and Run are at the right end of the Steps name bar (`.name-bar-actions`, in normal flow since 0.6.66: the name on the left is cut with … and never runs under them).
- **Projects** (from 0.6.56). Everything open is one project: a folder with `<name>.anythingo` (format in `src/project-file.mjs`: `kind: "project"`, `name`, `purpose`, `film`, `active`, `workflows[]`). The project's name is the first thing in the tab row (● = unsaved). File (now shown on every page) has New project…, Open project… (also `.films`), Open recent, Save project (Ctrl+S) and Save project as…; then New workflow, Add a .flow file… and Export as .flow…. `save` in `App.jsx` writes the whole project (`project-save`, temp file + rename); a project without a file shows `ProjectDetails.jsx` (name, what it is for, parent folder) and `project-create` makes `<parent>\<name>\<name>.anythingo`. New/Open ask Save / Don't Save / Cancel first (`settleProject`, `confirm-save`). Closing Studio asks too when **Settings → Saving → Ask before exit** is on (`decideClose` in `src/save-state.mjs`, `anythingoflow-ask-before-exit`), which is on by default since 0.6.276 (Naveen, 25 Nov 2026: before, it was off unless turned on, so closing dropped unsaved work); a person who turned it off keeps it off (`readBoolean` with a default); since 0.6.276 this also covers unsaved 3D Studio and Editor work (`sceneState`/`movieState` from `onSceneStateChange`/`onStateChange`, saved through their `save`), which before was dropped without a word. The project's `film` is a `.films` file or film folder, relative when inside the project folder (`filmLink`, `filmTarget`). `MovieEditor` and `FilmBoard` get `projectFilm`/`followProject`: Films shows only that film (one film per project: + New film and the ⓘ menu's Open a different film / Start a new film are hidden in a project since 0.6.68), or Start a new film, whose `film-new-create` makes the film inside the project folder (or a subfolder if one is there already) and links it (`onFilmChange` → `linkFilm`). Closing a tab with steps asks whether to take it out of the project (`confirm-close-tab`: Save a .flow copy / Take it out / Cancel). With Auto-save on, the open project's details are kept in `flows-open-project`. On disk (0.6.60) the `.anythingo` is a main file listing the parts, each in its folder: `flows\`, `films\<film>\`, `scenes\`, `edits\`, `outputs\` (`electron/project-store.mjs`). Tabs carry `file` (their `.flow` in the project) and `project-save` returns each part's file. One folder per project (0.6.59): the renderer tells main the project folder (`project-root-set`); after each run `keepRunOutputs` saves the pictures, clips and sounds the run made into `<project>\outputs\<workflow>\` (`project-keep-outputs`, `electron/project-outputs.mjs`), leaving inputs (files older than the run, ComfyUI `type=input`) where they are, and shows "Saved N files … in …". Save dialogs and Scene studio start in the project (`outputs\pictures`, `scenes`, `edits`, `flows`).
- **Films > Story** (redesigned in 0.6.68, `view === 'story'` in `FilmBoard.jsx`). A hero with the film's description, counts of scenes, shots, characters and places, and Edit (the About dialog). Then three numbered steps: 1 Write the script and 2 Turn the script into shots (`StoryPage`), and 3 Look of the whole film (`details.story-look` around `LookPage`). Look fields are rows: name and hint on the left, a textarea that grows as you type on the right. Styles are `.story-v2`, `.story-*` and `.look-v2` at the end of `styles.css`. App messages (`.notice`) show as a toast at the bottom of the window.
- **Films > Storyboard** (scenes first since 0.6.68). Under the film name and its one-line description is one sticky toolbar: search, filter chips, the character picker (`details.cast-pick`; since 0.6.91 a chosen character's pill has a × back to Everyone) and the clip count. Make it overnight, Next steps, Finish the film and Made with are in the **Make and finish** bar (`details.board-panels`), closed by default and remembered; its summary shows the next step or what is running. Then the scenes. Since 0.6.70 a slim **Re-make list** bar (`RemakeList`, closed by default) sits above Make and finish when any shot needs making again: the count, the first reason and Re-make all; open, each shot with what (frames and video, or video) and why, then Check the plan. Made with has a Picture size pick list (Best 1536, Fast 1024). Since 0.6.72 Make it overnight asks first (what it will do, the PC time, what to leave alone; Start the night or Cancel), and while it runs shows Pause or Carry on and Stop (asked once), in its card and on the folded Make and finish bar. The shot drawer lists each frame's picture check, the re-make reason, the plan problems (Fixed by itself or Check the plan) and How it moves (Normal or Exact motion, with the layout pictures).
- **What Films reads in a film folder** (moved here from the empty Films page in 0.6.61). Shot cards in `01-story/shots`, the film bible (cast and sets), pictures in `03-stills/scenes`, clips in `06-video`, finished shots in `07-edit`, voice choices in `05-voice/voice-picks.json`. A file belongs to a shot when its name starts with the shot's id (`scene-14-1c.png`, `14.1c-v2.png`); a name ending in `-end` is the end frame. Folders starting with `_` are skipped. Marks, notes and clip picks are saved to `flows-board.json` in the film folder; nothing else is changed.
- **Stills folder** (0.6.214, #258): a button in the storyboard's toolbar opens the film's `stills` folder. A picture saved there as a shot number (`1.2.png`, `1.2-end.png`) goes onto that card by itself, with a notice that has Undo. See `docs/desktop-features.md`, The stills watch folder.
- **Workflow tabs** (from 0.6.55). A row of tabs above the name strip, one per open workflow, with a ● when it has unsaved changes, ✕ to close and + for a new workflow. `src/workflow-tabs.mjs` holds the tab rules (create, dirty, blank, find by path, close, save/restore) and `App.jsx` does the switching: the front tab lives in the usual editor state (`name`, `nodes`, `edges`, `history`, `run`…), and `switchTab`/`addTab` store it in `tabs` as a snapshot (`currentSnapshot`) and show the other (`showDocument`). Each tab also keeps `path` (its file, so Save writes straight to it), `folder` and `purpose` from the details form, and `needsDetails`. File → New workflow, Ctrl+N and + call `newWorkflow`, which switches to Steps and opens a tab with the details form (`NewFlowDetails.jsx`: name, what it is for, folder with Choose…; Skip or Esc closes it, **Details** in the name strip reopens it). Open, Open recent, a double-clicked `.flow`, a Make start choice linked to a file and templates go through `openDocument`: a file already open comes to the front, a blank untouched tab is reused, otherwise a new tab opens. Closing a tab with changes asks Save / Don't Save / Cancel (`confirm-close-tab`); closing the last tab leaves a blank one. Tabs can't be switched, and the front tab can't be closed, during a run. With Auto-save on, the tabs are kept in `flows-workflow-tabs` and come back at start; the app's exit question covers every tab with changes and saves them all.
- **Top bar widths (0.6.119).** From 1240 px the logo and File, the workspace tabs and the tools group share one row. From 1240 to 1499 px the workspace tabs are tighter and only the logo icon shows (`.logo-text` hidden). Below 1240 px the workspaces move to a second row, and below 720 px each group gets its own row.
- **Name strip.** The workflow name and its Saved/Unsaved badge sit in a thin strip under the top bar, so the top bar keeps its room. The `main` element is a flex column, with the workflow tabs first, then the name strip and the canvas filling the rest.
- **Palette** (left). The step types from `stepTypes.js`, grouped and searchable, with **⚡ Quick start** above them. Quick start (`QuickStart.jsx`) opens a centred pop-up with one card per kind of work (`QUICK_STARTS` in `examples.js`). It reuses the template gallery's styles and is drawn through a React portal into `.app`. Esc closes it.
- **Templates** (`TemplateGallery.jsx`, Ctrl+T). Every example, grouped by `EXAMPLE_GROUPS`. The gallery is for every user, so it holds only general templates; a person's own film flows live in their project (The Last Light's five moved out in 0.6.96 and are kept as test fixtures in `tests/fixtures/last-light/`).
- **Welcome** (`Welcome.jsx`). Shown once (`flows-welcome-seen`).
- **Canvas.** Drag steps in and connect the dots.
  - Shift+drag selects several steps. Ctrl+D duplicates the selection. Delete removes it.
  - Zoom runs from 5% to 200%. Opening a flow fits it on screen, at up to 100%.
- **Pictures on steps.** Each tile shows up to three thumbnails: what the step made in the last run (picture, or a video's first frame), then any picture named in a detail (such as `still`), then its attached images, with "+N" for more. Local paths load as `file://`. The 🖼 button under the zoom controls hides or shows them (`flows-show-pictures`). Built by `tilePictures` in `MediaPreview.jsx`.
- **Undo and redo** (`history.mjs`) keep 60 snapshots.
- **Run panel** (`RunPanel.jsx`). Shows step status, the approval and Screen forms, and **Variables**, **Log** and **Gallery** tabs. 🐞 Debug runs one step at a time.

## Step details (the Inspector)

The order is chosen so the things people change most come first:

1. Heading with the step's icon and type.
2. **Title** and **Description**. For text steps, the description is the text template.
3. **What this step does** (`ExecutionSettings.jsx`):
   - The **Action** menu lists only actions that fit (`actionsFor`). With one action, it shows a plain line instead of a menu. Review and Output steps hide it.
   - **Generator** groups presets into *On this PC (free)*, *Online services* and *Other*. It lists only presets that fit the step (`presetsFor`) and that are installed and set up in Plugins. A step made from a ready-made generator (recognised by its address, `presetForUrl`) shows plain words instead of the request: the generator's name, that it sends the prompt and which pictures it reads from Details (`detailsUsed`), and the cost estimate. The service, address, method, JSON body and waiting settings stay available, folded at the bottom under **Request details**, for checking or editing. Steps with a custom address show Request details open, as before. It shows a hint when nothing is set up.
   - The HTTP fields are behind **Request details**. **Wait for the result** opens only when it is in use. The cost field shows only for paid services.
   - Run-a-program extras (folder, time limit, result) sit under **More program settings**.
   - **＋ Insert a value…** next to text fields lists only values that exist for this step (`availableValues`). Decision rules use the same list as picklists, including a Screen question's fixed choices.
   - List editors (variables, questions, assignments, outcomes) show a summary per row when there are more than two: the name as the title, and a small grey detail line, such as "Saved as project_file · text". Click a row to edit it.
   - The AI Agent settings cover the goal, the model (only models that are usable here, plus "Another model…"), the built-in tools as checkboxes, and the maximum steps.
4. **More options** (folded): step type, planning status, key/value details (a detail whose value is a picture path or link shows a small preview under it, from `detailPicture`), attached files and step ID.
5. **Delete step.**

## Styling

All styles are in `src/styles.css`. The light theme is the default. Dark mode is a `.dark` class on `.app`, saved in `anythingoflow-theme`.

Every screen also carries `.film-ui`, whose base colours are dark. So a light-mode rule must beat the film skin: write it as `.app.light …` (or `.app.light.film-ui …`) with at least the same specificity, and check new screens in both themes. The block "Theme check 2026-11-04" at the end of `styles.css` holds the fixes from the last full check. To repeat that check, walk each screen with Playwright under `xvfb-run` and compare each text element's colour with its background (WCAG ratio below 3 means it needs a fix).

Dropdowns share one style (`select:not(.insert-value)` at the end of `styles.css`): `appearance: none`, the text-box border and background, and a chevron drawn as an inline SVG, with a lighter chevron in dark mode. Dark rules that use the `background` shorthand reset `background-repeat`, so the dark select rule sets repeat, position and size again.

Panels are narrow, so form fields use `minmax(0, 1fr)` grid columns and `min-width: 0`, which stops long values from pushing outside the panel.


## Shot style (2026-11-01)

Idea from Massless/Chucksi's shot designer (no code copied). `src/shot-style.mjs`: `SHOT_GROUPS` (lens, look, move; move only on video cards), `chosen(text, group)` and `toggleShot(text, group, phrase)`, which swaps the group's phrase in the card text (comma- or sentence-separated). Shown as a collapsible **Shot style** row on image and video cards.

## Editing on the card (2026-11-04)

Naveen wants a normal user to fill in everything a step needs right on its card, simply, with the details one click away. So each card (`StepNode.jsx`) has two tabs: **Fill in** and **Advanced**. A card with nothing to fill in has no tabs, just a small **Advanced** link. A card with nothing to fill in and only Notes behind it (Review, Output, End) stays plain.

`src/card-fields.mjs` decides what goes where, for any flow, from what the step is. `cardFields(data)` returns the boxes; a box with `advanced` goes on the Advanced tab.

| Step | Fill in | Advanced |
|---|---|---|
| Screen | Every question | The message on the form |
| Start, Set a value | Plain values | Values whose name or content looks technical: model, seed, path, folder, url, steps and so on, or a path or web address |
| Make steps (demo), Text, ChatGPT | The prompt or text | ChatGPT model |
| Ask an AI (HTTP) | The prompt inside the request, when it is plain text | Model, address, request, time limit |
| AI agent | The goal | Model, maximum steps |
| Run a program | Nothing | Program, arguments, folder, time limit |
| Repeat for each | Nothing | The list |
| Details on any step | Prompts, pictures, and any detail the step uses, unless its name is technical. Size and length show as buttons | All other details |
| Every step | | Notes (the description) |

Choose a path keeps its rules in Step details, because a rule only makes sense with all its parts together. **Everything else is in Step details**, which stays the full editor.

- **Needed.** A required box with no value says *Needed* in gold. A needed box on the Advanced tab puts a gold dot on the tab. This is only a hint; the run check (`validateExecution`) is unchanged.
- **Boxes stay put.** Where a box sits is worked out when the card appears, so typing a path into a plain box doesn't move it to Advanced in mid-word (`layout` in `StepNode`).
- **The step before.** A prompt that is only `{{input}}` shows as an empty box with the hint "Uses the result of the step before". Typing replaces it, and emptying the box puts `{{input}}` back.
- **Saving.** Edits go through `onCardChange(id, fieldId, value)` from `App.jsx`, which calls `applyCardField`, so display-only data never reaches the saved nodes. A Screen question's answer is saved as its default `value`. Boxes are disabled during a run.
- **Answer boxes.** `FormField.jsx` is one component shared by the Make form and the cards: text, long text, number, choice, picture.
- **Running from Steps.** If the flow's first Screen step has every question filled in on its card, Run doesn't ask again (`cardAnswers`), the same as Make. It still asks if an answer is missing, or if a question lists voice models from this PC. Debug runs, scheduled runs and later Screen steps ask as before.
- **Fit to screen.** A flow loaded while the Make tab is showing is fitted when Steps opens, because the canvas has no size until then. Before, it opened as an empty-looking canvas.

The Make tab is unchanged: it still shows the flow's first form, and later questions appear during the run.

Cards are 240 px wide, up from 220, so flows spaced 280 px apart still have room for their connections.

## Dropping pictures (2026-11-01)

Naveen wants to drop pictures on steps; the Details table is for advanced use. `onDrop` in `App.jsx` attaches files dropped on a `.react-flow__node` to that step's `files` (real path from `desktop.pathForFile`, Electron `webUtils.getPathForFile`). Picture-type steps without a picture show a dashed "Drop a picture here" area (`.step-drop`). `PictureField` accepts a dropped file too.

## Redesigned workflow look and Simple view (2026-11-01)

Naveen found the workflow screen too technical. Two changes, from the mockups he approved:

- **Look:** the workflow page is always dark (`.app.film-ui`, CSS at the end of `styles.css`), like Movie and Studio. Step cards (`StepNode.jsx`) show the step's picture on top (`tilePictures`), a gold run-order number (`orderNumbers` in `App.jsx`), the name and a plain kind ("Make a video") with a coloured dot. The palette lists steps by plain names (`plain`, `plainGroup` in `stepTypes.js`: Ask, Make, Check, Finish, Logic). The inspector shows the name, what it does, prompt-like details (keys matching prompt/idea/text/change/story) and the last picture; everything else is under **Advanced settings**. No emoji in tabs or header buttons; the light/dark toggle is gone.
- **Simple view** (`SimpleView.jsx`, `simple-view.mjs`; layout redesigned in 0.6.66: hero row, numbered stepper, Results empty state; start screen `.start-v2` with compact tinted cards and a recent list): a **Simple** tab next to **Workflow**. The flow's first Screen step (in run order) becomes a numbered form; **Make** runs the flow and that Screen step takes the form's answers instead of popping up (`simpleAnswersRef`, only for runs started there). Later questions still appear. Results list every picture, video and sound the run made, once each: the form step and the pictures it passed on are left out, and copies with the same file name (a ComfyUI `/view` link and the saved file) count as one, keeping the later copy (`simpleResults`, `mediaName`). Screen fields have a new **Picture** type (`PictureField.jsx`: a Windows file picker limited to pictures via `pickFiles('picture')`, a preview, and the path as the answer; used in both the Simple form and the run panel's question form). The choice of view is remembered in `localStorage` (`flows-simple-view`).

## Picture previews zoom (`src/MediaZoom.jsx`, `src/zoom.mjs`, 0.6.81)

Every picture preview in Studio (frames, character and place pictures, stills, layout pictures, results, inputs, Scene studio) opens through `MediaZoom`, so all of them zoom. In the preview the mouse wheel or a touchpad pinch zooms toward the pointer, from fitted to the window up to 8 times that; dragging moves a zoomed picture, and it can't be dragged past its edges; a double-click zooms to 2.5 times at that point, or back to fitted; the header has −, the size (100% is the picture's real pixels), + and Fit, and the keys +, − and 0 do the same. The picture opens fitted inside the window: `fitSize` works out that size from the picture's real pixels and the view (never bigger than real size), on load and when the view changes size, because CSS `max-height` doesn't limit a picture inside a grid cell (0.6.83). The math is in `zoom.mjs` (`fitSize`, `zoomAt`, `clampPan`), tested in `tests/zoom.test.mjs`. The wheel listener is added by hand with `passive: false`, because React's is passive and the page would scroll. Videos open as before, without zoom.

## Hints and the + button

Empty boxes show a grey `placeholder` hint from `src/hints.mjs`: `stepHint(stepType)` on cards and `fieldHint(field)` for Screen fields (a field's own `hint` wins, then name/label matching). Picture and video cards show a gold + (`.step-add`) that calls `data.onAddPicture(id)`, which opens the picture picker and appends to the step's `files`.

## ComfyUI auto-start

Before a run, `ensureComfy` (`src/comfy-start.mjs`) checks whether any program step mentions ComfyUI or `:8188`. If so and the saved ComfyUI tool (Plugins → On this PC) isn't answering, it starts it and waits (up to 3 minutes), showing "Starting ComfyUI…". If it can't start, the run stops with a plain message.

## Idea to shots template

`examples/idea-to-shots.flow.json` (Templates → Make a film) chains three Ollama calls: a plan from the idea, reference-sheet prompts for characters and places, then a shot list with picture and video prompts per beat. Two review steps let the user check the plan and the shots. Pick a bigger local model in each step for better writing.

## Make tab and start screen

The Make tab (simple view, on by default; `flows-simple-view` = `off` turns it off) opens on "What do you want to make?" (`StartScreen`, `START_CHOICES` in `src/SimpleView.jsx`). A choice loads that template and shows its form; `simpleStart` in `App.jsx` tracks the screen, and loading any flow clears it. The form comes from the first Screen step, or from the first "Your text" input step (one long box; the typed text replaces the step's text for that run). A **← Back** button (`.simple-back`) at the top of the Make form returns to the start screen (during a run it asks to press Stop first), and clicking the Make tab while on Make does the same. Movie and Studio have the same **← Back** (`.page-back`) before their title. The top bar has Make, Steps, Movie and Studio; everything else is in the More menu (`.more-menu`).

Start choices can be linked to the user's own `.flow` file (`flows-start-links` in localStorage; IPC `pick-flow` and `open-flow-path`, which only reads `.flow` files). Choices with `sample: true` use Demo steps until linked.

## Motion

Start screen cards rise in one by one, the Make button gets a light sweep on hover and results fade in; all inside `@media (prefers-reduced-motion: no-preference)` in `src/styles.css`.

Neighbouring picture questions on the Make form are grouped (`groupFields`) into one row of compact boxes (`.simple-pic-row`).

## Edit tab (2026-11-02)

**Image** and **Video** are tabs in Films (`FilmTabs.jsx`, from 0.6.50; before that they were in the top bar). They open *Change a picture* (`PictureEditor.jsx`), a full page over Films that shows the same Films tab row and the usual ← Back button. Another Films tab closes it and opens that tab (`flows-film-tab` event). The Make page's picture and video choices open it the same way. The top bar keeps Make, Steps, Films and Studio. Before a picture is chosen, it shows one drop box with **Choose a picture** and **Start from words instead**. After that it has, top to bottom: the picture (with a "Making it…" pill top left, a **Change picture** button top right and a "Trying: …" pill bottom left), the prompt box with the microphone and **Change it**, a row with Speed (Fast draft / Good), **Change as I type** and **Final quality** plus the last time taken, any message, and the versions as thumbnails. Enter keeps a change, and Shift+Enter adds a new line. The chat panel's message box works the same way (Enter sends). In both, Enter does nothing while an input method is still composing (Hindi, Telugu, Chinese and so on), so picking a word never sends a half-typed message (`src/enter-key.mjs`, #144). Styles are the `.pe-*` rules at the end of `styles.css`, on the dark `film-dark` colours.

If a page throws while drawing, `Crashed` in `src/main.jsx` shows what broke (the first lines of the error) and a Reload Studio button, instead of a blank window (0.6.73).

The desktop app starts on **Make** (since 0.6.74; before, it started on Films > Storyboard). Films opens by itself only when Windows starts Studio to carry on a night's run.

## Film loading (0.6.99)
Existing films show Opening your film while loading instead of the new-film form. Superseded reads cannot replace newer results. Storyboard scene grouping uses one pass over shots instead of scanning all shots for each scene.

## 0.6.100
Keep the loaded film mounted when changing film tabs or hiding the Films workspace. Returning from Edit or Music retains storyboard state. Browser regression covers Progress to Edit to Story without another storyboard read.

## 0.6.101
Retain script drafts, writing status and pending story work by film root or new-film project while changing tabs. Active writing no longer uses the Start a new film heading. Browser regression completes an Ollama response while Progress is open and recovers the script on return.

## 0.6.102
Removing an existing character picture saves immediately and refreshes the character card while keeping its details open. The original media file remains on disk.

## 0.6.103 — Film draft protection and side panels (2026-11-08)

Film-writing drafts now support optional local recovery, explicit Save draft on this device, and close-warning dirty/running tracking. Restored jobs remain stopped. Storage errors are shown and damaged recovery is preserved. Chat hides the shot drawer without discarding its edits and restores it when closed. Model discovery tolerates an unavailable desktop bridge. Crash guidance no longer guarantees that unsaved work is safe. New regression tests reproduce and verify reload recovery, panel visibility, and close-state wiring. Legacy browser checks for retired navigation remain under audit.

## 0.6.105 — 3D Studio name

Renamed the user-facing Scene Studio workspace to 3D Studio, including the toolbar, shot-layout guidance, in-app guide, and README. Existing scene files and internal identifiers remain compatible.


In 3D Studio, select a shot under the preview and edit framing and movement in the inspector. The preview uses current Blender frames or a storyboard sketch.


Use Base to select a prop and click its floor position. Use 3D View to orbit the blockout and Shot Preview to check the sketch or rendered Blender frame. Imported GLBs appear as placement markers in the live blockout.


### 3D Studio motion workspace — 2026-11-09
Base and 3D views now provide play/pause, time scrubbing and actor movement paths for the selected shot. Selecting a shot keeps the current view. Movement and duration controls sit beside the stage with Blender motion preview and video handoff actions. This is a linear blocking preview, not skeletal tracking or the final camera render; imported body animation is reviewed in Blender output. Playback stops when hidden.


### 3D production readiness — 2026-11-09
Added a collapsible workflow guide distinguishing working asset/blocking/render controls from unconnected MoGe, Kimodo/Godot, depth and Wan integrations. Corrected the workspace duration maximum to 10 seconds to match scene-plan validation.


### Poly Haven model catalog — 2026-11-09
3D Studio can fetch and search the public Poly Haven model catalog using the polyhaven-models IPC. Asset links open Poly Haven; users download GLB files and import them manually. Network errors are reported and the catalog credits Poly Haven.


### Poly Haven plugin — 2026-11-09
Poly Haven is registered as a keyless online plugin. Install and enable it before loading the model catalog; uninstalling or disabling blocks catalog requests. Models are downloaded and imported manually.


### Poly Haven previews — 2026-11-09
The model catalog displays thumbnail cards linking to Poly Haven. Download and import are manual; direct asset downloads are not yet implemented.


### Editable video prompts — 2026-11-09
Shots can create and edit a structured subject/action/setting/camera/light/style/sound prompt. It is saved in scene plans and included in workflow and Blender motion handoffs; sound is an editing note, not generated audio.


### Films shot prompt starter — 2026-11-09
In shot details edit mode, an empty video prompt can be started from the current shot and scene fields, then reviewed and saved. Existing prompts are not replaced. The existing generation prompt builder still adds film context.


### Interactive 3D viewport — 2026-11-09
3D View uses a WebGL orbit camera, displays simple props and attempts to load GLB geometry, and allows selecting props. Placement remains in Base view or coordinates. Actual desktop GLB loading and large scenes need visual verification.


### 3D placement tools — 2026-11-09
The 3D view provides box, wall and GLB import actions and a move-selected tool: select a prop and click the ground. Position persists through scene plan coordinates. Desktop interaction and large GLB loading require visual verification.


### 3D scene navigation — 2026-11-09
Added forward/back/left/right/up/down and reset controls, retained orbit and pan, and preserve the camera view when scene controls rebuild the viewport. Large imported sets remain single props; visual desktop testing is needed.


### 3D workspace layout — 2026-11-09
Grouped navigation in a collapsible control, labelled the add tools and shot strip, improved selection feedback and adjusted narrow layouts. Visual desktop verification is still needed.


### Characters in 3D view — 2026-11-09
The interactive 3D view loads assigned character GLBs, or displays simple stand-ins when no model is assigned or loading fails. Their positions match the existing renderer defaults. Live character animation and independent placement are not implemented.


### Dual staging preview — 2026-11-09
Added an approximate simultaneous shot-camera view, visible camera frustum and shot-time scrubber, with on-screen navigation icons. This is a blocking approximation; it does not reproduce Blender camera interpolation, skeletal animation or reference-video synchronization. Desktop visual verification remains required.


### Natural-looking shot guidance — 2026-11-09
Films and 3D Studio prompt editors suggest specific lighting, camera/action and restrained atmospheric details. Existing fields are reused; no generation settings or automatic effects are added. Results have not been compared on a model.

## 0.6.152 — Storyboard undo and no false "not saved" bar (2026-11-14)

- **Undo and redo on the Films storyboard (#132).** Two buttons in the board bar (**Undo edit**, **Redo edit**, with what they will undo in the tooltip) and Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) take back card edits: a shot's text and title, moving a shot or scene, adding or removing one, and board settings. Pictures and clips on disk are never touched. In a text field, Ctrl+Z stays the field's own undo (`typingIn`). The history is kept by the main side per film (`createBoardUndo` in `src/board-undo.mjs`, IPC `film-board-undo` and `film-board-undo-state`) and is emptied when another film opens. Only changes the page sends with `{ undoable: true }` are kept (`saveDetails`, the shot drawer's details and scene, moving a shot). Undo takes its step inside the details write queue, so an edit still being written is the one undone, and a note or mark waiting for its save is written first (`flushNotes`), and each is kept as the places in the details file it changed (`diffJson`), so undo puts the old values back into the file as it is now (`patchFilmDetails` in `electron/film-board.mjs`, through the same write queue): frames, checks and takes a run wrote meanwhile stay. Tests: `tests/board-undo.test.mjs`, `tests/ui/film-undo.spec.mjs`.
- **No false "Film draft changes · not saved" bar (#131).** Opening the Films page picks a writer by itself, and that counted as an edit. `filmSession.preset` sets a value Studio fills in by itself without making a clean session dirty; a real edit still shows the bar and saving clears it. Tests: `tests/film-session.test.mjs`, `tests/ui/film-not-saved.spec.mjs`.

