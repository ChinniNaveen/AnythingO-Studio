// Motion Short voice and music (the "Add optional voice and music" choice, 7 Nov 2026). The page still draws every
// frame in code; these add a spoken voiceover and music from any voice or music model the user has. Each choice is
// "provider:model:voice" (voice) or "provider:model" (music), so any model of a provider works, like the writer.
// The requests are built here; electron/motion-sound.mjs sends them with the Plugins key, measures, places and mixes.
import { priceText, profileOf } from './model-profiles.mjs';

export const VOICE_CHOICES = [
  { value: '', label: 'No voice (captions only)' },
  { value: 'openai:gpt-4o-mini-tts:onyx', label: 'OpenAI voice (cheap, clear)' },
  { value: 'elevenlabs:eleven_multilingual_v2:JBFqnCBsd6RMkjVDRZzb', label: 'ElevenLabs (most natural; any voice id)' },
  { value: 'gemini:gemini-2.5-flash-preview-tts:Charon', label: 'Gemini voice' },
  { value: 'sarvam:bulbul:v3:shubh', label: 'Sarvam Bulbul v3 (English and Indian languages)' },
  { value: 'chatterbox:local:default', label: 'Chatterbox on this PC (free, uses the graphics card)' },
];
export const MUSIC_CHOICES = [
  { value: '', label: 'Made in code with the picture (free)' },
  { value: 'ace-step:local', label: 'Free, made on this PC (ACE-Step)' },
  { value: 'elevenlabs:music_v1', label: 'ElevenLabs Music' },
  { value: 'replicate:YOUR_REPLICATE_MODEL', label: 'Replicate: write owner/model' },
];
const VOICE_PROVIDERS = ['openai', 'elevenlabs', 'gemini', 'sarvam', 'chatterbox'];
const MUSIC_PROVIDERS = ['ace-step', 'elevenlabs', 'replicate'];
const VOICE_STYLE = 'Speak like a warm, gripping storyteller narrating a short film. Natural pace, clear words.';

/** "sarvam:bulbul:v3:shubh" -> { provider: 'sarvam', model: 'bulbul:v3', voice: 'shubh' }. '' -> null (no voice). */
export function parseVoice(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const first = text.indexOf(':'); const last = text.lastIndexOf(':');
  const provider = first > 0 ? text.slice(0, first) : '';
  const model = last > first ? text.slice(first + 1, last).trim() : '';
  const voice = last > first ? text.slice(last + 1).trim() : '';
  if (!VOICE_PROVIDERS.includes(provider) || !model || !voice) throw new Error('Choose the voice like openai:gpt-4o-mini-tts:onyx (company:model:voice).');
  if (/^YOUR_/.test(model) || /^YOUR_/.test(voice)) throw new Error(`Write the ${provider} voice model and voice name.`);
  return { provider, model, voice };
}

/** "replicate:owner/model" -> { provider, model }. '' -> null (music made in code). */
export function parseMusic(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const at = text.indexOf(':');
  const provider = at > 0 ? text.slice(0, at) : '';
  const model = at > 0 ? text.slice(at + 1).trim() : '';
  if (!MUSIC_PROVIDERS.includes(provider) || !model) throw new Error('Choose the music like elevenlabs:music_v1 or replicate:owner/model.');
  if (/^YOUR_/.test(model)) throw new Error(`Write the ${provider} music model name in place of ${model}.`);
  if (provider === 'replicate' && !/^[\w.-]+\/[\w.-]+$/.test(model)) throw new Error('Write the Replicate model as owner/model.');
  return { provider, model };
}

/** The writer's voice block -> [{ t, text }] in time order. Lines look like "1.5 | words" (also "[1.5] words" or "1.5s: words"). */
export function parseNarration(block) {
  const lines = [];
  for (const row of String(block ?? '').split('\n')) {
    const match = /^\s*\[?\s*(\d+(?:\.\d+)?)\s*s?\s*\]?\s*[|:\-–]?\s*(.+?)\s*$/.exec(row);
    if (!match) continue;
    const text = match[2].replace(/^["“]|["”]$/g, '').trim().slice(0, 300);
    if (text) lines.push({ t: Number(match[1]), text });
  }
  return lines.sort((a, b) => a.t - b.t).slice(0, 12);
}

/**
 * When each spoken line starts: at its time, or just after the line before it ends, so two lines never talk over each
 * other. lengths are the made lines' lengths in seconds. A line that would run past the end is noted (the video cuts it).
 */
export function placeLines(lines, lengths, duration, gap = 0.15) {
  const placed = []; let end = 0; let late = 0;
  lines.forEach((line, i) => {
    const start = Math.max(line.t, end > 0 ? end + gap : 0);
    end = start + Number(lengths[i] || 0);
    if (end > duration) late += 1;
    placed.push({ ...line, start: Math.round(start * 1000) / 1000, seconds: Number(lengths[i] || 0) });
  });
  return { placed, note: late ? `${late} spoken line${late > 1 ? 's run' : ' runs'} past the end and ${late > 1 ? 'are' : 'is'} cut.` : '' };
}

/** The request for one spoken line, or { local: 'chatterbox' } for the voice on this PC. reply: 'bytes' or 'json'. */
export function voiceRequest(value, text) {
  const { provider, model, voice } = parseVoice(value);
  const words = String(text);
  switch (provider) {
    case 'openai': return { provider, url: 'https://api.openai.com/v1/audio/speech', method: 'POST', reply: 'bytes', ext: 'wav', estimateUsd: 0.01,
      body: JSON.stringify({ model, voice, input: words, response_format: 'wav', ...(/tts-1/.test(model) ? {} : { instructions: VOICE_STYLE }) }) };
    case 'elevenlabs': return { provider, url: `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_128`, method: 'POST', reply: 'bytes', ext: 'mp3', estimateUsd: 0.05,
      body: JSON.stringify({ text: words, model_id: model }) };
    case 'gemini': return { provider, url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, method: 'POST', reply: 'json', ext: 'wav', estimateUsd: 0.01,
      body: JSON.stringify({ contents: [{ parts: [{ text: `${VOICE_STYLE} Say: ${words}` }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } }) };
    case 'sarvam': return { provider, url: 'https://api.sarvam.ai/text-to-speech', method: 'POST', reply: 'json', ext: 'wav', estimateUsd: 0.01,
      body: JSON.stringify({ text: words, language_code: 'en-IN', model, speaker: voice, pace: 1, speech_sample_rate: 24000, output_audio_codec: 'wav' }) };
    default: return { local: 'chatterbox', ext: 'wav', text: words };
  }
}

/** The request for the music bed, or { local: 'ace-step' } for ACE-Step on this PC. */
export function musicRequest(value, prompt, seconds) {
  const { provider, model } = parseMusic(value);
  const style = String(prompt || '').trim().slice(0, 600) || 'cinematic instrumental, no vocals';
  const length = Math.max(10, Math.round(Number(seconds) || 30));
  switch (provider) {
    case 'elevenlabs': return { provider, url: 'https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128', method: 'POST', reply: 'bytes', ext: 'mp3', estimateUsd: 1,
      body: JSON.stringify({ prompt: `${style}. Instrumental only.`, music_length_ms: length * 1000, model_id: model, force_instrumental: true }) };
    case 'replicate': return { provider, url: `https://api.replicate.com/v1/models/${model}/predictions`, method: 'POST', reply: 'json', estimateUsd: 0.3, headers: { Prefer: 'wait=60' },
      body: JSON.stringify({ input: { prompt: style, duration: length } }) };
    default: return { local: 'ace-step', style, seconds: length };
  }
}

/** Where a finished Replicate prediction put its audio, or { poll } while it is still working. */
export function replicateResult(prediction) {
  const status = prediction?.status;
  if (status === 'failed' || status === 'canceled') throw new Error(`Replicate could not make the music: ${String(prediction?.error || status).slice(0, 200)}`);
  if (status !== 'succeeded') { if (!prediction?.urls?.get) throw new Error('Replicate gave no music.'); return { poll: prediction.urls.get }; }
  const out = Array.isArray(prediction.output) ? prediction.output[0] : prediction.output?.audio || prediction.output;
  if (typeof out !== 'string' || !/^https:\/\//.test(out)) throw new Error('Replicate finished without a music file.');
  return { url: out };
}

/** Words for the cost of the voice and music, shown before the run. */
export function soundCostText(voiceValue, musicValue, seconds) {
  const parts = [];
  try {
    const voice = parseVoice(voiceValue);
    const chars = Math.round(Number(seconds || 30) * 14);
    if (voice?.provider === 'chatterbox') parts.push('Voice: free, on this PC');
    else if (voice?.provider === 'openai') parts.push('Voice: about $0.01');
    else if (voice?.provider === 'sarvam') {
      // #233: the rate and its date come from the plugin list; ₹3 is only used if its words can't be read.
      const bulbul = profileOf('sarvam-bulbul-v3');
      const found = /₹([\d.]+) per 1,000 characters/.exec(bulbul?.price?.text || '');
      const rate = found ? Number(found[1]) : 3;
      parts.push(`Voice: about ₹${Math.max(1, Math.round(chars * rate / 1000))} (${found ? priceText(bulbul) : '₹3 per 1,000 characters'})`);
    }
    else if (voice) parts.push(`Voice: about ${chars} characters on your ${voice.provider} plan`);
  } catch (error) { parts.push(error.message); }
  try {
    const music = parseMusic(musicValue);
    if (music?.provider === 'ace-step') parts.push('Music: free, on this PC');
    else if (music) parts.push(`Music: one ${Math.round(Number(seconds) || 30)} s track on your ${music.provider} plan`);
  } catch (error) { parts.push(error.message); }
  return parts.join('. ');
}
