// The tools Studio offers to Claude Code, Codex and its own chat panel. Kept apart from mcp-server.mjs so Studio can read
// the same list (the server starts listening as soon as it is loaded).
const scene = { scene: { type: 'string', description: 'The scene number, such as "2".' } };
export const STUDIO_BATCH_MAX_OPS = 60;
export const STUDIO_BATCH_ALLOWED_TOOLS = Object.freeze([
  'add_scene',
  'add_shot',
  'remove_shot',
  'split_shot',
  'set_shot',
  'set_shot_frames',
  'set_shot_note',
  'set_character_voice',
  'set_character_sheet',
  'set_place_picture',
  'set_picture_size',
  'set_made_with',
  'add_narrator',
  'tag_narrator',
  'cut_new',
  'cut_edit',
  'cut_add_animation',
]);
export const STUDIO_BATCH_BLOCKED_TOOLS = Object.freeze([
  'make_pictures',
  'start_scene',
  'start_overnight',
  'remake_shots',
  'finish_film',
  'make_voice',
  'make_music',
  'narrate',
  'cut_export',
  'code_short_render',
  'cut_multilang_build',
  'music_under_narration_build',
]);
const studioScene = { sceneId: { type: 'string', description: 'The scene ID from studio3d_context.' } };
const studioTransaction = { ...studioScene, revision: { type: 'integer' },
  requestId: { type: 'string', description: 'Unique per operation. Reuse only to retry the identical request.' } };
const requiredTransaction = ['sceneId', 'revision', 'requestId'];
const xyz = { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 };
// Studio Cut (#92). The edit commands' schemas come from the cut model's one definition table. In the installed app the
// model is copied next to this file (package.json extraResources); from the code it is in src/.
const { commandSchemas, HOUSE_STYLES } = await import('./cut-model.mjs').catch(() => import('../../../src/cut-model.mjs'));
const { SET_TEMPLATE_IDS } = await import('./studio-set-templates.mjs').catch(() => import('../../../src/studio-set-templates.mjs'));
const { BRUSH_PRESET_IDS } = await import('./studio-prop-brush.mjs').catch(() => import('../../../src/studio-prop-brush.mjs'));
const { WEATHER_KINDS } = await import('./studio-weather.mjs').catch(() => import('../../../src/studio-weather.mjs'));
const { CROWD_KINDS, CROWD_LOOPS, CROWD_PALETTE_IDS, CROWD_VEHICLES } = await import('./studio-crowds.mjs').catch(() => import('../../../src/studio-crowds.mjs'));
const { PAD_STYLES, TOUCH_INSTRUMENT_IDS, UNDER_NARRATION_PRESET_IDS } = await import('./under-narration-score.mjs').catch(() => import('../../../src/under-narration-score.mjs'));
// The title styles a thumbnail may use, the same rule as electron/cut-thumbnail.mjs (a test keeps them equal).
const THUMB_HOUSES = Object.entries(HOUSE_STYLES).filter(([, h]) => ['Titles and hooks', 'Story', 'Fun'].includes(h.group)).map(([id]) => id);
const cutRef = { cut: { type: 'string', description: 'The cut\'s name from cut_list, or the full path of its .cut.json file.' } };
export const CUT_TOOLS = [
  { name: 'cut_list', description: 'The Studio Cut timelines saved in the open film (07-export), with their size and length.', inputSchema: { type: 'object', properties: {} } },
  { name: 'cut_new', description: 'Start an empty cut in the open film. vertical makes a 1080x1920 cut for Shorts; otherwise 1920x1080 unless width and height are given.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, vertical: { type: 'boolean' }, width: { type: 'integer' }, height: { type: 'integer' }, fps: { type: 'number' }, background: { type: 'string', description: 'A colour like #000000.' } }, required: ['name'] } },
  { name: 'cut_read', description: 'The cut in short form: its lanes (video, title, caption, sound), each item with its id, start, end and length in seconds, and the total length.', inputSchema: { type: 'object', properties: cutRef, required: ['cut'] } },
  { name: 'cut_edit', description: 'Change the cut with one command, or many as one batch (one undo takes a batch back). Clips must be inside the open film folder or an allowed folder. Times are seconds; style sizes and positions are fractions of the frame. Bad arguments are refused and the cut is not changed. The reply is short: ok, the total length, the undo steps and what changed (items added, changed and removed); full: true, or cut_read, gives the whole cut.', inputSchema: { type: 'object', properties: { ...cutRef, edit: { oneOf: commandSchemas(), description: 'One command object.' }, full: { type: 'boolean', description: 'Reply with the whole cut instead of what changed.' } }, required: ['cut', 'edit'] } },
  { name: 'cut_undo', description: 'Undo the last edit of the cut (a batch counts as one).', inputSchema: { type: 'object', properties: cutRef, required: ['cut'] } },
  { name: 'cut_redo', description: 'Redo the last undone edit of the cut.', inputSchema: { type: 'object', properties: cutRef, required: ['cut'] } },
  { name: 'cut_frame', description: 'The cut\'s finished frame at a time, with clips, dissolves, titles and captions, as a picture to look at.', inputSchema: { type: 'object', properties: { ...cutRef, time: { type: 'number', minimum: 0, description: 'Seconds from the start.' } }, required: ['cut', 'time'] } },
  { name: 'cut_export', description: 'Start making the cut into an MP4 next to its .cut.json (never over an earlier export). Returns a job id at once. preset says where it is going: youtube (1920x1080), shorts (1080x1920, Shorts and Reels), best (the cut\'s own size, most detail) or small (at most 720 on the short side); left out, it follows the cut\'s shape. A preset of another shape is fitted with bars, or filled from the centre with fit "fill". It uses the graphics card\'s video encoder (NVENC, AMF or Quick Sync) when one works on this PC, else the processor; it spends nothing.', inputSchema: { type: 'object', properties: { ...cutRef, name: { type: 'string', description: 'The file name. The cut\'s name if left out.' }, preset: { type: 'string', enum: ['youtube', 'shorts', 'best', 'small'] }, fit: { type: 'string', enum: ['bars', 'fill'], description: 'When the preset is another shape than the cut. bars if left out.' }, stems: { type: 'boolean', description: 'Also write one WAV per sound lane (clips, score, songs, dialogue, effects, ambience), the whole mix as a WAV and a cue sheet (text and CSV) in a "<name> stems" folder beside the MP4, so the sound can be finished in FL Studio or another app.' } }, required: ['cut'] } },
  { name: 'cut_export_stop', description: 'Stop the running export. The half-made file is removed.', inputSchema: { type: 'object', properties: { job: { type: 'string', description: 'The job id from cut_export. The running export if left out.' } } } },
  { name: 'cut_export_status', description: 'How far an export is: running with progress 0 to 1, done with the file, or failed with the reason. A finished export has been checked for flashing: flash is { ok, worst, at } (worst is the most flashes in any second, at the time in seconds; more than 3 is not safe for people with photosensitive epilepsy) and flash_note says it in words. Tell the person when ok is false, before they post it.', inputSchema: { type: 'object', properties: { job: { type: 'string', description: 'The job id from cut_export. The latest export if left out.' } } } },
  { name: 'cut_add_animation', description: 'Put an animation page on the On top lane: an .html file that draws on a see-through canvas and sets window.DUR (seconds) and window.seek(t), such as a Shorts overlay with captions, a countdown, HUD tags and an end card. Studio draws it in a locked window (no network; it may read files in its own folder), saves it as a see-through video in the film\'s media/animations and adds it at start, the full frame. Inter, JetBrains Mono and every font that comes with Studio are there for it; offline MotionKit helpers are also bundled at ./__studio-libs/anime.min.js, ./__studio-libs/rough.js, and ./__studio-libs/motion-kit.js (exposing window.MotionKit for deterministic window.seek(t) timelines and hand-drawn sketch graphics). Drawing takes about 3 s per second of animation; the same page at the same size is drawn once and used again.', inputSchema: { type: 'object', properties: { ...cutRef, page: { type: 'string', description: 'Full path of the .html page (inside the open film or an allowed folder).' }, start: { type: 'number', minimum: 0, description: 'Timeline seconds it starts. 0 if left out.' }, length: { type: 'number', minimum: 0, description: 'Seconds to show. The whole animation if left out.' } }, required: ['cut', 'page'] } },
  { name: 'cut_from_film', description: 'A new cut from the open film\'s chosen takes, in board order (the same takes and order as finish_film), with the film\'s chosen music on the sound lane. A tall (9:16) film makes a 1080x1920 cut unless vertical is false.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, vertical: { type: 'boolean' } } } },
  { name: 'cut_thumbnail', description: 'A thumbnail for the video from a frame of the cut: the picture at a time (clips, pictures and animations, without the cut\'s own titles and captions) with 2 to 4 big words in a title style, at YouTube\'s size (1280x720, or 1080x1920 for a tall cut). Returns the picture to look at. save true also writes "<cut> thumbnail.jpg" beside the cut (never over an earlier one, under 2 MB). Pick a striking frame with a clear face or subject, and short, curious words.', inputSchema: { type: 'object', properties: { ...cutRef, time: { type: 'number', minimum: 0, description: 'Seconds from the start of the cut: the frame to use.' }, words: { type: 'string', minLength: 1, maxLength: 40, description: '1 to 6 words, best 2 to 4, such as "HE NEVER CAME BACK".' }, house: { type: 'string', enum: THUMB_HOUSES, description: 'A title style (poster if left out): ' + THUMB_HOUSES.join(', ') + '.' }, place: { type: 'string', enum: ['top', 'middle', 'bottom'], description: 'Where the words go. middle if left out.' }, save: { type: 'boolean', description: 'Also save it as a JPEG. false (look first) if left out.' } }, required: ['cut', 'time', 'words'] } },
  { name: 'cut_audit', description: 'Audit a Studio Cut timeline and render paginated 4-column JPEG preview sheets plus a synced Video Audit MP4 (FFmpeg-only, zero GPU) checking repeat clips, over-trims, static holds, missing files, timeline gaps, dialogue overflow, flat emotion runs, shape mismatches, H3 usage flags, and J/L-cut / scale-contrast directing notes. Run before cut_export.', inputSchema: { type: 'object', properties: { ...cutRef, maxPerSheet: { type: 'integer', minimum: 4, maximum: 60, description: 'Tiles per sheet page (4 to 60).' }, single: { type: 'boolean', description: 'Put all beats on one preview sheet.' }, overwrite: { type: 'boolean', description: 'Overwrite previous audit sheets and video instead of archiving them.' }, video: { type: 'boolean', description: 'Also render an FFmpeg Video Audit MP4 connecting all beat pictures with audio (default true).' } }, required: ['cut'] } },
  { name: 'cut_search_footage', description: 'Search footage in the open film and cut by spoken dialogue (narration word timings, SRT/VTT subtitles, shot dialogue) or visual metadata (shot descriptions, locations, characters, notes, filenames, and cached tags). Read-only and zero-GPU: returns ranked clips with timestamps and snippets ready for cut_edit addItem.', inputSchema: { type: 'object', properties: { query: { type: 'string', minLength: 1, maxLength: 200, description: 'Words or phrase to search for in dialogue, shot descriptions, locations, notes or clip names.' }, kind: { type: 'string', enum: ['all', 'dialogue', 'visual'], description: 'Filter by match type: all (default), dialogue (spoken lines and subtitles), or visual (descriptions, scenes, tags, notes and filenames).' }, limit: { type: 'integer', minimum: 1, maximum: 30, description: 'Maximum ranked hits to return (1 to 30, default 12).' }, ...cutRef }, required: ['query'] } },
  { name: 'cut_hybrid_retime', description: 'Fit a narration or dialogue clip into a target slot when it overruns: squeeze speech up to 1.25x via natural audio tempo and stretch paired video smoothly via setpts, scaling linked caption timings in one undoable step (opt-in; keeps standard narration pauses-only by default).', inputSchema: { type: 'object', properties: { ...cutRef, soundId: { type: 'string', description: 'Dialogue or sound clip id. Left out: picks the active dialogue clip.' }, videoId: { type: 'string', description: 'Paired video clip id. Left out: picks the overlapping or tied video clip.' }, captionId: { type: 'string', description: 'Optional caption item id to scale alongside the speech. Left out: scales overlapping captions.' }, targetDuration: { type: 'number', minimum: 0.05, description: 'Target slot duration in seconds. Left out: uses the paired video clip length.' }, maxAudioTempo: { type: 'number', minimum: 1, maximum: 2, description: 'Maximum speech speed multiplier (default 1.25 to keep voices natural).' } }, required: ['cut'] } },
];
// Narration and music (build order item 2, 19 Nov 2026): the Sound page's makers for agents. Files land in Studio's
// sound folder, which cut_edit may use.
const spend = { allow_spend_usd: { type: 'number', minimum: 0, description: 'Only for an online voice or music maker: the most the person agreed to spend, in US dollars. Ask them first. Not needed on this PC.' } };
// The same lists as src/voice-fit.mjs (the plugin ships on its own, so they are written here; a test keeps them equal).
const VOICE_AGES = ['child', 'young', 'adult', 'old'];
const VOICE_TONES = ['calm', 'warm', 'deep', 'bright', 'dramatic', 'playful', 'serious', 'mysterious', 'gentle', 'energetic'];
const VOICE_SUITS = ['documentary', 'science', 'kids', 'comedy', 'horror', 'mystery', 'drama', 'romance', 'action', 'news', 'poetry', 'devotional', 'history', 'adverts'];
const voiceTags = {
  age: { type: 'string', enum: VOICE_AGES }, tones: { type: 'array', items: { type: 'string', enum: [...VOICE_TONES] }, description: 'How the voice sounds.' },
  suits: { type: 'array', items: { type: 'string', enum: [...VOICE_SUITS] }, description: 'The stories it suits.' }, languages: { type: 'array', items: { type: 'string', enum: ['en', 'te', 'hi', 'ta', 'kn', 'ml'] }, description: 'Languages it reads well.' },
};
export const SOUND_TOOLS = [
  { name: 'sound_list', description: 'Studio\'s sounds: the saved narrators, the narration, voices and music made so far (newest first, with their files), and the voices and music makers there are (free on this PC, or online with the person\'s key). Starts nothing.', inputSchema: { type: 'object', properties: {} } },
  { name: 'add_narrator', description: 'Save a narrator from any voice sample on this PC: 5 to 15 s of one person speaking calmly (WAV, MP3, FLAC, M4A or OGG), with its exact words. A tense sample makes tense lines sound tense. The sample is copied into Studio\'s sound folder. Uses no graphics card and no money.', inputSchema: { type: 'object', properties: {
    name: { type: 'string', description: 'The narrator\'s name, such as S12.' }, gender: { type: 'string', enum: ['man', 'woman'], description: 'For reading Telugu with a built-in voice of the same kind.' },
    sample: { type: 'string', description: 'Full path of the calm voice sample.' }, sample_words: { type: 'string', description: 'The exact words said in the sample.' },
    tense_sample: { type: 'string', description: 'Optional: full path of a tense sample of the same voice.' }, tense_words: { type: 'string' }, reads_telugu: { type: 'boolean', description: 'true when the sample itself is Telugu.' }, ...voiceTags }, required: ['name', 'gender', 'sample', 'sample_words'] } },
  { name: 'narrate', description: 'Narrate a whole script in a saved narrator\'s voice on this PC (free; uses the graphics card): sentence by sentence with natural pauses, joined into one MP3 in Studio\'s sound folder. English or Telugu. Starts and answers at once with a job; sound_status gives the file.', inputSchema: { type: 'object', properties: {
    narrator: { type: 'string', description: 'A narrator name from sound_list. Leave out to use the open film\'s narrator (the scene\'s own when scene is given).' }, scene: { type: 'string', description: 'With no narrator: the film scene this is for, so its own narrator reads it.' }, script: { type: 'string', description: 'The words. A blank line is a longer pause.' }, language: { type: 'string', enum: ['en', 'te'] }, name: { type: 'string', description: 'A name for the file.' } }, required: ['script'] } },
  { name: 'tag_narrator', description: 'Change a saved narrator\'s tags, so Studio can suggest it for the stories it fits. Uses no graphics card and no money.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, gender: { type: 'string', enum: ['man', 'woman'] }, ...voiceTags }, required: ['name'] } },
  { name: 'suggest_narrators', description: 'The 2 or 3 saved narrators that fit a story best, each with why (the story\'s kind, mood, audience and language against each narrator\'s tags), and a sample line from the story to hear them with. Leave out story to use the open film\'s. Starts nothing; let the person hear the voices (narrate the sample line) before choosing, then set_made_with narrator.', inputSchema: { type: 'object', properties: {
    story: { type: 'string', description: 'What the story is about, its mood and who it is for, or the script itself.' }, language: { type: 'string', enum: ['en', 'te', 'hi'] }, scene: { type: 'string', description: 'A scene of the open film, to suggest for that scene.' }, count: { type: 'integer', minimum: 1, maximum: 3 } } } },
  { name: 'make_voice', description: 'Speak one line (up to 3000 characters) with a voice from sound_list: Chatterbox on this PC (free, the default) or an online voice (OpenAI, ElevenLabs, Gemini, Sarvam; costs money, needs allow_spend_usd). Starts and answers at once with a job.', inputSchema: { type: 'object', properties: {
    text: { type: 'string' }, voice: { type: 'string', description: 'A voice from sound_list, like company:model:voice. chatterbox:local:default if left out.' }, name: { type: 'string' }, ...spend }, required: ['text'] } },
  { name: 'make_music', description: 'Make a music track: ACE-Step on this PC (free, the default; uses the graphics card) or an online maker (ElevenLabs Music, a Replicate model; costs money, needs allow_spend_usd). Starts and answers at once with a job; sound_status gives the file.', inputSchema: { type: 'object', properties: {
    prompt: { type: 'string', description: 'Mood, instruments, tempo, such as "warm cinematic strings, slow build".' }, seconds: { type: 'number', minimum: 10, maximum: 240 }, model: { type: 'string', description: 'A music maker from sound_list. ace-step:local if left out.' },
    bpm: { type: 'number' }, key: { type: 'string' }, lyrics: { type: 'string', description: 'Words to sing (ACE-Step). Instrumental if left out.' }, seed: { type: 'integer' }, name: { type: 'string' }, ...spend }, required: ['prompt'] } },
  { name: 'sound_status', description: 'How far the narration, voice or music is: running with its step, done with the file and its length, failed with the reason, or stopped.', inputSchema: { type: 'object', properties: { job: { type: 'string', description: 'The job from narrate, make_voice or make_music. The latest if left out.' } } } },
  { name: 'sound_stop', description: 'Stop the narration, voice or music being made. Nothing half-made is kept.', inputSchema: { type: 'object', properties: { job: { type: 'string' } } } },
];
export const MULTILANG_TOOLS = [
  {
    name: 'cut_multilang_build',
    description: 'Build YouTube-ready multi-language audio tracks (te, hi, or any Maya 2 language) synced 1:1 against English timings.json or Studio Cut spans. Runs Route-A Maya 2 -> Chatterbox VC -> GPU FP16 Wav2Vec2 alignment in Studio\'s single-GPU mutex queue (with isolated HF_HOME), enforces non-overlap (prev_end + 0.25 s) and atempo <= 1.15, mixes with shared music master.wav using two-pass -14 LUFS loudnorm with exact video duration parity, and exports languages/<lang>.wav, .mp3, .srt, -timing.json, preview-<lang>.mp4, LANGUAGES.md, and POST-<lang>.md.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Project folder where languages/ and POST-<lang>.md are exported. Defaults to the open film folder.' },
        slug: { type: 'string', description: 'Short or film slug for titles and POST-<lang>.md headers.' },
        englishTimingsPath: { type: 'string', description: 'Full path to English timings.json or Studio .cut.json.' },
        englishTimings: { type: 'object', description: 'Inline English timings.json or Studio Cut JSON object (alternative to englishTimingsPath).' },
        laneId: { type: 'string', description: 'Optional Studio Cut lane id (e.g. "dialogue" or "caption") when syncing against a .cut.json.' },
        videoPath: { type: 'string', description: 'Optional rendered English MP4 path for exact duration parity and preview-<lang>.mp4 generation.' },
        videoDuration: { type: 'number', minimum: 0.1, description: 'Explicit video duration in seconds (optional when videoPath is given).' },
        musicPath: { type: 'string', description: 'Optional shared music master.wav path to duck (-7 dB, sidechain 0.03/6:1/40/450) under narration.' },
        narrator: {
          type: 'object',
          description: 'Locked narrator voice target for Chatterbox VC.',
          properties: {
            name: { type: 'string' },
            gender: { type: 'string', enum: ['m', 'f'] },
            calm: { type: 'string', description: 'Full path to narrator calm reference WAV.' },
          },
        },
        languages: {
          type: 'array',
          minItems: 1,
          description: 'Target languages with translated lines matching English line count 1:1.',
          items: {
            type: 'object',
            properties: {
              lang: { type: 'string', description: 'Language code (e.g. "te", "hi").' },
              title: { type: 'string', description: 'Localized video title for LANGUAGES.md and POST-<lang>.md.' },
              description: { type: 'string', description: 'Localized description.' },
              cta: { type: 'string', description: 'Localized subscribe call-to-action line.' },
              hashtags: { type: 'string', description: 'Localized hashtags.' },
              lines: {
                type: 'array',
                minItems: 1,
                description: 'Translated lines matching English timings 1:1 (strings or { text, say, mood, audioPath }).',
                items: { oneOf: [{ type: 'string' }, { type: 'object' }] },
              },
              digitMap: { type: 'object', description: 'Optional phrase-to-digit overrides for SRT captions.' },
              prebuiltLineWavs: { type: 'array', items: { type: 'string' }, description: 'Optional pre-generated WAV paths per line (skips GPU TTS).' },
            },
            required: ['lang', 'lines'],
          },
        },
      },
      required: ['languages'],
    },
  },
  {
    name: 'cut_multilang_verify',
    description: 'Verify exported multi-language audio tracks in languages/ for exact video duration parity, -14 ± 0.5 LUFS loudness, true peak <= -1.0 dBTP, zero line overlaps (min 0.25 s gap), atempo <= 1.15, and required SRT/LANGUAGES.md/POST-<lang>.md deliverables.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Project folder containing languages/. Defaults to the open film folder.' },
        languagesDir: { type: 'string', description: 'Explicit languages/ folder path (optional when projectDir is provided).' },
        videoPath: { type: 'string', description: 'Optional English video MP4 path to verify exact duration parity against.' },
        videoDuration: { type: 'number', minimum: 0.1, description: 'Optional expected video duration in seconds.' },
        langs: { type: 'array', items: { type: 'string' }, description: 'Optional subset of language codes to verify (defaults to all *-timing.json files).' },
      },
    },
  },
];
export const CODE_SHORT_TOOLS = [
  {
    name: 'code_short_preview',
    description: 'Preview Gate for a narrated Code-Drawn Short (external HTML/Canvas/Three.js scene folder): syncs lines.js/timings.js/parts.js from approved timings.json, exports English voice-sample-en.mp3, captures 12 keyframe stills + title-only thumb.jpg (2D or 3D mode), stitches keyframes.jpg via FFmpeg, and auto-deletes temp PNG stills so disk never fills. Inspect keyframes.jpg and audition voice-sample-en.mp3 before calling code_short_render.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneDir: { type: 'string', description: 'Full path to the external HTML/Canvas/Three.js scene folder containing index.html.' },
        entryHtml: { type: 'string', description: 'Entry HTML file inside sceneDir (default index.html).' },
        renderMode: { type: 'string', enum: ['2d', '3d'], description: '2d canvas or 3d Three.js WebGL capture mode (default 2d).' },
        timingsFile: { type: 'string', description: 'Full path to approved English timings.json.' },
        narrationWav: { type: 'string', description: 'Optional full path to English narration.wav to export voice-sample-en.mp3.' },
        outputDir: { type: 'string', description: 'Output directory for keyframes.jpg, thumb.jpg, and voice-sample-en.mp3.' },
        workDir: { type: 'string', description: 'Configurable scratch/work directory (placed on the project output drive).' },
        outroHoldSec: { type: 'number', minimum: 0, maximum: 30, description: 'Outro hold added after last spoken line end (default 3.5 s).' },
        thumbTimeSec: { type: 'number', minimum: 0, description: 'Timestamp in seconds for title-only thumb.jpg (default 1.2 s).' },
        includeInlineImages: { type: 'boolean', description: 'Return keyframes.jpg and thumb.jpg inline for visual inspection (default true).' },
      },
      required: ['sceneDir'],
    },
  },
  {
    name: 'code_short_render',
    description: 'Full Render & Two-Pass Mix for a narrated Code-Drawn Short: enforces mandatory voiceApproved and keyframesApproved preview gates, renders 1080x1920 @ 30fps video.mp4 onto workDir, mixes narration + music/master.wav with two-pass loudnorm (-14 LUFS, TP <= -1.0 dBTP, -map_metadata -1, +faststart) -> short.mp4, writes POST.md with Fact notes (auto-tagging UNCHECKED sources), and runs verification.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneDir: { type: 'string', description: 'Full path to the external scene folder containing index.html.' },
        entryHtml: { type: 'string', description: 'Entry HTML file inside sceneDir (default index.html).' },
        renderMode: { type: 'string', enum: ['2d', '3d'], description: '2d or 3d render mode.' },
        slug: { type: 'string', description: 'Short slug identifier.' },
        title: { type: 'string', description: 'Display title for POST.md.' },
        narrator: { type: 'string', description: 'Narrator label (for example S12 or F3).' },
        timingsFile: { type: 'string', description: 'Full path to approved English timings.json.' },
        narrationWav: { type: 'string', description: 'Full path to narration.wav.' },
        musicMasterWav: { type: 'string', description: 'Optional full path to music/master.wav.' },
        outputDir: { type: 'string', description: 'Final output folder for short.mp4 and POST.md.' },
        workDir: { type: 'string', description: 'Configurable work folder for intermediate video.mp4 and mix_pre.wav.' },
        approvals: {
          type: 'object',
          description: 'Approval gate state. Both voiceApproved and keyframesApproved must be true before render runs.',
          properties: {
            voiceApproved: { type: 'boolean' },
            keyframesApproved: { type: 'boolean' },
            timingsSignature: { type: 'string' },
            explicitUserConfirmation: { type: 'boolean' },
            confirmationReason: { type: 'string' },
          },
        },
        allowExplicitOverride: { type: 'boolean', description: 'Permit rendering when explicitUserConfirmation is recorded by the user.' },
        post: { type: 'object', description: 'Metadata and Fact notes for POST.md generation (unverified sources auto-tagged UNCHECKED).' },
        keepIntermediateVideo: { type: 'boolean', description: 'Keep silent video.mp4 after short.mp4 succeeds (default false).' },
      },
      required: ['sceneDir', 'narrationWav'],
    },
  },
  {
    name: 'code_short_verify',
    description: 'Verify a finished Code-Drawn Short (short.mp4) using FFmpeg ebur128 loudness/true-peak analysis, duration parity against timings.json (+ 3.5 s outro), resolution check, and optional Whisper word-match check (>= 98%).',
    inputSchema: {
      type: 'object',
      properties: {
        shortFile: { type: 'string', description: 'Full path to finished short.mp4.' },
        timingsFile: { type: 'string', description: 'Optional full path to approved timings.json for duration parity and Whisper comparison.' },
        expectedDurationSec: { type: 'number', minimum: 0.1, description: 'Optional explicit expected duration in seconds.' },
        requireWhisper: { type: 'boolean', description: 'Fail QA if Whisper word-match check is unavailable (default false).' },
        checkJsonFile: { type: 'string', description: 'Optional path to write JSON verification report.' },
      },
      required: ['shortFile'],
    },
  },
];
export const UNDER_NARRATION_TOOLS = [
  {
    name: 'music_under_narration_build',
    description: 'Compose, validate, render (CPU/FluidSynth via music-skill), QA-check, and auto-promote an under-narration orchestral score aligned to voice/timings.json. Cues start 0.275 s before each sentence, melodic touches land only in pauses and the logo build, out-of-range notes (such as vibraphone > MIDI 89) auto-octave cleanly, FluidSynth temp stems route to the configured project/work temp folder and clean up on success, and out/master.wav + out/preview.mp3 auto-promote into music/.',
    inputSchema: {
      type: 'object',
      properties: {
        projectDir: { type: 'string', description: 'Absolute path to the Short or Film project folder (defaults to the open project when omitted in Studio).' },
        slug: { type: 'string', description: 'Optional piece slug for the temp working folder name.' },
        timingsPath: { type: 'string', description: 'Optional absolute path to timings.json (defaults to <projectDir>/voice/timings.json).' },
        preset: { type: 'string', enum: [...UNDER_NARRATION_PRESET_IDS], description: `Under-narration score preset: ${UNDER_NARRATION_PRESET_IDS.join(', ')}.` },
        title: { type: 'string', description: 'Piece title written into song.json.' },
        bpm: { type: 'number', minimum: 40, maximum: 200, description: 'Base tempo in BPM (40 to 200).' },
        touch: { type: 'string', enum: [...TOUCH_INSTRUMENT_IDS], description: 'Primary melodic touch instrument played in pauses between spoken lines.' },
        touch2: { type: 'string', enum: ['', ...TOUCH_INSTRUMENT_IDS], description: 'Optional secondary touch instrument (auto-clamped to its MIDI range, e.g. vibes <= 89).' },
        pad: { type: 'string', enum: [...PAD_STYLES], description: 'Held bed style under narration: strings or soft (low piano + cellos).' },
        logoChord: { type: 'string', description: 'Chord symbol for the logo/CTA ending build (e.g. Dadd9, Cadd9, Gadd9).' },
        seed: { type: 'integer', minimum: 0, description: 'Deterministic seed integer.' },
        brief: { type: 'string', description: 'Short musical description recorded in song.json.' },
        cues: {
          type: 'array',
          description: 'Optional per-sentence cues overriding the preset arc: [{ line, label, chord, intensity, flags }].',
          items: {
            type: 'object',
            properties: {
              line: { type: 'integer', minimum: 1 },
              label: { type: 'string' },
              chord: { type: 'string' },
              intensity: { type: 'number', minimum: 0, maximum: 1 },
              flags: { type: 'string', description: 'Space-separated flags: pulse=heart|low|pizz|tick, hush, swell, choir, airy, drone, bubbles, silent, horn.' },
            },
            required: ['line', 'chord', 'intensity'],
          },
        },
        tempRoot: { type: 'string', description: 'Optional work drive / base temp directory for FluidSynth temp stems (defaults to <projectDir>/.tmp-music/<slug>).' },
        dryRun: { type: 'boolean', description: 'When true, validates and writes song.json without running FluidSynth render.' },
      },
    },
  },
];
export const TOOLS = [
  { name: 'studio3d_context', description: 'Read the visible 3D Studio scene, selected object, cameras, shots, playback, bundled assets, curated setTemplates and supported commands. Inspect before making changes.', inputSchema: { type: 'object', properties: {} } },
  { name: 'studio3d_capture', description: 'Capture the current shot camera as an image without moving playback. Use in a visual MCP client. With strip: true you get the start, middle and end frames of the active shot side by side in one picture: check the camera is on the right side, the action stays in frame and moving things move, before any video is made.', inputSchema: { type: 'object', properties: { ...studioScene, strip: { type: 'boolean', description: 'Start, middle and end of the active shot side by side.' } }, required: ['sceneId'] } },
  { name: 'studio3d_apply', description: 'Apply a reversible batch in the active scene in app chat. Use exact XYZ metres. For add_primitive supply kind (box or wall) and position. For add_local_asset supply assetId and position. For apply_set_template supply templateId from studio3d_context.setTemplates (optional replaceProps default true, applyLighting default true, applyCamera default true, applyCrowds default false; preserves characters and shots). For paint_prop_brush supply presetId from studio3d_context.brushPresets, mode ("scatter" with points [[x,z], ...] and optional radius/spacing/seed/scaleJitter/avoidCollisions, or "line" with start [x,z], end [x,z], optional spacing/align "tangent"|"perpendicular"/yawOffset/avoidCollisions). For set_weather supply weather { kind: "none"|"rain"|"snow"|"fog"|"dust", intensity: 0..1, wind: 0..1, windAngle: 0..360, wetness: 0..1 } (or null to clear). For set_crowds supply crowds [...] (up to 6 groups, <= 24 total background extras; null or [] clears; kept separate from hero characters and rendered in both RGB and Z-Depth). For add_crowd_lane supply crowd { name, kind: "walkers"|"milling"|"drivers", points: [[x,y,z], ...], count: 1..12, width, radius, speed, loop: "wrap"|"pingpong", palette, vehicle }. For set_actor_path supply shotId, actor (a name from studio3d_context) and keyframes [{ time: seconds into the shot, position: XYZ }]; the actor walks straight between them. clear_actor_path takes shotId and actor. set_music takes file (a sound file on this PC) and offset (the music time, in seconds, at the start of the scene); file "" takes the music off. set_cues takes cues [{ time: seconds in the music, to the millisecond, label }] and replaces the beat cues of the scene (music first). Primitives are stand-ins. Report only completed operations.',
    inputSchema: { type: 'object', properties: { ...studioTransaction, commands: { type: 'array', minItems: 1, maxItems: 12, items: {
      type: 'object', properties: { op: { type: 'string', enum: ['add_primitive', 'add_local_asset', 'apply_set_template', 'paint_prop_brush', 'set_weather', 'set_crowds', 'add_crowd_lane', 'move_object', 'transform_object', 'add_camera', 'position_camera', 'assign_camera', 'set_actor_path', 'clear_actor_path', 'set_music', 'set_cues'] },
        assetId: { type: 'string', description: 'Bundled asset ID returned by studio3d_context.' },
        templateId: { type: 'string', enum: [...SET_TEMPLATE_IDS], description: 'apply_set_template: curated set template ID returned by studio3d_context.setTemplates.' },
        replaceProps: { type: 'boolean', description: 'apply_set_template: replace existing props (default true) or append alongside them (false).' },
        applyLighting: { type: 'boolean', description: 'apply_set_template: also apply the template lighting preset (default true).' },
        applyCamera: { type: 'boolean', description: 'apply_set_template: also add/assign the template wide framing camera (default true).' },
        applyCrowds: { type: 'boolean', description: 'apply_set_template: also add the template background crowd lanes when available (default false).' },
        presetId: { type: 'string', enum: [...BRUSH_PRESET_IDS], description: 'paint_prop_brush: brush preset ID from studio3d_context.brushPresets.' },
        mode: { type: 'string', enum: ['scatter', 'line'], description: 'paint_prop_brush: scatter along points or evenly spaced line from start to end.' },
        points: { type: 'array', maxItems: 64, items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 }, description: 'paint_prop_brush scatter: XZ world points [[x, z], ...].' },
        start: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'paint_prop_brush line: start [x, z] in metres.' },
        end: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2, description: 'paint_prop_brush line: end [x, z] in metres.' },
        radius: { type: 'number', minimum: 0.5, maximum: 12 },
        spacing: { type: 'number', minimum: 0.6, maximum: 10 },
        seed: { type: 'integer' },
        align: { type: 'string', enum: ['tangent', 'perpendicular'] },
        yawOffset: { type: 'number' },
        scaleJitter: { type: 'number', minimum: 0, maximum: 0.4 },
        avoidCollisions: { type: 'boolean' },
        weather: {
          type: ['object', 'null'],
          description: 'set_weather: deterministic weather settings or null to clear.',
          properties: {
            kind: { type: 'string', enum: [...WEATHER_KINDS] },
            intensity: { type: 'number', minimum: 0, maximum: 1 },
            wind: { type: 'number', minimum: 0, maximum: 1 },
            windAngle: { type: 'number', minimum: 0, maximum: 360 },
            wetness: { type: 'number', minimum: 0, maximum: 1 },
          },
        },
        crowds: {
          type: ['array', 'null'],
          maxItems: 6,
          description: 'set_crowds: replace all background crowd groups (max 6 groups, <= 24 total extras) or null/[] to clear.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              kind: { type: 'string', enum: [...CROWD_KINDS] },
              points: { type: 'array', minItems: 1, maxItems: 16, items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3 } },
              count: { type: 'integer', minimum: 1, maximum: 12 },
              width: { type: 'number', minimum: 0.5, maximum: 8 },
              radius: { type: 'number', minimum: 0.5, maximum: 12 },
              speed: { type: 'number', minimum: 0.4, maximum: 12 },
              loop: { type: 'string', enum: [...CROWD_LOOPS] },
              seed: { type: 'integer' },
              palette: { type: 'string', enum: [...CROWD_PALETTE_IDS] },
              vehicle: { type: 'string', enum: [...CROWD_VEHICLES] },
            },
          },
        },
        crowd: {
          type: 'object',
          description: 'add_crowd_lane: single background crowd or vehicle lane to add.',
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            kind: { type: 'string', enum: [...CROWD_KINDS] },
            points: { type: 'array', minItems: 1, maxItems: 16, items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 3 } },
            count: { type: 'integer', minimum: 1, maximum: 12 },
            width: { type: 'number', minimum: 0.5, maximum: 8 },
            radius: { type: 'number', minimum: 0.5, maximum: 12 },
            speed: { type: 'number', minimum: 0.4, maximum: 12 },
            loop: { type: 'string', enum: [...CROWD_LOOPS] },
            seed: { type: 'integer' },
            palette: { type: 'string', enum: [...CROWD_PALETTE_IDS] },
            vehicle: { type: 'string', enum: [...CROWD_VEHICLES] },
          },
        },
        kind: { type: 'string', enum: ['box', 'wall'] }, name: { type: 'string' }, position: xyz, target: xyz, rotation: xyz, scale: xyz,
        fov: { type: 'number' }, id: { type: 'string' }, cameraId: { type: 'string' }, shotId: { type: 'string' },
        actor: { type: 'string', description: 'Actor name from studio3d_context.' }, keyframes: { type: 'array', maxItems: 12, items: { type: 'object', properties: { time: { type: 'number' }, position: xyz }, required: ['time', 'position'] } },
        file: { type: 'string', description: 'set_music: the sound file.' }, offset: { type: 'number', description: 'set_music: the music time (s) at the scene start.' },
        cues: { type: 'array', maxItems: 400, items: { type: 'object', properties: { time: { type: 'number' }, label: { type: 'string' } }, required: ['time'] } } }, required: ['op'],
    } } }, required: [...requiredTransaction, 'commands'] } },
  { name: 'studio3d_undo', description: 'Undo the last 3D agent batch if no other edit has been made since. Read the active scene revision first.',
    inputSchema: { type: 'object', properties: studioTransaction, required: requiredTransaction } },
  { name: 'studio_guide', description: 'Read this first: the order to work in Studio (characters and places before any frame, then frames, then videos), which tools each step uses, and the rules (ask before using the graphics card or money). Works with Studio closed.', inputSchema: { type: 'object', properties: {} } },
  { name: 'studio_status', description: 'Is Studio open, which film is open, and is something being made right now? running says what (pictures, one shot, a film or overnight run), the step, the shot and since when; last_failed says why a step or a run stopped, including ComfyUI not starting.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'studio_batch',
    description: 'Apply 1 to 60 fast metadata, storyboard blocking, narrator metadata, or Studio Cut timeline operations in ONE atomic call with upfront validation, snapshot rollback on error, 1 disk flush, and a compact diff summary (~95% fewer tokens than 30 separate calls). Prefer studio_batch whenever wiring 3+ shots, frames, notes, voices, or cut edits. GPU/spend/export tools (make_pictures, start_scene, start_overnight, remake_shots, finish_film, narrate, make_voice, make_music, cut_export, code_short_render, cut_multilang_build, music_under_narration_build), studio3d_*, and nested studio_batch are blocked.',
    inputSchema: {
      type: 'object',
      properties: {
        ops: {
          type: 'array',
          minItems: 1,
          maxItems: STUDIO_BATCH_MAX_OPS,
          description: 'Ordered array of 1 to 60 { tool, args } operations.',
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', enum: [...STUDIO_BATCH_ALLOWED_TOOLS], description: 'Whitelisted non-GPU metadata, blocking, narrator tag, or cut operation.' },
              args: { type: 'object', description: 'Arguments object for the selected tool.' },
            },
            required: ['tool', 'args'],
          },
        },
        atomic: { type: 'boolean', description: 'Roll back the entire batch to the pre-batch snapshot if any operation fails (default true).' },
        dry_run: { type: 'boolean', description: 'Validate all ops, target IDs, file paths, and cut edits without modifying any files on disk (default false).' },
      },
      required: ['ops'],
    },
  },
  { name: 'list_scenes', description: 'The open film\'s scenes, with the shots left in each and what they would cost.', inputSchema: { type: 'object', properties: {} } },
  { name: 'estimate_scene', description: 'What a scene would cost and how long it would take, using the film\'s chosen models. Starts nothing.', inputSchema: { type: 'object', properties: scene, required: ['scene'] } },
  { name: 'start_scene', description: 'Start making a scene in Studio. The first call makes its frames and voices. Call it again, after the person has checked the frames, to make the videos. This uses the graphics card for a long time. Ask the person first. It is refused until the person has passed any approval stop in Studio. Paid models are refused unless allow_spend_usd covers the estimate, which the person must agree to.', inputSchema: { type: 'object', properties: { ...scene, allow_spend_usd: { type: 'number', description: 'The most the person agreed to spend, in US dollars.' } }, required: ['scene'] } },
  { name: 'film_plan_format', description: 'The rules and fields for a film plan, and the recipes. Read this before create_film. It gives the same rules Studio gives its own writer, even when Studio is closed.', inputSchema: { type: 'object', properties: { recipe: { type: 'string', description: 'A recipe id, to include its rules.' } } } },
  { name: 'create_film', description: 'Create a new film in Studio and open it. With a plan you wrote, it is a film Studio makes shot by shot. With no plan, it is an edit-only film for footage that already exists: it opens in the Editor, with no shots to make; bring the footage in with add_media. Pass folder (e.g. "F:\\\\AnythingO-Films") when creating on another drive or outside a project; otherwise with a project open, the film goes in the films folder of that project. This makes no pictures and spends nothing. A recipe adds approval stops that only the person can pass, in Studio.', inputSchema: { type: 'object', properties: { name: { type: 'string' }, script: { type: 'string', description: 'With a plan, the script. With no plan, a short description of the edit.' }, recipe: { type: 'string', description: 'short-drama, product-ad, showcase or shorts-loop. Needs a plan.' }, plan: { type: 'object', description: 'See film_plan_format. Leave out for an edit-only film.' }, shape: { type: 'string', enum: ['wide', 'tall'], description: 'wide (16:9) or tall (9:16, for Shorts). wide if left out.' }, folder: { type: 'string', description: 'Optional parent folder on a local drive (e.g. "F:\\\\AnythingO-Films" or "E:\\\\AnythingO-Shorts") where the film folder should be created.' } }, required: ['name'] } },
  { name: 'add_media', description: 'Bring videos, pictures or sound from anywhere on this PC into the open film\'s media folder, so Studio Cut can use them. Studio asks the person once, on screen, before copying files from outside the film; nothing is copied if they say no. Files already in the film are left where they are. Returns each file\'s path in the film.', inputSchema: { type: 'object', properties: { files: { type: 'array', minItems: 1, maxItems: 200, items: { type: 'string' }, description: 'Full paths, such as D:\\Footage\\clip.mp4.' } }, required: ['files'] } },
  { name: 'open_film', description: 'Open an existing film in Studio from its folder (a full path to a folder with project.json or flows-board.json). Makes nothing and spends nothing. Refused while Studio is making something.', inputSchema: { type: 'object', properties: { folder: { type: 'string', description: 'The film folder, such as D:\\Films\\My Film.' } }, required: ['folder'] } },
  { name: 'what_runs_unattended', description: 'What Studio can do with nobody there, what stops and waits, what needs a person, and what is not ready.', inputSchema: { type: 'object', properties: {} } },
  { name: 'stop', description: 'Stop what Studio is making. Finished files stay.', inputSchema: { type: 'object', properties: {} } },
  { name: 'read_morning_report', description: 'The report from the last "Make it overnight" run: what was made, what failed, and what it decided by itself.', inputSchema: { type: 'object', properties: {} } },
  // Running a whole film: look, fix the plan, make it overnight, re-make what failed, finish.
  { name: 'list_shots', description: 'The film shape (wide 16:9 or tall 9:16) and every shot of the open film (or one scene): its plan, its frames as picture files you can open and look at, what the picture check said about each frame, its video, its plan problems and whether it is on the re-make list. Starts nothing.', inputSchema: { type: 'object', properties: { scene: { type: 'string', description: 'Only this scene, such as "2". Leave out for the whole film.' } } } },
  { name: 'check_plan', description: 'Checks the shot plan in code: an over-the-shoulder shot with one person, a camera or end position that fights the action, "no X" wording that gets X drawn, and a method Studio does not have ready (FFGO), plus advisory directing_notes (180-degree line, light continuity, shot-size contrast, motivated camera). Says which are fixed by themselves and which need set_shot. Starts nothing.', inputSchema: { type: 'object', properties: {} } },
  { name: 'set_shot', description: 'Change one shot\'s plan, its route ("exact" draws the frames over 2 or 3 of its 3D layout pictures, so people stand where the layout puts them) or put it on the re-make list with a reason. Frames already made stay until the shot is re-made.', inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The shot id from list_shots, such as "scene-2-3". Safer than the number, which can shift when shots are hidden.' }, shot: { type: 'string', description: 'The shot number, such as "2.3".' }, fields: { type: 'object', description: 'Any of: action, characters, location, lighting, camera, cameraMove, emotion, continuesFrom (the shot number or id this one starts from: its first frame is the real last frame of that clip), firstFrame, lastFrame, mustKeep, stillPrompt, videoPrompt, neverShow, physics, brief, inFrame, duration, propsStart and propsEnd (a prop\'s state at the start and end, such as "lantern dark" then "lantern glowing"), title (renames the card), talkLeft (in a two-person talking shot, the name of the person on the left of the picture; lip sync needs it), videoModel (the goal for a non-talking shot\'s video; "" is Auto. "wan": start exactly on my picture, Wan 2.2 between frames on this PC, free, best for rain, storms, heights and big moves. "fal-wan3": start exactly on my picture, online with Wan 3.0 on fal, paid with the person\'s fal key, so ask first and pass allow_spend_usd to the run. "h3": same faces as the cast, MiniMax H3 from the character sheets and place picture (or, with nobody from the cast in it, from the shot\'s own picture), free, about a minute. "h3-picture": like my picture with the cast\'s faces, MiniMax H3 from the shot\'s start frame and the sheets. The two H3 picks need H3 switched on for the film under Made with, after the person agrees to its licence. A shot\'s own pick wins over the film\'s Made with; list_shots shows each pick, where it came from, its price and why), slowMotion (smooth slow motion for this shot, whatever makes it: 2 is half speed and twice as long, 4 is quarter speed, 1 is normal, "" uses the film\'s; new frames are drawn in between with RIFE, or on the processor when RIFE is not set up; the slowed clip has no sound; talking shots keep normal speed), talkRoute ("h3" makes a talking shot with MiniMax H3 and the voice as a guide: any number of faces, mouths move around the words, about 6 s at most; "infinitetalk" or "" is real lip sync for up to two faces) and dialogue (replaces all its lines, written like  Meera: "Keep it safe for me."  Surya (voiceover): "I will." ; a voice made from the old lines then shows as out of date).' }, route: { type: 'string', enum: ['normal', 'exact'] }, layout_pictures: { type: 'array', items: { type: 'string' }, description: '2 or 3 picture files of the shot\'s 3D layout: start, middle, end.' }, remake_reason: { type: 'string', description: 'Puts the shot on the re-make list with this reason.' }, remake_what: { type: 'string', enum: ['frames', 'video'] }, edit_only: { type: 'boolean', description: 'true for a shot made in the edit (title, black frame, freeze frame, caption): it keeps its number but is never drawn or rendered. false makes it a normal shot again.' } } } },
  { name: 'set_shot_frames', description: 'Set a shot\'s start picture, end picture or both from picture files on this PC, safely while Studio is open. A file outside the film folder is copied into its 03-stills\\scenes\\scene-NN folder first (never over another file). Replacing start with a new image automatically clears any leftover stale end frame unless end or keep_end: true is passed. Give "" to take a frame off. Starts nothing.', inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The shot id from list_shots.' }, shot: { type: 'string', description: 'The shot number, such as "3.6".' }, start: { type: 'string', description: 'The start picture file.' }, end: { type: 'string', description: 'The end picture file.' }, keep_end: { type: 'boolean', description: 'Set true to keep an existing end frame when replacing start without passing end.' } } } },
  { name: 'set_shot_note', description: 'Set a shot\'s card note, mark, and/or circle-on-frame visual review pin ({ time, bbox, note }), or a scene\'s note, safely while Studio is open (only what you give changes; the rest of the board file is kept). mark: OK (looks right), REDO, TODO, CUT (taken out of the story: kept on the board, never drawn, rendered, checked or joined), or "" to clear it. Starts nothing.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, shot: { type: 'string', description: 'The shot number, such as "3.6".' }, scene: { type: 'string', description: 'A scene number, to set that scene\'s note instead of a shot\'s.' }, note: { type: 'string', description: 'The whole new note. "" clears it.' }, append: { type: 'boolean', description: 'Add note as a new line after the note already there instead of replacing it.' }, mark: { type: 'string', enum: ['OK', 'REDO', 'TODO', 'CUT', ''] }, pin: { type: 'object', additionalProperties: false, description: 'Circle-on-frame visual review pin { time, bbox: { x, y, w, h, fw?, fh? }, note?, id? }.', properties: { id: { type: 'string' }, time: { type: 'number', minimum: 0 }, bbox: { type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'], properties: { x: { type: 'number', minimum: 0 }, y: { type: 'number', minimum: 0 }, w: { type: 'number', exclusiveMinimum: 0 }, h: { type: 'number', exclusiveMinimum: 0 }, fw: { type: 'number', exclusiveMinimum: 0 }, fh: { type: 'number', exclusiveMinimum: 0 } } }, note: { type: 'string' }, resolved: { type: 'boolean' } }, required: ['time', 'bbox'] }, clear_pins: { type: 'boolean', description: 'Clear all frame pins on this shot.' } } } },
  { name: 'add_scene', description: 'Add a new scene to the open film, with its first shot: at the end, or after a given scene. Studio numbers it after the last scene unless you give a free number. Then add_shot adds more shots and set_shot sets each one. Starts nothing.', inputSchema: { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string', description: 'What happens in the scene.' }, first_shot: { type: 'string', description: 'What happens in its first shot. The description if left out.' }, scene: { type: 'string', description: 'A free scene number, such as "4" or "3B". Left out: the next number.' }, after: { type: 'string', description: 'The scene it comes after. Left out: the end of the film.' } }, required: ['title'] } },
  { name: 'add_shot', description: 'Add a new shot to a scene of the open film, after a given shot or at the end of the scene. Shot numbers in that scene shift to make room (ids do not). Use set_shot afterwards for camera, lighting and the rest. Starts nothing.', inputSchema: { type: 'object', properties: { scene: { type: 'string', description: 'The scene number, such as "21".' }, title: { type: 'string' }, action: { type: 'string', description: 'What happens in the shot.' }, dialogue: { type: 'string', description: 'Lines like  Meera: "Keep it safe for me."' }, characters: { type: 'string' }, location: { type: 'string' }, camera: { type: 'string' }, duration: { type: 'number' }, after: { type: 'string', description: 'The id or number of the shot it comes after. Left out: the end of the scene.' } }, required: ['scene', 'title'] } },
  { name: 'remove_shot', description: 'Take a shot off the board (hidden, never deleted: its card, frames and clips stay on disk and Studio\'s Undo brings it back). The other shots keep their numbers. To keep a cut shot visible instead, use set_shot_note with mark CUT. Starts nothing.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, shot: { type: 'string', description: 'The shot number, such as "3.6".' } } } },
  { name: 'split_shot', description: 'Split one shot into two shorter ones (list_shots suggests it for fights, contact and crowds, which come out better as one move per shot). The first half of its timed beats (0-2s: ...) or of its action stays on the shot, which keeps its id, frames, video and lines; part 2 is a new card right after it with the rest and the same people, place and camera. Starts nothing.', inputSchema: { type: 'object', properties: { id: { type: 'string' }, shot: { type: 'string', description: 'The shot number, such as "3.6".' } } } },
  { name: 'story_changes', description: 'Which shots\' made frames, videos or voices no longer match their story (the action, dialogue, camera and so on changed after they were made), by scene, with what changed. keep: shot ids or numbers whose files are fine as they are. Nothing is made again by itself. Starts nothing.', inputSchema: { type: 'object', properties: { keep: { type: 'array', items: { type: 'string' } } } } },
  { name: 'lines_need_voices', description: 'Every line whose speaker has no picked voice yet, and every voice made before its lines changed, by scene. gate: true makes the film\'s talking shots wait (and never design a voice by itself) until each speaker has a picked voice; false turns that off. Starts nothing.', inputSchema: { type: 'object', properties: { gate: { type: 'boolean' } } } },
  { name: 'set_character_voice', description: 'Pick a character\'s voice from a reference clip on this PC (a full path to a .wav, .mp3 or .flac). Talking shots then speak with it instead of designing a new voice, and the character counts as having a picked voice. "" takes the pick off. Voices already made stay until made again. Starts nothing.', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'The character name, as in list_shots or the cast.' }, file: { type: 'string' } }, required: ['name', 'file'] } },
  { name: 'set_character_sheet', description: 'Register an approved character sheet image (.png, .jpg, .jpeg, .webp) for a character from any full path on this PC (copies external files into 03-stills\\from-flows), or "" to clear it. Useful when bringing external or pre-generated cast sheets into Studio before start_scene. Starts nothing.', inputSchema: { type: 'object', properties: { character: { type: 'string', description: 'The character name or key, as in list_shots or cast.' }, path: { type: 'string', description: 'Full path to the character sheet image, or "" to clear.' } }, required: ['character', 'path'] } },
  { name: 'set_place_picture', description: 'Register an approved place/establishing picture (.png, .jpg, .jpeg, .webp) for a location, place name, or scene (copies external files into 03-stills\\from-flows), or "" to clear it. Starts nothing.', inputSchema: { type: 'object', properties: { place: { type: 'string', description: 'Location name, set key, or scene number/title.' }, path: { type: 'string', description: 'Full path to the place picture image, or "" to clear.' } }, required: ['place', 'path'] } },
  { name: 'set_picture_size', description: 'Picture size and film shape. size: Fast (1024) for quick first looks, or Best (1536, the usual) for sharper faces. shape: wide (16:9, the usual) or tall (9:16, for Shorts and vertical music videos: pictures and clips 720x1280, finished 1080x1920). Give one or both. Applies to what is made from now on; list_shots says the current shape.', inputSchema: { type: 'object', properties: { size: { type: 'string', enum: ['fast', 'best'] }, shape: { type: 'string', enum: ['wide', 'tall'] } } } },
  { name: 'set_made_with', description: 'The open film\'s Made with makers: h3 (true switches MiniMax H3 on for this film, so shots set to it or picked by Auto are made from the character sheets; Studio checks it is installed; until the person has agreed to its licence on screen once on this computer, only they can switch it on), image and video (free makers only: this PC or Auto; paid makers are the person\'s choice on the film screen). A shot asking for H3 while it is off is made with Wan, and the card, the run log, start_scene and list_shots say so. frames: which frames Studio draws: auto (a start frame, and an end frame only when the shot says what its last frame shows), both (start and end for every shot made between frames), given (only the frames you give with set_shot_frames: Studio draws none, and Wan makes each clip from its start frame). Never end frames for H3. Nothing given: shows the makers and the choices.', inputSchema: { type: 'object', properties: { h3: { type: 'boolean' }, frames: { type: 'string', enum: ['auto', 'both', 'given'] }, image: { type: 'string', enum: ['local-qwen-2512', 'local-qwen', 'auto'] }, video: { type: 'string', enum: ['local-wan', 'auto'] }, slow_motion: { type: 'integer', enum: [1, 2, 4], description: 'The film\'s slow motion for every non-talking shot that has none of its own: 1 normal, 2 half speed, 4 quarter speed.' }, narrator: { type: 'string', description: 'The film\'s narrator, a name from sound_list (suggest_narrators finds the ones that fit). With scene: that scene\'s own narrator, "" to go back to the film\'s.' }, scene: { type: 'string', description: 'With narrator: the scene it is for.' } } } },
  { name: 'make_pictures', description: 'Make the character and place pictures the film is missing. Uses the graphics card for a while. Ask the person first. ComfyUI is checked first: Studio starts it when it can (comfyui in the answer says so), and refuses with the reason when it can\'t, so "started" means the work is really under way. studio_status shows the picture being made.', inputSchema: { type: 'object', properties: {} } },
  { name: 'start_overnight', description: 'Make it overnight: the whole film with nobody there, in phases (first frames, picture check, later frames, check, voices, videos). Uses the graphics card for hours. Ask the person first. Refused until the person has passed any approval stop in Studio. Paid models are refused unless allow_spend_usd covers the estimate, which the person must agree to.', inputSchema: { type: 'object', properties: { allow_spend_usd: { type: 'number', description: 'The most the person agreed to spend, in US dollars.' } } } },
  { name: 'remake_list', description: 'The shots to make again, each with its reason: frames that failed the picture check, videos that failed their check, and shots marked Redo. Starts nothing.', inputSchema: { type: 'object', properties: {} } },
  { name: 'remake_shots', description: 'The re-make list\'s one button: takes off what failed and makes it again, frames first and then videos. Uses the graphics card. Ask the person first.', inputSchema: { type: 'object', properties: { shots: { type: 'array', items: { type: 'string' }, description: 'Only these shot numbers. Leave out for the whole list.' } } } },
  { name: 'finish_film', description: 'Join the chosen clips into the finished film, with the music chosen in Studio and subtitles. vertical makes the 1080x1920 cut for Shorts instead. It starts and answers at once; studio_status shows "Finishing the film" until the file is in the film\'s 07-export folder, then last_finish names it. Uses no graphics card and spends nothing.', inputSchema: { type: 'object', properties: { vertical: { type: 'boolean' } } } },
  { name: 'film_audit', description: 'Audit the open film\'s storyboard and render paginated 4-column JPEG preview sheets plus a synced Video Audit MP4 (FFmpeg-only, zero GPU) with cast references, checking repeat media, static holds, missing frames, dialogue overflow, flat emotion runs, shape mismatches, H3 usage flags, and advisory directing_notes / directingNotes (180-degree line, light continuity, shot-size contrast, motivated camera). Run after frames and before rendering video.', inputSchema: { type: 'object', properties: { scene: { type: 'string', description: 'Only audit this scene number, such as "2". Leave out for the whole film.' }, maxPerSheet: { type: 'integer', minimum: 4, maximum: 60, description: 'Tiles per sheet page (4 to 60).' }, single: { type: 'boolean', description: 'Put all beats on one preview sheet.' }, overwrite: { type: 'boolean', description: 'Overwrite previous audit sheets and video instead of archiving them.' }, video: { type: 'boolean', description: 'Also render an FFmpeg Video Audit MP4 connecting all beat pictures with audio (default true).' }, audio: { type: 'string', description: 'Optional narration or audio track path to sync with storyboard pictures.' } } } },
  ...SOUND_TOOLS,
  ...CUT_TOOLS,
  ...MULTILANG_TOOLS,
  ...CODE_SHORT_TOOLS,
  ...UNDER_NARRATION_TOOLS,
];

// These use the graphics card or money. Studio's chat panel asks the person with an Allow button before each one.
export const ASKS_FIRST = new Set(['start_scene', 'make_pictures', 'start_overnight', 'remake_shots', 'narrate', 'make_voice', 'make_music']);
export const MULTILANG_ASKS_FIRST = new Set(['cut_multilang_build', 'code_short_render', 'music_under_narration_build']);
