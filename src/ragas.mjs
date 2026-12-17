// Ragas for Studio's music (Naveen, 14 Nov 2026: "ragas are the most important part of our music lives"). Every piece
// starts from one feeling, and the raga is picked from that feeling. Ported from the PC's ragas.py (KB
// ai-music/all-ragas.md): all 72 melakartas from the system's own rule (12 chakras of 6; the chakra fixes Ri-Ga, the
// place in the chakra fixes Da-Ni; Ma is shuddha for 1-36 and prati for 37-72) and 19 common film janyas. Scales are
// semitones from Sa. Moods are traditional associations, not measured facts: phrasing and gamaka make the real raga.

const MELA_NAMES = [
  'Kanakangi', 'Ratnangi', 'Ganamurthi', 'Vanaspati', 'Manavati', 'Tanarupi', 'Senavati', 'Hanumatodi', 'Dhenuka', 'Natakapriya',
  'Kokilapriya', 'Rupavati', 'Gayakapriya', 'Vakulabharanam', 'Mayamalavagowla', 'Chakravakam', 'Suryakantam', 'Hatakambari',
  'Jhankaradhwani', 'Natabhairavi', 'Keeravani', 'Kharaharapriya', 'Gourimanohari', 'Varunapriya', 'Mararanjani', 'Charukesi',
  'Sarasangi', 'Harikambhoji', 'Dheerasankarabharanam', 'Naganandini', 'Yagapriya', 'Ragavardhini', 'Gangeyabhushani',
  'Vagadheeswari', 'Shulini', 'Chalanata', 'Salagam', 'Jalarnavam', 'Jhalavarali', 'Navaneetam', 'Pavani', 'Raghupriya',
  'Gavambhodi', 'Bhavapriya', 'Shubhapantuvarali', 'Shadvidamargini', 'Suvarnangi', 'Divyamani', 'Dhavalambari', 'Namanarayani',
  'Kamavardhini', 'Ramapriya', 'Gamanashrama', 'Vishwambari', 'Shamalangi', 'Shanmukhapriya', 'Simhendramadhyamam', 'Hemavati',
  'Dharmavati', 'Neetimati', 'Kantamani', 'Rishabhapriya', 'Latangi', 'Vachaspati', 'Mechakalyani', 'Chitrambari', 'Sucharitra',
  'Jyotiswarupini', 'Dhatuvardani', 'Nasikabhushani', 'Kosalam', 'Rasikapriya',
];
const RG = [[1, 2], [1, 3], [1, 4], [2, 3], [2, 4], [3, 4]];
const DN = [[8, 9], [8, 10], [8, 11], [9, 10], [9, 11], [10, 11]];
const MELA_MOOD = {
  8: 'devotion, pathos, depth', 14: 'fiery, heroic tension', 15: 'devotion, drama, dawn', 16: 'devotion, tenderness', 20: 'sorrow, compassion',
  21: 'longing, pathos, drama', 22: 'tender, longing, versatile', 23: 'soft melancholy, beauty', 26: 'intense longing, bittersweet',
  28: 'folk, celebration, devotion', 29: 'bright, majestic', 45: 'pathos, deep sorrow', 51: 'pathos, intensity', 56: 'heroic yearning, intensity',
  57: 'pathos, mystic', 58: 'romance, longing, night', 59: 'serene devotion', 63: 'dramatic, exotic', 64: 'wonder, auspicious', 65: 'grandeur, romance, auspicious',
};

/** Scale of melakarta n (1-72) as semitones from Sa. */
export function melakarta(n) {
  const i = n - 1;
  const [r, g] = RG[Math.floor((i % 36) / 6)];
  const [d, ni] = DN[i % 6];
  return [0, r, g, n <= 36 ? 5 : 6, 7, d, ni].sort((a, b) => a - b);
}

const JANYA = {
  mohanam: [28, [0, 2, 4, 7, 9], [9, 7, 4, 2, 0], 'joy, celebration'],
  hamsadhwani: [29, [0, 2, 4, 7, 11], [11, 7, 4, 2, 0], 'auspicious, bright, festive'],
  madhyamavati: [22, [0, 2, 5, 7, 10], [10, 7, 5, 2, 0], 'auspicious, peaceful ending'],
  shivaranjani: [22, [0, 2, 3, 7, 9], [9, 7, 3, 2, 0], 'pathos, longing'],
  abheri: [22, [0, 3, 5, 7, 10], [10, 9, 7, 5, 3, 2, 0], 'romance, yearning'],
  sriranjani: [22, [0, 2, 3, 5, 9, 10], [10, 9, 5, 3, 2, 0], 'gentle devotion, sweetness'],
  hindolam: [20, [0, 3, 5, 8, 10], [10, 8, 5, 3, 0], 'serene, deep, mysterious'],
  revati: [2, [0, 1, 5, 7, 10], [10, 7, 5, 1, 0], 'meditative, devotional, ancient'],
  amritavarshini: [66, [0, 4, 6, 7, 11], [11, 7, 6, 4, 0], 'joyful, rain, uplifting'],
  hamsanandi: [53, [0, 1, 4, 6, 9, 11], [11, 9, 6, 4, 1, 0], 'pathos, evening, devotion'],
  durga: [29, [0, 2, 5, 7, 9], [9, 7, 5, 2, 0], 'calm, sweet, devotion'],
  bageshri: [22, [0, 3, 5, 9, 10], [10, 9, 5, 3, 2, 0], 'longing, night, waiting lover'],
  bilahari: [29, [0, 2, 4, 7, 9], [11, 9, 7, 5, 4, 2, 0], 'joy, energy, morning'],
  kambhoji: [28, [0, 2, 4, 5, 7, 9], [10, 9, 7, 5, 4, 2, 0], 'grandeur, heroism, devotion'],
  saveri: [15, [0, 1, 5, 7, 8], [11, 8, 7, 5, 4, 1, 0], 'pathos, devotion, morning'],
  vasanta: [17, [0, 4, 5, 9, 11], [11, 9, 5, 4, 1, 0], 'spring, joy with a sigh'],
  begada: [29, [0, 4, 2, 4, 5, 7, 9, 7], [11, 9, 7, 5, 4, 2, 0], 'majestic, devotional'],
  nalinakanti: [27, [0, 4, 2, 5, 7, 11], [11, 7, 5, 4, 2, 0], 'sweet, light, romantic'],
  kapi: [22, [0, 2, 5, 7, 11], [10, 9, 7, 5, 4, 3, 2, 0], 'playful longing, folk'],
};

/** Every raga by lower-case id: { id, name, aro, ava, mood, type, mela }. */
export const RAGAS = Object.fromEntries([
  ...MELA_NAMES.map((name, i) => { const sc = melakarta(i + 1); return [name.toLowerCase(), { id: name.toLowerCase(), name, aro: sc, ava: [...sc].reverse(), mood: MELA_MOOD[i + 1] || 'less common in film; explore by ear', type: 'melakarta', mela: i + 1 }]; }),
  ...Object.entries(JANYA).map(([id, [mela, aro, ava, mood]]) => [id, { id, name: id[0].toUpperCase() + id.slice(1), aro, ava, mood, type: 'janya', mela, parent: MELA_NAMES[mela - 1] }]),
]);

/** The PC library's feeling -> raga table (traditional film use). */
export const EMOTION_TO_RAGA = {
  'mass hero': ['vakulabharanam', 'hindolam', 'kambhoji', 'shanmukhapriya'],
  joy: ['mohanam', 'hamsadhwani', 'bilahari', 'amritavarshini'],
  love: ['mechakalyani', 'kharaharapriya', 'abheri', 'hemavati', 'nalinakanti'],
  pathos: ['shivaranjani', 'charukesi', 'keeravani', 'shubhapantuvarali'],
  devotion: ['mayamalavagowla', 'revati', 'saveri', 'chakravakam'],
  calm: ['madhyamavati', 'durga', 'hindolam'],
  menace: ['kamavardhini', 'hindolam', 'simhendramadhyamam'],
};

// Write the notes' moods -> the feeling family above.
const MOOD_FAMILY = { sad: 'pathos', happy: 'joy', peaceful: 'calm', tense: 'menace', romantic: 'love', mysterious: 'calm', dread: 'menace', action: 'mass hero',
  heroic: 'mass hero', angry: 'menace', lonely: 'pathos', dreamy: 'love', calm: 'calm', devotional: 'devotion', inspirational: 'mass hero', playful: 'joy',
  comedy: 'joy', festive: 'joy', lullaby: 'calm' };
const WORD_FAMILY = [[/hero|mass|fight|battle|victory|rise|anthem/i, 'mass hero'], [/joy|happy|celebrat|festiv|playful|bright/i, 'joy'],
  [/love|romanc|longing|yearn|tender|miss/i, 'love'], [/sad|sorrow|grief|pathos|lonely|loss|cry|pain|bittersweet/i, 'pathos'],
  [/devot|prayer|divine|temple|spiritual/i, 'devotion'], [/calm|peace|serene|lullaby|rest|gentle/i, 'calm'], [/menace|dread|fear|villain|dark|tense|danger/i, 'menace']];

/** Ragas that suit a mood id from Write the notes, or a feeling in words (Song). Best first; [] when none fits. */
export function ragasFor(feeling = '') {
  const family = MOOD_FAMILY[feeling] || WORD_FAMILY.find(([re]) => re.test(String(feeling)))?.[1];
  return family ? EMOTION_TO_RAGA[family].map((id) => RAGAS[id]) : [];
}

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const TONIC = { C: 0, 'C sharp': 1, D: 2, 'E flat': 3, E: 4, F: 5, 'F sharp': 6, G: 7, 'A flat': 8, A: 9, 'B flat': 10, B: 11 };
/** The tonic (Sa) of a key such as "D minor" or "B flat major", as a pitch class 0-11. */
export const tonicOf = (key) => TONIC[String(key).replace(/\s+(major|minor)$/i, '')] ?? 0;

/** "Charukesi (Sa = D): up D E F# G A Bb C D, down D C Bb A G F# E D. Mood: intense longing, bittersweet." */
export function ragaLine(id, key) {
  const raga = RAGAS[id];
  if (!raga) return '';
  const sa = tonicOf(key);
  const name = (s) => NAMES[(sa + s) % 12];
  return `${raga.name} (Sa = ${NAMES[sa]}): up ${[...raga.aro.map(name), NAMES[sa]].join(' ')}, down ${[NAMES[sa], ...raga.ava.map(name)].join(' ')}. Mood: ${raga.mood}.`;
}

/** The pitch classes (0-11) the raga uses in this key: a written note outside them is outside the raga. */
export const ragaPitchClasses = (id, key) => { const r = RAGAS[id]; if (!r) return []; const sa = tonicOf(key); return [...new Set([...r.aro, ...r.ava].map((s) => (sa + s) % 12))].sort((a, b) => a - b); };
