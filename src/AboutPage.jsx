import { useEffect, useRef, useState } from 'react';
import LineIcon from './LineIcon.jsx';
import UpdateCard from './UpdateCard.jsx';
import { pickUpdate } from './github-update.mjs';
import './about-page.css';
import { plainError } from './plain-error.mjs';
import { useModalDialog } from './useModalDialog.js';

const message = (e) => plainError(e?.message || e);

const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : bytes > 0 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : 'nothing');

/** Empty cache (#228): what it holds, how much it frees, and one button. Nothing you set is in it. */
function CacheBox({ desktop, onStorageManager }) {
  const [cache, setCache] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { desktop?.cacheStatus?.().then((value) => setCache(value || null)).catch(() => {}); }, [desktop]);
  if (!cache && !onStorageManager) return null;
  const empty = async () => {
    setBusy(true); setNote('');
    try {
      const done = await desktop.cacheEmpty();
      setCache(done.after);
      setNote(`${size(done.bytes)} freed.${done.left ? ` ${done.left === 1 ? 'One file is' : `${done.left} files are`} in use and stayed.` : ''}`);
    } catch (e) { setNote(message(e)); } finally { setBusy(false); }
  };
  return <div className="about-box about-cache" aria-labelledby="about-cache-title">
    <h3 id="about-cache-title">Cache &amp; storage</h3>
    {cache && <p>{cache.bytes > 0 ? `${size(cache.bytes)} that AnythingO Studio makes again by itself when it needs it: ${cache.parts.map((part) => `${part.what.charAt(0).toLowerCase()}${part.what.slice(1)} (${size(part.bytes)})`).join(', ')}.` : 'The cache is empty.'}</p>}
    <p className="about-small">Your keys, sign-ins, choices, films and models are not in the cache. Files a job is using right now are left.</p>
    <div className="about-actions">
      {cache && <button disabled={busy || !cache.bytes} onClick={empty}><LineIcon name="trash" size={15} />{busy ? 'Emptying…' : cache.bytes ? `Empty cache (${size(cache.bytes)})` : 'Empty cache'}</button>}
      {onStorageManager && <button type="button" onClick={onStorageManager}><LineIcon name="chart" size={15} />Storage &amp; cleanup</button>}
    </div>
    {note && <p className="about-note" role="status">{note}</p>}
  </div>;
}

/**
 * What this copy of Studio is, and its updates, in the same window style as Templates and Plugins (0.6.163, Naveen:
 * "use best UI ... see other popup in our studio ... where is the close icon?"): a fixed header with the close button,
 * sections on the left, the chosen section on the right. Updates opens first when there is one.
 */
export default function AboutPage({ desktop, onClose, onStorageManager, devMode = false }) {
  const [about, setAbout] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [notices, setNotices] = useState('');
  const [source, setSource] = useState(null);
  const [update, setUpdate] = useState(null);
  const [updateNote, setUpdateNote] = useState('');
  const [github, setGithub] = useState(null);
  const [section, setSection] = useState('');
  // New changes on GitHub main, read from the build folder the update folder sits in (#148).
  const checkGithub = () => desktop?.appSourceCheck?.().then(setGithub).catch(() => setGithub(null));
  useEffect(() => { checkGithub(); }, [desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { desktop?.appAbout?.().then(setAbout).catch((e) => setError(message(e))); }, [desktop]);
  useEffect(() => { desktop?.appUpgradeSource?.().then(setSource).catch(() => {}); }, [desktop]);
  const checkUpdate = async () => {
    setUpdateNote('Checking…');
    try { const next = await desktop.appUpgradeCheck(); setUpdate(next); setUpdateNote(next ? '' : 'AnythingO Studio is up to date.'); } catch (e) { setUpdateNote(message(e)); }
  };
  // Opening About looks for an update straight away, so a new build in the update folder shows without pressing anything.
  useEffect(() => { if (desktop?.appUpgradeCheck) checkUpdate(); }, [desktop]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseFolder = async () => { try { setSource({ ...source, ...(await desktop.appUpgradeChooseFolder()) }); await checkUpdate(); } catch (e) { setUpdateNote(message(e)); } };
  const installUpdate = async () => {
    setUpdateNote('Getting the update ready…');
    try { const result = await desktop.appUpgradeInstall(); setUpdateNote(result?.installing ? 'Installing. AnythingO Studio opens again when it is done.' : result?.ready ? 'Ready. Press Install update when you are ready.' : result?.stopped ? 'Stopped.' : ''); } catch (e) { setUpdateNote(message(e)); }
  };
  const dialogRef = useRef(null);
  useModalDialog(dialogRef, { onClose });
  // One update at a time: the built installer, or the newer code on GitHub (whichever is newer).
  const offer = pickUpdate(update, github);
  const showDevUpdates = Boolean(devMode) || Boolean(source?.folder) || Boolean(github?.version) || Boolean(github?.upToDate);
  const visibleOffer = offer === 'github' && !showDevUpdates ? null : offer;
  const shown = section || (visibleOffer ? 'updates' : 'details');
  const rows = about ? [
    ['Version', about.version],
    ['Plugin list', `Version ${about.pluginList}, updated ${about.pluginListDate}`],
    ['Update status', about.upgrade ? `AnythingO Studio ${about.upgrade} is available` : 'No newer version is known'],
    ['Video tools', about.ffmpeg || 'Not found'],
    ['Running on', `${about.platform}, ${about.arch}`],
    ['Built with', `Electron ${about.electron}, Chromium ${about.chromium}, Node ${about.node}`],
    ['Settings folder', about.settings],
    ['Films folder', about.films],
  ] : [];
  const copy = async () => { await navigator.clipboard.writeText(rows.map(([k, v]) => `${k}: ${v}`).join('\n')); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  const showLicences = async () => { setSection('licences'); if (!notices) { try { setNotices(await desktop.appNotices()); } catch (e) { setError(message(e)); } } };
  const sections = [
    ['updates', 'Updates', 'refresh', visibleOffer ? 'New' : ''],
    ['details', 'This copy', 'info', ''],
    ['licences', 'Licences', 'code', ''],
    ['us', 'About us', 'star', ''],
  ];
  return <div ref={dialogRef} tabIndex={-1} className="film-dialog-backdrop about-page" role="dialog" aria-modal="true" aria-labelledby="about-title" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="about-card">
      <header className="about-head">
        <span className="about-logo" aria-hidden="true">AO</span>
        <div><h2 id="about-title">About AnythingO Studio</h2><p>{about ? `Version ${about.version}` : 'Make films and more from your own ideas.'}</p></div>
        <button className="about-close" aria-label="Close" title="Close (Esc)" onClick={onClose}><LineIcon name="close" size={16} /></button>
      </header>
      <div className="about-body">
        <nav className="about-nav" aria-label="About sections">
          {sections.map(([id, label, icon, badge]) => <button key={id} className={shown === id ? 'on' : ''} aria-current={shown === id ? 'page' : undefined} onClick={() => (id === 'licences' ? showLicences() : setSection(id))}>
            <LineIcon name={icon} size={16} /><span>{label}</span>{badge && <small>{badge}</small>}
          </button>)}
        </nav>
        <div className="about-pane">
          {error && <p className="about-alert" role="alert"><LineIcon name="alert" size={16} />{error}</p>}
          {/* Kept mounted while another section shows, so a running update keeps its steps. */}
          <section className="about-updates" aria-label="Updates" hidden={shown !== 'updates'}>
            {visibleOffer === 'folder' && <div className="about-ready">
              <div><strong>AnythingO Studio {update.version} is ready to install</strong><span>Already built on this PC. Studio closes, installs it and opens again.</span></div>
              <button className="primary" onClick={installUpdate}>Install update</button>
            </div>}
            {showDevUpdates && offer === 'github' && <UpdateCard desktop={desktop} found={github} onDone={() => { checkGithub(); checkUpdate(); }} />}
            {!visibleOffer && <div className="about-uptodate"><span className="about-ok" aria-hidden="true"><LineIcon name="check" size={18} /></span><div><strong>{showDevUpdates && github?.upToDate ? `You have the newest version (${github.version})` : 'AnythingO Studio is up to date'}</strong><span>Studio checks for updates automatically every 30 minutes.</span></div></div>}
            {updateNote && <p className="about-note" role="status">{updateNote}</p>}
            {showDevUpdates && github?.missing && <p className="about-note">{github.missing}</p>}
            {showDevUpdates && github?.noFolder && <p className="about-note">To update from GitHub, choose the update folder inside your Studio build folder (its <strong>release</strong> folder).</p>}
            {source && <div className="about-box">
              <h3>Where updates come from</h3>
              <p>{showDevUpdates && source.folder ? <>Studio looks in <code>{source.folder}</code> and in the AnythingO update list.</> : 'New versions come from the AnythingO update list.'}</p>
              <div className="about-actions">
                <button onClick={checkUpdate}><LineIcon name="refresh" size={15} />Check for updates</button>
                {showDevUpdates && <button onClick={chooseFolder}><LineIcon name="folder" size={15} />{source.folder ? 'Change update folder' : 'Choose update folder'}</button>}
                {showDevUpdates && source.folder && <button onClick={async () => { setSource({ ...source, ...(await desktop.appUpgradeClearFolder()) }); setUpdate(null); }}>Stop using the folder</button>}
              </div>
              {showDevUpdates
                ? <p className="about-small"><strong>Developer mode:</strong> when something new is on GitHub, press <strong>Update now</strong>. Studio gets the new code, builds it, installs it and opens again.</p>
                : <p className="about-small">Building from GitHub source? Turn on <strong>Developer mode</strong> in Settings to show local build-folder and GitHub update controls.</p>}
            </div>}
          </section>
          {shown === 'details' && <section aria-label="This copy">
            {!about && !error && <p className="about-note">Reading the details…</p>}
            {about && <><dl className="about-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
              <div className="about-actions"><button className="primary" onClick={copy}><LineIcon name={copied ? 'check' : 'code'} size={15} />{copied ? 'Copied' : 'Copy these details'}</button><button onClick={() => desktop.appAboutOpen('settings')}><LineIcon name="folder" size={15} />Open settings folder</button><button onClick={() => desktop.appAboutOpen('films')}><LineIcon name="folder" size={15} />Open films folder</button></div>
              <p className="about-small">Your API keys stay encrypted on this PC.</p>
              <CacheBox desktop={desktop} onStorageManager={onStorageManager} /></>}
          </section>}
          {shown === 'licences' && <section aria-label="Licences">
            {notices ? <pre className="about-notices" tabIndex={0}>{notices}</pre> : <p className="about-note">Reading the licences…</p>}
          </section>}
          {shown === 'us' && <section className="about-us" aria-label="About us">
            <span className="about-logo big" aria-hidden="true">AO</span>
            <h3>AnythingO Studio</h3>
            <p>Made by AnythingO. Your ideas. Made possible.</p>
            <p className="about-small">Naveen Chinni · CEO</p>
            <p className="about-links"><a className="about-link" href="https://anythingo.in" target="_blank" rel="noreferrer"><LineIcon name="globe" size={15} />anythingo.in</a><a href="mailto:hello@anythingo.in" target="_blank" rel="noreferrer">hello@anythingo.in</a><a href="https://anythingo.in/privacy" target="_blank" rel="noreferrer">Privacy</a><a href="https://anythingo.in/terms" target="_blank" rel="noreferrer">Terms</a></p>
          </section>}
        </div>
      </div>
    </section>
  </div>;
}
