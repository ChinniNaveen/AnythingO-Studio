# AnythingO Studio Open-Source Roadmap ("Help Wanted")

AnythingO Studio (`v0.6.297`, Apache-2.0) is battle-tested daily on **Windows (NVIDIA 12 GB GPU / 32 GB RAM)** with **1,893+ passing automated tests**.

We open-sourced Studio so creators, filmmakers, musicians, and developers can build a local-first creative suite that **everyone owns and benefits from**. Below are the highest-impact places you can jump in right now!

---

## Priority 1 — Cross-Platform Support (High Impact)
- [ ] **macOS (Apple Silicon M1–M5) Packaging & Smoke Tests:** Add `electron-builder` macOS config (`.dmg` / `.zip`), verify local Ollama + BYOK + Blender + Cut Editor + 3D Studio on macOS, and document Metal/GGUF limits cleanly.
- [ ] **Linux (`.AppImage` / `.deb`) Packaging & CI:** Verify Linux desktop builds, file associations, and `ffmpeg` PATH detection on Ubuntu/Fedora/Arch.
- [ ] **In-App FFmpeg Setup Assistant:** When `ffmpeg`/`ffprobe` is missing on a fresh install, display a guided modal offering system-PATH detection or one-command `npm run setup:media` instructions.

## Priority 2 — Local Models & Creator Adapters
- [ ] **New Commercial-Safe Local Model Packs:** Add clean data-driven entries in `src/model-addons.mjs` for Apache-2.0 / MIT image, video, TTS, and audio models (with real VRAM/RAM measurements before marking "Recommended").
- [ ] **AMD ROCm & Apple Silicon Fit Profiles:** Expand `src/pc-check.mjs` hardware detection and verified VRAM fit tables beyond NVIDIA cards.
- [ ] **Additional BYOK Providers:** Expand `src/plugin-catalog.json` with new OpenAI-compatible, image, video, and voice APIs.

## Priority 3 — Creator Templates & Ecosystem
- [ ] **Ready-to-Run Workflow Templates (`examples/`):** Share `.flow.json` templates for YouTube Shorts, product ads, music-video visualizers, podcast/voiceover pipelines, and 3D camera previz.
- [ ] **MotionKit Overlays & Shaders (`vendor/motion-kit/`):** Add new MIT-licensed animated captions, lower-thirds, kinetic typography, and WebGL2 GLSL overlays.
- [ ] **MCP Agent Playbooks (`integrations/agent-plugin/`):** Document and test clean workflows driving Studio's 70+ MCP tools from Claude, ChatGPT/Codex, Gemini, Cursor, and open-source local agents.

## Priority 4 — Polish & Good First Issues
- [ ] **UI / Accessibility Audits:** Keyboard navigation, screen-reader labels, and narrow-window layout checks across all 5 artistic themes (Dark & Light).
- [ ] **Localization (i18n):** Multi-language UI strings for global indie creators.
- [ ] **Documentation & Tutorials:** Step-by-step video/written guides for 3D Studio, Studio Cut, and Sound Studio.

---

## How to Claim a Task
1. Open an issue (or comment on an existing one) describing what you want to work on.
2. Read [CONTRIBUTING.md](CONTRIBUTING.md) and run `npm test` locally.
3. Keep PRs focused, local-first, privacy-respecting (zero telemetry), and covered by tests under `tests/`.
