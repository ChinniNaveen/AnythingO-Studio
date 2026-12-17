// Offline "Demo" results so a flow can be tried without any API or key.
// They are placeholders: connect ComfyUI, Replicate or another API for real media.

function hash(text) {
  let h = 2166136261;
  for (const ch of String(text)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

const escapeXml = (text) => String(text).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const base64 = (text) => typeof btoa === 'function' ? btoa(text) : Buffer.from(text, 'binary').toString('base64');
const utf8Base64 = (text) => base64(unescape(encodeURIComponent(text)));

function wrap(text, width = 26, maxLines = 4) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/)) {
    if ((line + ' ' + word).trim().length > width) { lines.push(line); line = word; } else line = `${line} ${word}`.trim();
  }
  lines.push(line);
  return lines.slice(0, maxLines);
}

export function demoImage(prompt, label = 'Demo image') {
  const h = hash(prompt);
  const a = h % 360;
  const b = (a + 60 + (h >> 9) % 120) % 360;
  const lines = wrap(prompt).map((line, i) => `<text x="256" y="${230 + i * 34}" font-size="26" text-anchor="middle" fill="#fff" font-family="Segoe UI, sans-serif">${escapeXml(line)}</text>`).join('');
  const circles = Array.from({ length: 6 }, (_, i) => {
    const r = 20 + ((h >> (i * 3)) % 70);
    return `<circle cx="${(h >> i) % 512}" cy="${(h >> (i + 5)) % 512}" r="${r}" fill="#fff" opacity=".12"/>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${a},70%,55%)"/><stop offset="1" stop-color="hsl(${b},70%,35%)"/></linearGradient></defs>` +
    `<rect width="512" height="512" fill="url(#g)"/>${circles}` +
    `<text x="256" y="170" font-size="18" text-anchor="middle" fill="#fff" opacity=".8" font-family="Segoe UI, sans-serif">${escapeXml(label)}</text>${lines}</svg>`;
  return `data:image/svg+xml;base64,${utf8Base64(svg)}`;
}

export function demoAudio(prompt) {
  const rate = 8000;
  const h = hash(prompt);
  const scale = [262, 294, 330, 392, 440, 523, 587, 659];
  const notes = Array.from({ length: 6 }, (_, i) => scale[(h >> (i * 3)) % scale.length]);
  const noteLength = Math.round(rate * 0.25);
  const samples = notes.length * noteLength;
  let data = '';
  for (let i = 0; i < samples; i++) {
    const t = (i % noteLength) / rate;
    const envelope = Math.min(1, t * 40) * Math.max(0, 1 - t / 0.25);
    data += String.fromCharCode(128 + Math.round(90 * envelope * Math.sin(2 * Math.PI * notes[Math.floor(i / noteLength)] * t)));
  }
  const u32 = (n) => String.fromCharCode(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255);
  const u16 = (n) => String.fromCharCode(n & 255, (n >> 8) & 255);
  const wav = `RIFF${u32(36 + samples)}WAVEfmt ${u32(16)}${u16(1)}${u16(1)}${u32(rate)}${u32(rate)}${u16(1)}${u16(8)}data${u32(samples)}${data}`;
  return `data:audio/wav;base64,${base64(wav)}`;
}

export function demoGame(prompt) {
  const title = escapeXml(String(prompt).slice(0, 60));
  return `<!doctype html><html><body style="margin:0;background:#0f172a;color:#fff;font-family:sans-serif;text-align:center">
<p style="margin:6px">${title} – catch the stars with ← →</p><canvas id="c" width="320" height="220" style="background:#1e293b"></canvas><p id="s">Score: 0</p>
<script>const c=document.getElementById('c').getContext('2d');let x=150,score=0,stars=[],keys={};
onkeydown=e=>keys[e.key]=1;onkeyup=e=>keys[e.key]=0;
setInterval(()=>{if(Math.random()<.05)stars.push({x:Math.random()*310,y:0});x+=(keys.ArrowRight?6:0)-(keys.ArrowLeft?6:0);x=Math.max(0,Math.min(280,x));
c.clearRect(0,0,320,220);c.fillStyle='#22c55e';c.fillRect(x,205,40,10);c.fillStyle='#facc15';
stars=stars.filter(s=>{s.y+=3;c.fillRect(s.x,s.y,10,10);if(s.y>195&&s.x>x-10&&s.x<x+40){score++;document.getElementById('s').textContent='Score: '+score;return false}return s.y<220});},30);</script></body></html>`;
}

export function demoOutput(stepType, prompt) {
  switch (stepType) {
    case 'image': return { type: 'image', prompt, url: demoImage(prompt) };
    case 'video': return { type: 'video', prompt, poster: demoImage(prompt, 'Demo video poster'),
      note: 'Demo mode makes a poster only. Connect ComfyUI or Replicate to make a real video.' };
    case 'upscale': return { type: 'upscale', prompt, poster: demoImage(prompt, 'Upscaled to 4K (demo)'),
      note: 'Demo mode. Connect an upscaler (e.g. ComfyUI or Replicate) for real results.' };
    case 'audio': return { type: 'audio', prompt, url: demoAudio(prompt) };
    case 'game': return { type: 'game', prompt, html: demoGame(prompt) };
    default: return `✨ Demo result for: ${prompt}`;
  }
}
