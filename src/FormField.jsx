import PictureField from './PictureField.jsx';
import InputMedia from './InputMedia.jsx';
import { inputMedia } from './media-locator.mjs';
import { fieldHint } from './hints.mjs';
import Picklist from './Picklist.jsx';

// One question's answer box, used on the Make form and on step cards.
export default function FormField({ field, value, onChange, desktop, rows = 8, textClass = 'simple-write' }) {
  const name = field.label || field.name;
  const choices = (field.options || '').split(',').map((o) => o.trim()).filter(Boolean);
  if (field.type === 'choice' && choices.length > 6) return <Picklist aria-label={name} value={value} onChange={(e) => onChange(e.target.value)}>{choices.map((c) => <option key={c} value={c}>{c}</option>)}</Picklist>;
  if (field.type === 'choice' && choices.length) return <div className="simple-seg" role="group" aria-label={name}>
    {choices.map((c) => <button type="button" key={c} className={value === c ? 'on' : ''} onClick={() => onChange(c)}>{c}</button>)}
  </div>;
  if (field.type === 'picture') return <PictureField value={value} onChange={onChange} />;
  const mediaHint = field.type === 'text' && /(?:^|[_\s-])(still|image|picture|photo|video|clip)(?:$|[_\s-])/i.test(`${field.name || ''} ${field.label || ''}`);
  const hintKind = mediaHint ? (/video|clip/i.test(`${field.name} ${field.label}`) ? 'video' : 'image') : '';
  const media = inputMedia(value, hintKind);
  if (field.type === 'text' && (media || (!value && mediaHint))) return <InputMedia value={value} onChange={onChange} desktop={desktop} kind={media?.kind || hintKind} />;
  if (field.type === 'long text') return <textarea className={textClass} rows={rows} aria-label={name} value={value} placeholder={fieldHint(field)} onChange={(e) => onChange(e.target.value)} />;
  return <input type={field.type === 'number' ? 'number' : 'text'} aria-label={name} value={value} placeholder={fieldHint(field)} onChange={(e) => onChange(e.target.value)} />;
}
