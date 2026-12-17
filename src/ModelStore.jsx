// The model store inside Plugins (#226): each local model as a card with a picture, and a details page laid out like
// an extension page (head with the main button, tabs, a side column of facts). The data is src/model-addons.mjs.
import { useId, useRef, useState } from 'react';
import { ADDON_JOBS, PICTURE_BASE, PICTURE_KINDS, pictureOk, storeFilter } from './model-addons.mjs';
import { sizeText } from './model-catalog.mjs';
import { StoreShell } from './StorePage.jsx';
import qwenImageLogo from '../tools/store-pictures/qwen-image.webp';
import qwenEditLogo from '../tools/store-pictures/qwen-image-edit.webp';
import wanLogo from '../tools/store-pictures/wan.webp';
import infinitetalkLogo from '../tools/store-pictures/infinitetalk.webp';

const BUNDLED_LOGOS = {
  'qwen-image.webp': qwenImageLogo,
  'qwen-image-edit.webp': qwenEditLogo,
  'wan.webp': wanLogo,
  'infinitetalk.webp': infinitetalkLogo,
};
const localLogoFor = (url) => (typeof url === 'string' && url.startsWith(PICTURE_BASE) ? BUNDLED_LOGOS[url.slice(PICTURE_BASE.length)] || '' : '');

const SYSTEM_WORD = { win32: 'Windows', darwin: 'Mac', linux: 'Linux' };
const CARD_WORD = { nvidia: 'NVIDIA', amd: 'AMD', intel: 'Intel Arc', apple: 'Apple chip' };
const day = (iso) => { const d = new Date(`${iso}T00:00:00Z`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }); };
const source = (page) => { try { const url = new URL(page); return `${url.hostname}${url.pathname}`.replace(/\/$/, ''); } catch { return ''; } };

// One drawing for each kind of model. They are drawings, not samples: the page says so wherever one is shown large.
const ART = {
  pictures: { from: '#3b6fd4', to: '#7b4fd0', draw: <><circle cx="232" cy="58" r="20" fill="#ffd98a" /><path d="M24 150 96 78l44 46 30-28 70 54Z" fill="#fff" fillOpacity=".85" /><path d="M96 78l20 21-13 4-7-9-8 8-9-7Z" fill="#fff" /></> },
  edit: { from: '#1f9a8a', to: '#3b6fd4', draw: <><rect x="46" y="44" width="150" height="96" rx="10" fill="#fff" fillOpacity=".22" stroke="#fff" strokeWidth="3" /><path d="M62 126l34-38 26 26 18-16 40 28Z" fill="#fff" fillOpacity=".8" /><path d="M214 118l48-66 16 12-48 66-20 8Z" fill="#fff" /><path d="M238 36l4 10 10 4-10 4-4 10-4-10-10-4 10-4Z" fill="#ffd98a" /></> },
  video: { from: '#c2452f', to: '#8a3fc0', draw: <><rect x="40" y="40" width="240" height="100" rx="10" fill="#fff" fillOpacity=".18" stroke="#fff" strokeWidth="3" />{[56, 96, 136, 176, 216, 256].map((x) => <g key={x}><rect x={x - 8} y="48" width="16" height="10" rx="2" fill="#fff" /><rect x={x - 8} y="122" width="16" height="10" rx="2" fill="#fff" /></g>)}<path d="M144 70v40l36-20Z" fill="#fff" /></> },
  talking: { from: '#b8792a', to: '#c2452f', draw: <><circle cx="116" cy="74" r="26" fill="#fff" fillOpacity=".9" /><path d="M66 150c4-30 26-44 50-44s46 14 50 44Z" fill="#fff" fillOpacity=".9" /><path d="M196 62h70a8 8 0 0 1 8 8v34a8 8 0 0 1-8 8h-42l-16 14v-14h-12a8 8 0 0 1-8-8V70a8 8 0 0 1 8-8Z" fill="#fff" fillOpacity=".25" stroke="#fff" strokeWidth="3" />{[212, 226, 240, 254].map((x, i) => <rect key={x} x={x} y={[80, 72, 78, 84][i]} width="6" height={[14, 30, 18, 6][i]} rx="3" fill="#fff" />)}</> },
  voice: { from: '#2a8f5a', to: '#1f7a9a', draw: <>{[60, 80, 100, 120, 140, 160, 180, 200, 220, 240, 260].map((x, i) => { const h = [24, 52, 86, 40, 110, 70, 96, 34, 78, 46, 20][i]; return <rect key={x} x={x - 5} y={90 - h / 2} width="10" height={h} rx="5" fill="#fff" fillOpacity=".9" />; })}</> },
  music: { from: '#7b4fd0', to: '#c23f8a', draw: <>{[62, 80, 98, 116].map((y) => <path key={y} d={`M40 ${y}h240`} stroke="#fff" strokeOpacity=".45" strokeWidth="2" />)}<path d="M120 58v60a16 12 0 1 1-8-10V70l76-16v52a16 12 0 1 1-8-10V44Z" fill="#fff" /></> },
  writing: { from: '#3f6b8f', to: '#5a4fb0', draw: <><rect x="70" y="30" width="150" height="120" rx="10" fill="#fff" fillOpacity=".9" />{[52, 72, 92, 112].map((y, i) => <rect key={y} x="88" y={y} width={[114, 96, 110, 60][i]} height="8" rx="4" fill="#5a4fb0" fillOpacity=".55" />)}<path d="M214 132l44-60 16 12-44 60-20 8Z" fill="#ffd98a" /></> },
  account: { from: '#4b5f86', to: '#2a8f8a', draw: <><circle cx="124" cy="72" r="28" fill="#fff" fillOpacity=".9" /><path d="M70 152c4-32 28-48 54-48s50 16 54 48Z" fill="#fff" fillOpacity=".9" /><circle cx="228" cy="84" r="18" fill="none" stroke="#ffd98a" strokeWidth="8" /><path d="M228 102v40m0-22h14m-14 16h10" stroke="#ffd98a" strokeWidth="8" strokeLinecap="round" /></> },
  nodes: { from: '#2f5d8a', to: '#3f9a7a', draw: <><path d="M106 70C150 70 150 54 196 54M106 110C150 110 150 126 196 126M106 70C150 70 150 126 196 126" fill="none" stroke="#fff" strokeOpacity=".7" strokeWidth="4" />{[[46, 52], [46, 92], [196, 36], [196, 108]].map(([x, y]) => <rect key={`${x}${y}`} x={x} y={y} width="60" height="36" rx="7" fill="#fff" fillOpacity=".9" />)}<circle cx="106" cy="70" r="5" fill="#ffd98a" /><circle cx="106" cy="110" r="5" fill="#ffd98a" /></> },
  agent: { from: '#4a4fb0', to: '#b0569a', draw: <><path d="M62 44h150a14 14 0 0 1 14 14v58a14 14 0 0 1-14 14h-96l-30 24v-24H62a14 14 0 0 1-14-14V58a14 14 0 0 1 14-14Z" fill="#fff" fillOpacity=".9" />{[80, 104].map((y, i) => <rect key={y} x="74" y={y - 8} width={[118, 80][i]} height="8" rx="4" fill="#4a4fb0" fillOpacity=".55" />)}<path d="M252 52l6 16 16 6-16 6-6 16-6-16-16-6 16-6Z" fill="#ffd98a" /></> },
  post: { from: '#c23a3a', to: '#d9822b', draw: <><rect x="124" y="22" width="72" height="136" rx="12" fill="#fff" fillOpacity=".9" /><path d="M150 72v36l30-18Z" fill="#c23a3a" /><path d="M222 70a40 40 0 0 1 0 40M238 56a60 60 0 0 1 0 68" fill="none" stroke="#ffd98a" strokeWidth="7" strokeLinecap="round" /></> },
  plugin: { from: '#56607a', to: '#6256d9', draw: <><rect x="112" y="62" width="96" height="70" rx="12" fill="#fff" fillOpacity=".9" /><rect x="132" y="34" width="14" height="34" rx="5" fill="#fff" /><rect x="174" y="34" width="14" height="34" rx="5" fill="#fff" /><path d="M160 132v22" stroke="#fff" strokeWidth="12" strokeLinecap="round" /></> },
};

/** The drawing for a job. Decorative on a card (the card says the job in words); labelled where it stands alone. */
export function JobArt({ job, label = '' }) {
  const art = ART[job] || ART.plugin;
  const id = `art-${useId().replace(/[^a-zA-Z0-9]/g, '')}`; // its own gradient, so hiding one drawing never blanks another
  return <svg className="job-art" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'}>
    <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={art.from} /><stop offset="1" stopColor={art.to} /></linearGradient></defs>
    <rect width="320" height="180" fill={`url(#${id})`} />{art.draw}
  </svg>;
}

/**
 * The picture for a card or a page. The drawing is always there; a picture from our storage is laid over it once it has
 * loaded, with a tag saying whether the model made it (Sample) or not (Illustration). A maker's logo (Logo) gets no tag. Offline, the drawing stays.
 */
export function StorePicture({ job, picture, label = '', drawingLabel = label, onShown }) {
  const [state, setState] = useState('wait'); // 'wait' | 'shown' | 'failed'
  const ok = pictureOk(picture);
  const src = ok ? (localLogoFor(picture.url) || picture.url) : '';
  return <span className="store-picture">
    <JobArt job={job} label={ok && state === 'shown' ? '' : drawingLabel} />
    {ok && state !== 'failed' && <img src={src} alt={state === 'shown' ? label : ''} className={[state === 'shown' && 'shown', picture.kind === 'logo' && 'logo'].filter(Boolean).join(' ') || undefined} loading="lazy" decoding="async" referrerPolicy="no-referrer" onLoad={() => { setState('shown'); onShown?.(picture.kind); }} onError={() => setState('failed')} />}
    {ok && state === 'shown' && picture.kind !== 'logo' && <span className={`picture-kind ${picture.kind}`}>{PICTURE_KINDS[picture.kind]}</span>}
  </span>;
}

const FIGURE_WORDS = {
  sample: ['A picture made with', 'Sample: made with this model. Without a connection, a drawing is shown.'],
  logo: ['The logo of', 'The logo of the company that made this model. Without a connection, a drawing is shown.'],
  illustration: ['An illustration for', 'Illustration: not made with this model. Without a connection, a drawing is shown.'],
};
/** The big picture on a model's page. Its words follow what is on screen: the picture once it has loaded, else the drawing. */
function StoreFigure({ item }) {
  const [shown, setShown] = useState(null); // the kind of picture on screen, or null while the drawing shows
  const words = shown && FIGURE_WORDS[shown];
  return <figure className="store-figure"><StorePicture job={item.job} picture={item.picture} label={pictureOk(item.picture) ? `${FIGURE_WORDS[item.picture.kind][0]} ${item.name}` : ''} drawingLabel={`A drawing for ${ADDON_JOBS[item.job].toLowerCase()} models`} onShown={setShown} />
    <figcaption>{words ? words[1] : 'A drawing for this kind of model, not a sample of what it makes.'}</figcaption></figure>;
}

const stateLine = (item) => (item.coming ? (item.nodes?.length ? 'Needs a ComfyUI node' : 'Coming soon') : !item.known ? 'Checked when ComfyUI runs' : item.installed ? 'Installed' : item.partBytes > 0 ? `Stopped part way, ${sizeText(item.missingBytes - item.partBytes)} to go` : `${sizeText(item.missingBytes)} to download`);

/** The cards, grouped by job, best for this computer first (the order storeItems gives). */
export function ModelCards({ items, current, onOpen, view, setView, query = '' }) {
  const q = query.trim().toLowerCase();
  const shown = storeFilter(items, view).filter((item) => !q || `${item.name} ${item.does} ${ADDON_JOBS[item.job]} model local`.toLowerCase().includes(q));
  const jobs = Object.keys(ADDON_JOBS).filter((job) => shown.some((item) => item.job === job));
  const VIEWS = [['all', 'All'], ['fits', 'Fits this computer'], ['installed', 'Installed']];
  const [seen, setSeen] = useState(false); // a picture from our storage is on a card, not only drawings
  return <section className="model-store" aria-label="Models on this PC">
    <div className="model-store-bar">
      <div className="model-views" role="group" aria-label="Which models to show">{VIEWS.map(([key, label]) => <button key={key} type="button" aria-pressed={view === key} className={view === key ? 'on' : ''} onClick={() => setView(key)}>{label}</button>)}</div>
      <p className="model-store-note">{seen ? 'Only a picture marked Sample was made by that model. Logos are the maker\'s own. Drawings and illustrations show the kind of model.' : 'The pictures are drawings for each kind of model, not samples.'}</p>
    </div>
    {!shown.length && <p className="hint">{q ? 'No model matches your search.' : view === 'installed' ? 'No model is installed yet.' : 'No model fits this computer. The online models make everything.'}</p>}
    {jobs.map((job) => <div key={job} className="model-group"><h5>{ADDON_JOBS[job]}</h5><div className="model-grid">
      {shown.filter((item) => item.job === job).map((item) => <article key={item.id} className={`model-card${current === `pack-${item.id}` ? ' active' : ''}`}>
        <StorePicture job={item.job} picture={item.picture} onShown={() => setSeen(true)} />
        <h3><button type="button" className="card-link" aria-pressed={current === `pack-${item.id}`} onClick={() => onOpen(`pack-${item.id}`)}>{item.name}</button></h3>
        <p>{item.does}.</p>
        <footer><span className={`fit-badge ${item.fit.state}`}>{item.fit.label}</span><small>{sizeText(item.bytes)} · {stateLine(item)}</small></footer>
      </article>)}
    </div></div>)}
  </section>;
}

/** #226: before a model downloads, its licence and what it is, then "I accept". Nothing downloads until then. */
export function LicenceAsk({ item, computer, onAccept, onCancel }) {
  const free = computer?.freeBytes;
  const toGo = Math.max(0, (item.missingBytes || item.bytes) - (item.partBytes || 0));
  return <div className="model-licence-ask" role="group" aria-label={`Before ${item.name} downloads`} ref={(el) => el?.scrollIntoView?.({ block: 'nearest' })}
    onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}>
    <strong>Before {item.name} downloads</strong>
    <dl className="store-needs">
      <dt>What it makes</dt><dd>{item.does}.</dd>
      <dt>Size</dt><dd>{sizeText(toGo)}{free != null ? `, and ${sizeText(free)} is free where models go` : ''}</dd>
      <dt>On this computer</dt><dd>{item.fit?.label}{item.fit?.why ? `: ${item.fit.why}` : ''}</dd>
      <dt>Comes from</dt><dd><a href={item.page} target="_blank" rel="noreferrer">Its makers' page ↗</a>. AnythingO Studio downloads it from there; we don't make it.</dd>
      <dt>Licence</dt><dd>{item.licence}.</dd>
    </dl>
    <p className="hint">You are the one using it, so its makers' terms apply to you. Read its page if you are not sure.</p>
    {/* The keyboard starts on the safe button, so a quick double Enter never accepts unread. */}
    <div className="movie-actions"><button type="button" autoFocus onClick={onCancel}>Not now</button><button type="button" className="primary" onClick={onAccept}>I accept, download it</button></div>
  </div>;
}

/**
 * One model's page. actions: { install, stop, askRemove, cancelRemove, remove }. removing: the question is open.
 * focus: 'remove' | 'install' | '' (where the keyboard goes after the question closes).
 */
export function ModelDetail({ item, computer, installing, progress, removing, focus, actions }) {
  const [asking, setAsking] = useState(false);
  const installRef = useRef(null);
  // The folder question (actions.ready) comes first, so a yes is never asked twice on a new computer.
  const start = () => { if (actions.ready && !actions.ready(item)) return; if (item.licenceAccepted) actions.install(item); else setAsking(true); };
  const closeAsk = () => { setAsking(false); requestAnimationFrame(() => installRef.current?.focus()); };
  const busyHere = installing === item.id;
  const needs = item.needs || {};
  const free = computer?.freeBytes;
  const mainButton = item.coming ? null
    : item.installed ? <span className="plugin-status ready">Installed</span>
      : busyHere ? <button type="button" onClick={actions.stop}>Stop</button>
        : <button type="button" key={focus} autoFocus={focus === 'install'} ref={installRef} className="primary" disabled={!!installing} onClick={start}>{!item.known ? 'Install' : item.partBytes > 0 ? `Carry on: ${sizeText(item.missingBytes - item.partBytes)} to go` : `Install ${sizeText(item.missingBytes)}`}</button>;
  const removeButton = !item.coming && item.known && !busyHere && item.canRemove && !removing && <button type="button" autoFocus={focus === 'remove'} disabled={!!installing} onClick={actions.askRemove}>Remove</button>;
  const fact = (label, value) => value ? <><dt>{label}</dt><dd>{value}</dd></> : null;
  const notes = <>
    {asking && <LicenceAsk item={item} computer={computer} onCancel={closeAsk} onAccept={() => { setAsking(false); actions.install(item, { accept: true, licence: item.licence }); }} />}
    {item.coming && item.nodes?.length > 0 && <p className="store-coming" role="note">Needs this node in ComfyUI: {item.nodes.map((n, i) => <span key={n.name}>{i ? ', ' : ''}<a href={n.page} target="_blank" rel="noreferrer">{n.name}</a></span>)}. AnythingO Studio does not install nodes, so this model can't be chosen yet.</p>}
    {item.coming && !item.nodes?.length && <p className="store-coming" role="note">Coming soon. AnythingO Studio can't make with this model yet, so there is nothing to download. It is listed so you can see what is planned for your computer.</p>}
    {busyHere && progress?.total > 0 && <div className="pack-progress" role="status"><progress max={progress.total} value={progress.done} aria-label="Install progress" /><small>{sizeText(progress.done)} of {sizeText(progress.total)}{progress.file ? ` · file ${progress.index} of ${progress.count}: ${progress.file}` : ''}</small></div>}
    {removing && <div className="pack-remove-ask" ref={(el) => el?.scrollIntoView({ block: 'nearest' })} role="group" aria-label={`Remove ${item.name}`}><p>Remove {item.name} from this computer? This frees {sizeText(item.removeBytes)}. Only the files AnythingO Studio downloaded are deleted, and files another model needs are kept.</p><div className="movie-actions"><button type="button" className="pack-remove-yes" disabled={!!installing} onClick={() => actions.remove(item)}>Yes, remove {sizeText(item.removeBytes)}</button><button type="button" autoFocus onClick={actions.cancelRemove}>Keep it</button></div></div>}
    {!item.coming && item.known && !item.installed && item.partBytes > 0 && !busyHere && <p className="hint pack-part" role="status">A download stopped part way: {sizeText(item.partBytes)} is already here. Carry on downloads the rest.</p>}
    {!item.coming && item.known && item.installed && !item.canRemove && <p className="hint">{item.recorded ? 'Another model on this computer uses these files, so they stay.' : 'AnythingO Studio has no record of downloading these files, so it leaves them alone. To remove them, delete them from ComfyUI\'s models folder.'}</p>}
    {!item.coming && !item.known && <p className="hint">AnythingO Studio checks these when ComfyUI is running. Pressing Install starts it.</p>}
  </>;
  const details = <>
    <div className={`store-fit ${item.fit.state}`}><strong>{item.fit.label}</strong><p>{item.fit.why}</p>{item.fit.disk && <p className="store-disk">{item.fit.disk}</p>}</div>
    <StoreFigure key={item.id} item={item} />
    {item.testing && <p className="hint">{item.testing}</p>}
    {item.lighterOf && <p>A smaller version of the same model: it needs less graphics memory, and the picture is a little softer.</p>}
    <h5>Licence</h5><p>{item.licence}. <a href={item.page} target="_blank" rel="noreferrer">See its page</a></p>
  </>;
  const what = <>
    <dl className="store-needs">
      {needs.mac ? fact('Memory', `A Mac with at least ${needs.macGb || 24} GB`) : fact('Graphics memory', `At least ${needs.gpuFloorGb} GB${item.tested ? `. We ran it on ${item.tested.gpuGb} GB` : ''}`)}
      {fact('RAM', needs.ramGb ? `${needs.ramGb} GB` : '')}
      {fact('Disk', `${sizeText(item.bytes)}${free != null ? `. ${sizeText(free)} is free where models go` : ''}`)}
      {fact('Works on', (needs.systems || []).map((s) => SYSTEM_WORD[s] || s).join(', '))}
      {fact('Graphics cards', (needs.cards || []).map((c) => CARD_WORD[c] || c).join(', '))}
    </dl>
    <h5>Files</h5><ul className="pack-files">{item.files.map((f) => <li key={f.file}><span>{f.file}</span><small>{sizeText(f.bytes)}{f.found === true ? ' · on this PC' : f.found === false ? ' · missing' : ''}</small></li>)}</ul>
  </>;
  const changes = <ul className="store-changes"><li>{item.checked && <strong>{day(item.checked)}</strong>}<span>{item.online ? 'From our model list online. ' : ''}{item.coming ? 'Added to the list. Its files and sizes were read from its page.' : 'Its files and sizes were checked against its page.'}</span></li></ul>;
  return <StoreShell art={<StorePicture job={item.job} picture={item.picture} />} title={item.name}
    by={<>{ADDON_JOBS[item.job]} model · runs on this computer{source(item.page) ? <> · from <a href={item.page} target="_blank" rel="noreferrer">{source(item.page)}</a></> : null}</>}
    does={`${item.does}.`} actions={(mainButton || removeButton) ? <>{mainButton}{removeButton}</> : null} notes={notes}
    tabs={[['details', 'Details', details], ['needs', 'What you need', what], ['changes', 'Changes', changes]]}
    facts={[['Kind', ADDON_JOBS[item.job]], ['Runs in', 'ComfyUI, on this computer'], ['Size', sizeText(item.bytes)],
      ['On this computer', item.coming ? 'Not available yet' : !item.known ? 'Not checked' : item.installed ? 'Yes' : item.partBytes > 0 ? 'Part way' : 'No'],
      ['For this computer', item.fit.label], ['Tested on', item.tested ? item.tested.card : 'Not tested by us'], ['Last checked', item.checked ? day(item.checked) : ''], ['Listed', item.online ? 'From our list online' : 'Comes with AnythingO Studio'],
      ['Links', <a href={item.page} target="_blank" rel="noreferrer">Model page and licence</a>]]} />;
}
