// Talking shots: a voice for each character, the shot's lines spoken in those voices, then a lip-synced clip.
// Voices come first, so people can hear and change them before any picture is animated.
// Tools: VoxCPM2 designs a voice from words, IndexTTS2 speaks the lines, InfiniteTalk moves the mouth.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { readFilmBoard, updateFilmDetails, DETAILS_FILE } from './film-board.mjs';
import { rebaseFilmDetails } from './path-rel.mjs';
import { atomicWrite } from './safe-fs.mjs';
import { shapeSizes } from '../src/film-shape.mjs';
import { buildNarrationTimings, timingsPathFor } from '../src/narration-timings.mjs';
import { alignVoxcpm2Words, VOXCPM2_PROBE_LAYER } from '../src/voxcpm-word-timing.mjs';

const words = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const exists = async (file) => { try { await stat(file); return true; } catch { return false; } };
const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'voice';
const onCamera = (line) => !/^(voice|v\.?o|off|from behind)/i.test(line.screen || 'on');

async function nextFile(folder, stem, ext) {
  await mkdir(folder, { recursive: true });
  for (let n = 1; n < 10000; n += 1) { const file = join(folder, `${stem}-v${String(n).padStart(3, '0')}${ext}`); if (!await exists(file)) return file; }
  throw new Error('Too many versions.');
}

/** Words that describe a character's voice, from what the film already says about them. */
export function voiceDesign(character) {
  if (character.voice?.pick) return words(character.voice.pick).slice(0, 240);
  const kind = /robot|android|machine/i.test(`${character.kind} ${character.description}`) ? 'A small robot with a soft, slightly metallic voice' : words(character.description).split(/(?<=[.!?])\s+/)[0].split(/,\s*(?:wearing|in a|with a)\b/i)[0];
  return words(`${kind}. ${character.profileEmotion || ''}`).slice(0, 240);
}

export const SAMPLE_LINE = 'I have been waiting a long time for this. ... Tell me what happened, and do not leave anything out.';

export const DESIGN_SCRIPT = `import json, math, os, re, sys, numpy as np, soundfile as sf, torch
from voxcpm import VoxCPM
model_dir, design, line, out = sys.argv[1:5]
probe_out = sys.argv[5] if len(sys.argv) > 5 and sys.argv[5] else None
model = VoxCPM.from_pretrained(model_dir, load_denoiser=False, **({"optimize": False} if probe_out else {}))

probe_state = None
if probe_out:
    try:
        tts = getattr(model, "tts_model", None)
        base_lm = getattr(tts, "base_lm", None)
        layers = getattr(base_lm, "layers", None)
        tok = getattr(tts, "text_tokenizer", None)
        kv_cache = getattr(base_lm, "kv_cache", None)
        if tts is not None and base_lm is not None and layers is not None and len(layers) > 21 and tok is not None:
            norm = lambda s: re.sub(r"\\s+", " ", str(s or "").replace("\\n", " "))
            prefix_text = norm(f"({design})")
            spoken_text = norm(line)
            full_text = f"{prefix_text}{spoken_text}"
            prefix_ids = tok(prefix_text)
            full_ids = tok(full_text)
            full_pieces = tok.tokenize(full_text)
            prefix_count = len(prefix_ids) if full_ids[:len(prefix_ids)] == prefix_ids else max(0, len(prefix_ids) - 1)
            offsets = []
            pos = 0
            prefix_len = len(prefix_text)
            for idx, piece in enumerate(full_pieces):
                clean = piece.replace("\\u2581", "")
                if piece.startswith("\\u2581"):
                    while pos < len(full_text) and full_text[pos].isspace():
                        pos += 1
                if clean:
                    found = full_text.find(clean, pos)
                    if found >= 0 and found - pos <= 8:
                        s_pos, e_pos = found, found + len(clean)
                        pos = e_pos
                    else:
                        s_pos, e_pos = pos, pos
                else:
                    s_pos, e_pos = pos, pos
                if idx < prefix_count:
                    offsets.append([0, 0])
                else:
                    rs = max(0, s_pos - prefix_len)
                    re_pos = max(rs, e_pos - prefix_len)
                    offsets.append([rs, re_pos])

            text_key_len = len(full_ids)
            attn = layers[21].self_attn
            probe_state = {
                "layer": 21,
                "text": spoken_text,
                "tokenizerOffsets": offsets,
                "prefixTokenCount": prefix_count,
                "sampleRate": int(getattr(tts, "sample_rate", 48000)),
                "chunkSamples": int(getattr(tts, "_decode_chunk_size", 1920)),
                "framesPerPatch": int(getattr(tts, "patch_size", 4)),
                "patches": [],
                "from_prefill": False,
            }
            rot_half = lambda x: torch.cat((-x[..., x.shape[-1] // 2:], x[..., :x.shape[-1] // 2]), dim=-1)

            orig_forward = attn.forward
            def probed_forward(hidden_states, position_emb, is_causal):
                probe_state["patches"] = []
                probe_state["from_prefill"] = False
                out_attn, past_kv = orig_forward(hidden_states, position_emb, is_causal)
                try:
                    with torch.no_grad():
                        bsz = hidden_states.size(0)
                        q_last = attn.q_proj(hidden_states[:, -1:, :]).view(bsz, 1, attn.num_heads, attn.head_dim).transpose(1, 2).float()
                        if position_emb is not None:
                            cos, sin = position_emb
                            q_last = (q_last * cos[-1:].float()) + (rot_half(q_last) * sin[-1:].float())
                        k_all = past_kv[0]
                        if getattr(attn, "num_key_value_groups", 1) > 1:
                            k_all = k_all.repeat_interleave(attn.num_key_value_groups, dim=1)
                        logits = torch.matmul(q_last, k_all.float().transpose(-2, -1)) / math.sqrt(attn.head_dim)
                        probs = torch.softmax(logits, dim=-1)
                        keep = min(text_key_len, probs.shape[-1])
                        vec = probs[0, :, 0, :keep].mean(dim=0).detach().cpu().tolist()
                        probe_state["patches"].append([round(float(v), 6) for v in vec])
                        probe_state["from_prefill"] = True
                except Exception:
                    pass
                return out_attn, past_kv
            attn.forward = probed_forward

            orig_forward_step = attn.forward_step
            def probed_forward_step(hidden_states, position_emb, position_id, layer_kv_cache):
                out_step = orig_forward_step(hidden_states, position_emb, position_id, layer_kv_cache)
                try:
                    with torch.no_grad():
                        bsz = hidden_states.size(0)
                        q = attn.q_proj(hidden_states).view(bsz, 1, attn.num_heads, attn.head_dim).transpose(1, 2).float()
                        if position_emb is not None:
                            cos, sin = position_emb
                            q = (q * cos.float()) + (rot_half(q) * sin.float())
                        pos_idx = int(position_id.item()) if hasattr(position_id, "item") else int(position_id)
                        k = layer_kv_cache[0][:, :, :pos_idx + 1, :]
                        if getattr(attn, "num_key_value_groups", 1) > 1:
                            k = k.repeat_interleave(attn.num_key_value_groups, dim=1)
                        logits = torch.matmul(q, k.float().transpose(-2, -1)) / math.sqrt(attn.head_dim)
                        probs = torch.softmax(logits, dim=-1)
                        keep = min(text_key_len, probs.shape[-1])
                        vec = probs[0, :, 0, :keep].mean(dim=0).detach().cpu().tolist()
                        probe_state["patches"].append([round(float(v), 6) for v in vec])
                except Exception:
                    pass
                return out_step
            attn.forward_step = probed_forward_step

            if kv_cache is not None and hasattr(kv_cache, "fill_caches"):
                orig_fill_caches = kv_cache.fill_caches
                def probed_fill_caches(kv_caches):
                    if probe_state["from_prefill"]:
                        probe_state["patches"] = probe_state["patches"][:1]
                        probe_state["from_prefill"] = False
                    else:
                        probe_state["patches"] = []
                    return orig_fill_caches(kv_caches)
                kv_cache.fill_caches = probed_fill_caches
    except Exception:
        probe_state = None

torch.manual_seed(11); np.random.seed(11)
wav = model.generate(text=f"({design}){line}", cfg_value=2.0, inference_timesteps=10)
sf.write(out, wav, model.tts_model.sample_rate)
if probe_out and probe_state is not None:
    try:
        os.makedirs(os.path.dirname(os.path.abspath(probe_out)), exist_ok=True)
        payload = {k: v for k, v in probe_state.items() if k != "from_prefill"}
        with open(probe_out, "w", encoding="utf-8") as pf:
            json.dump(payload, pf)
    except Exception:
        pass
print("SAVED", out)
`;

export const SPEAK_SCRIPT = `import sys
from indextts.infer_v2 import IndexTTS2
reference, text, emotion, out, strength = sys.argv[1:6]
tts = IndexTTS2(cfg_path="checkpoints_2/config.yaml", model_dir="checkpoints_2", use_fp16=True, use_cuda_kernel=False, use_deepspeed=False)
tts.infer(spk_audio_prompt=reference, text=text, output_path=out, emo_text=emotion or "calm", use_emo_text=True, emo_alpha=float(strength), use_random=False, verbose=False)
print("SAVED", out)
`;

/**
 * Read optional VoxCPM2 layer-21 probe JSON and WAV PCM bytes, compute word timings,
 * and atomically write `<stem>.timings.json` next to `wavPath`. Tolerates missing probe or mock non-WAV files.
 */
export async function writeVoxcpmWordTimings({ wavPath, probePath = '', text = '' } = {}) {
  if (!wavPath) return null;
  const wavBuffer = await readFile(wavPath).catch(() => null);
  let trace = null;
  if (probePath) {
    const raw = await readFile(probePath, 'utf8').catch(() => '');
    if (raw) {
      try { trace = JSON.parse(raw); } catch { trace = null; }
    }
  }
  const spokenText = words(text || trace?.text || '');
  if (!spokenText || (!wavBuffer && !trace)) return null;

  const aligned = alignVoxcpm2Words({ trace, text: spokenText, wavBuffer });
  if (!aligned.words.length || !(aligned.durationSec > 0)) return null;

  const timings = buildNarrationTimings({
    sentences: [{ text: spokenText }],
    durations: [aligned.durationSec],
    pauses: [0],
    audioFile: basename(wavPath),
    measuredWords: [aligned.words],
    timingSource: aligned.source,
    probeLayer: trace ? VOXCPM2_PROBE_LAYER : null,
    trimBounds: { startSec: aligned.trimStartSec, endSec: aligned.trimEndSec },
  });
  const outPath = timingsPathFor(wavPath);
  await atomicWrite(outPath, JSON.stringify(timings, null, 2));
  return { path: outPath, timings };
}

/** How strongly a line's feeling comes through. 0.85 is about shouting; more than that starts to sound unnatural. */
export const LINE_STRENGTH = { soft: 0.5, normal: 0.6, strong: 0.85 };

/** The voices and lines a shot needs. Keeps what's already made. tools: { design(design, line, out), speak(reference, text, emotion, out), emit } */
export async function makeShotVoices(root, shotId, tools) {
  const { design, speak, emit = () => {} } = tools;
  const say = (text) => emit({ shot: shotId, text });
  const folder = join(root, '05-voice', 'flows');
  const read = async () => { const board = await readFilmBoard(root); return { board, shot: board.shots.find((s) => s.id === shotId) }; };
  const { board, shot } = await read();
  if (!shot) throw new Error('Shot not found.');
  if (!shot.lines?.length) throw new Error('This shot has no dialogue. Add a line in its details first.');
  // The voice gate (src/voice-gate.mjs): with it on, Studio never designs a voice by itself for an unpicked speaker.
  if (board.voiceGate) { const { voicePicked } = await import('../src/voice-gate.mjs'); const missing = [...new Set(shot.lines.map((l) => l.speaker).filter((sp) => !voicePicked(board.cast, sp)))]; if (missing.length) throw new Error(`Pick a voice for ${missing.join(' and ')} first (Cast). This film's talking shots wait for picked voices.`); }
  const details = rebaseFilmDetails(root, JSON.parse(await readFile(join(root, DETAILS_FILE), 'utf8').catch(() => '{}')));
  const voices = { ...details.characterVoices };
  const files = [];
  for (const [i, line] of shot.lines.entries()) {
    const person = speakerOf(board, line);
    const reference = await characterReference(root, person, { voices, details, design, folder, say });
    say(`Speaking line ${i + 1} of ${shot.lines.length}…`);
    const out = await nextFile(folder, `shot-${slug(shot.id)}-line-${i + 1}`, '.wav');
    const feel = shot.lineFeels?.[i] || {};
    await speak(reference, line.line, feel.emotion || shot.emotion || person.profileEmotion || '', out, LINE_STRENGTH[feel.strength] || LINE_STRENGTH.normal);
    files.push(out);
  }
  await updateFilmDetails(root, { shotVoice: { id: shotId, files } }, { portable: true });
  say('Voice ready. Listen to it, then make the talking video.');
  return files;
}

function speakerOf(board, line) {
  const person = board.cast.find((c) => c.name.toLowerCase() === line.speaker.toLowerCase());
  if (!person) throw new Error(`${line.speaker} speaks in this shot but isn't in the film's characters. Add them first.`);
  return person;
}

/** The character's voice file: the saved one, or a new one designed from what the film says about them. */
async function characterReference(root, person, { voices, details, design, folder, say }) {
  const wanted = voiceDesign(person);
  const changed = voices[person.name] && details.characterVoiceDesigns?.[person.name] !== wanted;
  let reference = voices[person.name] || person.voiceReference || person.voice?.reference || '';
  if (changed || !reference || !await exists(reference)) {
    say(`Making a voice for ${person.name}…`);
    reference = await nextFile(folder, `voice-${slug(person.name)}`, '.wav');
    await design(wanted, SAMPLE_LINE, reference);
    voices[person.name] = reference;
    await updateFilmDetails(root, { characterVoice: { name: person.name, file: reference, design: wanted } }, { portable: true });
    details.characterVoiceDesigns = { ...details.characterVoiceDesigns, [person.name]: wanted };
  }
  return reference;
}

/** How a Sound cue's Performance direction steers a spoken take (issue #78). Intensity sets the strength. */
export const INTENSITY_STRENGTH = { Low: LINE_STRENGTH.soft, Medium: LINE_STRENGTH.normal, High: LINE_STRENGTH.strong };
export function takeDirection(performance = {}, fallback = '') {
  const lower = (text) => words(text).toLowerCase();
  const parts = [words(performance.emotion), performance.delivery === 'Conversational' ? '' : lower(performance.delivery),
    performance.pace && performance.pace !== 'Natural' ? `${lower(performance.pace)} pace` : '', words(performance.notes)].filter(Boolean);
  return { feeling: (parts.join(', ') || words(fallback)).slice(0, 300), strength: INTENSITY_STRENGTH[performance.intensity] || LINE_STRENGTH.normal };
}

/** One storyboard line spoken as a new take, in its character's voice. tools: { ready?, design, speak, emit? }. Returns { file, name, speaker, text }. */
export async function speakLineTake(root, { shotId, index, performance } = {}, tools) {
  const { design, speak, emit = () => {} } = tools;
  const board = await readFilmBoard(root);
  const shot = board.shots.find((s) => s.id === shotId);
  if (!shot) throw new Error('Shot not found.');
  const line = Number.isSafeInteger(index) && index >= 0 ? shot.lines?.[index] : null;
  if (!line) throw new Error('That dialogue line is no longer in the shot.');
  const person = speakerOf(board, line);
  await tools.ready?.();
  const details = rebaseFilmDetails(root, JSON.parse(await readFile(join(root, DETAILS_FILE), 'utf8').catch(() => '{}')));
  const folder = join(root, '05-voice', 'flows');
  const say = (text) => emit({ shot: shotId, text });
  const reference = await characterReference(root, person, { voices: { ...details.characterVoices }, details, design, folder, say });
  const { feeling, strength } = takeDirection(performance, shot.lineFeels?.[index]?.emotion || shot.emotion || person.profileEmotion || '');
  say(`Speaking ${person.name}'s line…`);
  const file = await nextFile(folder, `take-${slug(shot.id)}-line-${index + 1}`, '.wav');
  await speak(reference, line.line, feeling, file, strength);
  const version = /-v(\d+)\.wav$/.exec(file)?.[1] || '001';
  return { file, name: `${person.name} · ${shot.number || shot.id} line ${index + 1} · take ${Number(version)}`.slice(0, 80), speaker: person.name, text: line.line };
}

/** The ffmpeg job for a two-person talking shot's mask: white on one half of the talking picture, black on the other.
 * Wide 960x544 has 480-wide halves; a tall film's 544x960 has 272-wide halves (#125). */
export function talkMaskArgs(side, out, shape) {
  const { talk } = shapeSizes(shape);
  const half = talk.width / 2;
  return ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=white:s=${half}x${talk.height}`, '-vf', `pad=${talk.width}:${talk.height}:${side === 'left' ? 0 : half}:0:black,format=rgb24`, '-frames:v', '1', '-update', '1', out];
}

/** The lip-sync job, as in tools/infinitetalk_job.py on The Last Light. */
export function talkGraph({ image, audio, prompt, frames, seed, prefix, two, shape }) {
  const { talk } = shapeSizes(shape);
  const negative = 'face morphing, changing faces, different people, extra people, looking at the camera, text, flicker, camera pan, zoom, blurry mouth, distorted teeth, extra fingers, glitch';
  const graph = {
    1: { class_type: 'UnetLoaderGGUF', inputs: { unet_name: 'wan2.1-i2v-14b-480p-Q5_K_M.gguf' } },
    2: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], strength_model: 1, lora_name: 'lightx2v_I2V_14B_480p_cfg_step_distill_rank128_bf16.safetensors' } },
    3: { class_type: 'ModelSamplingSD3', inputs: { model: ['2', 0], shift: 8 } },
    4: { class_type: 'CLIPLoader', inputs: { clip_name: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors', type: 'wan' } },
    5: { class_type: 'CLIPTextEncode', inputs: { clip: ['4', 0], text: prompt } },
    6: { class_type: 'CLIPTextEncode', inputs: { clip: ['4', 0], text: negative } },
    7: { class_type: 'VAELoader', inputs: { vae_name: 'wan_2.1_vae.safetensors' } },
    8: { class_type: 'ModelPatchLoader', inputs: { name: 'wan2.1_infiniteTalk_single_fp16.safetensors' } },
    9: { class_type: 'AudioEncoderLoader', inputs: { audio_encoder_name: 'wav2vec2-chinese-base_fp16.safetensors' } },
    10: { class_type: 'LoadAudio', inputs: { audio } },
    11: { class_type: 'AudioEncoderEncode', inputs: { audio_encoder: ['9', 0], audio: ['10', 0] } },
    12: { class_type: 'LoadImage', inputs: { image } },
    13: { class_type: 'CLIPVisionLoader', inputs: { clip_name: 'clip_vision_h.safetensors' } },
    14: { class_type: 'CLIPVisionEncode', inputs: { clip_vision: ['13', 0], image: ['12', 0], crop: 'none' } },
    15: { class_type: 'WanInfiniteTalkToVideo', inputs: { mode: 'single_speaker', model: ['3', 0], model_patch: ['8', 0], positive: ['5', 0], negative: ['6', 0], vae: ['7', 0], width: talk.width, height: talk.height, length: frames, audio_encoder_output_1: ['11', 0], motion_frame_count: 9, audio_scale: 1, clip_vision_output: ['14', 0], start_image: ['12', 0] } },
    16: { class_type: 'KSampler', inputs: { model: ['15', 0], seed, steps: 4, cfg: 1, sampler_name: 'uni_pc', scheduler: 'simple', positive: ['15', 1], negative: ['15', 2], latent_image: ['15', 3], denoise: 1 } },
    17: { class_type: 'VAEDecode', inputs: { samples: ['16', 0], vae: ['7', 0] } },
    18: { class_type: 'CreateVideo', inputs: { images: ['17', 0], fps: 25, audio: ['10', 0] } },
    19: { class_type: 'SaveVideo', inputs: { video: ['18', 0], format: 'mp4', filename_prefix: `flows/${prefix}` } },
  };
  if (two) {
    // Each face has its own half of the picture and its own track; the finished clip plays both voices.
    graph[30] = { class_type: 'LoadImageMask', inputs: { image: two.maskLeft, channel: 'red' } };
    graph[31] = { class_type: 'LoadImageMask', inputs: { image: two.maskRight, channel: 'red' } };
    graph[32] = { class_type: 'LoadAudio', inputs: { audio: two.audioRight } };
    graph[33] = { class_type: 'AudioEncoderEncode', inputs: { audio_encoder: ['9', 0], audio: ['32', 0] } };
    graph[34] = { class_type: 'LoadAudio', inputs: { audio: two.mix } };
    Object.assign(graph[15].inputs, { mode: 'two_speakers', 'mode.audio_encoder_output_2': ['33', 0], 'mode.mask_1': ['30', 0], 'mode.mask_2': ['31', 0] });
    graph[18].inputs.audio = ['34', 0];
  }
  return graph;
}

/** Wan clip lengths are 4n+1 frames at 25 fps. Too long a line needs splitting, and that's the writer's call. */
export function talkFrames(seconds) {
  const frames = 4 * Math.ceil((25 * seconds) / 4) + 1;
  if (frames > 161) throw new Error(`This shot's lines run for ${Math.round(seconds)} seconds, and a talking shot can hold about 6. Shorten the line or split the shot.`);
  return Math.max(frames, 81);
}

/** The film's characters named in this shot. */
export function inFrame(shot, cast) {
  const named = String(shot.characters || '').toLowerCase();
  return cast.filter((c) => new RegExp(`(^|[^a-z0-9])${c.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^a-z0-9])`).test(named));
}

/** Why a shot can't have its talking video yet. One-speaker mode would move every mouth, so two faces use two tracks. */
export function talkProblem(shot, cast) {
  if (!shot.start) return 'Make the first frame first.';
  if (!shot.audio?.length) return 'Make the voice first.';
  if (String(shot.talkRoute || '') === 'h3') return ''; // the Like the Rain way: any number of faces, no masks (src/talk-h3.mjs)
  const visible = inFrame(shot, cast);
  if (visible.length > 2) return 'More than two people are in this shot, and lip sync works for up to two faces. Split the shot or list only the two who are seen.';
  if (visible.length === 2) {
    if (!visible.some((c) => c.name === shot.talkLeft)) return 'Two people are in this shot. Choose who is on the left in the picture first.';
    if (shot.audio.length !== shot.lines?.length) return 'Make the voice again, so each line belongs to its speaker.';
  }
  return '';
}

/** For two faces: which lines to silence on each person's track. Lines from anyone else are heard but move no mouth. */
export function talkSides(shot, cast) {
  const visible = inFrame(shot, cast);
  if (visible.length !== 2) return null;
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const left = visible.find((c) => c.name === shot.talkLeft).name;
  const right = visible.find((c) => c.name !== left).name;
  return { muteLeft: shot.lines.map((l) => !same(l.speaker, left)), muteRight: shot.lines.map((l) => !same(l.speaker, right)) };
}

export { basename };
