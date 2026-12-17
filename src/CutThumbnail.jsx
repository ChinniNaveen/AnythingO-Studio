// Build order item 4 (Naveen, 19 Nov 2026), the thumbnail maker: the frame at the playhead with 2 to 4 big words in a
// title style, at YouTube's size. The picture is drawn by cut_thumbnail (electron/cut-thumbnail.mjs), the same text code
// as the export, so the preview is the file. A modal <dialog> (closes with Esc or a click outside).
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { HOUSE_STYLES } from './cut-model.mjs';
import { THUMB_HOUSES, THUMB_LETTERS_MAX } from './cut-thumb.mjs';
import { clock } from './cut-timeline.mjs';
import { plainError } from './plain-error.mjs';

const PLACES = [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']];

/** ref.open(time) shows it for the frame at that time. run: the cut tools; file: the cut; onShowFolder(file). */
const CutThumbnail = forwardRef(function CutThumbnail({ run, file, onShowFolder, wide = true, activeBrand = null, onSaved = null }, ref) {
  const box = useRef(null);
  const [time, setTime] = useState(0);
  const defaultHouse = activeBrand?.captionStyle && THUMB_HOUSES.includes(activeBrand.captionStyle) ? activeBrand.captionStyle : 'poster';
  const [form, setForm] = useState({ words: '', house: defaultHouse, place: 'middle' });
  const [preview, setPreview] = useState({ image: '', error: '', busy: false });
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [opened, setOpened] = useState(0); // bumped on every open, so a reopened dialog draws the cut as it is now
  const asked = useRef(0); // the latest preview asked for; an older one that comes back late is dropped
  const timer = useRef(0);
  const words = (e) => plainError(e?.message || e);
  useImperativeHandle(ref, () => ({ open: (at) => { setTime(at); setSaved(null); if (activeBrand?.captionStyle && THUMB_HOUSES.includes(activeBrand.captionStyle)) setForm((f) => ({ ...f, house: activeBrand.captionStyle })); setOpened((n) => n + 1); box.current?.showModal(); } }), [activeBrand]);
  const look = async () => {
    const mine = ++asked.current;
    if (!form.words.trim()) { setPreview({ image: '', error: '', busy: false }); return; }
    setPreview((p) => ({ ...p, busy: true, error: '' }));
    try {
      const got = await run('cut_thumbnail', { cut: file, time, words: form.words, house: form.house, place: form.place });
      if (mine === asked.current) setPreview({ image: `data:${got.mimeType};base64,${got.image}`, error: '', busy: false });
    } catch (e) { if (mine === asked.current) setPreview({ image: '', error: words(e), busy: false }); }
  };
  // Save cancels any preview still waiting or on its way, and its own result is always shown (the file is written).
  const save = async () => {
    clearTimeout(timer.current); asked.current += 1;
    setSaving(true); setPreview((p) => ({ ...p, busy: false, error: '' }));
    try {
      const got = await run('cut_thumbnail', { cut: file, time, words: form.words, house: form.house, place: form.place, save: true });
      setPreview({ image: `data:${got.mimeType};base64,${got.image}`, error: '', busy: false });
      setSaved(got);
      onSaved?.(got);
    } catch (e) { setPreview((p) => ({ ...p, error: words(e) })); }
    finally { setSaving(false); }
  };
  // The preview follows the choices, a moment after typing stops.
  useEffect(() => {
    if (!box.current?.open) return undefined;
    setSaved(null);
    timer.current = setTimeout(look, 500);
    return () => clearTimeout(timer.current);
  }, [form, time, file, opened]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  return <dialog ref={box} className="cut-thumb" aria-labelledby="cut-thumb-title" closedby="any">
    <h2 id="cut-thumb-title">Make a thumbnail</h2>
    <p className="hint">The frame at {clock(time)}, without the cut's own titles and captions, at {wide ? '1280 x 720' : '1080 x 1920'} for YouTube. To use another frame, close this and move the playhead.</p>
    <div className="cut-thumb-body">
      <div className="cut-thumb-fields">
        <label>Words<input autoFocus disabled={saving} value={form.words} maxLength={THUMB_LETTERS_MAX} placeholder="2 to 4 big words" onChange={set('words')} /></label>
        <label>Title style<select disabled={saving} value={form.house} onChange={set('house')}>{THUMB_HOUSES.map((id) => <option key={id} value={id}>{HOUSE_STYLES[id].name}</option>)}</select></label>
        <fieldset className="cut-thumb-place"><legend>Where the words go</legend>
          {PLACES.map(([value, label]) => <label key={value} className="check"><input type="radio" name="cut-thumb-place" value={value} disabled={saving} checked={form.place === value} onChange={set('place')} /> {label}</label>)}
        </fieldset>
      </div>
      <figure className={`cut-thumb-preview${wide ? '' : ' tall'}`} aria-busy={preview.busy}>
        {preview.image ? <img src={preview.image} alt={`Thumbnail preview: ${form.words}`} /> : <span className="hint">{form.words.trim() ? (preview.error ? 'No preview.' : 'Drawing…') : 'Type the words to see it.'}</span>}
      </figure>
    </div>
    {preview.error && <p role="alert" className="cut-thumb-error">{preview.error}</p>}
    {saved && <p role="status" className="cut-thumb-saved">Saved {saved.file.split(/[\\/]/).pop()}. {saved.note.replace(/^Saved at [^,]+, /, '')}</p>}
    <form method="dialog" className="cut-export-buttons">
      {saved && <button type="button" onClick={() => onShowFolder?.(saved.file)}>Show folder</button>}
      <button value="close">Close</button>
      <button type="button" className="primary" disabled={!form.words.trim() || saving} onClick={save}>{saving ? 'Saving…' : 'Save thumbnail'}</button>
    </form>
  </dialog>;
});
export default CutThumbnail;
