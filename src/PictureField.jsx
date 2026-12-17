import { useState } from 'react';
import { fileUrl } from './MediaPreview.jsx';
import MediaZoom from './MediaZoom.jsx';

// A question that asks for a picture: Windows file picker (pictures only), a preview, and the path as the answer.
// In a plain browser it falls back to typing the path.
export default function PictureField({ value, onChange }) {
  const desktop = window.desktop;
  const [broken, setBroken] = useState('');
  const pick = async () => {
    const [file] = await desktop.pickFiles('picture');
    if (file) { setBroken(''); onChange(file.path); }
  };
  const drop = (e) => {
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    e.preventDefault(); e.stopPropagation();
    const path = desktop?.pathForFile?.(file);
    if (path) { setBroken(''); onChange(path); }
  };
  if (!value) return <div className="picture-drop" role="button" tabIndex={0} onDragOver={(e) => e.preventDefault()} onDrop={drop}
    onClick={() => desktop?.pickFiles && pick()} onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && desktop?.pickFiles) { e.preventDefault(); pick(); } }}
    title="Choose a picture, or drop one here from File Explorer">
    <span className="picture-plus">+</span>
    <span>{desktop?.pickFiles ? 'Drop a picture here or press +' : 'Drop a picture here'}</span>
    {!desktop?.pickFiles && <input type="text" placeholder="Or type the path to the picture" onClick={(e) => e.stopPropagation()} onChange={(e) => onChange(e.target.value)} />}
  </div>;
  return <div className="picture-field" onDragOver={(e) => e.preventDefault()} onDrop={drop} title="Drop another picture here to change it">
    {broken !== value
      ? <MediaZoom src={fileUrl(value)} label="Chosen picture" className="media-zoom-thumb"><img src={fileUrl(value)} alt="Chosen picture" onError={() => setBroken(value)} /></MediaZoom>
      : <div className="picture-field-empty">Can’t show this picture</div>}
    <div className="picture-field-side">
      <span className="picture-field-path" title={value}>{value.split(/[\\/]/).pop()}</span>
      {desktop?.pickFiles && <button type="button" onClick={pick}>Change</button>}
      <button type="button" onClick={() => onChange('')}>Remove</button>
    </div>
  </div>;
}
