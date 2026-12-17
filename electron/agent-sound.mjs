// Narration and music for agents (Naveen, 19 Nov 2026, build order item 2: "Connector tools for narration and music.
// Today they only work by clicking inside Studio", and "add any narrator from a voice sample"). The same makers as the
// Sound page (electron/sound-studio.mjs, electron/narrate.mjs), the same one-sound-at-a-time slot and Stop, and the
// same folder, so what an agent makes shows on the Sound page and what the person made is there for the agent.
// Anything that costs money needs allow_spend_usd (the person's OK); free makers on this PC need nothing.
import { MUSIC_CHOICES, VOICE_CHOICES, musicRequest, parseMusic, parseVoice, voiceRequest } from '../src/motion-sound.mjs';
import { NARRATION_LANGS } from '../src/narration.mjs';
import { VOICE_AGES, VOICE_SUITS, VOICE_TONES, narratorFor, sampleLine, suggestVoices, voiceWords } from '../src/voice-fit.mjs';

const round1 = (n) => Math.round(Number(n || 0) * 10) / 10;
const LOCAL_MUSIC = 'ace-step:local';
const LOCAL_VOICE = 'chatterbox:local:default';

/** What a choice costs, from the request it makes: 0 on this PC. Throws the maker's own words for a bad choice. */
export function soundCost(kind, choice, words = '', seconds = 30) {
  const request = kind === 'music' ? musicRequest(choice, words, seconds) : voiceRequest(choice, words);
  return request.local ? { usd: 0, where: 'this PC', provider: request.local } : { usd: Number(request.estimateUsd) || 0, where: 'online', provider: request.provider };
}

/** The money check for one maker: free on this PC, else allow_spend_usd must cover the likely cost. */
export function spendCheck(cost, allow) {
  if (!cost.usd) return;
  if (!(Number(allow) >= cost.usd)) throw new Error(`Not started. This is made online by ${cost.provider} and is likely to cost about $${cost.usd.toFixed(2)} with the person's key. Ask the person, then pass allow_spend_usd.`);
}

/**
 * env: folder() -> the sound folder, makers: { readLibrary, readNarrators, addNarrator, narrate, makeSound },
 * tools(job, kind) -> the Sound page tools for a job (ffmpeg, seconds, gpu, maya, vc, chatterbox, aceStep, send...),
 * check(kind, choice) -> throws when a maker on this PC is not set up (before "started"), claim(job) / release(job) -> the one sound slot shared with the Sound page (claim throws when it is busy),
 * refresh() -> tells the Sound page to read its list again, progress(text) -> shows the step on the Sound page. Returns { run(name, args), names }.
 */
/** A narrator for agents: who the voice is in words, and its tags. */
const narratorView = (n) => ({ name: n.name, gender: n.gender === 'f' ? 'woman' : 'man', voice: voiceWords(n), age: n.age || '', tones: n.tones || [], suits: n.suits || [], languages: n.languages || [], clips: n.tense ? 'calm and tense' : 'calm', reads_telugu_itself: !!n.telugu, ...(n.missing ? { problem: 'Its calm clip is gone. Add it again.' } : {}) });
/** The tags an agent gave, in the narrator's own keys. */
const tagArgs = (args) => Object.fromEntries([
  ['gender', args.gender === undefined ? undefined : args.gender === 'woman' || args.gender === 'f' ? 'f' : args.gender === 'man' || args.gender === 'm' ? 'm' : String(args.gender)],
  ['age', args.age], ['tones', args.tones], ['suits', args.suits], ['languages', args.languages],
].filter(([, v]) => v !== undefined));

export function createSoundAgent(env) {
  const jobs = new Map();
  let latest = '';
  const start = async (kind, label, work) => {
    const job = { id: `sound-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, kind, label, state: 'running', step: 'starting', started: Date.now(), stop: false, child: null };
    env.claim(job);
    jobs.set(job.id, job); latest = job.id;
    let tools;
    try { tools = await env.tools(job, kind); } catch (error) { env.release(job); jobs.delete(job.id); throw error; }
    job.done = work({ ...tools, stopped: () => job.stop, onProgress: (text) => { job.step = typeof text === 'string' ? text : String(text?.text || job.step); env.progress?.(job.step); } })
      .then(({ item }) => { Object.assign(job, { state: 'done', file: item.file, seconds: item.seconds, name: item.name }); env.refresh?.(); })
      .catch((error) => { if (job.stop) job.state = 'stopped'; else { job.state = 'failed'; job.error = String(error?.message || error).slice(0, 500); } })
      .finally(() => { job.took = round1((Date.now() - job.started) / 1000); env.release(job); });
    return { job: job.id, state: 'running', what: label, note: 'sound_status shows how far it is and gives the file when it is done; sound_stop stops it. Then put the file in a cut with cut_edit (addItem with its path; Studio puts sound on a sound lane).' };
  };
  const view = (job) => ({ job: job.id, what: job.label, state: job.state, step: job.step, ...(job.file ? { file: job.file, seconds: job.seconds, name: job.name } : {}), ...(job.error ? { error: job.error } : {}), ...(job.took !== undefined ? { took_seconds: job.took } : {}) });
  const folder = async () => {
    const found = await env.folder();
    if (!found) throw new Error('Studio has no sound folder yet. Open Sound in Studio once and choose where to keep sounds.');
    return found;
  };

  const TOOLS = {
    async sound_list() {
      const at = await folder();
      const [{ narrators }, { items }] = await Promise.all([env.makers.readNarrators(at), env.makers.readLibrary(at)]);
      return {
        folder: at,
        narrators: narrators.map(narratorView),
        made: items.slice(-30).reverse().map((i) => ({ name: i.name, kind: i.kind, file: i.file, seconds: i.seconds, made_with: i.model, ...(i.verdict ? { verdict: i.verdict } : {}), ...(i.missing ? { problem: 'The file is gone.' } : {}) })),
        voices: VOICE_CHOICES.filter((c) => c.value).map((c) => ({ voice: c.value, what: c.label })),
        music_makers: MUSIC_CHOICES.filter((c) => c.value).map((c) => ({ model: c.value, what: c.label })),
        languages: NARRATION_LANGS.map((l) => l.value),
        tags: { ages: VOICE_AGES.map((a) => a.value), tones: VOICE_TONES, suits: VOICE_SUITS },
        how: 'suggest_narrators finds the narrators that fit a story (each has tags: age, tones, what it suits, languages; tag_narrator changes them). narrate speaks a whole script in a saved narrator\'s voice (add_narrator saves one from any 5 to 15 s voice sample). make_voice speaks one line with a voice above. make_music makes a track. Free on this PC: narrators, chatterbox and ace-step. Online ones cost money and need allow_spend_usd.',
      };
    },
    async add_narrator(args) {
      const at = await folder();
      const job = { stop: false, child: null };
      const tools = await env.tools(job, 'narrator');
      const { narrators } = await env.makers.addNarrator(at, { name: args.name, gender: args.gender === 'woman' || args.gender === 'f' ? 'f' : args.gender === 'man' || args.gender === 'm' ? 'm' : '',
        calm: args.sample, calmText: args.sample_words, tense: args.tense_sample || '', tenseText: args.tense_words || '', telugu: !!args.reads_telugu, ...tagArgs(args) }, tools);
      env.refresh?.();
      const added = narrators.find((n) => n.name.toLowerCase() === String(args.name || '').trim().toLowerCase()) || narrators.at(-1);
      return { saved: true, narrator: added?.name, narrators: narrators.map((n) => n.name), note: `${added?.name} can narrate now: narrate with narrator "${added?.name}". The sample was copied into Studio's sound folder; the original is not changed.` };
    },
    async narrate(args) {
      const at = await folder();
      const { narrators } = await env.makers.readNarrators(at);
      // No narrator named: the open film's for this scene, else the film's (set_made_with narrator).
      const board = !String(args.narrator || '').trim() && env.film ? await env.film() : null;
      const fromFilm = board ? narratorFor(board, args.scene) : { name: '' };
      if (!String(args.narrator || '').trim() && !fromFilm.name) throw new Error(`Say which narrator reads it.${narrators.length ? ` Saved narrators: ${narrators.map((n) => n.name).join(', ')}.` : ''} suggest_narrators finds the ones that fit the story, and set_made_with narrator makes one the film's.`);
      const wanted = String(args.narrator || fromFilm.name).trim();
      const narrator = narrators.find((n) => n.name === wanted) || narrators.find((n) => n.name.toLowerCase() === wanted.toLowerCase());
      if (!narrator) throw new Error(narrators.length ? `There is no narrator called "${wanted}". Saved narrators: ${narrators.map((n) => n.name).join(', ')}. add_narrator saves another from a voice sample.` : 'No narrator is saved yet. add_narrator saves one from a 5 to 15 s voice sample.');
      if (narrator.missing) throw new Error(`${narrator.name}'s voice sample is gone from Studio's sound folder. Save the narrator again with add_narrator.`);
      if (!String(args.script || '').trim()) throw new Error('Give the script: the words to narrate.');
      const input = { narrator: narrator.name, script: String(args.script), lang: args.language === 'te' ? 'te' : 'en', name: args.name };
      await env.check?.('narration');
      return start('narration', `${narrator.name} narrating`, (tools) => env.makers.narrate(at, input, tools));
    },
    async tag_narrator(args) {
      const at = await folder();
      const tags = tagArgs(args);
      if (!Object.keys(tags).length) throw new Error('Give at least one of: gender, age, tones, suits, languages.');
      const { narrators } = await env.makers.tagNarrator(at, args.name, tags);
      env.refresh?.();
      const n = narrators.find((x) => x.name.toLowerCase() === String(args.name || '').trim().toLowerCase());
      return { saved: true, narrator: narratorView(n) };
    },
    async suggest_narrators(args) {
      const at = await folder();
      const { narrators } = await env.makers.readNarrators(at);
      const board = env.film ? await env.film() : null;
      const scene = args.scene !== undefined ? (board?.scenes || []).find((s) => s.scene === String(args.scene)) : null;
      const story = String(args.story || '').trim() || [board?.title, board?.description, scene?.title, scene?.description, ...(board?.scenes || []).slice(0, 6).map((s) => s.description)].filter(Boolean).join('. ');
      if (!story) throw new Error('Give the story: a few lines on what it is about, its mood and who it is for. Or open the film in Studio first.');
      if (!narrators.length) return { voices: [], note: 'No narrator is saved yet. add_narrator saves one from a 5 to 15 s voice sample, with tags for the stories it suits.' };
      const { need, voices } = suggestVoices(narrators, story, { lang: args.language, count: args.count || 3 });
      const line = sampleLine(args.story || scene?.description || board?.description || story);
      return {
        story_needs: { kinds: need.suits, tones: need.tones, language: need.lang_words, why: need.why },
        voices, sample_line: line,
        ...(board ? { film_narrator: board.makers?.narrator || '' } : {}),
        note: `Let the person hear them before choosing: narrate the sample line with each voice (it asks first and takes about half a minute each). Then set_made_with narrator makes the chosen one the film's${scene ? ', or with scene, this scene\'s' : ''}.${voices.some((v) => !v.words.includes(',')) ? ' Narrators with no tags: tag_narrator adds them.' : ''}`,
      };
    },
    async make_voice(args) {
      const at = await folder();
      const choice = String(args.voice || LOCAL_VOICE);
      parseVoice(choice);
      const text = String(args.text || '').trim();
      if (!text) throw new Error('Give the words to speak.');
      spendCheck(soundCost('voice', choice, text), args.allow_spend_usd);
      await env.check?.('voice', choice);
      return start('voice', 'a spoken line', (tools) => env.makers.makeSound(at, { kind: 'voice', choice, text, name: args.name }, tools));
    },
    async make_music(args) {
      const at = await folder();
      const choice = String(args.model || LOCAL_MUSIC);
      parseMusic(choice);
      const prompt = String(args.prompt || '').trim();
      if (!prompt) throw new Error('Describe the music: its mood, instruments and tempo, for example "warm cinematic strings, slow build, 80 BPM".');
      const seconds = args.seconds ?? 30;
      if (!(Number(seconds) >= 10 && Number(seconds) <= 240)) throw new Error('seconds is 10 to 240.');
      spendCheck(soundCost('music', choice, prompt, seconds), args.allow_spend_usd);
      await env.check?.('music', choice);
      const input = { kind: 'music', choice, prompt, seconds, bpm: args.bpm, key: args.key, lyrics: args.lyrics, seed: args.seed, name: args.name };
      return start('music', 'music', (tools) => env.makers.makeSound(at, input, tools));
    },
    async sound_status(args) {
      const job = jobs.get(String(args.job || latest));
      if (!job) throw new Error('No narration or music has been started here yet.');
      return view(job);
    },
    async sound_stop(args) {
      const job = jobs.get(String(args.job || latest));
      if (!job || job.state !== 'running') return { stopped: false, note: 'Nothing is being made.' };
      job.stop = true; job.child?.kill?.();
      // An online maker or a queued graphics-card job can take a while to notice; the answer never waits past the
      // agent's own time limit.
      await Promise.race([job.done.catch(() => {}), new Promise((r) => setTimeout(r, env.stopWait ?? 10000))]);
      return job.state === 'running' ? { stopped: true, ...view(job), state: 'stopping', note: 'Studio is stopping it; nothing half-made is kept. sound_status shows when it has stopped.' } : { stopped: true, ...view(job) };
    },
  };
  return {
    names: Object.keys(TOOLS),
    run: (name, args = {}) => {
      if (!TOOLS[name]) throw new Error(`Unknown sound tool ${name}.`);
      return TOOLS[name](args && typeof args === 'object' ? args : {});
    },
  };
}
