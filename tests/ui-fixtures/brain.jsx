// The Studio brain window (#115) with a stand-in desktop: the real brain logic in memory, a Studio brain and a film's.
// ?drawer shows only a shot's Remember this.
// window.brainCalls lists every change sent.
import { createRoot } from 'react-dom/client';
import { BrainWindow, RememberThis } from '../../src/BrainPage.jsx';
import { changeBrain, emptyBrain, seedBrain } from '../../src/project-brain.mjs';
import '../../src/styles.css';

let film = seedBrain({ shape: 'tall', cast: [{ name: 'Sky', subject: 'girl about 8', hair: 'one dark braid', wardrobe: 'red scarf, cream dress' }], sets: [{ name: 'Rainy street', description: 'wet asphalt, parked cars' }] });
film = changeBrain(film, { kind: 'verdicts', add: { text: 'Entrance test: shot 7 looked best, shot 6 hands weakest.', area: 'video', source: 'Shot 7' } });
film = changeBrain(film, { kind: 'decisions', add: { text: 'No raincoat: keep the outfit from the character sheet.', about: 'Sky', area: 'pictures' } });
let studio = changeBrain(emptyBrain(), { kind: 'verdicts', add: { text: 'For rock themes keep the band and add bass under it.', area: 'music' } });
window.brainCalls = [];
const desktop = {
  brainRead: async () => ({ root: 'D:/films/Sky', filmName: 'Blackout - Sky', studio: structuredClone(studio), film: structuredClone(film), problem: '' }),
  brainChange: async ({ scope, ...change }) => { window.brainCalls.push({ scope, ...change }); if (scope === 'studio') { studio = changeBrain(studio, change); return { scope, brain: structuredClone(studio) }; } film = changeBrain(film, change); return { scope, brain: structuredClone(film) }; },
};
const shot = { number: '2.1', mark: 'REDO', note: '', characters: 'Sky', checks: { arms: { ok: false, why: 'Sky has three arms' } } };
createRoot(document.getElementById('root')).render(<div className="app film-ui dark"><div className="movie-page film-dark">
  {!location.search.includes('drawer') && <BrainWindow desktop={desktop} onClose={() => { window.brainClosed = true; }} />}
  <div className="movie-content" aria-label="Shot drawer"><RememberThis shot={shot} onSave={async (kind, add, scope) => { await desktop.brainChange({ scope, kind, add }); return true; }} /></div>
</div></div>);
