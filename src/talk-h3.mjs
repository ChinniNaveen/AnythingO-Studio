// Talking shots with MiniMax H3 and the voice as a guide: the Like the Rain way (16 Nov 2026, Naveen: "consider as in
// like the rain"). H3 FL2VA keeps the shot's first frame and MiniMaxH3AddGuide pins the voice from frame 0, so the
// mouths move around the words. It is not exact lip sync (the K2b test measured mouth-vs-voice correlation about 0, the
// mouth opening ~0.7 s early), but it has no limit of two faces and no masks, and Naveen accepted it for the music video.
// InfiniteTalk stays the default for one or two faces: it is real sync. The real voice replaces H3's own sound afterwards.
// Graph: F:\AnythingO-Videos\Like-the-Rain\release\video\full\work\run_lipsync.py. Knowledge base: ai-video/minimax-h3-on-12gb.md.
// Plain data and helpers only, so the screen and tests can use it without ComfyUI.

export const TALK_H3_FPS = 24;
/** 17k+5 frame lengths. 124 frames (5.2 s) was run on this PC at 1024x576 in about 75 s; 141 (5.9 s) is the most allowed. */
export const TALK_H3_MIN_FRAMES = 73;
export const TALK_H3_MAX_FRAMES = 141;

export const TALK_H3_MODELS = Object.freeze({
  base: 'minimax_h3_fl2va_pruned_int8_convrot.safetensors',
  lora: 'pika_h3_flex_turbo_4step_fl2va_lite_r32.safetensors',
  textEncoder: 'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',
  videoVae: 'minimax_h3_video_vae_int8_convrot.safetensors',
  audioVae: 'minimax_h3_audio_vae_fp32.safetensors',
});

export const TALK_H3_LICENCE = 'MiniMax H3 Community License: not for use in the EU, UK, US or South Korea; a product that uses it must say "MiniMax H3".';

/** The two routes a talking shot can take. '' means InfiniteTalk (the default). */
export const TALK_ROUTES = Object.freeze({
  infinitetalk: { label: 'InfiniteTalk', words: 'Real lip sync for one or two faces (about 6 s of lines).' },
  h3: { label: 'MiniMax H3, any number of people', words: 'Any number of people. The mouths move around the words, not exactly with them. Free on this PC.' },
});
export const isH3Talk = (shot) => String(shot?.talkRoute || '') === 'h3';

/** Frames for a voice this long: the shortest 17k+5 length that holds it (at least 73). Too long a voice needs a split. */
export function talkH3Frames(seconds) {
  const need = Math.ceil((Number(seconds) || 0) * TALK_H3_FPS + 1e-6);
  const frames = Math.max(TALK_H3_MIN_FRAMES, Math.ceil((need - 5) / 17) * 17 + 5);
  if (frames > TALK_H3_MAX_FRAMES) throw new Error(`This shot's lines run for ${Math.round(seconds)} seconds, and an H3 talking shot can hold about ${Math.floor(TALK_H3_MAX_FRAMES / TALK_H3_FPS)}. Shorten the line or split the shot.`);
  return frames;
}

/** H3 sizes: multiples of 32 that fit 12 GB (tested 1024x576 and 576x1024). */
export const talkH3Size = (shape) => (shape === 'tall' ? { width: 576, height: 1024 } : { width: 1024, height: 576 });

/** The prompt: the shot, who speaks, and that only the speaker's lips move. */
export function talkH3Prompt(shot = {}) {
  const words = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const speakers = [...new Set((shot.lines || []).filter((l) => !/^(voice|v\.?o|off|from behind)/i.test(l.screen || 'on')).map((l) => l.speaker))];
  const who = speakers.length ? `${speakers.join(' and ')} ${speakers.length > 1 ? 'speak in turn' : 'speaks'}, the lips moving clearly with every word.` : 'The person speaks, the lips moving clearly with every word.';
  return [
    `Realistic cinematic film, exactly as in the first frame. ${words(shot.action)}`,
    `${who} Everyone else keeps their lips gently closed and only listens, breathing and blinking.`,
    'Same faces throughout, natural eyes, gentle realistic motion, camera almost still, no morphing, no flicker, no extra people, no text.',
    'Sound: the spoken voice, clear, close to the microphone. No background music.',
  ].join('\n');
}

/** The ComfyUI graph (API format). image and audio are names in ComfyUI's input folder. */
export function talkH3Graph({ image, audio, prompt, width = 1024, height = 576, length = 124, seed = 20261116, prefix = 'flows/talk-h3', models = TALK_H3_MODELS }) {
  if (!image) throw new Error('Make the first frame first.');
  if (!audio) throw new Error('Make the voice first.');
  if (!Number.isInteger(length) || length < 22 || (length - 5) % 17) throw new Error('H3 lengths are 17k+5 frames (73, 90, 107, 124, 141).');
  return {
    1: { class_type: 'UNETLoader', inputs: { unet_name: models.base, weight_dtype: 'default' } },
    2: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['1', 0], lora_name: models.lora, strength_model: 1 } },
    3: { class_type: 'MiniMaxH3SigmaShift', inputs: { model: ['2', 0], shift_video: 6, shift_audio: 3 } },
    4: { class_type: 'CLIPLoader', inputs: { clip_name: models.textEncoder, type: 'minimax', device: 'default' } },
    5: { class_type: 'VAELoader', inputs: { vae_name: models.videoVae } },
    6: { class_type: 'VAELoader', inputs: { vae_name: models.audioVae } },
    7: { class_type: 'LoadImage', inputs: { image } },
    8: { class_type: 'LoadAudio', inputs: { audio } },
    9: { class_type: 'MiniMaxH3ImageToVideo', inputs: { clip: ['4', 0], vae: ['5', 0], prompt: String(prompt || '').trim(), width, height, length, first_frame: ['7', 0] } },
    19: { class_type: 'MiniMaxH3AddGuide', inputs: { positive: ['9', 0], audio_vae: ['6', 0], latent: ['9', 1], audio: ['8', 0], frame_idx: 0 } },
    10: { class_type: 'BasicGuider', inputs: { model: ['3', 0], conditioning: ['19', 0] } },
    11: { class_type: 'RandomNoise', inputs: { noise_seed: seed } },
    12: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    13: { class_type: 'BasicScheduler', inputs: { model: ['3', 0], scheduler: 'simple', steps: 4, denoise: 1 } },
    14: { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['11', 0], guider: ['10', 0], sampler: ['12', 0], sigmas: ['13', 0], latent_image: ['9', 1] } },
    15: { class_type: 'VAEDecode', inputs: { samples: ['14', 0], vae: ['5', 0] } },
    16: { class_type: 'VAEDecodeAudio', inputs: { samples: ['14', 0], vae: ['6', 0] } },
    17: { class_type: 'CreateVideo', inputs: { images: ['15', 0], audio: ['16', 0], fps: TALK_H3_FPS } },
    18: { class_type: 'SaveVideo', inputs: { video: ['17', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' } },
  };
}
