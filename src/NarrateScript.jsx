// Sound > Voice > Narrate a script (issue #181, part 1 of #180): save a narrator from clips of a voice, then narrate a
// whole script in that voice on this PC, in English or Telugu. The steps run in electron/narrate.mjs; the rules
// (sentences, pauses, Telugu route A) are in src/narration.mjs.
import { useCallback, useEffect, useId, useState } from 'react';
import { fileUrl } from './MediaPreview.jsx';
import LineIcon from './LineIcon.jsx';
import Picklist from './Picklist.jsx';
import { NARRATION_LANGS } from './narration.mjs';
import { plainError } from './plain-error.mjs';
import { VoiceSuggest, VoiceTags } from './VoicePick.jsx';
import { sampleLine, voiceWords } from './voice-fit.mjs';

const clean = (e) => plainError(e?.message || e);
const base = (file) => String(file || '').split(/[\\/]/).pop();
const EMPTY = { name: '', gender: 'f', calm: '', calmText: '', tense: '', tenseText: '', telugu: false, age: '', tones: [], suits: [], languages: [] };

export default function NarrateScript({ desktop, busy, setBusy, onLibrary, onMessage, onError }) {
  const id = useId();
  const [list, setList] = useState(null);
  const [narrator, setNarrator] = useState('');
  const [lang, setLang] = useState('en');
  const [script, setScript] = useState('');
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [addError, setAddError] = useState('');
  const [dropSlot, setDropSlot] = useState('');
  const [tagging, setTagging] = useState(false);
  const [tags, setTags] = useState(null); // the chosen narrator's tags as they are being changed

  const refresh = useCallback(async () => {
    try {
      const next = await desktop.narrators();
      setList(next);
      setNarrator((current) => current || next?.narrators?.find((n) => !n.missing)?.name || '');
    } catch (e) { onError(clean(e)); }
  }, [desktop, onError]);
  useEffect(() => { refresh(); }, [refresh]);
  // An agent's add_narrator or narration (build order item 2) shows here at once.
  useEffect(() => desktop.onSoundMake?.((update) => { if (update?.refresh) refresh(); }), [desktop, refresh]);

  const narrators = (list?.narrators || []).filter((n) => !n.missing);
  const chosen = narrators.find((n) => n.name === narrator);
  const set = (key) => (e) => setDraft((d) => ({ ...d, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const choose = (key) => async () => { try { const file = await desktop.narratorClipChoose(); if (file) setDraft((d) => ({ ...d, [key]: file })); } catch (e) { setAddError(clean(e)); } };
  const dropClip = (key) => ({
    onDragOver: (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      setDropSlot(key);
    },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropSlot(''); },
    onDrop: (e) => {
      setDropSlot('');
      const files = Array.from(e.dataTransfer?.files || []);
      const audio = files.find((f) => /\.(wav|mp3|flac|m4a|ogg)$/i.test(f.name || ''));
      if (!audio) return;
      e.preventDefault();
      e.stopPropagation();
      const filePath = desktop?.pathForFile?.(audio) || '';
      if (filePath) { setDraft((d) => ({ ...d, [key]: filePath })); setAddError(''); }
    },
  });

  const save = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true); setAddError('');
    try {
      const next = await desktop.narratorAdd(draft);
      setList(next); setNarrator(draft.name.replace(/\s+/g, ' ').trim()); setDraft(EMPTY); setAdding(false);
    } catch (err) { setAddError(clean(err)); }
    finally { setSaving(false); }
  };

  // Voices that fit the story: a narrator's tags are saved as they are changed.
  // Each click changes the tags shown at once and saves them all, so two quick clicks never undo each other.
  useEffect(() => { setTags(null); }, [narrator]);
  const shownTags = tags || chosen;
  const retag = async (next) => {
    setTags(next);
    try { setList(await desktop.narratorTag(chosen.name, next)); } catch (err) { onError(clean(err)); }
  };
  const run = async (e, sample = '') => {
    e?.preventDefault?.();
    if (busy) return;
    setBusy(true); onError(''); onMessage('');
    try {
      const result = await desktop.narrate(sample ? { narrator: sample, lang, script: sampleLine(script), name: `Sample ${sample}` } : { narrator, lang, script, name });
      if (result?.library) onLibrary(result.library);
    } catch (err) { onError(clean(err)); onMessage(''); }
    finally { setBusy(false); }
  };

  return <>
    <form className="narrate-form" aria-labelledby={`${id}-head`} onSubmit={run}>
      <h3 id={`${id}-head`} className="narrate-head">Narrate a script</h3>
      <div className="music-two">
        <label className="music-field"><span>Narrator</span>
          <Picklist key={narrators.map((n) => n.name).join("\n")} value={narrator} disabled={busy || !narrators.length} onChange={(e) => setNarrator(e.target.value)}>
            {!narrators.length && <option value="">No narrators yet</option>}
            {narrators.map((n) => <option key={n.id || n.name} value={n.name}>{n.name}: {voiceWords(n)}{n.telugu ? ', Telugu voice' : ''}</option>)}
          </Picklist></label>
        <label className="music-field"><span>Language</span>
          <Picklist value={lang} disabled={busy} onChange={(e) => setLang(e.target.value)}>
            {NARRATION_LANGS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
          </Picklist></label>
      </div>
      {chosen && <div className="narrate-voice">
        <audio className="narrate-sample" src={fileUrl(chosen.calm)} controls preload="none" aria-label={`${chosen.name}'s voice`} />
        <small className="hint">{voiceWords({ ...chosen, ...shownTags })}</small>
        {desktop.narratorTag && <details className="narrate-tags" open={tagging} onToggle={(e) => setTagging(e.currentTarget.open)}><summary>Tags for {chosen.name}</summary>
          <VoiceTags tags={shownTags} disabled={busy} onChange={retag} /></details>}
      </div>}
      {lang === 'te' && chosen && !chosen.telugu && <p className="hint">A Telugu voice reads it first and it is then turned into {chosen.name}'s voice, so there is no English accent.</p>}
      <label className="music-field" htmlFor={`${id}-script`}><span>Script</span></label>
      <textarea id={`${id}-script`} name="script" rows={8} maxLength={40000} value={script} disabled={busy} aria-describedby={`${id}-script-help`}
        placeholder={'The night was calm and the river was quiet.\n\n[tense] Then the wind began to scream.'} onChange={(e) => setScript(e.target.value)} />
      <small id={`${id}-script-help`} className="hint">A blank line adds a longer pause. Start a paragraph with [tense] to read it dramatically.</small>
      {narrators.length > 1 && script.trim().split(/\s+/).length >= 6 && <VoiceSuggest narrators={narrators} story={script} lang={lang} busy={busy} onUse={setNarrator} onHear={(who) => run(null, who)} />}
      <label className="music-field"><span>Name (optional)</span><input name="name" maxLength={80} value={name} disabled={busy} placeholder="e.g. Boatman story" onChange={(e) => setName(e.target.value)} /></label>
      <p className="hint music-length">Free, on this PC: reads every sentence cleanly and matches your saved narrator's voice. About half a minute for a short script; longer scripts take longer.</p>
      <div className="music-actions"><button type="submit" className="primary" disabled={busy}><LineIcon name="play" size={14} />{busy ? 'Narrating…' : 'Narrate'}</button></div>
    </form>

    <details className="music-sound narrate-add" open={adding || (!!list && !narrators.length)} onToggle={(e) => setAdding(e.currentTarget.open)}>
      <summary><LineIcon name="arrow" size={13} />Add a narrator <small>from clips of the voice you want</small></summary>
      <form aria-labelledby={`${id}-add`} onSubmit={save}>
        <span id={`${id}-add`} hidden>Add a narrator</span>
        {addError && <p className="movie-message" role="alert">{addError}</p>}
        <label className="music-field" htmlFor={`${id}-name`}><span>Name <span aria-hidden="true">*</span></span></label>
        <input id={`${id}-name`} name="name" required maxLength={40} value={draft.name} disabled={saving} placeholder="e.g. Warm storyteller" onChange={set('name')} />
        <fieldset className="narrate-gender">
          <legend>The voice is a</legend>
          <label><input type="radio" name="gender" value="f" checked={draft.gender === 'f'} disabled={saving} onChange={set('gender')} /> Woman</label>
          <label><input type="radio" name="gender" value="m" checked={draft.gender === 'm'} disabled={saving} onChange={set('gender')} /> Man</label>
        </fieldset>
        <div className={`narrate-clip${dropSlot === 'calm' ? ' drop-over' : ''}`} {...dropClip('calm')}>
          <span className="music-field"><span>Calm clip <span aria-hidden="true">*</span></span></span>
          <button type="button" disabled={saving} onClick={choose('calm')}>{draft.calm ? 'Change…' : 'Choose a clip…'}</button>
          <small className="hint" title={draft.calm}>{draft.calm ? base(draft.calm) : '5 to 10 seconds of the voice speaking calmly (or drop an audio file here).'}</small>
        </div>
        <label className="music-field" htmlFor={`${id}-calm-text`}><span>Exact words in the calm clip <span aria-hidden="true">*</span></span></label>
        <textarea id={`${id}-calm-text`} name="calmText" rows={2} required maxLength={600} value={draft.calmText} disabled={saving} onChange={set('calmText')} />
        <div className={`narrate-clip${dropSlot === 'tense' ? ' drop-over' : ''}`} {...dropClip('tense')}>
          <span className="music-field"><span>Tense clip (optional)</span></span>
          <button type="button" disabled={saving} onClick={choose('tense')}>{draft.tense ? 'Change…' : 'Choose a clip…'}</button>
          {draft.tense && <button type="button" disabled={saving} onClick={() => setDraft((d) => ({ ...d, tense: '', tenseText: '' }))}>Remove</button>}
          <small className="hint" title={draft.tense}>{draft.tense ? base(draft.tense) : 'The same voice reading something dramatic (or drop an audio file here).'}</small>
        </div>
        {draft.tense && <><label className="music-field" htmlFor={`${id}-tense-text`}><span>Exact words in the tense clip</span></label>
          <textarea id={`${id}-tense-text`} name="tenseText" rows={2} required maxLength={600} value={draft.tenseText} disabled={saving} onChange={set('tenseText')} /></>}
        <label className="narrate-check"><input type="checkbox" name="telugu" checked={draft.telugu} disabled={saving} onChange={set('telugu')} /> This is already a Telugu voice (the clips are in Telugu)</label>
        <VoiceTags tags={draft} disabled={saving} onChange={(tags) => setDraft((d) => ({ ...d, ...tags }))} />
        <div className="music-actions"><button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save narrator'}</button></div>
      </form>
    </details>
  </>;
}
