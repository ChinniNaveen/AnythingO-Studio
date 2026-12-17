# Guide: Motion Shorts (videos drawn in code)

A Motion Short is a 15–60 s video that a writer model draws entirely in code: no graphics card, no AI video model, no stock sound. Start from **Templates → Shorts & social → Idea to YouTube Short (drawn in code)**, type an idea, choose a folder and press Run.

## What happens
1. **Write.** The writer (Claude, OpenRouter models such as Kimi K3.1 Pro, Gemini, OpenAI, Sarvam, a model in Ollama, or the ChatGPT account) gets the idea and the rules below, and answers with a story (markdown) and one HTML page. The request goes through Plugins, so the key and the budget cap apply. The cost shows under *Written by* before the run. Any model works: pick *Other* and write `provider:model`, such as `openrouter:deepseek/deepseek-v4-pro` or `ollama:qwen3:14b`. Small local models often write a page that fails twice; the step then stops and says why.
2. **Check.** `pageProblems` looks for a canvas, `window.seek`, `window.DUR`, and no network, timers or `Math.random`.
3. **Draw.** The page is rendered frame by frame in a locked window with no internet (see *Motion Short renderer* in [desktop-features.md](../desktop-features.md)).
4. **Fix once.** If the page is wrong, or breaks while it is drawn (a script error, no canvas, a frame that takes over 30 s), the error goes back to the writer once. A second failure stops with the reason. A problem on the PC (ffmpeg missing, disk full) is not sent to the writer.
5. **Check** (0.6.115): flashing and the look check, below.
6. **Save.** `<folder>/<name>.mp4`, and in `<folder>/<name>/`: `STORY.md`, `page.html` (so the page can be changed by hand and made again), `contact-sheet.jpg`, `thumbnail.jpg` and `post.json`.

## The rules the writer gets (`motionMessages` in `src/motion-short.mjs`)
- One `<canvas>` at the exact size (1080x1920 vertical or 1920x1080 wide). `window.DUR` in seconds. `window.seek(t)` draws the whole moment `t` from scratch, the same every time: no timers, `requestAnimationFrame`, `Date` or `Math.random` (a seeded random instead).
- `window.sound(sampleRate)` returns `[left, right]` `Float32Array`s built from sine waves, envelopes and filtered noise.
- No network; fonts Georgia, Arial or Consolas (on every Windows PC). For 2D timelines, springs and hand-drawn sketch graphics, vendored MIT libraries are bundled offline at `./__studio-libs/anime.min.js`, `./__studio-libs/rough.js`, and `./__studio-libs/motion-kit.js` (exposing `window.MotionKit`).

## Vendored offline MotionKit (`anime.js` + `Rough.js`)

Studio bundles MIT-licensed `animejs` v3.2.2 (`anime.min.js`), `roughjs` v4.6.6 (`rough.js`), and `motion-kit.js` locally inside `vendor/motion-kit/` (and packaged `resources/motion-libs/` alongside Three.js), never touching the network:

- **Script tags:** Load `./__studio-libs/anime.min.js`, `./__studio-libs/rough.js`, and `./__studio-libs/motion-kit.js` directly in your Motion Short or `cut_add_animation` HTML page (`withMotionKitSupport` in `electron/motion-render.mjs` also rewrites unprefixed local script paths to `./__studio-libs/`).
- **Zero-network `'self'` determinism:** `MOTION_CSP` and `ANIMATION_CSP` enforce `script-src 'self' 'unsafe-inline'` with zero external requests (`blockedRequest`). Drive every `window.MotionKit` helper strictly from `window.seek(t)` with fixed seeds and no timers, `Date`, `Math.random`, or `requestAnimationFrame`:
  - `MotionKit.createSeekTimeline(steps)` wraps `anime.timeline({ autoplay: false })` and evaluates deterministically at `tl.at(t)`.
  - `MotionKit.createRough(canvas, seed)` creates a `Rough.js` canvas drawer; pass explicit integer `seed` values (or deterministic integer step seeds for frame boil) so repeated renders of `t` match byte-for-byte.
  - `MotionKit.withRevealClip`, `MotionKit.twoEdgeRect`, and `MotionKit.springStep` provide reusable deterministic reveals and spring motion.
- **Reference demo:** See `examples/sketch-motion-demo/index.html` for a complete `1080×1920` transparent overlay (`window.DUR = 6.0`, `window.seek(t)`, `window.READY = true`) using `./__studio-libs/` and `window.MotionKit`.
- A hook in the first 1.5 s, at most 6 captions that never overlap (vertical: between 20% and 80% of the height, clear of the phone app's buttons), a payoff, and an ending that loops.
- One big subject, depth, glow, slow camera moves, and never a full-screen flash more than 3 times a second.
- The reply is exactly two fenced blocks: ```` ```markdown ```` (title, logline, beats, and a last `POST: {...}` line with the YouTube title, description, hashtags, tags, 2 thumbnail lines and `thumbAt`) and ```` ```html ````.

The prompt is kept short on purpose (Naveen's rule: thin prompts, thick artifacts). The examples it learnt from are the 7 Nov 2026 Shorts in the Knowledge repo (`motion-shorts/`).

## Checks, thumbnail and post text (0.6.115, #62)
After the Short is drawn, and before any voice or music:

1. **Flashing check** (`flashCheck` in `src/motion-check.mjs`). The average brightness of every frame is measured. A big change (25 of 255, about a tenth, as in the WCAG rule) that turns back is half a flash; more than 3 flashes in any 1 s fails. Checked on real Shorts: The Long Way Down (lightning) has at most 1 flash in a second, Starfall and Dadi's Star none, and a made-up 5-a-second strobe fails. Measured flashing is always sent to the writer to fix. A Short that still flashes after the rounds is kept, but the step's note starts with **NOT SAFE TO POST** and `post.json` says `"safeToPost": false`.
2. **Look check** (`checkShort`). The writer gets the page rules again, its page and the contact sheet (5 frames across the Short and 6 around the busiest moment, with times), scores it from 1 to 10 and names the worst 3 spots (captions overlapping or cut off, a subject too small, empty or muddy frames, flashing, a missing or cut-off logo). Under 8, or with flashing, it sends the whole fixed page, which is drawn again. At most 2 rounds (`motionCheck`: 2, 1 or 0 for flashing only). A fix that breaks the page is thrown away and the version before it kept. Writers that can see pictures: Claude, OpenRouter, OpenAI, Gemini and Ollama (a vision model). Sarvam and the ChatGPT account only get the flashing check, in words. Any model that refuses the picture (a text-only model on OpenRouter, say) is asked once more in words, so measured flashing still gets fixed. If the look check itself fails (a model that refuses pictures, say), the Short is kept with a note. The cost before the run includes the look check rounds.
3. **Thumbnail** (`thumbnail.jpg`, IPC `motion-finish`). The frame at the writer's `thumbAt` (60% of the way through if it gave none), the top part darkened, and the writer's 2 headline lines, each shrunk to fit the width, white then yellow. Drawn by Flows' own page (`thumbnailPage` in `electron/motion-render.mjs`) in the same locked window, so Hindi and other scripts work wherever Windows has the font.
4. **post.json** (`postJson`). Title (at most 100 characters), description with the hashtags, tags (under 500 characters in all), `madeForKids: false`, the caption languages, `safeToPost`, the flashing numbers, the look check score and worst spots, and the paths of the video, thumbnail, contact sheet, story and page. The YouTube post queue reads this file (see below). The writer gives it as the last line of its story (`POST: {...}`); without it the title comes from the story's first heading.

**Captions in more than one language** (`motionCaptions`, `captionRule`). English by default; `English + Hindi` shows the English line with the Hindi under it, a little smaller, the same meaning in natural words; any languages work (up to 3, joined with +). For Indian scripts the writer is told to use Nirmala UI, which every Windows PC has. A voiceover speaks the first language.

**Your logo at the end** (`motionLogo`, `LOGO_RULE`). Choose a PNG, JPG or WebP (a transparent PNG works best). The page gets it as `window.LOGO`, and the writer is told to bring it into the scene in the last 3 s in a way that fits the story (made of stars or particles taken from its pixels, lit by the subject, rising from water), never redrawn or recoloured, then hold it whole in the middle for the last 1.5 s. With a logo the Short ends on it instead of looping.

**Tried in the cloud (8 Nov 2026).** A 30 s Short, *The Last Night of the Lighthouse*, English + Hindi captions, a logo made of the ships' lights, went through the real step and the real `motion-render`, `motion-check` and `motion-finish` handlers in Electron under Xvfb. The writer's replies were written by hand there (no API keys in the cloud). Drawing 900 frames took about 1.5 minutes and joining them about 30 s. In the first look check the logo sat on the lighthouse tower (score 6); the fix tilted the camera into the sky, and the second check scored 8 and kept it. Output: h264 1080x1920 + AAC, 30.0 s, thumbnail, contact sheet and post.json.

## Posting to YouTube on a schedule (0.6.116, #63, #64)
1. **Once:** in your own Google account, make a Google Cloud project, turn on YouTube Data API v3, set the OAuth consent screen to External with yourself as a test user (then Publish app, or Google signs you out every 7 days), make an OAuth client of type Desktop app and download its JSON. In Studio: Plugins → Accounts → YouTube → Sign in with YouTube, choose the JSON, pick your channel. The card shows the channel name.
2. **Add Shorts:** Add Shorts… and choose each Short's `post.json`. A Short marked not safe to post is refused.
3. **Rhythm:** every few hours (12 by default, with an optional first post time), every day at a time, or on chosen days. Save rhythm.
4. **Start posting.** Shorts due in the next 2 days go to YouTube as Private with their publish time; YouTube makes each one public at its time, even with the PC off. Studio sends the rest as their time comes near (it checks every 10 minutes while open). Pause stops new uploads.
5. **Report:** the page (and the morning report the agent reads) says what was posted, what's waiting, what failed after 2 tries, and any video YouTube kept locked Private. That happens to projects YouTube hasn't audited: switch those by hand in YouTube Studio, and send the audit form (linked on the page) to stop it.

YouTube gives each project 10,000 units a day. Studio counts an upload as 1,600 and a thumbnail as 50, so about 6 Shorts a day; more wait until after midnight Pacific time.

## Which writer
Claude Opus 5.5 made the test Shorts. Small local models often break the page; they are free, so they are offered, and a broken page gets one fix before the run stops.

## Voiceover and music (0.6.95)
Both are optional and off by default; any voice or music model works.

- **Voiceover** (`motionVoice`, `company:model:voice`): OpenAI (`openai:gpt-4o-mini-tts:onyx`), ElevenLabs (`elevenlabs:eleven_multilingual_v2:<voice id>`), Gemini (`gemini:gemini-2.5-flash-preview-tts:Charon`), Sarvam (`sarvam:bulbul:v3:shubh`) or Chatterbox on this PC (`chatterbox:local:default`, from `D:\AI-Voice\chatterbox`, waits for the graphics card line). With a voice on, the writer also sends a ```voice block, one `start seconds | words` line per caption (at most 2.5 words a second), and the captions show the same words. A reply without it goes back to the writer once.
- **Music** (`motionMusic`, `company:model`): ACE-Step on this PC (`ace-step:local`, ComfyUI, the same graph as the Music tab), ElevenLabs Music (`elevenlabs:music_v1`) or any Replicate model (`replicate:owner/model`, sent `prompt` and `duration`). With music on, the page's own sound is told to make effects only, and the writer sends a ```music line that describes the track.
- **Mixing** (`electron/motion-sound.mjs`, IPC `motion-sound`). Each line is made and measured, then placed at its time or just after the line before it (`placeLines`), so lines never overlap. The page's sound and the music (looped if short, faded at the end) duck about 8 dB under the voice (`sidechaincompress`), and the whole mix is levelled to -14 LUFS for YouTube. The picture is copied, never drawn again; the version before the mix is kept as `<name>/picture-and-code-sound.mp4`. A voice or music that fails (no key, no ComfyUI) leaves the Short as it was and says why in the step's note.
- **Cost** shows under the choices before the run (`soundCostText`). Keys and the budget cap come from Plugins; ElevenLabs is a new plugin (`xi-api-key`).

Checked in the cloud with real ffmpeg (tones for voice and music): every mix came out H.264 + AAC 48 kHz stereo at the exact length, the bed dropped from -17.6 to -25.8 dB RMS under the voice and came back after it. No real voice or music model has been called yet (no keys in the cloud), and Chatterbox and ACE-Step have not been run from this step on the PC.


## The same window for animations on top (0.6.231, #301)

The Editor's **Animation** button and `cut_add_animation` draw any page in this format on a see-through canvas, and lay it over a cut as a see-through WebM. Such a page may also load files from its own folder (scripts, fonts and pictures) and Studio's own fonts, and wait with `window.READY`. See [Studio Cut](studio-cut.md).
