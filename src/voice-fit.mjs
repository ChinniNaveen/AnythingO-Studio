// Voices that fit the story (Naveen, 19 Nov 2026: "according to the stories we choose the voices not a single voice",
// then "we need to generalize it"). Every saved narrator has plain tags (who the voice is, age, tone, languages, what it
// suits), and Studio suggests the 2 or 3 that fit a story, with the reason in words. No voice is built in: the
// person's own narrators are the library. Read on this PC, with no model and no internet, so it is instant and free.

export const VOICE_AGES = Object.freeze([
  { value: 'child', label: 'Child' }, { value: 'young', label: 'Young' }, { value: 'adult', label: 'Adult' }, { value: 'old', label: 'Older' },
]);
export const VOICE_TONES = Object.freeze(['calm', 'warm', 'deep', 'bright', 'dramatic', 'playful', 'serious', 'mysterious', 'gentle', 'energetic']);
export const VOICE_SUITS = Object.freeze(['documentary', 'science', 'kids', 'comedy', 'horror', 'mystery', 'drama', 'romance', 'action', 'news', 'poetry', 'devotional', 'history', 'adverts']);

/**
 * The words in a story that say what it is, each with what a voice for it should have. Plain English and a few common
 * Telugu and Hindi words, so a story typed in either is read.
 */
const STORY_KINDS = [
  { suit: 'kids', words: /\b(kids?|children|bedtime|fairy|cartoon|toddler|nursery|little ones|baby|puppy|bunny)\b|పిల్ల|బాల/i, tones: ['bright', 'playful', 'warm', 'gentle'], age: ['young', 'adult'], why: 'it is for children' },
  { suit: 'comedy', words: /\b(funny|comedy|joke|silly|laugh|prank|hilarious|meme)\b/i, tones: ['playful', 'bright', 'energetic'], why: 'it is meant to be funny' },
  { suit: 'horror', words: /\b(horror|ghost|haunted|scream|curse|demon|blood|nightmare|creepy|zombie)\b|దెయ్య|భయ/i, tones: ['deep', 'mysterious', 'dramatic', 'serious'], age: ['adult', 'old'], why: 'it is a horror story' },
  { suit: 'mystery', words: /\b(mystery|secret|detective|clue|murder|vanish|disappear|hidden|unknown|thriller|crime)\b|రహస్య/i, tones: ['mysterious', 'deep', 'calm', 'serious'], age: ['adult', 'old'], why: 'it is a mystery' },
  { suit: 'science', words: /\b(science|space|planet|nasa|galaxy|physics|atom|universe|black hole|orbit|rocket|experiment|research|robot)\b/i, tones: ['calm', 'warm', 'serious'], age: ['adult'], why: 'it explains science' },
  { suit: 'documentary', words: /\b(documentary|facts?|explained|explainer|real story|true story|how it works|history of|in real life)\b/i, tones: ['calm', 'serious', 'warm'], age: ['adult', 'old'], why: 'it is told like a documentary' },
  { suit: 'history', words: /\b(history|ancient|empire|king|queen|war of|century|dynasty|kingdom|legend|myth)\b|రాజు|చరిత్ర/i, tones: ['deep', 'serious', 'dramatic', 'calm'], age: ['adult', 'old'], why: 'it is about history or legend' },
  { suit: 'action', words: /\b(action|fight|battle|chase|explosion|race|mission|hero|attack|army|trailer)\b/i, tones: ['dramatic', 'energetic', 'deep'], age: ['young', 'adult'], why: 'it is full of action' },
  { suit: 'romance', words: /\b(love|romance|romantic|wedding|kiss|longing)\b|ప్రేమ|ప్యార్/i, tones: ['warm', 'gentle', 'calm'], age: ['young', 'adult'], why: 'it is a love story' },
  { suit: 'drama', words: /\b(family|drama|mother|father|tears|sacrifice|loss|grief|brother|sister)\b|అమ్మ|నాన్న|కుటుంబ/i, tones: ['warm', 'dramatic', 'gentle', 'serious'], age: ['adult', 'old'], why: 'it is a family drama' },
  { suit: 'devotional', words: /\b(god|temple|prayer|devotion|divine|festival|blessing|faith)\b|దేవ|గుడి/i, tones: ['calm', 'warm', 'gentle'], age: ['adult', 'old'], why: 'it is devotional' },
  { suit: 'poetry', words: /\b(poem|poetry|verse|rain falls|moonlight|whisper of)\b/i, tones: ['gentle', 'warm', 'calm'], why: 'it reads like a poem' },
  { suit: 'news', words: /\b(news|breaking|report|today in|headline)\b/i, tones: ['serious', 'calm', 'bright'], age: ['adult'], why: 'it is told like the news' },
  { suit: 'adverts', words: /\b(advert|advertisement|brand|product|sale|launch|offer|introducing)\b/i, tones: ['bright', 'energetic', 'warm'], age: ['young', 'adult'], why: 'it is an advert' },
];
const MOODS = [
  { tone: 'calm', words: /\b(calm|quiet|peaceful|slow|gentle|soft|still)\b/i },
  { tone: 'dramatic', words: /\b(dramatic|epic|intense|powerful|tense)\b/i },
  { tone: 'warm', words: /\b(warm|cosy|cozy|kind|heartfelt|touching)\b/i },
  { tone: 'mysterious', words: /\b(dark|shadow|night|fog|strange)\b/i },
  { tone: 'energetic', words: /\b(fast|exciting|energy|hype|upbeat)\b/i },
];

const list = (value, allowed) => [...new Set((Array.isArray(value) ? value : String(value || '').split(/[,;]+/)).map((v) => String(v).trim().toLowerCase()).filter((v) => allowed.includes(v)))];

/** A narrator's tags as saved: { age, tones[], suits[], languages[] } with anything unknown dropped. */
export function cleanVoiceTags(input = {}) {
  const age = VOICE_AGES.some((a) => a.value === input.age) ? input.age : '';
  const languages = list(input.languages, ['en', 'te', 'hi', 'ta', 'kn', 'ml']);
  return { age, tones: list(input.tones, VOICE_TONES), suits: list(input.suits, VOICE_SUITS), languages };
}

const and = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] || '');

/** Who a narrator is, in words: "woman, adult, warm and calm, for drama and kids". */
export function voiceWords(n = {}) {
  const who = n.age === 'child' ? 'child' : n.gender === 'f' ? 'woman' : n.gender === 'm' ? 'man' : 'voice';
  const age = n.age && n.age !== 'child' ? VOICE_AGES.find((a) => a.value === n.age)?.label.toLowerCase() : '';
  return [who, age, and(n.tones || []), (n.suits || []).length ? `for ${and(n.suits)}` : ''].filter(Boolean).join(', ');
}

/** What a story asks of its narrator: { suits, tones, ages, lang, why[] }. text: the story, logline or script. */
export function storyNeeds(text = '', lang = '') {
  const words = String(text || '');
  const kinds = STORY_KINDS.filter((k) => k.words.test(words));
  const tones = [...new Set([...MOODS.filter((m) => m.words.test(words)).map((m) => m.tone), ...kinds.flatMap((k) => k.tones)])];
  const ages = [...new Set(kinds.flatMap((k) => k.age || []))];
  const telugu = /[ఀ-౿]/.test(words);
  const hindi = /[ऀ-ॿ]/.test(words);
  const said = lang || (telugu ? 'te' : hindi ? 'hi' : /\btelugu\b/i.test(words) ? 'te' : /\bhindi\b/i.test(words) ? 'hi' : 'en');
  return { suits: kinds.map((k) => k.suit), tones, ages, lang: said, why: kinds.map((k) => k.why) };
}

const LANG_WORDS = { en: 'English', te: 'Telugu', hi: 'Hindi', ta: 'Tamil', kn: 'Kannada', ml: 'Malayalam' };

/**
 * The narrators that fit a story best, most fitting first: [{ name, score, fits, why, words }]. fits: its tags match
 * the story's kind or mood (a voice that only reads the language does not count). At most `count` (2 or 3 is
 * what a person can listen to). A narrator with no tags still shows, last, so a new library is never empty.
 * A voice that can't read the story's language well is placed after the ones that can.
 */
export function suggestVoices(narrators = [], story = '', { lang = '', count = 3 } = {}) {
  const need = storyNeeds(story, lang);
  const ready = narrators.filter((n) => n && !n.missing);
  const scored = ready.map((n, order) => {
    const reasons = []; let score = 0;
    const suits = (n.suits || []).filter((s) => need.suits.includes(s));
    if (suits.length) { score += 4 * suits.length; reasons.push(`it suits ${and(suits)}`); }
    const tones = (n.tones || []).filter((t) => need.tones.includes(t));
    if (tones.length) { score += 2 * tones.length; reasons.push(`its voice is ${and(tones)}`); }
    if (n.age && need.ages.includes(n.age)) { score += 1; reasons.push(`${{ child: 'a child\'s', young: 'a young', adult: 'an adult', old: 'an older' }[n.age]} voice`); }
    if (need.suits.includes('kids') && n.age === 'child') { score += 2; reasons.push('a child\'s voice for children'); }
    const langs = n.languages?.length ? n.languages : n.telugu ? ['te'] : [];
    const reads = langs.includes(need.lang) || (need.lang === 'te' && n.telugu);
    if (reads) { score += 3; reasons.push(`it reads ${LANG_WORDS[need.lang]}`); }
    else if (need.lang !== 'en' && need.lang !== 'te') score -= 3; // Studio narrates English and Telugu; others need a voice that reads them
    const tagged = !!(n.age || n.tones?.length || n.suits?.length);
    if (!tagged) reasons.push('it has no tags yet, so Studio cannot tell if it fits (add them under the narrator)');
    return { name: n.name, score, fits: suits.length + tones.length > 0, tagged, order, why: reasons.length ? `${reasons[0][0].toUpperCase()}${reasons.join(', ').slice(1)}.` : 'It is one of your narrators.', words: voiceWords(n) };
  });
  scored.sort((a, b) => (b.tagged - a.tagged) || (b.score - a.score) || (a.order - b.order));
  return { need: { ...need, lang_words: LANG_WORDS[need.lang] || need.lang }, voices: scored.slice(0, Math.max(1, Math.min(3, count))).map(({ order, tagged, ...rest }) => rest) };
}

/** A short line from the story for hearing a voice: its first full sentence, at most about 20 words. */
export function sampleLine(story = '') {
  const text = String(story || '').replace(/\[[a-z]+\]/gi, ' ').replace(/\s+/g, ' ').trim();
  const first = (text.match(/[^.!?।]+[.!?।]/) || [text])[0].trim();
  const words = first.split(' ');
  return words.length > 20 ? `${words.slice(0, 20).join(' ')}…` : first;
}

/** Which narrator reads a scene: the scene's own, else the film's, else none. { name, from: 'scene' | 'film' | '' }. */
export function narratorFor(board = {}, scene = '') {
  const own = scene ? String((board.scenes || []).find((s) => s.scene === String(scene))?.narrator || '') : '';
  if (own) return { name: own, from: 'scene' };
  const film = String(board.makers?.narrator || '');
  return film ? { name: film, from: 'film' } : { name: '', from: '' };
}
