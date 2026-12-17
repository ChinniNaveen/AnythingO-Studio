import { useState } from 'react';
import { inputMedia } from './media-locator.mjs';
import MediaZoom from './MediaZoom.jsx';

export default function InputMedia({ value, onChange, desktop, kind }) {
  const [broken, setBroken] = useState('');
  const media = inputMedia(value, kind);
  const pick = async () => {
    if (!desktop?.pickFiles) return;
    const files = await desktop.pickFiles((media?.kind || kind) === 'image' ? 'picture' : undefined);
    if (files?.[0]?.path) { setBroken(''); onChange(files[0].path); }
  };
  return <div className="input-media">
    {media && (broken === media.src ? <div className="input-media-error" role="status">Preview unavailable. Check the file or link below.</div>
      : media.kind === 'video' ? <video key={media.src} src={media.src} controls preload="metadata" onError={() => setBroken(media.src)} aria-label="Selected video preview" />
        : <MediaZoom src={media.src} label="Selected picture" className="media-zoom-thumb"><img key={media.src} src={media.src} alt="Selected input" loading="lazy" onError={() => setBroken(media.src)} /></MediaZoom>)}
    <div className="input-media-actions">
      {media?.kind === 'video' && broken !== media.src && <MediaZoom src={media.src} kind="video" label="Selected video" />}
      {desktop?.pickFiles && <button type="button" onClick={pick}>{value ? 'Change file' : `Choose ${kind === 'video' ? 'video' : 'picture'}`}</button>}
      {value && <button type="button" onClick={() => { setBroken(''); onChange(''); }}>Remove</button>}
    </div>
    <details open={!media && !!value}><summary>File path or link</summary><input type="text" value={value || ''} onChange={(e) => { setBroken(''); onChange(e.target.value); }} placeholder="Paste a file path or link" aria-label="File path or link" /></details>
  </div>;
}
