# 3D Studio: scene to video

Sound is a main workspace between 3D Studio and Editor. See the [Film Sound guide](film-sound.md) for cue placement and picture review.

## Deterministic Blender 5.3 Rigid-Body Physics Baking (0.6.292)

Active rigid-body props in `electron/blender_physics.py` — both `falls` (such as the 18-piece `Block wall`) and `hinged` (anchored bridge decks/doors) — share a single sequential frame driver (`_rigid_drivers`) during `bake()`. Rather than relying on `body.kinematic` / force-field F-curves inside `bpy.ops.ptcache.bake_all(bake=True)` (which can race against `RIGIDBODY_TRANSFORM_COPY` in Blender 5.3's multi-threaded depsgraph on trigger frame `at` under CPU load), `bake()` steps sequentially frame-by-frame, bakes the rigid-body cache, and writes sign-continuous `location` and `rotation_quaternion` keyframes onto every driven piece before baking cloth caches. Repeated builds match to `0.000000 m` across all frames even under heavy concurrent CPU load.

## Background Walking Crowds & Moving Vehicles (0.6.283)

Populate streets, markets, platforms, courtyards, and bridges with moving background pedestrians and passing traffic without adding extras to your film Cast or dialogue gates. Code: `src/studio-crowds.mjs`, `src/studio-set-templates.mjs`, `src/StudioPropGallery.jsx`, `src/SceneViewport3D.jsx`, `src/SceneStudio.jsx`, `src/camera-brief.mjs`, `electron/scene-plan.mjs`, `electron/scene-commands.mjs`, `electron/three-render.mjs`, `electron/blender_scene.py`, `integrations/agent-plugin/server/tools.mjs`.

- **Schema (`plan.crowds`, separate from hero `characters`)**: Optional array of up to `6` lanes capped at `<= 24` total extras across the whole scene (`kind: 'walkers' | 'milling' | 'drivers'`, polyline `points`, `count`, `width`/`radius`, `speed`, `loop: 'wrap' | 'pingpong'`, `seed`, `palette`, and optional `vehicle: 'mixed' | 'sedan' | 'auto' | 'cart'`). Omitted from `.scene` files when empty so legacy plans normalize identically. Hero `plan.characters`, Cast sheets, Voice Gate, and talking-shot masks remain completely unaffected.
- **Pure closed-form evaluation (`evaluateCrowdsAt(crowds, t)`)**: Computes exact positions, smooth corner-blended headings, stride limb swings, milling head/torso turns, and wheel rotation directly from time `t` with zero physics drift on scrub or render and `0` idle rAF.
- **Included in BOTH RGB and Metric Z-Depth (plus Blender parity)**: Unlike weather precipitation, background crowds and vehicles render into **both** `shot-XX-motion.mp4` and `shot-XX-depth.mp4` (only ground contact shadows use `excludeFromDepth`) so downstream depth-guided video models (`Wan 2.2 Fun Control` / `MiniMax H3 Depth`) reproduce moving pedestrians and traffic cleanly. `electron/blender_scene.py` mirrors the same deterministic crowd and vehicle motion.
- **UI, Set Templates & Agent MCP**: Toggle **Add background crowd** in **Assets → Sets** on supported outdoor sets (`Rainy Alley`, `Heritage Courtyard`, `Midnight Train Platform`, `Street Market / Bazaar`, `Night Bridge / Overpass`), or add/edit lanes under **Assets → Background crowds & traffic** (`+ Walkers`, `+ Milling`, `+ Vehicles`, 1-step `Ctrl+Z` undo). Agents can call `set_crowds`, `add_crowd_lane`, or `apply_set_template` with `applyCrowds: true` via `studio3d_apply`. Concise background-activity cues flow automatically into `buildCameraBrief` and `shot-handoff.json`.

## Deterministic 3D Weather, Wetness & Vegetation Wind (0.6.282)

Add rain, storm gusts, falling snow, mist/fog, or windblown dust directly in 3D Studio without breaking scrub determinism, idle GPU usage, or ComfyUI Metric Z-Depth control passes. Code: `src/studio-weather.mjs`, `src/studio-procedural-parts.mjs`, `src/SceneViewport3D.jsx`, `src/SceneStudio.jsx`, `src/camera-brief.mjs`, `electron/scene-plan.mjs`, `electron/scene-commands.mjs`, `electron/three-render.mjs`, `electron/blender_scene.py`.

- **Schema (`plan.weather`, legacy-compatible)**: Optional `{ kind: 'none' | 'rain' | 'snow' | 'fog' | 'dust', intensity: 0..1, wind: 0..1, windAngle: 0..360, wetness: 0..1 }`. Omitted from `.scene` files when clear (`kind === 'none'`, `wetness === 0`, `wind === 0`).
- **Closed-form analytic evaluation (`sampleWeatherAt(weather, t)`)**: Uses exact analytic gust integrals and modulo-wrapped seeded volumes with zero frame-to-frame stateful accumulation — scrubbing backward, pausing, or jumping directly to any timestamp `t` renders byte-identically with `0` idle rAF.
- **Three viewport layers + strict Z-Depth exclusion**:
  1. **GPU-instanced precipitation (`InstancedMesh`, 1 draw call)**: Rain streaks, drifting snowflakes, or dust motes tagged `userData.excludeFromDepth = true` and automatically hidden during Metric Z-Depth capture so rain streaks never corrupt ComfyUI depth guides (`Wan 2.2 Fun Control` / `MiniMax H3 Depth`).
  2. **Surface wetness**: Scales stage floor and exterior prop roughness (`roughness * (1 - wetness * 0.55)`) and subtle albedo darkening (`1 - wetness * 0.18`), with matching Blender parity in `electron/blender_scene.py`.
  3. **Vegetation wind sway**: Lightweight `onBeforeCompile` vertex hook (`customProgramCacheKey: 'studio-veg-wind-v1'`) applied exclusively to `vegetation: true` parts, anchoring ground vertices (`y = 0`) while bending canopies organically with world-space phase offsets.
- **UI, Handoff & Agent MCP**: Pick from 6 presets (**Clear**, **Rain**, **Storm**, **Snow**, **Mist / Fog**, **Dust Wind**) and fine-tune sliders under **Scene → Weather & atmosphere**, or call `set_weather` via `studio3d_apply`. Active weather descriptors (`"steady rain, wet reflective ground, gusty wind"`) flow automatically into `buildCameraBrief` and `shot-handoff.json`.

## Collision-aware Procedural Prop Brush (0.6.281)

Paint forests, streetlights, market stalls, pillars, boulders, benches, or fence lines directly onto the 3D stage in one drag stroke without clipping into buildings or characters. Code: `src/studio-prop-brush.mjs`, `src/SceneViewport3D.jsx`, `src/SceneStudio.jsx`, `electron/scene-commands.mjs`, `integrations/agent-plugin/server/tools.mjs`.

- **Brush modes (`B` shortcut or `Brush` button in the viewport toolbar)**:
  - **Scatter**: click-drag across the floor (`y = 0`) with configurable `Radius` (`0.5–12 m`), `Spacing` (`0.6–10 m`), deterministic seeded scale/yaw variation (`±15%` scale, `0–360°` yaw), and 2D AABB footprint collision avoidance against existing props and hero actor start positions (thin full-stage roads/plaza slabs stay paintable).
  - **Line / Row**: click-drag start → end to lay out evenly spaced streetlights, pillars, guardrails, or stalls oriented **Along** (tangent) or **Facing** (perpendicular) to the stroke vector.
- **Live ghost preview, atomic undo & strict GPU cleanup**: Dragging shows a translucent sky-blue ground indicator and lightweight `InstancedMesh` ghost preview (hidden from Shot Camera & Metric Z-Depth captures, `0` shadow-map churn during drag, `0` idle rAF). Releasing commits the entire stroke via `addScenePropsBatch` as **1 undo step** (`Ctrl+Z` removes the whole stroke cleanly). Pressing `Esc` or switching tools cancels and disposes ghosts cleanly; Brush disables automatically while playing or when the `240`-prop cap is reached.
- **Agent commands**: `studio3d_context` lists `brushPresets`, and `studio3d_apply` accepts `op: 'paint_prop_brush'` (`presetId`, `mode: 'scatter' | 'line'`, `points` or `start`/`end`, `radius`, `spacing`, `align`, `seed`, `scaleJitter`, `avoidCollisions`).

## Procedural assembly shapes & 1-click Set Templates (0.6.280)

Build rich, full-stage 3D environments in one click with zero external downloads or GPU requirements. Code: `src/studio-procedural-parts.mjs`, `src/studio-set-templates.mjs`, `src/studio-prop-previews.mjs`, `src/StudioPropGallery.jsx`, `src/SceneViewport3D.jsx`, `electron/scene-plan.mjs`, `electron/scene-commands.mjs`, `electron/blender_scene.py`.

- **Rich procedural assembly parts**: Any `kind: 'assembly'` prop supports up to `256` parts (within a `20,000`-triangle budget per assembly) with optional `shape` (`box`, `cylinder`, `cone`, `sphere`, `capsule`, `torus`), local `rotation` (`[rx, ry, rz]` degrees), `roughness` (`0..1`), `metalness` (`0..1`), `opacity` (`0.05..1`), `glow` (`true`), and `vegetation` (`true`). Legacy box-only `.scene` files omit these optional fields and normalize identically. Scene prop limit is `240` (`LIMITS.props`).
- **Automatic `InstancedMesh` batching & strict GPU disposal**: Within a prop and across identical repeated static props (`>= 3` occurrences), `SceneViewport3D` batches shared `(shape, material)` buckets into `THREE.InstancedMesh` using a per-session geometry & material cache that disposes cleanly on unmount/project switch while preserving `0` idle `requestAnimationFrame` loops, click-to-select, `TransformControls`, render-style overrides, and Z-Depth capture.
- **10 curated 1-click Set Templates**: Open **Assets** to browse the **Sets** strip (`Rainy Alley`, `Heritage Courtyard`, `Rooftop Chase`, `Midnight Platform`, `Café / Diner`, `Forest Trail`, `Modern Living Room`, `Street Bazaar`, `Night Bridge`, `Stone Sanctuary`) rendered with crisp zero-WebGL isometric previews. Applying a set on an empty stage populates editable props, stage size, lighting, and a wide framing camera immediately; when existing props are present, a native dialog lets you **Replace props** or **Keep & add** while preserving characters and shots. `Ctrl+Z` (or `studio3d_undo`) undoes the entire set in one step.
- **Agent commands & Blender parity**: `studio3d_context` lists `setTemplates`, and `studio3d_apply` accepts `op: 'apply_set_template'` (`templateId`, optional `replaceProps`, `applyLighting`, `applyCamera`). `electron/blender_scene.py` builds matching primitives (`cylinder`, `cone`, `sphere`, `capsule`, `torus`), local part rotations, roughness, metalness, and opacity.

## Direct the open scene in Chat

Open a scene in 3D Studio and start a new chat turn from that tab. Try “What scene and shot are open?” Then try “Place the bundled Slatted bench at X 2 m, Y 0 m, Z -3 m and create a wide camera.” Chat can use the bundled library or place a box or wall as a stand-in. Review the result in the viewport. Use **Undo agent change** to reverse a batch, then **Save plan** to keep the work.

To let an external Claude Code or Codex session inspect the open scene, enable its existing plugin in **Plugins**, then choose **Allow agent viewing** in 3D Studio. Viewing is scoped to that scene until you leave it. External agents can read scene context and capture the shot camera. Editing commands are available through in-app Chat.

### Scene tool contract

| Tool | Result |
|---|---|
| studio3d_context | Active scene ID, linked film ID when present, revision, selection, object positions and known dimensions, actors, cameras, shots, playback frame and bundled assets |
| studio3d_capture | Current shot camera as a JPEG with the shot and frame IDs. Available through visual MCP clients |
| studio3d_apply | One validated batch of up to 12 commands. Requires sceneId, revision and requestId |
| studio3d_undo | Reverses the latest agent batch when the plan is still at that batch. Requires sceneId, revision and requestId |

Positions use editor XYZ metres, rotations use degrees, and scale uses multipliers. Available commands include add_primitive, add_local_asset, move_object, transform_object, add_camera, position_camera and assign_camera. Use asset, object, camera and shot IDs from the context. Camera creation returns the new ID for a subsequent assignment. The app reports completed after committing the plan and failed with a readable reason when validation or access fails. Retrying the same request ID reuses the prior result for the current session. A manual edit invalidates a stale revision and prevents undo from reverting that edit.

### Implementation and verification scope

- The existing Claude Code, local Qwen, GPT and Gemini chat routes share the tool registry. Visual capture travels through the existing MCP adapter as image content.
- Browser tests substitute desktop IPC and exercise the live React viewport, placement, retry, camera assignment, capture, undo, and save/reopen. Node tests exercise the actual local MCP transport with a controlled Studio response. These tests do not demonstrate a live Claude model turn in the desktop app.
- Live local Qwen 3.5 4B read a disposable plan and placed the bundled Slatted bench at [2, 0, -3]. This exercised Ollama and the real command reducer outside the desktop window. Qwen 2.5 3B sent invalid edit arguments in the earlier smoke test.
- Manual film-to-3D linking and local GLB import are available. Actor paths with keyframes are available (0.6.118, #81; see Actor paths below). Agent-created film scenes, a Patch asset browser and download jobs, contact sheets and live visual motion verification are separate stages.

## Music and beat cues (0.6.219, #275 part 1a)

The first step of the scene breakdown: put the scene's song or score in 3D Studio, find its beats, and mark the cues that camera moves and blocking will land on.

- Open **Music** (between Camera and Render) and press **Choose music** (mp3, wav, flac, m4a, aac, ogg or opus). The scene keeps the file's path in `plan.music.file`; the file itself is not copied.
- **The scene starts this far into the music (s)** is `plan.music.offset`: the music time at the scene's start, so scene time = music time − offset.
- The wave shows the music under the whole scene (all shots end to end), with a dashed line where each shot starts, a mark for each cue and the playhead. Click or drag on it, or use the arrow keys (Shift for 1 s steps), to move the playhead. A moment in a shot outside the playback range selects that shot.
- Play plays the music in time with the scene clock: from the music time under the playhead, for the current shot, the selected shots or all of them, at the chosen speed. It is put back when it drifts more than 0.1 s. The playhead moves in frames (12 or 24 a second), so a cue at 5.293 s is reached at the nearest frame.
- **Find beats** reads the sound with ffmpeg (8 kHz mono, `cut_beats` in `electron/cut-tools.mjs`, cached in `.cut-cache`) and suggests a cue at each onset, a moment it gets suddenly louder (`findOnsets` in `src/scene-music.mjs`: log energy over 32 ms windows every 4 ms, a rise well above the nearby rises, at least 100 ms apart, then moved to the first sample that reaches half the loudest one near it, to the millisecond). It also says the tempo it hears. Found cues show lighter until you edit them; pressing it again replaces the found ones and keeps the ones you made or changed.
- **Add cue at playhead**, edit a cue's time (in music seconds, to the millisecond) and its label, **Go** to it, or remove it (×). **Clear cues** removes all. Up to 400 cues, kept sorted, one per millisecond.
- Agents: `studio3d_apply` takes `set_music` (`file`, a sound file on this PC, and `offset` in seconds; `file: ""` takes the music off) and `set_cues` (`cues: [{ time, label }]`, music seconds, replacing the cues; music first). Both are revision-checked and undoable like the other ops. `studio3d_context` shows `music` with each cue's music time and `scene_time`.
- Choosing another song drops the cues and the offset (they were for the old one). In a dense mix a found cue can sit up to about 30 ms early; move it by hand.
- Next (#275 part 1b): camera keyframes with easing that snap to these cues.

## Actor paths

- Open **Shots**. In the **Actor path** card, pick an actor and press **Add keyframe at playhead**. Move the playhead to a later second and add another keyframe. Then set each keyframe's time and its floor position: X goes right and Z goes forward, in metres.
- Between keyframes the actor walks in a straight line at an even speed and faces the way they walk. Before the first keyframe they wait at it, and after the last they stay there. An actor with one keyframe just stands at that spot. **Actor movement** (Stay, Left, Forward, Right) applies only to actors without a path.
- The 3D view, the Base view (dashed path with a dot for each keyframe) and the Blender render all use the same rule. Each shot can have up to 12 keyframes per actor. Keyframes outside the shot's length or the ±100 m stage are dropped when a plan is read.
- In chat, `studio3d_apply` takes `set_actor_path` (shotId, actor name and keyframes `[{ time, position: [x, y, z] }]`, where y is ignored) and `clear_actor_path`. Both are revision-checked and undoable. `studio3d_context` lists each shot's paths.
- Turns happen instantly at a keyframe, and there is no easing. With a GLB that has a walk clip, the walked distance drives the clip as staged blocking does.

## Base view: move props and block actors

The Base view is the top-down plan. It opens fitted to what's on the stage. Use **Zoom in**, **Zoom out** and **Fit**, scroll to zoom, or drag the floor to pan.

- **Props:** drag a prop to move it (it snaps to the stage snap; locked props stay put). Arrow keys nudge the selected prop, and Shift+arrow moves it 1 m.
- **Actors:** choose **Block actor**, then click the floor to put that actor there at the playhead time. Move the playhead and click again to add the next keyframe. Drag a yellow dot to move a keyframe, and double-click a dot to remove it. This is the same path the Actor path card and chat edit.

For exact moves, the readout in the bottom right shows the pointer's X and Z in metres. Below the plan you can type the selected prop's X and Z, or each keyframe's X and Z (with the walking speed between keys). Props are drawn at their real size and turn: blue-grey shapes, sand walls and purple GLB models. Actors are round figures with a facing arrow. **Base + 3D** puts the plan and the 3D view side by side on the same playhead, so a change on the plan shows in 3D at once.

So a new scene can be blocked entirely from the Base view: add characters and props, then set each actor's keyframes shot by shot.

## Walk speed on a path

When a character with a GLB walk clip follows an actor path, the clip plays one loop per stride of distance walked, so the feet stay planted. When the path stops, the pose holds. The stride is measured from the clip's root travel. For an in-place clip, set **Stride (metres per clip loop)** under the character's clip; with no stride, the clip plays on the clock as before. Blender does the same: it removes the clip's own forward travel and times the NLA strip by distance. Code: `src/walk-sync.mjs`, `src/scene-actor-pose.mjs`, `electron/blender_scene.py`.

## Film cast and sets in any scene

Under Characters, **From the film** lists the open film's cast members who aren't in the scene yet (**+ Name**) and its sets (**Location: Name**, which also adds the set's GLB when it has one). It works in a scene made from the storyboard and in a standalone or new scene, so you can block out a scene that isn't in the story yet. Characters added this way, and those built from the storyboard, keep a `castKey` that links them to the film cast. Reopening a saved film scene brings in newer names, descriptions, pictures, models and clips from Films, saves them, and says who was updated. Positions, actor paths, cameras, props and characters that exist only in 3D are kept. Scenes saved before this link to the cast once, by name. Code: `src/film-assets.mjs`, `electron/film-studio.mjs`.

## Open 3D Studio

- Choose the main **3D Studio** tab to resume the open scene. Playback pauses on tab exit and keeps its frame.
- For a standalone scene, choose **Make → Create 3D scene**. **Open plan** opens a saved .scene file or a legacy JSON plan.
- For a film scene, choose **Films → Storyboard → Create 3D scene**. Flows seeds the shared workspace with scene details, matching cast references, location and storyboard shots. **Save plan** writes the linked file to the film's 3d-scenes folder. Use **Open in 3D** to reopen it and **Back to storyboard** to return to that scene.
- A saved 3D plan keeps its own edits. The first import converts supported framing and camera moves and uses the current Studio limits of 12 shots and six characters. Use Assets to place missing sets and props. Camera blocking from a textual film brief still needs direction in 3D Studio.
- To assemble shot outputs, open **Editor → Arrange clips in AnythingO Studio**. Select from the current film's media to copy the clips into the editing workflow.
- **Templates** is beside **File**. **Undo**, **Redo**, **Run options**, and **Run** sit beside the workflow name in Steps. In 3D Studio, use the shot transport to play the preview.

Status recorded 9 November 2026. This guide distinguishes existing Studio features, earlier project experiments, and work still to connect.

## Current Studio flow

1. Create or open a scene plan; define location, characters and shots. Choose an output folder and Blender.
2. Under Props and blocking add boxes, walls or local GLB files. In Base view select a prop and click the floor to position it. Imported GLBs appear as markers in Base and 3D views; the Blender render shows the model. Characters can be assigned local GLBs and an embedded animation clip name.
3. Select a shot, set framing, camera movement, actor direction and duration (1–10 seconds). Base and 3D views show an approximate linear blocking path and a playhead; they do not display skeletal animation or track real footage.
4. Build a Blender motion preview. The renderer saves a Blender scene, preview MP4, individual shot clips, stills, sampled camera paths, a JSON handoff and ZIP. Use video handoff in the workflow to attach references for review. The handoff does not automatically submit a video-generation job.
5. For direct animation, review the Blender render. For realistic video, an additional generation and review step is required; continuity and camera adherence are not guaranteed.

## Asset sources

Poly Haven is a keyless online plugin: install and enable it in Plugins, load the model catalog in Props and blocking, search and open an asset page. The catalog requires an internet connection. The installed plugin supports catalog search; thumbnail cards exist in the later source build and are not yet installed. Download from Poly Haven and import a compatible GLB manually. Direct download, in-app mesh preview and direct character placement are not complete. Catalog parsing was tested with a mock; live API access was not verified in this development environment. Poly Haven assets are CC0; the catalog credits its provider.

Sketchfab is under consideration, not integrated. Its download API requires user authentication, and licenses and creator attribution must follow assets. Downloads can be glTF archives with external textures, so importing them safely is separate work.

Image-to-3D is present as an integration requiring a trusted API-format ComfyUI graph with one LoadImage and one SaveGLB or Save3DAdvanced node, a running local ComfyUI and required models. The service path was tested with simulated responses, not a live generation. A character-sheet-to-rigged-character workflow is not implemented; generated meshes still require inspection, rigging and animation.

## Photoreal video and reference matching (Render panel)

Added 11 November 2026 from the recipe that made the Last Light drone shot work (knowledge base `3d-sets/3d-to-photoreal-video.md`). Code: `electron/photoreal.mjs` (graphs and rules, also used by the screen), `electron/photoreal-run.mjs` (ComfyUI jobs), `electron/blender_photoreal.py` (depth and projection in Blender), `src/PhotorealPanel.jsx`.

1. **Build** the blockout or motion preview first. Every photoreal step reads that build's `scene.blend` and `renders.json`, and writes to a new `photoreal/shot-NN-…-vNNN` folder beside it. The build itself is never saved over. After any plan change the panel waits for a new build.
2. **Export depth video** renders the selected shot's camera as depth: emission from the camera's view Z depth, inverted (1/z), so **Near** and nearer is white and **Far** and beyond is black. It uses one fixed range, a black world, no motion blur, the Standard view transform, and hides text labels and lights. Frames are sampled at exactly i/16 s with subframes, whatever the project rate (12 or 24 fps), so they line up with Wan's frames. Output: `depth_00000.png…`, `depth-16fps.mp4` (ffmpeg, crf 12) and `depth.json` with the range, engine and frame list. It uses EEVEE at 8 samples, or Cycles where EEVEE can't start. Defaults are 2 to 200 m. Use one range for all shots of a scene; the drone shot used 20 to 700 m.
3. **Make photoreal video** takes a **look picture** (one photoreal still of the shot's first frame, for example Qwen-Image with the first depth frame as ControlNet control) and a prompt. It runs Wan 2.2 Fun-Control A14B (QuantStack Q5_K_M GGUF high and low, the lightx2v I2V 4-step LoRAs at 1.0, shift 8, cfg 1, euler/simple, 8 steps split 4/4, seed 1101 by default) at 1280×720. RIFE ×2 takes it to 32 fps, then lanczos scales it to 1920×1080. Long shots are cut into pieces of at most 81 frames (4n+1). Each piece starts on the previous piece's raw last frame, passed as `start_image` (the node's code takes it although its schema doesn't list it). When the pieces are joined, the repeated first frame of each later piece is dropped. A tail of under 5 frames is left out and reported. Before queuing, Studio reads ComfyUI's `/object_info` and names any missing node or model file, so nothing half-runs. The job waits in the same queue as the other ComfyUI jobs. **Stop** interrupts ComfyUI. Measured on the RTX 4070: about 20 minutes per 5 s piece. Output: `piece-NN.mp4`, `piece-NN-last.png`, `<shot>-photoreal.mp4`, `photoreal.json` (settings, seed, pieces, licence note), plus the raw 16 fps 1280×720 video as `piece-NN-raw720.mp4` and `<shot>-raw720.mp4`, so a real video upscaler starts from the true original.
4. **Measure with MoGe-2** runs ComfyUI's built-in MoGe nodes (`moge_2_vitl_normal_fp16.safetensors` in `models/geometry_estimation`) on a reference picture. It saves `moge.glb` (the picture as a textured mesh in its own camera's space), a depth picture and `measure.json` with the vertical lens, under `<output folder>/reference-match/<name>-vNNN`. **Add reference camera and set** adds a camera at the set's origin, looking down −Z with MoGe's vertical field of view, and the GLB as a prop at the same point. It also assigns that camera to the selected shot. Use **Camera height** for the height of both, and **Scale** to correct MoGe's approximate size from a known length, such as 3.2 m floors.
5. **Check match against the picture** renders the shot's first frame at the reference's aspect. It shows four panels: reference, clay (the 3D only), 50 % overlay, and the reference projected from a fixed copy of the shot camera. Faces outside the picture's frame show flat grey. Judge shape on the clay and overlay panels, because a projection always matches from its own camera. Output also includes `projected.blend` to open in Blender.

Known limits: the projection doesn't yet hide faces the reference camera can't see, so those take ghost pixels. No lens shift: Studio cameras are pinhole and keep the aim, so a reference with straight verticals and a tilted look needs Blender for now. MoGe scale is approximate, and its lens is ±1–2°. Anything not in the depth geometry (smoke, a torn corner painted on a wall) disappears in Fun-Control, and a solid smoke shape turns into a burning pillar, so keep smoke out of the depth. The look picture's model sets the licence of the video.

Verified in the cloud (Linux, Blender 5.2.3 as the bpy module, software OpenGL): depth export on a 24 fps push-in shot (32 frames for 1.96 s, camera moving, labels hidden) and the projection check, where the projected render matched its source picture with a mean difference of 0.65/255 on geometry pixels (98.5 % within 4/255; the rest are anti-aliased edges). ComfyUI graphs are covered by unit tests against a stand-in ComfyUI: piece plan, chaining, joins, preflight. They have **not yet run against the real models on Naveen's PC**.

## Make real on this PC: MiniMax H3 from the motion preview (0.6.175)

Free and local: the paid **Make with an online model** idea (3D preview as the reference, pictures for who and where), on Naveen's own GPU. It is the method Comfy Cloud's "3D blockout to video" example uses with Seedance 2.5, rebuilt with open weights. Code: `src/local-reference-video.mjs` (graph, lengths, prompt, address; also used by the screen), `electron/local-reference-run.mjs` (the job), `src/LocalReferenceVideo.jsx` (the card in Render > Photoreal, above the online models). Knowledge base: `ai-video/checked-comfy-cloud-3d-to-video.md`, `ai-video/minimax-h3-on-12gb.md`.

1. **Build the motion preview** and confirm the framing strip, as for the other video steps.
2. **Pictures** (optional, up to 9): the character sheet first, then the place still. Each gets a line saying what it is. The prompt starts with a References line built from them (`<Picture 1> is …`) and asks H3 to follow the control video's motion, camera, blocking and timing.
3. **Add the prompt sections that work** appends Summary, Subject, Timeline (three blocks), Camera, Style, Audio and Consistency, filled from the shot where it can.
4. **Make real on this PC** resamples `shot-NN-motion.mp4` to 24 fps, uploads it and the pictures, and runs the graph that worked on 16 Nov 2026: `minimax_h3_ref2va_pruned_int8_convrot` + Pika lite Ref2VA 4-step LoRA at 1.0, `MiniMaxH3SigmaShift` 12/3, the preview's first frames scaled and turned into Canny edges (0.15/0.35), `MiniMax-H3-Fun-Control-Union-2.0-pruned_rank8_int8_comfy` through `ModelPatchLoader` + `MiniMaxH3FunControlNetApply` (strength 1, 0 to 1), `MiniMaxH3ReferenceToVideo` with the pictures as `ref_images.ref_image_N`, BasicGuider (cfg 1, no negative), euler/simple 4 steps, 24 fps with sound. Length is the longest 17k+5 that fits the shot, at most 107 frames (4.46 s); a longer shot makes its first part. Sizes: 1024×576, 576×1024 or 832×480.
5. Takes go to `<build>/local/shot-NN-h3-local-vNNN/` (`take.mp4`, `control-24fps.mp4`, `take.json` with prompt, pictures, seed, models and the licence). Nothing is saved over.

**ComfyUI with H3**: the address of the ComfyUI on this PC that has the H3 models (only `127.0.0.1`/`localhost`, any port; Naveen's H3 instance runs on `:8189`). It is remembered on this PC. Before queuing, Studio reads that ComfyUI's `/object_info` and names any missing node (ComfyUI 0.45+) or model file. The control patch must be the ComfyUI-layout file: the Hugging Face file (DeepBeepMeep/MiniMax-H3) is in WanGP layout and fails in `ModelPatchLoader`; convert it with the knowledge base script (see `minimax-h3-on-12gb.md`). The Ref2VA base must load from an internal NVMe drive; from a USB disk it stalls. The job waits in the same queue as other ComfyUI jobs; **Stop** interrupts it.

Measured on the RTX 4070 (12 GB, 32 GB RAM), 1024×576×107, two pictures: 298 s, of which about 100 s is the text encoder reading the pictures and 77 s sampling; 11.7 GB VRAM, RAM up to 99 %. Camera and blocking held exactly; the face was much closer to the character sheet than the earlier text-only H3 take, but small in a wide shot.

Licence: MiniMax H3 Community License (not for the EU, UK, US or South Korea; a product using it must say "MiniMax H3"; no training other models on its output). The card says so. Fun ControlNet-Union is Apache 2.0.

## Physics and cloth in a shot (0.6.174, #191)

Make things fall or move like cloth in the Blender build, ready to guide the video model. Code: `src/prop-physics.mjs` (settings and the block wall), `PropMotion` in `src/SceneStudio.jsx`, `electron/blender_physics.py` (called by `blender_scene.py`).

1. In **Assets**, each prop has **Physics and cloth**. **Physics**: None, **Falls (solid)**, or **Floor or wall (does not move)** for things that others hit. A falling prop has **Starts in** (a shot) and **Starts at (seconds)** into that shot. Before then its pieces stand still, then they are free. **Push** (none, gentle, strong) gives a short kick at that moment, and **Falls** sets the way: toward the front (where the default cameras stand), the back, left or right. A stack with no push usually just stands there, and the card says so.
2. **+ Block wall** (in Assets and above the 3D view) adds a wall of 18 separate blocks (6 x 3, 0.5 x 0.5 x 0.3 m) that can break apart. A box or wall falls as one piece. Each mesh in a GLB is its own piece, so a model cut into pieces breaks along its cuts (and a model made of several meshes, such as a chair, comes apart). No shattering. Every push touches any falling prop near it, not only its own.
3. **Cloth**: Cape, Scarf, Flag, Dress or Coat. A box or wall becomes a sheet of its width and height, turned the same way; a GLB's own mesh becomes the cloth. **Pinned at**: the top edge, or **Touching a character** (the points in its upper quarter within a few centimetres of the nearest character at frame 1, such as a cape's shoulders; that part then moves with the character's position, not with their arms or walk). **Wind**: off, light or strong (blowing from the front-left). A prop is either a solid or a cloth; picking one clears the other. A block wall can't be cloth.
4. **Build** in Render sets it all up and bakes it before any frame is rendered, so the stills, the motion preview and every re-render play the same motion. Two builds of the same plan match exactly (wind noise has a fixed seed, and the wind only touches cloth, so it never changes how the pieces fall). Cloth starts 2 seconds before frame 1, so it has settled by the first shot. `renders.json` lists what was simulated under `physics`.
5. The 3D view (three.js) shows the props still. Check the motion in the build's frames or the motion preview.

Tuning from tests (Blender 5.3): a strong push (400) throws 1 m blocks several metres, a gentle one (150) topples the wall about a metre. Cloth presets come from the knowledge base `shot_kit.py`, plus a lighter Flag.

Verified in the cloud with Blender 5.3 as the bpy module (no GPU, so stills skipped): the 6x3 wall stays still until 1 s and every block moves at least 0.3 m, falling toward the front. The tilted flag's pinned edge does not move, and by frame 1 it is within 0.09 m of its final hang (0.86 m when placed). Two builds give identical positions. Not yet run in Studio on Naveen's PC.

## Rig this character (0.6.173, #190)

Give a character mesh a skeleton in one step, so it can walk an actor path. Code: `electron/blender_rig.py` (run with the Blender chosen in Render), `src/glb-info.mjs`, `RigControls` in `src/SceneStudio.jsx`, IPC `model-info` and `rig-character` in `electron/main.cjs`.

1. In **Characters**, choose the character's GLB. Studio reads only the GLB's header: a rigged model shows **Rigged: N bones** and its clips; a mesh with no skeleton shows **Rig this character**. It needs Blender chosen in Render.
2. Press **Rig this character**. Blender runs in the background (about 30 s on CPU for a small body). A line under the button shows the step (1 of 6: cleaning, skinning, bending, pictures, walk, saving), and **Stop** ends it. While it runs, other edits are kept: the rig lands on whichever character still uses that model, and another scene can't be opened until it ends. Leaving Studio stops it. The script cleans the mesh, finds the joints from the body's shape, builds 22 bones with Mixamo names (`Hips`, `Spine`..`Spine2`, `Neck`, `Head`, and per side `Shoulder`, `Arm`, `ForeArm`, `Hand`, `UpLeg`, `Leg`, `Foot`, `ToeBase`), skins it with Blender's automatic weights (a voxel copy and weight transfer when some points get none), adds leg IK with foot targets, and bends it to check.
3. The result goes in a new folder beside the original, `<name>-rig-v001` (then 002 and on): `rigged.glb`, `rigged.blend` (with the IK helpers, to edit by hand), three bend pictures and `report.json`. The original file is only read. A stopped or failed rig leaves no folder.
4. The character now uses `rigged.glb`, with the clip **walk** and its **Stride** filled in. The walk is a simple in-place loop baked from the leg IK: each foot slides back on the ground for half the loop and lifts forward for the other half, and the hips sit a little low and bob. Its stride is 0.55 x the body's height. On an actor path the 3D view and the Blender build play one loop per stride (see Walk speed on a path), so the planted foot stays still. It is for blocking; for acting, use a real clip (Kimodo, phone capture, Mixamo).
5. The **Rig check** card shows the bend pictures (front, side, three-quarter: elbows, knees, shoulders and neck bent) and the report in plain words (the check passes only when every line does): every point has a bone, every bone moves part of the body, stretch in bends (good under 1 %), feet stay planted when the hips drop. If it fails it says what to try, for example to pose arms that touch the body away from it (A-pose or T-pose). **Use the model before rigging** goes back to the original (the plan keeps it as `originalModel`).

Needs a humanoid standing upright, facing front, arms away from the body. No face or finger bones. Studio characters take GLB only, so an OBJ or FBX is converted to GLB first (Blender: File > Export > glTF).

Verified in the cloud with Blender 5.3 as the bpy module on the bundled MakeHuman CC0 body (`tests/fixtures/rig/`): 22 bones, 0 points with no bone, 0.54 % of edges stretched over 2x in the bend pose, 0 foot drift when the hips drop. The walk on a straight actor path: the planted foot moved under 1 mm per frame both in three.js (the 3D view's code) and in a scene built by `blender_scene.py` (stills skipped, no GPU in the cloud). Not yet run in Studio on Naveen's PC.

## Framing check and lens feel (0.6.172, #192)

Look at the start, middle and end of a shot before any video is made from it. Code: `src/framing-check.mjs`, `src/FramingStrip.jsx`.

1. In **Camera**, press **Check framing**. The three frames come from the 3D view's shot camera at frame 1, the middle frame and the last frame, counted the same way as the Blender build. Ask: is the camera on the right side of the subject, is the action inside the frame at all three, and does anything that should move or fall stay still or leave the frame? The strip clears when the shot or its camera changes. It needs the 3D View open.
2. **Lens feel** on a camera sets its vertical field of view from a focal length: Establishing 24 mm (the whole place), Wide 28 (people in their space), Story 40 (natural), Hero 85 (a person, background soft), Close-up 100 (face or hands), Tele 135 (far away, flat space). Studio uses Blender's 24 mm sensor height, the same conversion `blender_scene.py` uses. Between feels the list shows Custom with the focal length.
3. In **Render**, after a build, the Photoreal card shows the build's own start, middle and end frames (`shot-NN-01..03.png`). These are Blender Workbench frames from the camera the model gets. **Make photoreal video** and **Make with an online model** stay off until **Looks right, make it**, once per build and shot. **Fix the camera** opens Camera. **Check again** brings the strip back.
4. Agents: `studio3d_capture` with `strip: true` returns one JPEG with the active shot's three frames side by side (426 x 240 each) and their frame numbers.

## Make with an online model (Render panel, 0.6.171, #188)

For shots the local routes struggle with (several people touching, fights, crowds, fast action with a camera move). Code: `src/online-reference-video.mjs` (models, prices, requests), `electron/online-reference-run.mjs` (fal job), `src/OnlineReferenceVideo.jsx`. Guide: knowledge base `filmmaking/complex-shots-which-route.md`.

1. **Build motion preview** first: each shot's `shot-NN-motion.mp4` is the reference video.
2. Pick the **model for the shot**. Seedance 2.5 (reference-to-video) takes the preview plus up to 9 pictures and suits several people; Kling 3.0 Motion Control takes the preview plus one character picture and copies the 3D move. The pick is kept on the shot; **Use … for every shot** sets the scene default.
3. Add **pictures** (character sheets, set plate) and check the prompt above (the shot prompt).
4. Read the **price line** (480p draft by default; Seedance also bills the preview's seconds), tick **I agree to pay this from my fal account**, then **Make with <model>** or **Make both**. The tick clears after each run and after any change.
5. Takes are saved in the build's `online/` folder as `shot-NN-<model>-vNNN.mp4` with a `.json` of the model, price estimate, prompt and pictures.

Needs a fal key in Plugins; the Plugins spending limit applies. To add a model, add one entry to `ONLINE_REFERENCE_MODELS`. Not tested yet with a real paid call.

## Existing experiments outside Studio

- MoGe-2 produced depth, normals and a textured mesh from a master image; its approximate geometry helped match a Blender set. Single-view reconstruction does not provide reliable hidden surfaces.
- Blender area and fitted Kimodo motion experiments exist separately. The Studio renderer does not yet import that fitted animation automatically through Godot, nor independently position and animate each actor.
- A separate Wan 2.2 Fun Control ComfyUI experiment used a reference image and depth video. Its recipe is now built into Studio (see Photoreal video above); the first run on Naveen's PC is still to do.
- A Blender environment preview rendered with no missing textures reported. An automatic material-map attempt added no maps.

## Priorities before an end-to-end claim

1. Test import of the existing scene and fitted actor motion with consistent scale and independent paths.
2. Render synchronized depth and color for each camera and frame; record range, format and frame rate.
3. Connect and test the existing Wan control workflow using those outputs; preserve output and provenance.
4. Add safe direct asset downloads, preview and placement, preserving licensing and attribution where required.
5. Validate the full result visually: geometry, camera moves, actor feet, continuity, lighting, timing and final video. Record failures and keep source project files untouched.

## Agent handoff pilot — 9 November 2026

**Objective:** build a usable 3D-to-video workflow with existing scenes and models, plus an editable Films shot prompt. Preserve existing project files and user work.

**Current state (observed):** source at `0.6.105` (historical dev note). The 0.6.105 installer with Films and 3D Studio prompt updates completed successfully on 9 November 2026; version alone does not distinguish local builds. Recheck the installed bundle and source before further work.

**Evidence:** `src/SceneStudio.jsx`, `src/FilmBoard.jsx`, `electron/scene-plan.mjs`, `electron/blender_scene.py` implement editable shot prompts and handoff. Build and existing test suite passed in the prior session; this does not establish visual or live-model correctness. Separate local Blender preview and Wan reference-plus-depth experiments were validated outside Studio.

**Remaining:** direct Poly Haven downloading, visible live mesh placement, independent actor motion, depth export, Wan handoff and Sketchfab integration are not verified end to end. The API was unreachable from the development environment. Generated character meshes require inspection and rigging. Do not describe these as shipped features.

**Next action:** verify network access and actual Poly Haven model-file response; test a downloaded asset through import, placement and Blender render before adding direct downloads. Then test synchronized depth and color before connecting the existing Wan workflow.

**Decision:** retain current local source and project files; reuse existing experiments before downloading large models. **Rejected for now:** assuming thumbnails are a live 3D view or a generated character is already rigged. No tests here establish either claim.

## Recent Studio changes and verification status — 9 Nov 2026

- The interactive 3D view supports GLB props, simple objects, orbit/pan/zoom, on-screen navigation and click-to-place props. A split camera preview, camera frustum and time scrubber provide an approximate staging view. Assigned character GLBs or stand-ins are implemented in source. This is not exact Blender animation, independent actor paths, skeletal playback or synchronized reference video; verify each in the desktop app before relying on it.
- Films has an editable video-prompt field and an optional starter based on existing shot and scene details. 3D Studio has an editable shot prompt carried into its video handoff. New guidance suggests naming the subject, light direction, camera and action and trying one or two restrained details such as haze or glow. No extra model parameters or automatic effects are implied, and no controlled Wan comparison has been run.
- The latest prompt-guidance and character-preview edits are in source and have not been confirmed installed. Version 0.6.105 is reused by local builds, so check the installed bundle rather than inferring feature state from the version alone.
- Vimoo Lite files are downloading separately under `D:\Vimoo-test\models`; generation, GPU fit and quality have not been verified. Keep existing ComfyUI unchanged until a compatible isolated test is ready.


## 3D viewport workspace — 9 November 2026 (source update)

3D view now opens by default with Scene and Camera panes. Choose Split view, Scene only or Camera only. Drag the divider (30–70%), use arrow keys when focused, or double-click to reset. Narrow windows stack the panes. The object list selects existing props; shot controls and the shared time slider remain connected to the same plan. The camera pane keeps a 16:9 frame. Hidden Studio no longer runs this viewport render loop. This remains a blocking preview, not final skeletal animation or a photoreal renderer.

Verification: production build and existing unit suite passed; browser checks cover layout switching, keyboard divider, object addition, themes and narrow windows. No desktop installer or Git push performed in this update. Reference sites did not expose a readable UI during the check; no claim of matching their exact implementation.


### Viewport-first 3D Studio — 10 November 2026
The 3D workspace keeps its stage visible and uses Scene, Characters, Assets, Shots, Camera, Render and Storyboard section panels. Each panel can be closed, and long content scrolls inside the panel. The selected shot inspector and split-view controls remain available. Smaller windows collapse the scene tree. The inspector becomes a drawer on narrow windows. This is still a blocking preview, not a final render.

## Docked workspace and shot playback — 10 November 2026

Open a section from the top row to edit it in the right dock. Drag the dividers or use their arrow keys to resize the scene tree and inspector. Focus view hides both docks and the shot thumbnails while leaving playback within reach. Moving between sections keeps the 3D canvas mounted.

The shared shot transport plays from the selected frame, pauses, steps by one frame, loops the shot, and previews at 0.25×, 0.5×, 1× or 2×. It samples the blocking at 12 fps, matching the Blender preview frame rate. Preview speed is independent of the saved shot duration. When the transport has focus, Space toggles playback, arrows step frames, and Home goes to the start. F frames the selected prop when the scene viewport has focus.

The same playhead drives the Base actor markers and the interactive actor blocking and shot camera. The editor camera remains independent. This phase uses the existing whole-cast movement presets and static props. Independent actor paths, skeletal clips, animated props and lights, camera keyframes, and audio are subsequent work. The rendered storyboard is a separate review surface.

Browser verification covers the dock and Focus view at 1366×768 and 1920×1080, section changes without remounting the canvas, both themes, and frame stepping and playback at 2×. The bridge gait, foot contact and Blender parity checks are pending.

## Settings, GLB clips and sequence playback — 10 November 2026

Studio Settings opens from the gear above the viewport. It reuses the application theme and save preferences. Escape, clicking outside or pressing the gear again closes the menu.

Use Characters to assign a GLB model and its embedded clip name. The 3D viewport samples that clip from the active shot's frame. A missing clip is labeled Animation needed. Preset travel removes net horizontal drift from recognized root tracks, while vertical and cyclic bone motion remain in the clip. This does not calibrate stride length or lock feet to the floor. The browser pose and Blender animation paths still need a parity check.

The transport supports Current shot, Selected shots and All shots. In Selected shots, use the shot-strip checkboxes to include shots in storyboard order. Stop returns to the start of the range. Frame stepping and scrubbing cross shot boundaries, with the viewport evaluating each shot at its local frame. Preview speed includes 1.5×. Shot duration accepts 1–60 seconds. This is a local scene-plan limit and does not change the limits of video generation providers.

Shots retain IDs when edited or reordered. Duplicate creates a new ID for the copy. Existing scene plans receive IDs when loaded. Per-shot actor paths and actions, movement and action pace controls, keyframes, trim/fit policies, undo and redo, animated props, and sound timing remain pending.

The browser check used the existing Surya, Arjun and Moon Walker GLBs with a lightweight bridge blockout. The captured 54-frame sequence exercises the run clips and camera changes across three shots. It does not establish correct chase spacing, gait or foot contact. Embedded GLB textures use local blob URLs in the browser. The viewport clears asset and clip notices when the loaded cast changes.

The scene-plan validation test now checks the new 60-second limit and ID round-trip. The existing invalid-duration test still checks the first second beyond the supported range.


## Edit one shot in the inspector

1. Pick a shot in **Shot sequence**, then open **Shots** or **Inspector**. Select another shot in the strip to edit it. The selected shot stays in the inspector while the playhead previews the sequence.
2. Edit the title, duration, action, camera framing and camera movement. **Advanced · Video prompt** holds the generation prompt. **Edit scene cast** opens Characters, and the direction preset applies to the scene cast together. The camera controls edit the selected shot's single camera.
3. Use the **+** in the sequence to add a shot, **Duplicate shot** to copy its settings, or **Delete shot** to remove it after confirming. Drag a shot's grip onto another shot to move it there. With the grip focused, **Alt+Left** and **Alt+Right** move the shot one place.
4. Use **Save plan** to write the edited plan. The top bar shows whether the plan has unsaved changes. The inspector's **×** or **Escape** closes the dock. Reopening the same shot preserves its scroll position.
5. Open **Render** for Blender, motion preview comparisons and workflow handoff. The playback controls stay available below the viewport when a dock opens.

The inspector opens at 384 CSS pixels. Drag its divider or focus it and use the arrow keys to resize. **Home** on the divider restores the default width.


## Review the same shot in three viewport modes

In **3D View**, choose **Blockout** for a flat silhouette, **Clay** for neutral shading, or **Materials** to see imported surfaces and vertex colors. Both panes use the same display mode, camera timing and animation. Blockout uses the existing meshes, so it does not reduce geometry. These are viewport modes. Blender export still uses its existing blockout renderer.

### Patch import trial

The existing **Import GLB** path loaded three standalone Polyfork models from Patch's public library: Concrete Block Wall, Area Railing, and Masonry Rubble Chunk. All three used vertex colors and a centered floor pivot. For a local GLB, copy the supplied credit into **Assets → Asset credit** so the plan carries it. Use the asset's own licence and credits. Patch's default licence for projects requires the creator's permission for off-platform reuse. See the [Patch terms](https://patch.gg/terms) and [API documentation](https://docs.patch.gg/api-reference/introduction).

The isolated trial verified hashes, dimensions, loading and plan round-trip through Studio with a browser substitute for desktop file dialogs. A permanent Patch browser, textured and compressed GLB coverage, and clay and materials video export are still open.


## Start with The Midnight Platform

1. Open **3D Studio**. A first launch opens the platform paused on its establishing frame. A saved scene opens first when one is available.
2. Choose **Play demo** to watch four shots in 15 seconds. Use the existing playback controls and shot sequence to inspect individual shots.
3. Choose **Make a copy** to edit and save a separate plan, **Start empty** to begin a new scene, or **Open plan** to load a local file. From a saved project, use **View sample** and **Return to project** to browse without replacing it.
4. Select an object in the tree or viewport. Use **Move object** to place it on the floor. In **Assets → Built-in props**, choose **+** on a thumbnail to place a reusable prop.

The platform, props, thumbnails and articulated blocking figures are original bundled assets under the repository MIT licence. No remote assets or paid tools are involved. The live shot camera and actor marks share the playhead. The example uses procedural stand-ins and a planted-step approximation. It still needs real-rig gait validation and a matching Blender animation export. The other example cards, recent project list, drag placement, and quality and lighting presets are pending.

From a project with unsaved edits, **View sample** opens a temporary preview. Use **Return to project** to resume those edits, or **Save previous project** before starting empty or making a copy.

**Save plan** creates an **AnythingO Scene** (.scene) file. Double-click it in Windows to open it in 3D Studio. **Open plan** also accepts older .json plans.


## Larger stage, precise props, and named cameras

1. In **Scene → Stage and timing**, set the stage width, depth, grid spacing and translation snap in metres. Zero disables snapping. Enlarging the stage leaves existing props in place. **Base** shows a top-down guide with placement markers. The 3D editing grid stays out of the shot-camera image. Blender sizes its floor from the saved stage dimensions.
2. Select a prop, then open **Assets → Base transform**. Type world X/Y/Z position (Y is up), rotation in degrees and scale on each axis. Press Enter or leave the field to commit. Use **Lock placement**, **Hide prop**, or **Duplicate prop**. Move object uses the configured translation snap. Reset height returns the asset pivot to floor level. Imported GLBs retain their source scale and pivot.
3. In the editor view, use Perspective, Top, Front, or Side, then **Frame scene**, **Focus selected**, or **Reset editor view**. These controls leave shot cameras alone. **Create camera from view** captures a separate camera. Under **Camera**, name, duplicate, lock, delete, and edit a camera, then select it under **Camera assigned to shot**. Field of view is vertical. Clipping settings are under Advanced.
4. **Project frame rate** supports 12 or 24 fps. Shot durations stay in seconds, frame counts are rounded per shot, and the playhead returns to frame zero when the rate changes. The player shows zero-based frame numbers and MM:SS:FF. Existing 12 fps projects retain their timing. There are no editable keyframes to retime in this build.
5. Open **View sample → Open 24 fps demo** for The Platform Encounter. The read-only sample has 288 frames and cuts at frames 96 and 192. **Make an editable copy** preserves the bundled example. The set and articulated stand-ins reuse original MIT-licensed Midnight Platform assets. Blender's blockout exports match the camera assignments and frame rate. The separate viewport capture uses the articulated poses and live lighting.

Axis gizmos, local/world switching, multi-select, arbitrary grouping, undo, an editable track timeline, and compatible-rig gait verification remain open.
