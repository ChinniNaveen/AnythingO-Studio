// Voices that fit the story (Naveen, 19 Nov 2026: "according to the stories we choose the voices not a single voice",
// "we need to generalize it"). The tags a narrator has, the narrator a film or scene uses (suggested from its story),
// and the 2 or 3 voices that fit a script. The rules are in src/voice-fit.mjs.
import { useId, useMemo } from 'react';
import Picklist from './Picklist.jsx';
import { VOICE_AGES, VOICE_SUITS, VOICE_TONES, suggestVoices, voiceWords } from './voice-fit.mjs';

const LANGS = [['en', 'English'], ['te', 'Telugu'], ['hi', 'Hindi'], ['ta', 'Tamil'], ['kn', 'Kannada'], ['ml', 'Malayalam']];
const toggle = (list = [], value) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

/** The tags of one narrator: age, how it sounds, what it suits and the languages it reads. tags: { age, tones, suits, languages }. */
export function VoiceTags({ tags = {}, onChange, disabled = false }) {
  const id = useId();
  const group = (key, legend, values, label = (v) => v) => <fieldset className="voice-tags-group" disabled={disabled}>
    <legend>{legend}</legend>
    {values.map((v) => <label key={v} className="voice-chip"><input type="checkbox" checked={(tags[key] || []).includes(v)} onChange={() => onChange({ ...tags, [key]: toggle(tags[key], v) })} />{label(v)}</label>)}
  </fieldset>;
  return <div className="voice-tags" aria-describedby={`${id}-why`}>
    <small id={`${id}-why`} className="hint">Tags let Studio suggest this voice for the stories it fits.</small>
    <fieldset className="voice-tags-group" disabled={disabled}>
      <legend>Age</legend>
      {VOICE_AGES.map((a) => <label key={a.value} className="voice-chip"><input type="radio" name={`${id}-age`} checked={tags.age === a.value} onChange={() => onChange({ ...tags, age: a.value })} />{a.label}</label>)}
    </fieldset>
    {group('tones', 'Sounds', VOICE_TONES)}
    {group('suits', 'Suits', VOICE_SUITS)}
    {group('languages', 'Reads well', LANGS.map(([v]) => v), (v) => LANGS.find(([x]) => x === v)[1])}
  </div>;
}

/**
 * The narrator for a film or a scene, from the person's own narrators. The ones that fit the story come first, marked,
 * with why under the list. empty: the words for "none" ("Choose when narrating", "The film's (S12)").
 */
export function NarratorPick({ value = '', narrators = [], story = '', label, empty, onChange, disabled = false }) {
  const ready = narrators.filter((n) => !n.missing);
  const { voices } = useMemo(() => suggestVoices(ready, story, { count: 3 }), [ready, story]);
  const fits = voices.filter((v) => v.fits);
  const order = [...fits.map((v) => ready.find((n) => n.name === v.name)), ...ready.filter((n) => !fits.some((v) => v.name === n.name))];
  const chosen = ready.find((n) => n.name === value);
  const why = fits.find((v) => v.name === value)?.why;
  return <>
    <Picklist key={ready.map((n) => n.name).join('\n')} aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{empty}</option>
      {value && !chosen && <option value={value}>{value} (not saved on this PC)</option>}
      {order.map((n) => <option key={n.id || n.name} value={n.name}>{n.name}: {voiceWords(n)}{fits.some((v) => v.name === n.name) ? ' · fits this story' : ''}</option>)}
    </Picklist>
    {!ready.length ? <small className="hint">No narrators yet. Add one from a voice sample on the Sound page (Voice, Narrate a script).</small>
      : why ? <small className="hint">{why}</small>
      : fits.length && !value ? <small className="hint">Fits this story: {fits.map((v) => v.name).join(', ')}.</small> : null}
  </>;
}

/**
 * The 2 or 3 narrators that fit a script, each with why, to hear a line in and to use. Only voices whose tags match the
 * story's kind or mood are called fitting; when none does, the person's narrators are shown as just that, with how to tag.
 */
export function VoiceSuggest({ narrators = [], story = '', lang = '', busy = false, onUse, onHear }) {
  const id = useId();
  const { need, voices } = useMemo(() => suggestVoices(narrators.filter((n) => !n.missing), story, { lang, count: 3 }), [narrators, story, lang]);
  if (!voices.length) return null;
  const fits = voices.filter((v) => v.fits);
  const said = [need.why.join(', '), need.lang_words !== 'English' ? `in ${need.lang_words}` : ''].filter(Boolean).join(', ');
  const shown = fits.length ? fits : voices;
  return <section className="voice-suggest" aria-labelledby={`${id}-head`}>
    <h4 id={`${id}-head`}>{fits.length ? `Voices that fit ${said ? `(${said})` : 'this script'}` : 'Your narrators'}</h4>
    {!fits.length && <p className="hint">None of your narrators is tagged for this kind of story{said ? ` (${said})` : ''} yet. Add tags under a narrator so Studio can tell.</p>}
    <ul>{shown.map((v) => <li key={v.name}>
      <strong>{v.name}</strong> <span className="hint">{v.words}</span>
      {fits.length > 0 && <p className="hint">{v.why}</p>}
      <span className="voice-suggest-actions">
        <button type="button" disabled={busy} onClick={() => onHear(v.name)}>Hear a line</button>
        <button type="button" disabled={busy} onClick={() => onUse(v.name)}>Use this voice</button>
      </span>
    </li>)}</ul>
  </section>;
}
