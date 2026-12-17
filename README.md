# AnythingO Studio

**Local-first AI filmmaking, 3D pre-visualization, timeline video editing, sound design, and visual workflow studio** — built with Electron, React, Three.js, and React Flow.

Licensed under **Apache-2.0**. Runs 100% locally with **zero telemetry** and **no mandatory cloud account**.

---

## Core Workspaces
- **Films & Storyboard:** Script-to-shot planning, character/location art bibles, per-shot model selection (local ComfyUI or bring-your-own-key online APIs), automated frame/cut audits (`film_audit`), and unattended overnight rendering with spend caps.
- **3D Studio:** Real-time Three.js viewport + Blender 5.x sync for camera curves, actor paths, procedural sets, lighting, weather, crowds, and Z-depth / motion guide exports.
- **Editor (Studio Cut):** Multi-track timeline editor with frame-accurate `flows-media://` scrubbing, dissolves, color grading & `.cube` LUTs, keyframed speed ramps, animated titles/captions, MotionKit overlays, flash-safety checks, and MP4 export.
- **Sound Studio:** Film score cues, narration & dialogue timing, multilingual sync, and mixing.
- **Visual Workflows:** Drag-and-drop node canvas (Start, Screen, Assignment, Decision, Loop, HTTP API, Local Script, Review/Approve, Output) with step-by-step debugger and offline examples.
- **MCP Agent Bridge:** Built-in Model Context Protocol (MCP) server (`integrations/agent-plugin/`) exposing 70+ structured tools (including atomic `studio_batch`) so AI coding/directing assistants can drive Storyboard, 3D Studio, Sound, and Cut Editor directly.

---

## Quick Start

### Prerequisites
- **Node.js 22+**
- **FFmpeg & FFprobe** on your system `PATH` (or run `npm run setup:media` to install them locally into `.tools/`).
  > *Note: Public Apache-2.0 installers do not bundle GPL FFmpeg binaries — Studio uses your system FFmpeg or `.tools/` copy.*
- **Optional local engines:** [ComfyUI](https://comfy.org/download/) (local image/video generation), [Ollama](https://ollama.com/download) (local LLMs), and [Blender](https://www.blender.org/download/) (3D rendering & physics).

### Run From Source
```bash
npm ci
npm test           # Run the Node.js unit & integration test suite
npm run build      # Build the Vite frontend bundle
npm start          # Build and launch AnythingO Studio
```

### Build Desktop Packages
```bash
npm run dist:installer   # Windows NSIS installer
npm run dist:win         # NSIS + portable + zip
```

---

## Bring Your Own Keys & Local Models
- **Local by default:** Works completely offline with local ComfyUI, Ollama, and Blender.
- **Encrypted BYOK:** API keys for online providers (OpenAI, Claude, Gemini, fal, ElevenLabs, Sarvam, OpenRouter, Groq, DeepSeek, etc.) are stored locally with OS-level encryption (Electron `safeStorage`) and only ever sent to each provider's official HTTPS host.
- **Optional spend cap:** Set a user-estimated USD cap in **Plugins** before running remote jobs.
- **No hardcoded cloud backend:** Open-source builds ship with hosted accounts and remote catalog fetches disabled by default (`ANYTHINGO_CATALOG_URL` and `ANYTHINGO_MODEL_LIST_URL` are optional environment variables for self-hosted deployments).

---

## Documentation & Community
- Roadmap & "Help Wanted" tasks: [ROADMAP.md](ROADMAP.md)
- Developer & architecture docs: [docs/README.md](docs/README.md)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Third-party licenses & attributions: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security policy: [SECURITY.md](SECURITY.md)

## License
Copyright 2026 AnythingO / Naveen Chinni. Licensed under the [Apache License 2.0](LICENSE).
