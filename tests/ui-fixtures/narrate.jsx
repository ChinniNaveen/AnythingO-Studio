// Sound > Voice > Narrate a script with a stand-in desktop: the person's narrators with tags (voices that fit the story).
// window.narrations lists what was narrated; window.tagged lists tag changes. ?light for the light theme.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import NarrateScript from '../../src/NarrateScript.jsx';
import '../../src/styles.css';

window.narrations = []; window.tagged = [];
const list = { narrators: [
  { name: 'Bright', gender: 'f', age: 'young', tones: ['bright', 'playful', 'warm'], suits: ['kids', 'comedy'], languages: ['en'], calm: 'D:/sounds/bright.wav' },
  { name: 'Low', gender: 'm', age: 'adult', tones: ['deep', 'mysterious', 'calm'], suits: ['mystery', 'horror'], languages: ['en', 'te'], calm: 'D:/sounds/low.wav' },
  { name: 'Teacher', gender: 'f', age: 'adult', tones: ['calm', 'serious'], suits: ['science', 'documentary'], languages: ['en'], calm: 'D:/sounds/teacher.wav' },
  { name: 'New voice', gender: 'm', calm: 'D:/sounds/new.wav' },
] };
const desktop = {
  narrators: async () => structuredClone(list),
  narratorClipChoose: async () => null,
  narratorAdd: async () => structuredClone(list),
  narratorTag: async (name, tags) => { window.tagged.push({ name, tags }); const n = list.narrators.find((x) => x.name === name); Object.assign(n, { age: tags.age, tones: tags.tones, suits: tags.suits, languages: tags.languages }); return structuredClone(list); },
  narrate: async (input) => { window.narrations.push(input); return { library: { items: [] } }; },
};
function Page() {
  const [busy, setBusy] = useState(false);
  return <div className={`app film-ui ${location.search.includes('light') ? 'light' : 'dark'}`}><div className="film-dark" style={{ padding: 16, width: 'min(720px, 100vw - 32px)', boxSizing: 'border-box' }}>
    <NarrateScript desktop={desktop} busy={busy} setBusy={setBusy} onLibrary={() => {}} onMessage={() => {}} onError={(e) => { if (e) window.lastError = e; }} />
  </div></div>;
}
createRoot(document.getElementById('root')).render(<Page />);
