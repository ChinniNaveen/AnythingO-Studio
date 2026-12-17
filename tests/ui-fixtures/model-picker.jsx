// The model chooser with 12 makers (Naveen, 18 Nov: "models selection will fill the screen if there are 10 models or apis").
// Made-up rows in the shape chooserRows gives: 4 on this computer, 8 online, 2 of them waiting for a key. ?dark for dark.
// window.picks lists what was chosen.
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { PageVideoChooser } from '../../src/ShotChooser.jsx';
import '../../src/styles.css';

const local = ['Start exactly on my picture', 'Same faces as the cast', 'Like my picture, with sound', 'Dance from a video'];
const online = ['Start exactly on my picture, online', 'Long take online', 'Best detail online', 'Fast and cheap online', 'Cinema look online', 'Anime online', 'Product shot online', 'Talking person online'];
const make = (picked) => [
  ...local.map((goal, i) => ({ id: `local-${i}`, goal, model: `Local model ${i + 1}, on this PC`, cost: 'Free', time: 'about 2 min', online: false })),
  ...online.map((goal, i) => ({ id: `online-${i}`, goal, model: `Online model ${i + 1} on fal`, cost: `about $0.${i + 2}0 a 5 s clip`, time: 'about 1 min', online: true, ...(i > 5 ? { ready: false, reason: 'Needs your fal key. You pay fal for each clip.', fix: 'fal' } : {}) })),
].map((r) => ({ ready: true, ...r, on: r.id === picked }));

function Fixture() {
  const [picked, setPicked] = useState('local-0');
  return <div className={`app ${location.search.includes('dark') ? 'dark' : 'light'}`} style={{ display: 'block', padding: 16, background: 'var(--fd-bg, Canvas)', minHeight: '100vh' }}>
    <div style={{ inlineSize: 'min(520px, 100%)' }}><PageVideoChooser rows={make(picked)} falKey={false} onPick={(id) => { (window.picks ||= []).push(id); setPicked(id); }} onKeys={() => { window.keys = (window.keys || 0) + 1; }} /></div>
    <p>Below the chooser</p>
  </div>;
}
createRoot(document.getElementById('root')).render(<Fixture />);
