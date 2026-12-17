# Flows technical documentation

These pages describe how Flows is built: for whoever changes the code next. They cover the app as it is on `main`. The user guide is the top-level [README](../README.md), and the in-app Help page (F1).

| Page | What it covers |
|---|---|
| [Architecture](architecture.md) | Processes, folders, how the screen, the engine and the desktop side talk, where data is stored |
| [Folders](folders.md) | Every folder and file Studio writes: settings, Documents, a film's folder, models; what is safe to delete; how Remove works |
| [Model add-ons](models.md) | How a local model is described (one add-on each), the safety check on what an add-on may download, and "Recommended for this computer" |
| [Workflow engine](workflow-engine.md) | The workflow file format, step types, actions, templates, run order, loops, decisions and the AI Agent step |
| [Desktop features](desktop-features.md) | HTTP requests, running programs, plugins and keys, ChatGPT and Google accounts, schedules, Scene studio, Movie editor, the film pipeline |
| [User interface](user-interface.md) | The screen layout, the main components and the Step details panel |
| [Development](development.md) | Setup, build, tests, releasing and installing on Naveen's PC, branch and PR rules, how to add things |
| [Guide: Flows and ComfyUI](guides/flows-and-comfyui.md) | User and technical guide for Naveen's picture flows: using them, adding Qwen models, common problems, how refs-to-picture and its ComfyUI graph work |
| [Guide: 3D Studio production](guides/3d-studio-production.md) | Current 3D-to-video flow, tested work and integration gaps |
| [Guide: Film Sound](guides/film-sound.md) | Imported cues, dialogue review, synchronized picture review and editable handoff |
| [Guide: Studio Cut](guides/studio-cut.md) | Studio's own editor timeline: the .cut.json file, edit commands, cut_* agent tools, export and frame preview |
| [Multi-Language & Code-Drawn Shorts](multilang-and-code-shorts.md) | Multi-language audio track builder (Phases 1–3), code-drawn Short runner with approval gates, under-narration score preset, and MCP tools |
| [Guide: Motion Shorts](guides/motion-short.md) | Videos drawn in code from an idea: what the writer is told, how a broken page is fixed once, which writer to use |
| [Checks](checks/2026-11-04-theme-and-ui-check.md) | The full light/dark and UI check of 2026-11-04: what was tested, bugs fixed and UI suggestions still open |
| [Agent pipeline](agent-pipeline.md) | How an issue becomes a merged change: issue template, the `ship-issue` skill, the guard hook and the Verify check |
| [Development history](history.md) | What was built, when, and why: every pull request so far |

## Keeping these pages up to date

Every change to Flows updates these pages in the same pull request:

- A new or changed feature goes into the page that covers it.
- Each merged pull request adds a line to [history.md](history.md) and to the [CHANGELOG](../CHANGELOG.md).
- A new IPC channel goes into the table in [architecture.md](architecture.md).
- A new step type, action or config key goes into [workflow-engine.md](workflow-engine.md).
