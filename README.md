# AnythingO Studio

**Local-first AI filmmaking, 3D pre-visualization, timeline video editing, sound design, and visual workflow studio** — built with Electron, React, Three.js, and React Flow.

Licensed under **Apache-2.0**. Built and tested daily on one home **RTX 4070 (12 GB VRAM / 32 GB RAM)** with **zero telemetry** and **no mandatory cloud account**.

---

## Demo Videos

### Full Studio Walkthrough & Open-Source Reveal (2m 13s)

https://github.com/user-attachments/assets/4a58a8b5-2446-4e34-80c3-eb0501950fb7

### Example Film Output — *The Broken Lantern* (17-Shot Short, 50s)

https://github.com/user-attachments/assets/53ed353e-b328-4207-a4cc-b98bd72859ae

*Built inside AnythingO Studio from the locked character sheets, location art bible, and 22 approved Start/End keyframes included in [`examples/the-broken-lantern/`](examples/the-broken-lantern/). Local motion clips in this demo were rendered with MiniMax H3 (note: MiniMax H3's Community License has regional restrictions in the US/UK/EU/KR; AnythingO Studio itself is Apache-2.0 and defaults to Apache-2.0 **Wan 2.2** for globally unrestricted local rendering).*

---

## Included Example Film Project: *The Broken Lantern*

We solved AI video character & world drift using a **3-step locked workflow** inside AnythingO Studio, and we included the full **17-shot project** right inside this repo at [`examples/the-broken-lantern/`](examples/the-broken-lantern/) so you can open it immediately:

1. **Lock the Cast & World Art Bible first** (turnaround sheets, expression sheets, location sheets, and `brain/brain.json` continuity rules).
2. **Approve every 2–4s Start/End keyframe** as a playable Cut Editor animatic before spending GPU time on video.
3. **Drive everything via MCP agents (`studio_batch`) & render locally overnight** (`Make It Overnight`) with Start/End frame locking, last-frame chaining, automatic VRAM cleanup, and `film_audit` checks.

| Sky — Turnaround Sheet | Sky — Expression Sheet | Old Whale | Lost Boy | Sea Cliff Set |
| :---: | :---: | :---: | :---: | :---: |
| ![Sky sheet](examples/the-broken-lantern/02-look/cast-sky-sheet.jpg) | ![Sky expressions](examples/the-broken-lantern/02-look/cast-sky-expressions.jpg) | ![Old Whale](examples/the-broken-lantern/02-look/cast-old-whale.jpg) | ![Lost Boy](examples/the-broken-lantern/02-look/cast-lost-boy-sheet.jpg) | ![Cliff set](examples/the-broken-lantern/02-look/place-cliff.jpg) |

**Read the full step-by-step case study, keyframe gallery, MCP agent workflow, and open-it-yourself instructions:**
-> [**`examples/the-broken-lantern/README.md`**](examples/the-broken-lantern/README.md)

---

## Core Workspaces
- **Films & Storyboard:** Script-to-shot planning, character/location art bibles, Film Brain continuity rules (`brain.json`), per-shot model selection (local ComfyUI or bring-your-own-key APIs), automated frame/cut audits (`film_audit`), and unattended **Make It Overnight** rendering with VRAM management and spend caps.
- **3D Studio:** Real-time Three.js viewport + **Blender 5.x** sync for camera curves, actor paths, procedural sets, lighting, weather, crowds, and Z-depth / motion guide exports.
- **Editor (Studio Cut):** Multi-track timeline editor with frame-accurate `flows-media://` scrubbing, dissolves, color grading & `.cube` LUTs, keyframed speed ramps, animated titles/captions, MotionKit overlays, flash-safety checks, and MP4 export.
- **Sound Studio:** Film score cues, local voice design & dialogue timing, multilingual sync, and mixing.
- **Visual Workflows:** Drag-and-drop node canvas (Start, Screen, Assignment, Decision, Loop, HTTP API, Local Script, Review/Approve, Output) with step-by-step debugger and offline examples.
- **70+ MCP Agent Tools:** Built-in Model Context Protocol (MCP) server (`integrations/agent-plugin/`) exposing 70+ structured tools (including atomic `studio_batch`) — **works with Claude, ChatGPT, and Gemini** so AI assistants can drive Storyboard, 3D Studio, Sound, and Cut Editor directly.

---

## Local Stack & Hardware
AnythingO Studio is built to run **100% locally** on consumer GPUs (tested daily on **RTX 4070 12 GB VRAM / 32 GB RAM**):
- **Images / Keyframes:** Local [ComfyUI](https://comfy.org/download/) + Apache-2.0 **Qwen-Image 2512** (or bring your own OpenAI / Gemini / fal API key)
- **Video Generation:** Local ComfyUI + Apache-2.0 **Wan 2.2** (Start/End frame locking & last-frame chaining)
- **Voice & Narration:** Local Apache-2.0 **VoxCPM2** (48 kHz native)
- **Local LLMs:** [Ollama](https://ollama.com/download)
- **3D Blocking & Rendering:** Built-in Three.js + [Blender 5](https://www.blender.org/download/)

---

## Quick Start

### Prerequisites
- **Node.js 22+**
- **FFmpeg & FFprobe** on your system `PATH` (or run `npm run setup:media` to install them locally into `.tools/`).
  > *Note: Public Apache-2.0 installers do not bundle GPL FFmpeg binaries — Studio uses your system FFmpeg or `.tools/` copy.*
- **Optional local engines:** [ComfyUI](https://comfy.org/download/), [Ollama](https://ollama.com/download), and [Blender](https://www.blender.org/download/).

### Run From Source
```bash
git clone https://github.com/ChinniNaveen/AnythingO-Studio.git
cd AnythingO-Studio
npm ci
npm test           # Run the Node.js unit & integration test suite
npm run build      # Build the Vite frontend bundle
npm start          # Build and launch AnythingO Studio
```

Then open **`examples/the-broken-lantern`** from **Films -> Open Film Folder** to explore a complete 17-shot film project immediately.

### Build Desktop Packages
```bash
npm run dist:installer   # Windows NSIS installer
npm run dist:win         # NSIS + portable + zip
```

---

## Bring Your Own Keys & Privacy
- **Local by default:** Works completely offline with local ComfyUI, Ollama, and Blender.
- **Encrypted BYOK:** API keys for online providers (OpenAI, Claude, Gemini, fal, ElevenLabs, Sarvam, OpenRouter, Groq, DeepSeek, etc.) are stored locally with OS-level encryption (Electron `safeStorage`) and only ever sent to each provider's official HTTPS host.
- **Optional spend cap:** Set a user-estimated USD cap in **Plugins** before running remote jobs.
- **No hardcoded cloud backend:** Open-source builds ship with hosted accounts and remote catalog fetches disabled by default (`ANYTHINGO_CATALOG_URL` and `ANYTHINGO_MODEL_LIST_URL` are optional environment variables for self-hosted deployments).

---

## Help Us Grow Together
We open-sourced AnythingO Studio under **Apache-2.0** so indie filmmakers, 3D artists, musicians, and developers can build together without subscription lock-in. Contributions are welcome right now in:
1. **macOS & Linux packaging and testing** (tested daily on Windows + RTX 4070 so far)
2. **New Apache-2.0 / MIT local model packs** for ComfyUI and Ollama
3. **Creator workflow templates** (Shorts, product ads, music videos, 3D sets)
4. **MotionKit overlays, UI polish, docs, and bug reports**

See [ROADMAP.md](ROADMAP.md) and [CONTRIBUTING.md](CONTRIBUTING.md) to jump in!

---

## Documentation & Community
- Example Film & Consistency Playbook: [examples/the-broken-lantern/README.md](examples/the-broken-lantern/README.md)
- Roadmap & "Help Wanted" tasks: [ROADMAP.md](ROADMAP.md)
- Developer & architecture docs: [docs/README.md](docs/README.md)
- Changelog: [CHANGELOG.md](CHANGELOG.md)
- Third-party licenses & attributions: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md)
- Security policy: [SECURITY.md](SECURITY.md)

## License
Copyright 2026 AnythingO / Naveen Chinni. Licensed under the [Apache License 2.0](LICENSE).
