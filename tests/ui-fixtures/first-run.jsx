// Set up this computer (#219) with a stand-in desktop. ?card8, ?nocard, ?mac, else a 12 GB NVIDIA PC. ?comfy: ComfyUI is
// already here. ?fulldisk: 30 GB free. ?fail: the check itself fails. ?light for the light theme. The Settings menu sits
// beside it so its way back in can be tried. window.opened counts AI models and keys openings; window.closes the ✕.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import FirstRun from '../../src/FirstRun.jsx';
import SaveSettings from '../../src/SaveSettings.jsx';
import catalog from '../../src/plugin-catalog.json' with { type: 'json' };
import '../../src/styles.css';

const q = location.search;
const gpu = q.includes('card8') ? { name: 'NVIDIA GeForce RTX 4060', totalGb: 8, vendor: 'nvidia' } : q.includes('mac') ? { name: 'Apple M3', totalGb: 16, vendor: 'apple', shared: true } : q.includes('nocard') ? null : { name: 'NVIDIA GeForce RTX 4070', totalGb: 12, vendor: 'nvidia' };
const computer = { platform: q.includes('mac') ? 'darwin' : 'win32', gpu, ramGb: q.includes('mac') ? 16 : q.includes('nocard') ? 8 : 32, freeBytes: (q.includes('fulldisk') ? 30 : 400) * 2 ** 30,
  have: { comfyui: q.includes('comfy'), ollama: false, blender: false, packs: {} } };
const desktop = { firstRunCheck: async () => { if (q.includes('fail')) throw new Error("Error invoking remote method 'first-run-check': Error: The card check timed out."); return { computer, tools: catalog.tools }; } };
window.opened = 0; window.closes = 0;
window.addEventListener('flows-open-plugins', () => { window.opened += 1; });

function Page() {
  const [open, setOpen] = useState(true);
  const [menu, setMenu] = useState(false);
  return <div className={`app film-ui ${q.includes('light') ? 'light' : 'dark'}`} style={{ minHeight: '100vh' }}>
    <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 12 }}>
      <SaveSettings autoSave askBeforeExit onAutoSave={() => {}} onAskBeforeExit={() => {}} open={menu} setOpen={setMenu} darkMode={!q.includes('light')} onThemeChange={() => {}}
        onSetUp={() => { setMenu(false); setOpen(true); }} />
    </div>
    {open && <FirstRun desktop={desktop} onClose={() => { window.closes += 1; setOpen(false); }} />}
  </div>;
}
createRoot(document.getElementById('root')).render(<Page />);
