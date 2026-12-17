# Example Project: *The Broken Lantern* (17-Shot Film & Consistency Playbook)

**A complete, open-ready AnythingO Studio film project** you can open right inside the app to inspect locked character turnaround sheets, expression sheets, location art bibles, 22 approved Start/End keyframes, canonical Film Brain rules (`brain/brain.json`), a 17-shot storyboard, and a playable 48.1-second animatic timeline with original score.

> **Why this project is included:** The #1 reason AI filmmaking breaks down is **character and world drift** — faces morph, outfits change, hands break, and lighting shifts between cuts. This folder shows the exact workflow we used inside AnythingO Studio on one home **RTX 4070 (12 GB VRAM / 32 GB RAM)** to keep three characters, one glowing prop, and a foggy sea cliff locked across all **17 shots**.

---

## Finished Short Film Output (50s, 17 Shots)

https://github.com/user-attachments/assets/53ed353e-b328-4207-a4cc-b98bd72859ae

*Animated from the exact Art Bible sheets and 22 Start/End keyframes in this folder (demo motion clips rendered locally with MiniMax H3; this example project defaults to Apache-2.0 **Wan 2.2** so anyone worldwide can re-render locally without regional model restrictions).*

---

## Open This Project in AnythingO Studio (30 Seconds)

1. Launch AnythingO Studio (`npm start` from the repository root).
2. Go to **Films** -> **Open Film Folder** and select:
   ```text
   examples/the-broken-lantern
   ```
3. Explore every stage already populated for you:
   - **Cast & Places:** View Sky's turnaround sheet, expression sheet, Old Whale, Lost Boy, and the Cliff location sheet.
   - **Storyboard (17 shots):** Inspect every shot's `action`, `camera`, `lighting`, `physics`, `mustKeep`, `neverShow`, dialogue, and approved Start/End keyframes (`1.1` through `1.17`).
   - **Film Brain (`brain/brain.json`):** See the 8 locked continuity rules injected into prompts and audits.
   - **Editor (Studio Cut):** Open `07-export/The-Broken-Lantern-Animatic.cut.json` and press **Play** to watch the timed 48.1-second animatic with dissolves, titles, dialogue captions, and original score (`05-music/lantern-score.mp3`).
   - **Animate locally on your GPU:** With local [ComfyUI](https://comfy.org/download/) + Apache-2.0 **Wan 2.2** configured, click **Make It Overnight** to render video clips directly from these locked Start/End keyframes.

---

## 1. The Locked Art Bible (Cast Sheets & World)

Before generating a single storyboard frame or video clip, we locked every visual element in `02-look/` and recorded exact physical descriptors in [`brain/brain.json`](brain/brain.json).

### Character Turnaround & Expression Sheets

| Sky — Turnaround Sheet (`02-look/cast-sky-sheet.jpg`) | Sky — Expression Sheet (`02-look/cast-sky-expressions.jpg`) |
| :---: | :---: |
| ![Sky turnaround sheet](02-look/cast-sky-sheet.jpg) | ![Sky expression sheet](02-look/cast-sky-expressions.jpg) |

| Old Whale — Character Sheet (`02-look/cast-old-whale.jpg`) | Lost Boy — Character Sheet (`02-look/cast-lost-boy-sheet.jpg`) |
| :---: | :---: |
| ![Old Whale character sheet](02-look/cast-old-whale.jpg) | ![Lost Boy character sheet](02-look/cast-lost-boy-sheet.jpg) |

### World / Location Lock

| Foggy Moonlit Sea Cliff (`02-look/place-cliff.jpg`) |
| :---: |
| ![Sea cliff location sheet](02-look/place-cliff.jpg) |

### Canonical Continuity Rules (`brain/brain.json`)
Every character, prop, and rule lives in `brain/brain.json` so both human directors and MCP agents never drift:
- **SKY:** 8-year-old girl, round face, warm light-brown skin, freckles, big dark brown eyes, long wavy dark brown hair in one loose side braid, cream knee-length short-sleeved cotton dress with small gold star prints, frayed long red scarf, brown laced ankle boots.
- **OLD WHALE:** Huge ancient whale made of night sky, translucent deep-indigo body full of tiny stars, glowing gold lines and star dust pouring off its fins, one large wise golden eye.
- **BOY:** ~8-year-old boy, messy thick dark curls, worn bright yellow hooded raincoat over grey shirt, rolled blue denim shorts.
- **LANTERN (State-Tracked Prop):** Antique brass hand lantern with ring handle and glass sides — **intact in Shot 1.1**, then **fractured with a glowing molten-gold star crack from Shot 1.2 onward**.

---

## 2. Keyframe-First Continuity Proof (Start -> End Locks)

Never gamble raw text-to-video across 17 cuts. Every 2–4 second shot is locked as an approved keyframe first (and **both Start + End keyframes** whenever major geometry or lighting transforms).

### Act 1 — Intact Lantern -> Crack -> Meeting the Whale

| Shot 1.1: Cliff Establish (Intact) | Shot 1.2: Lantern Cracks on Rock | Shot 1.3: Shocked Reaction | Shot 1.5: Star Whale Rises |
| :---: | :---: | :---: | :---: |
| ![Shot 1.1](03-stills/scenes/scene-01/1.1-01a-cliff-establishing.jpg) | ![Shot 1.2](03-stills/scenes/scene-01/1.2-01b-lantern-cracks-rock.jpg) | ![Shot 1.3](03-stills/scenes/scene-01/1.3-01c-lantern-cracks-reaction.jpg) | ![Shot 1.5](03-stills/scenes/scene-01/1.5-s3-whale-rises.jpg) |

### Act 2 — Start & End Frame Locking (Zero Drift on Complex Motion)

When a shot transforms a scene — drawing a star bridge across the sky (`1.11`), revealing the whale's eye opening (`1.15`), or zooming smoothly into the kintsugi bowl (`1.16`) — we lock **both the first frame and last frame** before animating between them:

| Shot 1.11 Start (`star-path-start`) | Shot 1.11 End (`star-path-end`) | Shot 1.15 Start (`whale-eye-start`) | Shot 1.15 End (`whale-eye-end`) |
| :---: | :---: | :---: | :---: |
| ![Shot 1.11 Start](03-stills/scenes/scene-01/1.11-s9-star-path-start.jpg) | ![Shot 1.11 End](03-stills/scenes/scene-01/1.11-s9-star-path-end.jpg) | ![Shot 1.15 Start](03-stills/scenes/scene-01/1.15-s14-sky-whale-eye-start.jpg) | ![Shot 1.15 End](03-stills/scenes/scene-01/1.15-s14-sky-whale-eye-end.jpg) |

### Act 3 — Lost Boy Rescued -> Kintsugi Theme -> Payoff Wide

| Shot 1.12: Boy in Fog | Shot 1.14: Boy Ashore Waving | Shot 1.16: Kintsugi Bowl | Shot 1.17: Final Cove Payoff |
| :---: | :---: | :---: | :---: |
| ![Shot 1.12](03-stills/scenes/scene-01/1.12-s10-boy-fog-medium.jpg) | ![Shot 1.14](03-stills/scenes/scene-01/1.14-s13-boy-wave-end.jpg) | ![Shot 1.16](03-stills/scenes/scene-01/1.16-s12-kintsugi-bowl-end.jpg) | ![Shot 1.17](03-stills/scenes/scene-01/1.17-s15-payoff-wide-end.jpg) |

---

## 3. How We Built It (Step-by-Step Consistency Workflow)

### Step 1: Lock the Cast, World & Rules First
1. Create a film in AnythingO Studio (`9:16` tall or `16:9` widescreen).
2. Generate character turnaround + expression sheets and location reference art (locally with Apache-2.0 **Qwen-Image 2512** via ComfyUI, or via BYOK GPT Image).
3. Attach them to every character and location (`set_character_sheet`, `set_place_picture`) and store exact wardrobe/prop invariants in `brain/brain.json`.

### Step 2: Approve Every Keyframe as an Animatic Before Rendering Video
1. Break the script into **short 1.8s–3.6s beats** (`script.md` & `flows-storyboard.json`). Short shots dramatically reduce temporal drift.
2. Generate every shot's Start frame (and End frame for transformations) anchored to the locked character/location sheets.
3. **Audit every still ruthlessly before video:**
   - Count fingers and verify left/right hand orientation (in production, we caught and redrew a keyframe where two hands faced the same direction).
   - Verify prop state transitions (intact glass in `1.1`, molten-gold star crack in `1.2–1.17`).
   - Verify consistent wind direction (right-to-left sea wind across hair, braid, scarf, and grass).
4. Drop the approved stills into **Editor (Studio Cut)** with dialogue captions and scratch music (`07-export/The-Broken-Lantern-Animatic.cut.json`). If the story works as an animatic, the final animated film will work too.

### Step 3: Drive Everything with AI Agents via MCP (`studio_batch`)
AnythingO Studio ships with **70+ structured MCP tools** (`integrations/agent-plugin/`) that work with **Claude, ChatGPT, and Gemini**:

```text
1. open_film          -> Load the film folder & Film Brain rules
2. set_character_sheet / set_place_picture -> Lock cast & location art bible
3. studio_batch       -> Atomically update all 17 shot prompts, mustKeep, physics, & dialogue in one transaction
4. set_shot_frames    -> Bind approved Start and End keyframes per shot
5. film_audit         -> Check missing frames, duration drift, continuity gaps, and audio sync
6. start_overnight    -> Queue unattended local rendering with automatic VRAM cleanup between shots
7. cut_from_film      -> Assemble chosen takes into Studio Cut (.cut.json) with dissolves, titles & score
8. cut_audit / cut_export -> Run flash-safety checks and master to 1080p MP4 (-14 LUFS)
```

### Step 4: Render Locally Overnight on 12 GB VRAM
- **Hardware tested daily:** Single desktop PC with **NVIDIA RTX 4070 (12 GB VRAM)** and **32 GB RAM** (Windows 11).
- **Recommended 100% Commercial-Safe Local Stack:**
  - **Keyframes & Art Bible:** ComfyUI + Apache-2.0 **Qwen-Image 2512** (or BYOK GPT Image)
  - **Video Animation:** ComfyUI + Apache-2.0 **Wan 2.2** First-Last-Frame (`FL2V`) / Image-to-Video (`I2V`) with last-frame chaining across continuous cuts
  - **Dialogue / Narration:** Local Apache-2.0 **VoxCPM2** (48 kHz native voice design)
  - **Music Score:** Local FluidSynth / MIDI orchestration or Apache-2.0 **ACE-Step 1.5**
  - **3D Camera Blocking (optional for complex camera moves):** Built-in Three.js **3D Studio** + **Blender 5** sync
- **Why Overnight Queueing Matters:** AnythingO Studio runs shots sequentially, flushes VRAM cleanly between jobs, checks rendered frames, and never triggers concurrent GPU OOM crashes.

### Practical Tricks That Saved Shots
- **Self-drawing magic elements (`1.11`):** Paint out the glowing star bridge on the Start keyframe and keep it glowing on the End keyframe — First-Last-Frame animation naturally draws the star path across the sky.
- **Zero-drift subtle push-ins (`1.16`):** Create the End keyframe as a clean 6–8% center crop of the Start keyframe so the model executes a smooth push-in without hallucinating new details on the kintsugi bowl.
- **Trim frame 0–3 settle frames:** In `07-export/*.cut.json`, trimming the first `0.13–0.17s` (`3–4` frames) of generated clips removes initial diffusion "wake-up" jitter for crisp cuts.
- **Separate far-apart characters:** When a shot shows two characters far apart, lock `"cameraMove": "static"` and explicitly state spatial positions in `inFrame` and `mustKeep`.

---

## Project Folder Structure

```text
examples/the-broken-lantern/
├── README.md                          # This guide & consistency playbook
├── project.json                       # AnythingO Studio project manifest
├── The Broken Lantern.films           # Studio film marker file
├── script.md                          # Complete 17-shot script & dialogue
├── flows-storyboard.json              # All 17 shots, prompts, physics, mustKeep & dialogue
├── flows-film-details.json            # Cast profiles, locations, shot frames & settings
├── flows-board.json                   # Director shot notes & scene look guide
├── flows-music.json                   # Score cue metadata
├── brain/
│   └── brain.json                     # 8 locked continuity rules (characters, props, world)
├── 02-look/                           # Locked Art Bible sheets (5 JPEG sheets)
│   ├── cast-sky-sheet.jpg
│   ├── cast-sky-expressions.jpg
│   ├── cast-old-whale.jpg
│   ├── cast-lost-boy-sheet.jpg
│   └── place-cliff.jpg
├── 03-stills/scenes/scene-01/         # All 22 approved Start/End keyframes (Shots 1.1–1.17)
├── 05-music/
│   └── lantern-score.mp3              # Original 50s celestial celesta & cosmic pad score
└── 07-export/
    └── The-Broken-Lantern-Animatic.cut.json  # Playable 48.1s Studio Cut animatic timeline
```

> **Note on video files:** Raw generated `.mp4` shot renders are intentionally omitted from git to keep cloning fast (`~9 MB` total) and 100% Apache-2.0 clean. All keyframes, prompts, art bible sheets, score, and the playable animatic timeline are included so you can inspect the full project immediately and regenerate clips locally on your own GPU.
