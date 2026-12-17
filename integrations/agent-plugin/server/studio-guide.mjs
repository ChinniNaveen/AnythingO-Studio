// The order of work for an agent driving Studio (Naveen, 18 Nov 2026: agents drew start frames first and the characters
// after, so faces and places were made up and changed from shot to shot). One rule: who is in it, then what it looks
// like, then what moves. Sent as the server's instructions when an agent connects, and in full by the studio_guide tool,
// which needs no Studio open. The same order is in the knowledge base (flows-app/studio-agent-guide.md).

/** The short form, sent when an agent connects (MCP initialize instructions). */
export const INSTRUCTIONS = [
  'AnythingO Studio makes films on this PC. Work in this order, one rule: who is in it, then what it looks like, then what moves.',
  '1 plan (film_plan_format, create_film or open_film); 2 shape and size (set_picture_size); 3 fix the plan (check_plan, studio_batch for 3+ shot/note/frame/cut edits, set_shot);',
  '4 characters and places (make_pictures, or set_character_sheet/set_place_picture with given frames, then check they appeared); 5 voices (set_character_voice); 6 only now start frames (start_scene, or your own with set_shot_frames, matching the character sheets);',
  '7 models (set_made_with, set_shot videoModel); 8 estimate_scene, ask the person, start_scene for frames, film_audit for preview sheets & synced Video Audit MP4 + sign-off, start_scene again for videos;',
  '9 remake_shots, then finish_film or the Editor (cut_from_film, cut_edit, cut_audit for sheets & Video Audit MP4 before cut_export).',
  'Edit-only (real footage): create_film with no plan, add_media, then the cut tools (cut_audit before cut_export).',
  'Narration and music: sound_list, add_narrator (any voice sample), suggest_narrators (the voices that fit this story), tag_narrator, narrate, make_voice, make_music, sound_status, then cut_edit to place the file.',
  'Ask the person before anything that uses the graphics card or money. Never open or close Studio yourself. Call studio_guide for the whole guide.',
].join(' ');

/** The whole guide, as studio_guide returns it. */
export const GUIDE = {
  rule: 'Who is in it, then what it looks like, then what moves. Frames and videos copy the character and place pictures, so those come before any frame.',
  steps: [
    { step: 1, what: 'Plan the film', tools: ['film_plan_format', 'create_film', 'open_film'], why: 'Read film_plan_format before writing a plan. A film with no plan is edit-only.' },
    { step: 2, what: 'Shape and picture size', tools: ['set_picture_size'], why: 'Tall (9:16) and Best for Shorts. It applies only to pictures made after it, so set it first.' },
    { step: 3, what: 'Fix the plan', tools: ['check_plan', 'studio_batch', 'set_shot', 'add_scene', 'add_shot', 'split_shot', 'remove_shot', 'list_shots'], why: 'check_plan finds shots that fight the action. Use studio_batch whenever wiring 3+ shots, notes, frames, voices, or cut edits in one atomic call. A narrator who is never seen is not a character: keep them out of the cast, or Studio draws a picture of them.' },
    { step: 4, what: 'Characters and places', tools: ['make_pictures', 'set_character_sheet', 'set_place_picture'], why: 'The character sheets and place pictures are what every frame and video copies: faces, clothes, rooms. Ask the person first (graphics card) for make_pictures, or register pre-approved sheets/places with set_character_sheet and set_place_picture. Then list_shots or studio_status to check the pictures really appeared.' },
    { step: 5, what: 'Voices', tools: ['lines_need_voices', 'set_character_voice'], why: 'Talking shots need a voice before their video.' },
    { step: 6, what: 'Start frames', tools: ['start_scene', 'set_shot_frames'], why: 'Only now. start_scene draws them from the pictures (it refuses while a scene\'s pictures are missing). Your own frames with set_shot_frames should match the character sheets. set_made_with frames: given uses only the frames you give (Studio draws none, Wan makes each clip from its start frame); by default Studio draws an end frame only when a shot says what its last frame shows, never for H3. A person can also save pictures in the film\'s stills folder named by shot number (1.2.png is the start frame, 1.2-end.png the end frame): Studio puts each on its card by itself, so check list_shots before drawing over them.' },
    { step: 7, what: 'Which model makes each video', tools: ['set_made_with', 'set_shot'], why: 'set_made_with h3: true switches MiniMax H3 on for the film; set_shot videoModel picks per shot by goal (wan, fal-wan3, h3, h3-picture; the shot\'s own pick wins over the film). A shot asking for H3 while it is off is made with Wan, and the card, the run log, start_scene and list_shots say so.' },
    { step: 8, what: 'Make the scene', tools: ['estimate_scene', 'start_scene', 'film_audit', 'start_overnight'], why: 'estimate_scene, then ask the person (time, graphics card, any money). start_scene makes the frames; run film_audit to generate both preview sheets and a synced Video Audit MP4 (pictures + audio) for the person\'s pre-render sign-off before rendering video (H3/Wan); start_scene again makes the videos. start_overnight does the whole film with nobody there.' },
    { step: 9, what: 'Fix and finish', tools: ['remake_list', 'remake_shots', 'finish_film', 'cut_from_film', 'cut_edit', 'cut_frame', 'cut_audit', 'cut_export'], why: 'Re-make the shots that failed, then finish the film or edit it in the Editor; run cut_audit to inspect both the full preview sheets and synced Video Audit MP4 (with all checks) before cut_export.' },
  ],
  sound: 'Narration and music, any time: sound_list shows narrators, what was made and the makers. add_narrator saves a narrator from any 5 to 15 s voice sample, with tags (age, tones, the stories it suits, languages). Choose the voice for the story, not one voice for everything: suggest_narrators gives the 2 or 3 that fit, with why and a sample line; let the person hear them, then set_made_with narrator makes one the film\'s (with scene, one scene\'s). narrate speaks a script in that voice; make_voice speaks one line; make_music makes a track (free on this PC; online makers need allow_spend_usd and the person\'s OK). sound_status gives the file; cut_edit addItem with its path puts it on a sound lane.',
  edit_only: 'Real footage, no shots to make: create_film with no plan, add_media (Studio asks the person once), then cut_new or cut_read, cut_edit, cut_frame to look, cut_audit before cut_export.',
  batching: {
    when: 'Use studio_batch whenever wiring or updating 3+ shots, shot frames, card notes, narrator tags, character voices, or cut edits. It collapses 20-40 sequential MCP calls into 1 atomic call with pre-validation, snapshot rollback, 1 disk flush, and a compact diff summary.',
    safety: 'GPU/render/spend/export tools (make_pictures, start_scene, start_overnight, remake_shots, finish_film, narrate, make_voice, make_music, cut_export, code_short_render, cut_multilang_build, music_under_narration_build), studio3d_*, and nested studio_batch are blocked inside studio_batch. Pass dry_run: true to validate IDs and paths without writing.',
    example: {
      atomic: true,
      dry_run: false,
      ops: [
        { tool: 'add_scene', args: { title: 'Rainy Alley', first_shot: 'Wide establishing shot of Maya under a neon awning.' } },
        { tool: 'add_shot', args: { scene: '2', title: 'Close-up', action: 'Maya checks her watch.', duration: 4 } },
        { tool: 'set_shot', args: { shot: '2.2', fields: { camera: 'Close-up, 50mm', lighting: 'Cool neon sign spill from screen left' } } },
        { tool: 'set_shot_note', args: { shot: '2.2', note: 'Hold 1s beat before cut', mark: 'TODO' } },
      ],
    },
  },
  three_js_engine: {
    studio3d: '3D Studio can render shots directly with built-in Three.js (no Blender installation required), producing the same shot-XX-01..03.png stills, shot-XX-motion.mp4 clips, previs.mp4, renders.json, and shot-handoff.json for Local H3 (Canny) and Online Reference Video.',
    look_styles: 'Set plan.renderStyle to choose from 8 built-in Three.js look styles: default, claymation, puffy, diorama, cel, glass, ps1, noir-sculpt.',
    motion_pages: 'Motion Shorts and cut_add_animation HTML pages have Three.js bundled offline at runtime via `import * as THREE from "three"` inside the locked sandbox with automatic WebGL preserveDrawingBuffer capture support.',
  },
  animation_principles: [
    'Never leave camera or actor motion on flat linear keys when conveying weight or drama: use speedCurve / eased transitions, anticipation, follow-through, and settle.',
    'Use per-keyframe pose switches (`run` -> `leap` -> `land`) on actor paths instead of looping one static cycle through airborne frames.',
    'Keep every actor and prop grounded with realistic height curves and floor contact shadows; no floating feet or mid-air stops unless falling.',
  ],
  lookdev_qa: [
    'Capture a three-frame strip (first, middle, last frame via studio3d_capture with strip: true) after staging changes to verify framing, headroom, and silhouette readability.',
    'Confirm lighting mood (`plan.lighting`) and 3D look style (`plan.renderStyle`) match across adjacent shots and contact shadows anchor characters before running a full video encode.',
  ],
  directing_rules: {
    summary: 'Zero-VRAM filmmaking craft checks across Camera, Frame, Light, Performance, Edit, and World for storyboard planning, film_audit, studio3d, and cut_audit.',
    core_craft: [
      'Rule 02 (180-degree line): Keep every angle on one side of the axis; keep screen placement and eyelines consistent across shots in a scene.',
      'Rule 04 (Motivated camera): Move the camera only when action or a reveal motivates it; hold static on quiet beats and prefer human operator lag over sterile rail glides.',
      'Rule 06 (Shot-size contrast): Alternate wide, medium, and close framings rather than repeating 3+ consecutive shots at the same size; dirty close-ups with a soft foreground layer (Rule 03).',
      'Rules 09 & 12 (Motivated light & continuity): Name a real key/practical lamp or window source—never flat sourceless glow—leave half the face in shadow, and keep sun/key direction consistent across the scene.',
      'Rules 17-20 (Start early, hold, J/L cuts & cut on action): Start 1s early mid-action, hold 1-2s on listener reactions after key lines, bridge cuts with 0.3s-1.0s J-cut audio leads or L-cut carry-overs, and cut on action or foreground wipes.',
    ],
    checks: [
      '180-degree-line: Flags consecutive scene shots that flip facing/looking/screen left-right or left/right profile without a crossing or re-establishing cue.',
      'light-direction-flip & motivated-light: Flags key/sun direction reversals between consecutive scene shots, flat/even/unmotivated lighting, or interior/night setups without a named practical source.',
      'shot-size-contrast: Flags 3+ consecutive scene shots sharing the exact same shot size.',
      'motivated-camera: Flags unmotivated sweeping/drifting camera phrases or camera moves on static dialogue/quiet moments without action/reveal motivation.',
      'j-l-cut & cut-scale-contrast: Flags consecutive timeline cuts with audio aligned flush on hard cut boundaries (suggesting 0.3s-1.0s J-cut leads or L-cut carry-overs), recognizes existing J/L sound bridges, and flags flat adjacent framing/duration cadence.',
    ],
  },
  rules: [
    'Ask the person before anything that uses the graphics card or money (start_scene, make_pictures, start_overnight, remake_shots, narrate, make_voice, make_music, paid models).',
    'Never open or close Studio yourself; the person opens it from the desktop icon.',
    'Only one ComfyUI at a time: don\'t start another one from the same install.',
    'Look at what was made (list_shots, film_audit, cut_frame, cut_audit) before going on to the next step.',
    'Run film_audit after frames (producing both contact sheets and a synced Video Audit MP4 for pre-render sign-off before rendering H3/Wan video) and cut_audit before cut_export to catch repeats, holds, over-trims, gaps, and H3 usage flags.',
    'Apply directing_rules (180-degree line, motivated light + direction continuity, shot-size contrast, motivated camera moves, cut on action, and 0.3s-1.0s J-cut/L-cut sound bridges) when planning shots and reviewing directingNotes.',
    'Nothing is posted anywhere without the person\'s OK.',
  ],
};
